-- StudyMate migration 5: quizzes of 5–15 questions
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Then redeploy the generate-quiz Edge Function (it now accepts "count").
--
-- - questions.position and quiz_attempts.total allow up to 15
-- - quiz_attempts.question_count: how many questions the quiz was made with
-- - create_quiz accepts 5–15 questions
-- - submit_quiz stores the real total (was always 5)
-- - report_question: 2 reports per 5 questions (5 → 2, 10 → 4, 15 → 6)
-- Old quizzes are unchanged: they all had 5 questions.

begin;

-- ---------------------------------------------------------------
-- 1. Limits
-- ---------------------------------------------------------------
-- Drop the old "max 5" checks whatever they are called (the live database was
-- built from an earlier schema, so names may differ), then add the new ones.
do $$
declare c record;
begin
  for c in
    select conrelid::regclass as tbl, conname
    from pg_constraint
    where contype = 'c'
      and ((conrelid = 'public.questions'::regclass     and pg_get_constraintdef(oid) ~ '\mposition\M')
        or (conrelid = 'public.quiz_attempts'::regclass and pg_get_constraintdef(oid) ~ '\mtotal\M'
                                                        and pg_get_constraintdef(oid) !~ '\mscore\M'))
  loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;
end $$;

alter table public.questions
  add constraint questions_position_check check (position between 1 and 15);
alter table public.quiz_attempts
  add constraint quiz_attempts_total_check check (total between 1 and 15);

alter table public.quiz_attempts
  add column question_count int not null default 5 check (question_count between 5 and 15);

-- ---------------------------------------------------------------
-- 2. create_quiz: 5–15 questions
-- ---------------------------------------------------------------
create or replace function public.create_quiz(p_student uuid, p_topic uuid, p_questions jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt  uuid;
  v_question uuid;
  v_count    int;
  q          jsonb;
  i          int;
begin
  if not exists (
    select 1 from public.topics t
    join public.subjects s on s.id = t.subject_id
    where t.id = p_topic and s.student_id = p_student
  ) then
    raise exception 'Topic not found for this student' using errcode = 'SM404';
  end if;

  if jsonb_typeof(p_questions) <> 'array' then
    raise exception 'A quiz needs 5 to 15 questions' using errcode = 'SM400';
  end if;
  v_count := jsonb_array_length(p_questions);
  if v_count not between 5 and 15 then
    raise exception 'A quiz needs 5 to 15 questions' using errcode = 'SM400';
  end if;

  insert into public.quiz_attempts (student_id, topic_id, question_count, total)
  values (p_student, p_topic, v_count, v_count)
  returning id into v_attempt;

  for q, i in select value, ordinality from jsonb_array_elements(p_questions) with ordinality loop
    insert into public.questions (attempt_id, position, question_text, options)
    values (v_attempt, i, q ->> 'question', q -> 'options')
    returning id into v_question;

    insert into private.question_keys (question_id, correct_option, explanation)
    values (v_question, upper(q ->> 'correct'), q ->> 'explanation');
  end loop;

  return v_attempt;
end;
$$;

-- ---------------------------------------------------------------
-- 3. submit_quiz: same as before, but stores the real total
-- ---------------------------------------------------------------
create or replace function public.submit_quiz(p_student uuid, p_attempt uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topic     uuid;
  v_submitted timestamptz;
  v_total     int;
  v_answered  int;
  v_score     int;
  v_percent   int;
begin
  select a.topic_id, a.submitted_at into v_topic, v_submitted
  from public.quiz_attempts a
  where a.id = p_attempt and a.student_id = p_student
  for update;

  if not found then
    raise exception 'Quiz not found for this student' using errcode = 'SM404';
  end if;
  if v_submitted is not null then
    raise exception 'This quiz has already been submitted' using errcode = 'SM409';
  end if;
  if jsonb_typeof(p_answers) <> 'object' then
    raise exception 'answers must be an object of question id to letter' using errcode = 'SM400';
  end if;

  select count(*),
         count(*) filter (where upper(p_answers ->> q.id::text) in ('A', 'B', 'C', 'D'))
    into v_total, v_answered
  from public.questions q
  where q.attempt_id = p_attempt;

  if v_answered <> v_total then
    raise exception 'Answer all % questions with A, B, C or D', v_total using errcode = 'SM400';
  end if;

  update public.questions q
     set chosen_option  = upper(p_answers ->> q.id::text),
         is_correct     = upper(p_answers ->> q.id::text) = k.correct_option,
         correct_option = k.correct_option,
         explanation    = k.explanation
    from private.question_keys k
   where k.question_id = q.id
     and q.attempt_id = p_attempt;

  select count(*) filter (where q.is_correct) into v_score
  from public.questions q
  where q.attempt_id = p_attempt;

  v_percent := round(v_score * 100.0 / v_total);

  update public.quiz_attempts
     set score = v_score, total = v_total, submitted_at = now()
   where id = p_attempt;
  update public.topics set last_quiz_score = v_percent where id = v_topic;

  return jsonb_build_object(
    'attempt_id', p_attempt,
    'topic_id',   v_topic,
    'score',      v_score,
    'total',      v_total,
    'percent',    v_percent,
    'questions', (
      select jsonb_agg(jsonb_build_object(
               'id', q.id, 'position', q.position, 'chosen', q.chosen_option,
               'correct', q.correct_option, 'is_correct', q.is_correct,
               'explanation', q.explanation) order by q.position)
      from public.questions q where q.attempt_id = p_attempt)
  );
end;
$$;

-- ---------------------------------------------------------------
-- 4. report_question: 2 reports per 5 questions
-- ---------------------------------------------------------------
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
  v_count     int;
  v_limit     int;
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
  select a.topic_id, a.submitted_at, a.question_count into v_topic, v_submitted, v_count
  from public.quiz_attempts a where a.id = v_attempt for update;

  if v_submitted is null then
    raise exception 'Submit the quiz before reporting a question' using errcode = 'SM400';
  end if;
  if v_status = 'reported' then
    raise exception 'This question is already reported' using errcode = 'SM409';
  end if;

  v_limit := 2 * (v_count / 5);   -- 5 → 2, 10 → 4, 15 → 6 (integer division)
  select count(*) into v_reported
  from public.questions where attempt_id = v_attempt and status = 'reported';
  if v_reported >= v_limit then
    raise exception 'You can report at most % questions in this quiz', v_limit using errcode = 'SM400';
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
    'attempt_id',   v_attempt,
    'score',        v_score,
    'total',        v_total,
    'percent',      v_percent,
    'reports_left', v_limit - v_reported - 1
  );
end;
$$;

-- create or replace keeps grants, but restate them so this file is self-contained
revoke execute on function public.create_quiz(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.submit_quiz(uuid, uuid, jsonb) from public, anon, authenticated;
grant  execute on function public.create_quiz(uuid, uuid, jsonb) to service_role;
grant  execute on function public.submit_quiz(uuid, uuid, jsonb) to service_role;
revoke execute on function public.report_question(uuid, text) from public, anon;
grant  execute on function public.report_question(uuid, text) to authenticated;

commit;
