-- StudyMate migration 3: topics belong to an exam, free time per weekday
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Safe on the live database: existing data is carried over (see the backfills).
--
-- 1. topics.exam_id   – a subject can now have a midterm and a final, each
--                       with its own topics. Null = "not tied to one exam";
--                       the planner then uses the subject's next exam.
-- 2. weekly_availability – free study minutes for each weekday
--                       (1 = Monday … 7 = Sunday), replacing the single
--                       profiles.daily_free_minutes.
-- 3. profiles.timezone – so the planner knows which day "today" is.

begin;

-- ---------------------------------------------------------------
-- 1. Topics linked to an exam
-- ---------------------------------------------------------------
-- The composite key makes sure a topic can only point at an exam of
-- the SAME subject (no "Physics topic" inside the "Microeconomics midterm").
alter table public.exams
  add constraint exams_id_subject_key unique (id, subject_id);

alter table public.topics add column exam_id uuid;

alter table public.topics
  add constraint topics_exam_same_subject
  foreign key (exam_id, subject_id)
  references public.exams (id, subject_id)
  on delete set null (exam_id);          -- deleting an exam keeps its topics

create index on public.topics (exam_id);

-- Backfill: where a subject has exactly one exam, its topics belong to it.
update public.topics t
set exam_id = e.id
from public.exams e
where e.subject_id = t.subject_id
  and t.exam_id is null
  and (select count(*) from public.exams e2 where e2.subject_id = t.subject_id) = 1;

-- ---------------------------------------------------------------
-- 2. Free study time per weekday
-- ---------------------------------------------------------------
create table public.weekly_availability (
  student_id    uuid     not null default auth.uid() references public.profiles (id) on delete cascade,
  weekday       smallint not null check (weekday between 1 and 7),   -- 1 = Mon … 7 = Sun (ISO)
  free_minutes  int      not null default 90 check (free_minutes between 0 and 1440),
  primary key (student_id, weekday)
);

alter table public.weekly_availability enable row level security;

create policy "own availability" on public.weekly_availability for all
  using (student_id = auth.uid()) with check (student_id = auth.uid());

-- Backfill: every existing student gets 7 days at their old daily value.
insert into public.weekly_availability (student_id, weekday, free_minutes)
select p.id, d, p.daily_free_minutes
from public.profiles p
cross join generate_series(1, 7) as d
on conflict do nothing;

alter table public.profiles drop column daily_free_minutes;

-- ---------------------------------------------------------------
-- 3. Student time zone
-- ---------------------------------------------------------------
alter table public.profiles
  add column timezone text not null default 'Asia/Bangkok';

-- ---------------------------------------------------------------
-- 4. New sign-ups get a profile AND 7 days of 90 free minutes
-- ---------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', ''));

  insert into public.weekly_availability (student_id, weekday, free_minutes)
  select new.id, d, 90 from generate_series(1, 7) as d;

  return new;
end;
$$;

commit;

-- Check: should list every student with 7 days, and topics with their exam
-- select student_id, count(*) from public.weekly_availability group by 1;
-- select t.name, e.title from public.topics t left join public.exams e on e.id = t.exam_id;
