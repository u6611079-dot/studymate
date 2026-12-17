# Backend notes (Supabase)

Owner: Phongphak Doungyai (Backend + Data). Last updated 17 Dec 2026.

## Data
- PostgreSQL via Supabase. 10 tables: profiles, subjects, exams, topics, topic_notes, weekly_availability, study_sessions, quiz_attempts, questions, planner_runs.
- Topics belong to a subject and, optionally, to one exam of that subject (`topics.exam_id`). The database refuses an exam from another subject. When `exam_id` is empty, the planner uses the subject's next exam. Deleting an exam keeps its topics and just clears the link.
- Free study time is per weekday in `weekly_availability` (one row per student per day, `weekday` 1 = Monday … 7 = Sunday, `free_minutes`). Every new student gets 7 rows of 90 minutes; the app only needs to update them. `profiles.timezone` (default Asia/Bangkok) tells the planner which day it is.
- Row-level security on every table: each student sees only their own rows. A profile row is created automatically on sign-up.
- Answer keys live in `private.question_keys`, which the app cannot reach. `questions.correct_option` and `explanation` stay empty until the student has answered.
- `report_question` (the app calls it with `supabase.rpc`): after submitting, a student can report 2 bad questions per 5 in the quiz (5 → 2, 10 → 4, 15 → 6). Reported questions stop counting (`quiz_attempts.total` drops below `question_count`), and the topic's `last_quiz_score` is recalculated if it's the latest quiz. Reasons are kept in `questions.report_reason`.
- Quizzes have 5–15 questions (`generate-quiz` takes an optional `count`, default 5; `quiz_attempts.question_count` stores it). About 15 s for 5 questions, up to about 45 s for 15.
- `create_quiz` and `submit_quiz` are database functions that only the Edge Functions (service role) may run, so a student can never write a score or read a key.

## Keys
- App: Project URL and publishable key (`sb_publishable_…`).
- Server only: secret key (`sb_secret_…`), `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`.

## AI provider (Edge Functions → Secrets)
- Gemini (backup, free tier): `GEMINI_API_KEY`. Tries gemini-3.8-flash → 3.6-flash → 3.5-flash-lite, retrying once when a model is busy and moving on after 30 seconds. The free tier is often overloaded (503) or slow.
- Claude (current since 30 Nov 2026): `ANTHROPIC_API_KEY` and `AI_PROVIDER=claude`. Remove `AI_PROVIDER` or set it to `gemini` to switch back. Default model claude-haiku-5-5, about $0.002 per quiz. No redeploy needed.
- Optional: `GEMINI_MODEL` (one name or a comma-separated list), `GEMINI_THINKING` (default `low`), `CLAUDE_MODEL`.

## Quiz checks (as on the design slides)
1. Rule check: 4 different options, exactly one correct letter, no "all/none of the above", no duplicates.
2. AI self-check: a second AI call answers without the key and must agree.
3. Failed questions are regenerated, at most 2 retries, within a 90-second budget (the Supabase free plan stops functions at 150 s).

## History
- The live database was created with an earlier schema that used a `quiz_questions` view; `supabase/fix_quiz_questions_view.sql` moved it to the current design. A new project only needs the files in `migrations/`.

## No repeated questions
- `generate-quiz` loads the question texts of the topic's last 3 quizzes (up to 45, with the student's login) and:
  1. lists them in the writing prompt: "don't ask these again, not even reworded or with different numbers",
  2. rejects near-copies by word overlap (Jaccard of meaningful words > 0.55; reworded copies score ~0.65–0.8, different questions < 0.45),
  3. asks the self-check to also return `repeats` (same point with the same or an equivalent example) and replaces flagged ones.
- With no earlier quizzes nothing changes. Stats log `repeats=`.

## Quizzes from notes
- `topic_notes` (migration 7): notes per topic, pasted text or text read from a text-based PDF **in the app** (pdf.js, `app/src/lib/pdfText.js`); only text is stored, no files. RLS: own topics only; only the title can be edited; 20–30,000 characters per note; max 10 notes per topic (trigger).
- `generate-quiz` reads the topic's notes with the student's login (newest first, up to 30,000 characters). If there are notes, both the writing and the self-check prompts include them inside `<notes>` tags, marked as study material, never instructions. No notes, or the table can't be read → quiz from the topic name as before. Response has `from_notes`.
- Not supported (out of scope): scanned PDFs, photos, OCR.

## Planner
- Edge Function `build-plan` (rules: [planner.md](planner.md), by Arkar). Builds the whole plan from scratch on every call, so it is also the replanner.
- Reads with the student's login (RLS), plans in TypeScript, saves with `apply_plan` (service role only): ended planned sessions → missed, future planned replaced, done/missed kept, priorities stored, run logged in `planner_runs`. One run at a time per student (advisory lock), so no duplicates.
- `profiles.study_start_time` (default 18:00) sets when sessions start.
- The app can only read sessions and change their `status`; it can't create, move or delete them.
- `planner_runs.plan_ms` is the evidence for the "plan in under 3 s" goal (local tests: ~20–150 ms).
- Slots that already have a done/missed session are never booked again, each done slot counts once, and the database allows only one session per student per start time (migration 8, which also cleaned old duplicates). `apply_plan` skips a taken slot instead of failing.

## Still to do
- Logs for the quiz goal: quiz pass rate of 95% or more (store generation stats per quiz).
- Optionally trigger `build-plan` from `submit-quiz` on the server, so replanning after a quiz never depends on the app.
