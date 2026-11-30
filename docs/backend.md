# Backend notes (Supabase)

Owner: Phongphak Doungyai (Backend + Data). Last updated 30 Nov 2026.

## Data
- PostgreSQL via Supabase. 8 tables: profiles, subjects, exams, topics, weekly_availability, study_sessions, quiz_attempts, questions.
- Topics belong to a subject and, optionally, to one exam of that subject (`topics.exam_id`). The database refuses an exam from another subject. When `exam_id` is empty, the planner uses the subject's next exam. Deleting an exam keeps its topics and just clears the link.
- Free study time is per weekday in `weekly_availability` (one row per student per day, `weekday` 1 = Monday … 7 = Sunday, `free_minutes`). Every new student gets 7 rows of 90 minutes; the website only needs to update them. `profiles.timezone` (default Asia/Bangkok) tells the planner which day it is.
- Row-level security on every table: each student sees only their own rows. A profile row is created automatically on sign-up.
- Answer keys live in `private.question_keys`, which the website cannot reach. `questions.correct_option` and `explanation` stay empty until the student has answered.
- `create_quiz` and `submit_quiz` are database functions that only the Edge Functions (service role) may run, so a student can never write a score or read a key.

## Keys
- Website: Project URL and publishable key (`sb_publishable_…`).
- Server only: secret key (`sb_secret_…`), `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`.

## AI provider (Edge Functions → Secrets)
- Gemini (backup, free tier): `GEMINI_API_KEY`. Tries gemini-3.8-flash → 3.6-flash → 3.5-flash-lite, retrying once when a model is busy and moving on after 20 seconds. The free tier is often overloaded (503) or slow.
- Claude (current since 30 Nov 2026): `ANTHROPIC_API_KEY` and `AI_PROVIDER=claude`. Remove `AI_PROVIDER` or set it to `gemini` to switch back. Default model claude-haiku-5-5, about $0.002 per quiz. No redeploy needed.
- Optional: `GEMINI_MODEL` (one name or a comma-separated list), `GEMINI_THINKING` (default `low`), `CLAUDE_MODEL`.

## Quiz checks (as on the design slides)
1. Rule check: 5 questions, 4 different options, exactly one correct letter, no "all/none of the above", no duplicates.
2. AI self-check: a second AI call answers without the key and must agree.
3. Failed questions are regenerated, at most 2 retries, within a 90-second budget (the Supabase free plan stops functions at 150 s).

## History
- The live database was created with an earlier schema that used a `quiz_questions` view; `supabase/fix_quiz_questions_view.sql` moved it to the current design. A new project only needs the files in `migrations/`.

## Still to do
- Planner function (with Arkar): priority scores, 45-minute sessions, at-risk warning; run after every quiz and missed session.
- Mark missed sessions and move them.
- "Report question": remove a reported question from the score.
- Score history for the progress view.
- Logs for the success goals: plan time under 3 s, quiz pass rate of 95% or more.
