-- StudyMate migration 4: "Report question"
-- Run once in Supabase: SQL Editor → New query → paste → Run.
--
-- After submitting a quiz, a student can report a bad AI question
-- (wrong key, unclear wording…). The question then stops counting:
-- 3/5 with one reported wrong question becomes 3/4 (75%), and the topic's
-- last_quiz_score follows if this is the topic's latest quiz.
-- At most 2 reports per quiz, so a student can't report every wrong
-- answer to get 100%. Reasons are kept for checking quiz quality.
--
-- The website calls it directly:
--   supabase.rpc("report_question", { p_question: id, p_reason: "Two answers are correct" })

begin;

-- How many questions count towards the score (5 minus reported ones)
alter table public.quiz_attempts
  add column total int not null default 5 check (total between 1 and 5);

alter table public.quiz_attempts drop constraint if exists quiz_attempts_score_check;
alter table public.quiz_attempts
  add constraint quiz_attempts_score_check check (score between 0 and total);

alter table public.questions
  add column report_reason text check (char_length(report_reason) <= 500),
  add column reported_at   timestamptz;

create or replace function public.report_question(p_question uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student   uuid := auth.uid();
  v_attempt   uuid;
  v_topic     uuid;
  v_submitted timestamptz;
  v_status    text;
  v_reported  int;
  v_score     int;
  v_total     int;
  v_percent   int;
begin
  if v_student is null then
    raise exception 'Not logged in' using errcode = 'SM401';
  end if;

  select q.attempt_id, q.status into v_attempt, v_status
  from public.questions q
  join public.quiz_attempts a on a.id = q.attempt_id
  where q.id = p_question and a.student_id = v_student;

  if not found then
    raise exception 'Question not found' using errcode = 'SM404';
  end if;

  -- lock the attempt so two reports at once can't both pass the limit
  select a.topic_id, a.submitted_at into v_topic, v_submitted
  from public.quiz_attempts a where a.id = v_attempt for update;

  if v_submitted is null then
    raise exception 'Submit the quiz before reporting a question' using errcode = 'SM400';
  end if;
  if v_status = 'reported' then
    raise exception 'This question is already reported' using errcode = 'SM409';
  end if;

  select count(*) into v_reported
  from public.questions where attempt_id = v_attempt and status = 'reported';
  if v_reported >= 2 then
    raise exception 'You can report at most 2 questions per quiz' using errcode = 'SM400';
  end if;

  update public.questions
     set status        = 'reported',
         report_reason = left(nullif(trim(p_reason), ''), 500),
         reported_at   = now()
   where id = p_question;

  select count(*) filter (where is_correct), count(*)
    into v_score, v_total
  from public.questions
  where attempt_id = v_attempt and status = 'ok';

  v_percent := round(v_score * 100.0 / v_total);

  update public.quiz_attempts set score = v_score, total = v_total where id = v_attempt;

  -- only the topic's most recent quiz decides last_quiz_score
  if not exists (
    select 1 from public.quiz_attempts a
    where a.topic_id = v_topic and a.submitted_at > v_submitted
  ) then
    update public.topics set last_quiz_score = v_percent where id = v_topic;
  end if;

  return jsonb_build_object(
    'attempt_id', v_attempt,
    'score',      v_score,
    'total',      v_total,
    'percent',    v_percent,
    'reports_left', 1 - v_reported
  );
end;
$$;

revoke execute on function public.report_question(uuid, text) from public, anon;
grant  execute on function public.report_question(uuid, text) to authenticated;

commit;
