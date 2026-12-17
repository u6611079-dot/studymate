-- StudyMate migration 7: notes for a topic (pasted text or text from a PDF)
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Then redeploy generate-quiz (it now makes questions from the notes when a topic has some).
--
-- The app reads the text out of a text-based PDF on the phone (pdf.js) and saves only the text,
-- so no file storage is needed. Scanned PDFs / photos are not supported (no text inside).
--
-- Limits: up to 30,000 characters per note (about 10–15 pages), 10 notes per topic.
-- Quizzes use the newest notes up to 30,000 characters in total.

begin;

create table public.topic_notes (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  topic_id    uuid not null references public.topics (id) on delete cascade,
  title       text not null default 'Notes' check (char_length(title) between 1 and 200),
  source      text not null default 'paste' check (source in ('paste', 'pdf')),
  content     text not null check (char_length(btrim(content)) between 20 and 30000),
  created_at  timestamptz not null default now()
);
create index on public.topic_notes (topic_id, created_at desc);
create index on public.topic_notes (student_id);

alter table public.topic_notes enable row level security;

create policy "own notes: read" on public.topic_notes for select
  using (student_id = auth.uid());

-- a note can only be added to one of the student's own topics
create policy "own notes: add" on public.topic_notes for insert
  with check (
    student_id = auth.uid()
    and exists (
      select 1 from public.topics t
      join public.subjects s on s.id = t.subject_id
      where t.id = topic_id and s.student_id = auth.uid()
    )
  );

create policy "own notes: rename" on public.topic_notes for update
  using (student_id = auth.uid()) with check (student_id = auth.uid());

create policy "own notes: delete" on public.topic_notes for delete
  using (student_id = auth.uid());

-- only the title can be edited (to change the text, delete the note and add it again)
revoke update on public.topic_notes from anon, authenticated;
grant update (title) on public.topic_notes to authenticated;

-- at most 10 notes per topic
create or replace function private.limit_topic_notes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.topic_notes where topic_id = new.topic_id) >= 10 then
    raise exception 'A topic can have at most 10 notes. Delete one first.' using errcode = 'SM400';
  end if;
  return new;
end;
$$;

create trigger topic_notes_limit
  before insert on public.topic_notes
  for each row execute function private.limit_topic_notes();

commit;
