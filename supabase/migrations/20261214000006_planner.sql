-- StudyMate migration 6: the planner
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Then deploy the new build-plan Edge Function.
--
-- 1. profiles.study_start_time  – when study sessions start each day (default 18:00)
-- 2. planner_runs               – one row per plan: time taken, sessions, warnings
--                                  (evidence for "plan in under 3 seconds"; the app can
--                                  also read the latest warnings from here)
-- 3. study_sessions             – the app may only read sessions and change their status
--                                  (done / missed); only the planner creates or removes them
-- 4. apply_plan()               – saves a plan in one transaction: marks ended planned
--                                  sessions as missed, replaces future planned sessions,
--                                  keeps done/missed history, stores priority scores, logs the run

begin;

-- ---------------------------------------------------------------
-- 1. Study start time
-- ---------------------------------------------------------------
alter table public.profiles
  add column study_start_time time not null default '18:00';

-- ---------------------------------------------------------------
-- 2. Planner log
-- ---------------------------------------------------------------
create table public.planner_runs (
  id             bigint generated always as identity primary key,
  student_id     uuid not null references public.profiles (id) on delete cascade,
  ran_at         timestamptz not null default now(),
  planned_for    timestamptz not null,          -- the "now" the plan was built for
  plan_ms        int,                            -- time to read data + plan (before saving)
  slots          int,
  scheduled      int,
  short          int,
  missed_marked  int,
  warnings       jsonb not null default '[]'
);
create index on public.planner_runs (student_id, ran_at desc);

alter table public.planner_runs enable row level security;
create policy "own planner runs: read" on public.planner_runs for select using (student_id = auth.uid());
revoke insert, update, delete on public.planner_runs from anon, authenticated;

-- ---------------------------------------------------------------
-- 3. Sessions: the app reads them and marks them done / missed
-- ---------------------------------------------------------------
drop policy if exists "own sessions" on public.study_sessions;

create policy "own sessions: read" on public.study_sessions for select
  using (student_id = auth.uid());
create policy "own sessions: mark" on public.study_sessions for update
  using (student_id = auth.uid())
  with check (student_id = auth.uid() and status in ('planned', 'done', 'missed'));

revoke insert, update, delete on public.study_sessions from anon, authenticated;
grant update (status) on public.study_sessions to authenticated;   -- only the status column

-- ---------------------------------------------------------------
-- 4. apply_plan: called by the build-plan Edge Function (service role only)
-- ---------------------------------------------------------------
create or replace function public.apply_plan(
  p_student    uuid,
  p_now        timestamptz,
  p_sessions   jsonb,   -- [{ topic_id, start_time, duration_min }]
  p_priorities jsonb,   -- [{ topic_id, priority }]
  p_run        jsonb    -- { plan_ms, slots, scheduled, short, warnings }
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_missed   int;
  v_removed  int;
  v_given    int := coalesce(jsonb_array_length(p_sessions), 0);
  v_inserted int;
  v_run      bigint;
begin
  if p_student is null or p_now is null or jsonb_typeof(coalesce(p_sessions, '[]')) <> 'array' then
    raise exception 'apply_plan needs a student, a time and a list of sessions' using errcode = 'SM400';
  end if;

  -- one plan at a time per student, so two runs can never create duplicates
  perform pg_advisory_xact_lock(hashtextextended('studymate-plan:' || p_student::text, 0));

  -- planned sessions that have already ended were not marked done: they are missed
  update public.study_sessions
     set status = 'missed'
   where student_id = p_student
     and status = 'planned'
     and start_time + make_interval(mins => duration_min) <= p_now;
  get diagnostics v_missed = row_count;

  -- future planned sessions are replaced by the new plan (done/missed history stays)
  delete from public.study_sessions
   where student_id = p_student
     and status = 'planned'
     and start_time > p_now;
  get diagnostics v_removed = row_count;

  -- new sessions, only for the student's own topics and only in the future
  insert into public.study_sessions (student_id, topic_id, start_time, duration_min, status)
  select p_student, x.topic_id, x.start_time, coalesce(x.duration_min, 45), 'planned'
  from jsonb_to_recordset(coalesce(p_sessions, '[]')) as x(topic_id uuid, start_time timestamptz, duration_min int)
  join public.topics t   on t.id = x.topic_id
  join public.subjects s on s.id = t.subject_id and s.student_id = p_student
  where x.start_time > p_now;
  get diagnostics v_inserted = row_count;

  if v_inserted <> v_given then
    raise exception 'Plan has % sessions but only % are valid for this student', v_given, v_inserted using errcode = 'SM400';
  end if;

  -- priority scores, so the app can show and sort them
  update public.topics t
     set priority_score = x.priority
    from jsonb_to_recordset(coalesce(p_priorities, '[]')) as x(topic_id uuid, priority numeric),
         public.subjects s
   where t.id = x.topic_id
     and s.id = t.subject_id
     and s.student_id = p_student;

  insert into public.planner_runs (student_id, planned_for, plan_ms, slots, scheduled, short, missed_marked, warnings)
  values (p_student, p_now,
          (p_run ->> 'plan_ms')::int, (p_run ->> 'slots')::int, (p_run ->> 'scheduled')::int,
          (p_run ->> 'short')::int, v_missed, coalesce(p_run -> 'warnings', '[]'))
  returning id into v_run;

  return jsonb_build_object('run_id', v_run, 'missed_marked', v_missed, 'removed', v_removed, 'inserted', v_inserted);
end;
$$;

revoke execute on function public.apply_plan(uuid, timestamptz, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant  execute on function public.apply_plan(uuid, timestamptz, jsonb, jsonb, jsonb) to service_role;

commit;
