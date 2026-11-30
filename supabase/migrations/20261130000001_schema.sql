-- StudyMate database schema (Supabase / Postgres)
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Seven tables, row-level security on all of them, and a trigger that
-- creates a profile row whenever a student signs up.

-- ---------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------

-- STUDENT: one row per auth user (email and password live in auth.users)
create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  name                text not null default '',
  daily_free_minutes  int  not null default 90 check (daily_free_minutes between 0 and 1440),
  created_at          timestamptz not null default now()
);

create table public.subjects (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name        text not null,
  created_at  timestamptz not null default now()
);

create table public.exams (
  id          uuid primary key default gen_random_uuid(),
  subject_id  uuid not null references public.subjects (id) on delete cascade,
  title       text not null,
  exam_date   date not null,
  created_at  timestamptz not null default now()
);

create table public.topics (
  id               uuid primary key default gen_random_uuid(),
  subject_id       uuid not null references public.subjects (id) on delete cascade,
  name             text not null,
  difficulty       int  not null default 2 check (difficulty between 1 and 3),
  estimated_hours  numeric(4,2) not null default 1 check (estimated_hours > 0),
  last_quiz_score  int  check (last_quiz_score between 0 and 100),   -- percent; null = no quiz yet
  priority_score   numeric(5,2),                                      -- written by the planner
  created_at       timestamptz not null default now()
);

create table public.study_sessions (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  topic_id      uuid not null references public.topics (id) on delete cascade,
  start_time    timestamptz not null,
  duration_min  int  not null default 45 check (duration_min > 0),
  status        text not null default 'planned' check (status in ('planned', 'done', 'missed')),
  created_at    timestamptz not null default now()
);

create table public.quiz_attempts (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles (id) on delete cascade,
  topic_id    uuid not null references public.topics (id) on delete cascade,
  score       int check (score between 0 and 5),   -- null until submitted
  taken_at    timestamptz not null default now(),
  submitted_at timestamptz
);

create table public.questions (
  id              uuid primary key default gen_random_uuid(),
  attempt_id      uuid not null references public.quiz_attempts (id) on delete cascade,
  position        int  not null check (position between 1 and 5),
  question_text   text not null,
  options         jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_option  text check (correct_option in ('A', 'B', 'C', 'D')),  -- empty until answered
  explanation     text,                                                  -- empty until answered
  chosen_option   text check (chosen_option in ('A', 'B', 'C', 'D')),
  is_correct      boolean,
  status          text not null default 'ok' check (status in ('ok', 'reported')),
  unique (attempt_id, position)
);

-- Indexes for the foreign keys the app filters on
create index on public.subjects (student_id);
create index on public.exams (subject_id);
create index on public.topics (subject_id);
create index on public.study_sessions (student_id, start_time);
create index on public.study_sessions (topic_id);
create index on public.quiz_attempts (student_id);
create index on public.quiz_attempts (topic_id);
create index on public.questions (attempt_id);

-- ---------------------------------------------------------------
-- 2. Create a profile automatically on sign-up
-- ---------------------------------------------------------------
create function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', ''));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------
-- 3. Row-level security: each student sees only their own data
-- ---------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.subjects       enable row level security;
alter table public.exams          enable row level security;
alter table public.topics         enable row level security;
alter table public.study_sessions enable row level security;
alter table public.quiz_attempts  enable row level security;
alter table public.questions      enable row level security;

create policy "own profile: read"   on public.profiles for select using (id = auth.uid());
create policy "own profile: update" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy "own subjects" on public.subjects for all
  using (student_id = auth.uid()) with check (student_id = auth.uid());

create policy "own exams" on public.exams for all
  using (exists (select 1 from public.subjects s where s.id = subject_id and s.student_id = auth.uid()))
  with check (exists (select 1 from public.subjects s where s.id = subject_id and s.student_id = auth.uid()));

create policy "own topics" on public.topics for all
  using (exists (select 1 from public.subjects s where s.id = subject_id and s.student_id = auth.uid()))
  with check (exists (select 1 from public.subjects s where s.id = subject_id and s.student_id = auth.uid()));

-- Sessions: the app can read them and mark them done or missed.
create policy "own sessions" on public.study_sessions for all
  using (student_id = auth.uid()) with check (student_id = auth.uid());

-- Quiz attempts: the app may only read. The quiz Edge Function creates and
-- scores attempts with the service-role key, which bypasses RLS.
create policy "own attempts: read" on public.quiz_attempts for select using (student_id = auth.uid());

-- Questions: students may read their own. Only the quiz Edge Function
-- (service role) writes them, and it copies the answer into correct_option
-- and explanation only after the student has answered.
create policy "own questions: read" on public.questions for select
  using (exists (select 1 from public.quiz_attempts a where a.id = attempt_id and a.student_id = auth.uid()));

-- ---------------------------------------------------------------
-- 4. Answer keys live in a private schema the app cannot reach
--    (Supabase only exposes the public schema through its API)
-- ---------------------------------------------------------------
create schema private;
revoke all on schema private from public, anon, authenticated;

create table private.question_keys (
  question_id     uuid primary key references public.questions (id) on delete cascade,
  correct_option  text not null check (correct_option in ('A', 'B', 'C', 'D')),
  explanation     text
);
revoke all on private.question_keys from public, anon, authenticated;
