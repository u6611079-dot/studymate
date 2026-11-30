-- StudyMate demo data for the test account (magicmonday@gmail.com)
-- Needs migrations 1–3.
-- Run in the SQL Editor. Safe to run again: it clears this account's
-- subjects first, then rebuilds the same demo. The exam is always 4 days
-- from today, so the numbers match the slides (urgency 25).

do $$
declare
  uid    uuid := '7f166b75-d11d-4fac-b30f-8f67fbf7f84c';
  subj   uuid;
  exam   uuid;
  t_elas uuid;
  t_mkt  uuid;
  t_sd   uuid;
begin
  update public.profiles set name = 'Phong', timezone = 'Asia/Bangkok' where id = uid;
  if not found then
    raise exception 'No profile for %. Create the user in Authentication first.', uid;
  end if;

  -- Free time: 90 min Mon–Fri, 180 min Sat–Sun
  insert into public.weekly_availability (student_id, weekday, free_minutes)
  select uid, d, case when d >= 6 then 180 else 90 end from generate_series(1, 7) as d
  on conflict (student_id, weekday) do update set free_minutes = excluded.free_minutes;

  delete from public.subjects where student_id = uid;   -- cascades to topics, exams, sessions, quizzes

  insert into public.subjects (student_id, name) values (uid, 'Microeconomics') returning id into subj;

  insert into public.exams (subject_id, title, exam_date)
  values (subj, 'Microeconomics midterm', current_date + 4) returning id into exam;

  -- priority = urgency (25 for 4 days) + difficulty (10/20/30) + weakness ((100 - quiz %) * 0.3, or 15 with no quiz)
  insert into public.topics (subject_id, exam_id, name, difficulty, estimated_hours, last_quiz_score, priority_score)
  values (subj, exam, 'Elasticity', 3, 2.00, 40, 73) returning id into t_elas;
  insert into public.topics (subject_id, exam_id, name, difficulty, estimated_hours, last_quiz_score, priority_score)
  values (subj, exam, 'Market structures', 2, 2.25, null, 60) returning id into t_mkt;
  insert into public.topics (subject_id, exam_id, name, difficulty, estimated_hours, last_quiz_score, priority_score)
  values (subj, exam, 'Supply & demand', 1, 1.50, 80, 41) returning id into t_sd;

  -- A few sessions so the Today and Plan screens have something to show (Bangkok time)
  insert into public.study_sessions (student_id, topic_id, start_time, duration_min, status) values
    (uid, t_mkt,  (current_date + time '10:00') at time zone 'Asia/Bangkok', 45, 'done'),
    (uid, t_elas, (current_date + time '16:00') at time zone 'Asia/Bangkok', 45, 'planned'),
    (uid, t_sd,   (current_date + time '19:30') at time zone 'Asia/Bangkok', 45, 'planned'),
    (uid, t_elas, (current_date + 1 + time '16:00') at time zone 'Asia/Bangkok', 45, 'planned'),
    (uid, t_mkt,  (current_date + 1 + time '19:30') at time zone 'Asia/Bangkok', 45, 'planned'),
    (uid, t_elas, (current_date + 2 + time '16:00') at time zone 'Asia/Bangkok', 45, 'planned'),
    (uid, t_mkt,  (current_date + 3 + time '16:00') at time zone 'Asia/Bangkok', 45, 'planned');
end $$;

-- Check the result
select t.name, e.title as exam, t.difficulty, t.last_quiz_score, t.priority_score,
       count(s.id) filter (where s.status = 'planned') as sessions_planned
from public.topics t
join public.subjects sb on sb.id = t.subject_id
left join public.exams e on e.id = t.exam_id
left join public.study_sessions s on s.topic_id = t.id
where sb.student_id = '7f166b75-d11d-4fac-b30f-8f67fbf7f84c'
group by t.id, e.title
order by t.priority_score desc;
