-- StudyMate quiz functions
-- Run ONCE in the SQL Editor (after schema.sql and fix_quiz_questions_view.sql).
--
-- Two database functions that the quiz Edge Functions call with the
-- service-role key. Students cannot call them directly: execute is granted
-- to service_role only, so a student can never write a score or read a key.

-- ---------------------------------------------------------------
-- create_quiz: save one checked quiz (attempt + 5 questions + keys) in one go
--   p_questions: [{"question": "...", "options": ["..","..","..",".."],
--                  "correct": "C", "explanation": "..."}, ...]
--   returns the new quiz_attempts.id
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

  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) <> 5 then
    raise exception 'A quiz needs exactly 5 questions' using errcode = 'SM400';
  end if;

  insert into public.quiz_attempts (student_id, topic_id)
  values (p_student, p_topic)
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
-- submit_quiz: score a quiz once, reveal the answers, update the topic
--   p_answers: {"<question id>": "B", ...} for all 5 questions
--   returns {"attempt_id", "topic_id", "score", "total", "percent", "questions": [...]}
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

  update public.quiz_attempts set score = v_score, submitted_at = now() where id = p_attempt;
  update public.topics        set last_quiz_score = v_percent         where id = v_topic;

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

-- Only the Edge Functions (service role) may run these
revoke execute on function public.create_quiz(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.submit_quiz(uuid, uuid, jsonb) from public, anon, authenticated;
grant  execute on function public.create_quiz(uuid, uuid, jsonb) to service_role;
grant  execute on function public.submit_quiz(uuid, uuid, jsonb) to service_role;
