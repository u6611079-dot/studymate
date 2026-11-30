-- Fix for Security Advisor: "View public.quiz_questions is defined with SECURITY DEFINER"
-- Run ONCE in the SQL Editor on a database where schema.sql has already been run.
--
-- What it does: moves the answer key into a private table that the app cannot
-- reach, gives the questions table normal row-level security, and drops the view.
-- The app now reads public.questions directly. correct_option and explanation
-- stay empty there until the student has answered (the quiz Edge Function fills them in).

begin;

drop view if exists public.quiz_questions;

-- Private schema: not exposed through the Supabase API
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.question_keys (
  question_id     uuid primary key references public.questions (id) on delete cascade,
  correct_option  text not null check (correct_option in ('A', 'B', 'C', 'D')),
  explanation     text
);
revoke all on private.question_keys from public, anon, authenticated;

-- Move any existing keys, then hide them on unanswered questions
insert into private.question_keys (question_id, correct_option, explanation)
select id, correct_option, explanation from public.questions;

alter table public.questions alter column correct_option drop not null;
update public.questions set correct_option = null, explanation = null where chosen_option is null;

-- Students may read their own questions; only the Edge Function (service role) writes them
create policy "own questions: read" on public.questions for select
  using (exists (select 1 from public.quiz_attempts a where a.id = attempt_id and a.student_id = auth.uid()));

commit;
