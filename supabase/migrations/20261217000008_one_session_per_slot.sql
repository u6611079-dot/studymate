-- StudyMate migration 8: one study session per time slot
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Then redeploy build-plan (it now skips slots that already have a done/missed session).
--
-- Bug found by Nay (17 Dec): marking a future session "missed" (or "done") before it started let
-- the planner book the same slot again, so one time slot could have two sessions and count as 90 min.
--
-- 1. Clean up existing duplicates: for each student and start time keep one session,
--    preferring done > missed > planned (the oldest row wins a tie).
-- 2. The database now refuses two sessions for the same student at the same start time.
-- 3. apply_plan skips a planned session whose slot is already taken (instead of failing the plan),
--    and still refuses sessions for topics that aren't the student's.

begin;

-- ---------------------------------------------------------------
-- 1. Remove same-time duplicates
-- ---------------------------------------------------------------
with ranked as (
  select id,
         row_number() over (
           partition by student_id, start_time
           order by case status when 'done' then 0 when 'missed' then 1 else 2 end, ctid
         ) as rn
  from public.study_sessions
)
delete from public.study_sessions s
using ranked r
where s.id = r.id and r.rn > 1;

-- ---------------------------------------------------------------
-- 2. One session per student per start time
-- ---------------------------------------------------------------
create unique index if not exists study_sessions_one_per_slot
  on public.study_sessions (student_id, start_time);

-- ---------------------------------------------------------------
-- 3. apply_plan: same as migration 6, but taken slots are skipped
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
  v_valid    int;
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

  -- every session must be for one of the student's own topics, in the future
  select count(*) into v_valid
  from jsonb_to_recordset(coalesce(p_sessions, '[]')) as x(topic_id uuid, start_time timestamptz, duration_min int)
  join public.topics t   on t.id = x.topic_id
  join public.subjects s on s.id = t.subject_id and s.student_id = p_student
  where x.start_time > p_now;

  if v_valid <> v_given then
    raise exception 'Plan has % sessions but only % are valid for this student', v_given, v_valid using errcode = 'SM400';
  end if;

  -- a slot that already has a done/missed session (e.g. marked early) is skipped, never doubled
  insert into public.study_sessions (student_id, topic_id, start_time, duration_min, status)
  select p_student, x.topic_id, x.start_time, coalesce(x.duration_min, 45), 'planned'
  from jsonb_to_recordset(coalesce(p_sessions, '[]')) as x(topic_id uuid, start_time timestamptz, duration_min int)
  on conflict (student_id, start_time) do nothing;
  get diagnostics v_inserted = row_count;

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
          (p_run ->> 'plan_ms')::int, (p_run ->> 'slots')::int, v_inserted,
          (p_run ->> 'short')::int, v_missed, coalesce(p_run -> 'warnings', '[]'))
  returning id into v_run;

  return jsonb_build_object('run_id', v_run, 'missed_marked', v_missed, 'removed', v_removed,
                            'inserted', v_inserted, 'skipped_taken', v_given - v_inserted);
end;
$$;

revoke execute on function public.apply_plan(uuid, timestamptz, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant  execute on function public.apply_plan(uuid, timestamptz, jsonb, jsonb, jsonb) to service_role;

commit;
