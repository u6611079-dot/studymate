-- StudyMate demo data for ANY account, found by email (e.g. a teammate's tester account)
-- 1. Create the user first: Authentication → Users → Add user (tick "Auto Confirm User").
-- 2. Change the email on the line below, then run this in the SQL Editor.
-- Needs migrations 1–3.
-- Run in the SQL Editor. Safe to run again: it clears this account's
-- subjects first, then rebuilds the same demo. The exam is always 4 days
-- from today, so the numbers match the slides (urgency 25).

do $$
declare
  v_email text := 'CHANGE-ME@example.com';   -- ← the tester's email
  uid    uuid;
  subj   uuid;
  exam   uuid;
  t_elas uuid;
  t_mkt  uuid;
  t_sd   uuid;
begin
  select id into uid from auth.users where lower(email) = lower(v_email);
  if uid is null then
    raise exception 'No user with email %. Create it in Authentication → Users first.', v_email;
  end if;

  update public.profiles set name = coalesce(nullif(name, ''), split_part(v_email, '@', 1)), timezone = 'Asia/Bangkok' where id = uid;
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
select t.name, e.title as exam, t.difficulty, t.last_quiz_score, t.priority_score
from public.topics t
join public.subjects sb on sb.id = t.subject_id
left join public.exams e on e.id = t.exam_id
join auth.users u on u.id = sb.student_id
where lower(u.email) = lower('CHANGE-ME@example.com')   -- ← same email again
order by t.priority_score desc;
