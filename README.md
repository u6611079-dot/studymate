# StudyMate

A study planner app (React + Vite, mobile-first) that uses short quizzes to find a student's weak topics and moves study time to them before the exam.

Senior Project I · SP 2/2026 · Team StudyMate

| Member | Area |
|---|---|
| Nay Min Khant | Frontend + UX (Figma, React app) |
| Phongphak Doungyai | Backend + Data (Supabase, AI endpoint) |
| Arkar Ye Htun | Logic + QA (planner rules, tests) |

## How it works

1. A student adds exams, topics (with difficulty) and free study time.
2. The planner builds 45-minute study sessions before each exam.
3. An AI quiz of 5–15 questions (the student chooses) checks each topic, written from the student's own notes (pasted text or a text PDF) when the topic has some. Questions pass a rule check and an AI self-check first.
4. Quiz scores change topic priorities, so weak topics get more time. If time runs short, the student gets an at-risk warning.

## Repository layout

```
app/                 the StudyMate app (React + Vite): starts with a login screen wired to Supabase
supabase/
  migrations/        database schema, row-level security, quiz and planner functions (run in order)
  functions/
    generate-quiz/   Edge Function: makes and checks a quiz, never returns the answer key
    submit-quiz/     Edge Function: scores a quiz once, reveals answers, updates the topic score
    build-plan/      Edge Function: the planner, builds/rebuilds the study plan and at-risk warnings
  tests/             Deno tests for the functions (no real AI or database needed)
  seed_demo.sql      demo student data (Microeconomics example from the slides)
  config.toml        Supabase CLI settings
scripts/
  test-quiz.mjs      end-to-end quiz test against the real project
  test-plan.mjs      end-to-end planner test against the real project
  test-notes.mjs     end-to-end test that quizzes really come from a topic's notes
docs/
  backend.md         backend notes: tables, keys, AI provider, what is still to do
  frontend-guide.md  for the app: every screen's queries and the quiz calls, with code
  planner.md         the planner rules (priority, sessions, warnings) and its tests
  notes-for-nay.md   where to start on the app, build order, branch rules
```

## Backend setup (Supabase)

1. **Database:** in the Supabase SQL Editor, run the files in `supabase/migrations/` in name order.
2. **Demo data:** create a user in Authentication → Users, put its ID in `supabase/seed_demo.sql`, then run it.
3. **AI key:** in Edge Functions → Secrets, add `GEMINI_API_KEY`, or `ANTHROPIC_API_KEY` together with `AI_PROVIDER=claude`.
4. **Edge Functions:** deploy `generate-quiz`, `submit-quiz` and `build-plan`, either by pasting each `index.ts` into the dashboard editor, or with the CLI:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase functions deploy generate-quiz
   npx supabase functions deploy submit-quiz
   npx supabase functions deploy build-plan
   ```

## App setup (React + Vite)

```bash
cd app
npm install
cp .env.example .env.local   # then fill in the Project URL and publishable key
npm run dev                  # open the address it prints
```

To try it on your phone, run `npm run dev -- --host` and open the "Network" address on a phone on the same Wi-Fi.

The app uses only the **Project URL** and the **publishable key** (`sb_publishable_…`).
Never put the secret key (`sb_secret_…`) or any AI key in app code: anything shipped to the browser can be read by users.

How each screen talks to the backend (tables, quiz calls, error handling): **[docs/frontend-guide.md](docs/frontend-guide.md)**.

## Testing

```bash
# unit tests (Deno)
cd supabase && deno test --allow-env --allow-net --allow-read tests/

# end-to-end test against the real project (Node 20.6+)
cp .env.example .env   # then fill it in
node --env-file=.env scripts/test-quiz.mjs
```

## Rules for this repository

- Never commit `.env`, passwords or keys. `.gitignore` already blocks `.env`.
- Work on a branch and open a pull request into `main`.
