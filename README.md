# StudyMate

A study planner website that uses short quizzes to find a student's weak topics and moves study time to them before the exam.

Senior Project I · SP 2/2026 · Team StudyMate

| Member | Area |
|---|---|
| Nay Min Khant | Frontend + UX (Figma, website) |
| Phongphak Doungyai | Backend + Data (Supabase, AI endpoint) |
| Arkar Ye Htun | Logic + QA (planner rules, tests) |

## How it works

1. A student adds exams, topics (with difficulty) and free study time.
2. The planner builds 45-minute study sessions before each exam.
3. A 5-question AI quiz checks each topic. Questions pass a rule check and an AI self-check first.
4. Quiz scores change topic priorities, so weak topics get more time. If time runs short, the student gets an at-risk warning.

## Repository layout

```
supabase/
  migrations/        database schema, row-level security, quiz functions (run in order)
  functions/
    generate-quiz/   Edge Function: makes and checks a quiz, never returns the answer key
    submit-quiz/     Edge Function: scores a quiz once, reveals answers, updates the topic score
  tests/             Deno tests for both functions (no real AI or database needed)
  seed_demo.sql      demo student data (Microeconomics example from the slides)
  config.toml        Supabase CLI settings
scripts/
  test-quiz.mjs      end-to-end test against the real project
docs/
  backend.md         backend notes: tables, keys, AI provider, what is still to do
  frontend-guide.md  for the website: every screen's queries and the quiz calls, with code
web/                 (to come) the website
```

## Backend setup (Supabase)

1. **Database:** in the Supabase SQL Editor, run the files in `supabase/migrations/` in name order.
2. **Demo data:** create a user in Authentication → Users, put its ID in `supabase/seed_demo.sql`, then run it.
3. **AI key:** in Edge Functions → Secrets, add `GEMINI_API_KEY`, or `ANTHROPIC_API_KEY` together with `AI_PROVIDER=claude`.
4. **Edge Functions:** deploy `generate-quiz` and `submit-quiz`, either by pasting each `index.ts` into the dashboard editor, or with the CLI:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase functions deploy generate-quiz
   npx supabase functions deploy submit-quiz
   ```

## Website setup

Start with **[docs/frontend-guide.md](docs/frontend-guide.md)**.

The website uses only the **Project URL** and the **publishable key** (`sb_publishable_…`) from Project Settings → API Keys.
Never put the secret key (`sb_secret_…`) or any AI key in website code: anything in a website can be read by visitors.

Call the quiz functions with the logged-in user's session, for example with supabase-js:

```js
const { data, error } = await supabase.functions.invoke("generate-quiz", { body: { topic_id } });
// data.questions: [{ id, position, question_text, options: [4 strings] }]

const { data: result } = await supabase.functions.invoke("submit-quiz", {
  body: { attempt_id: data.attempt_id, answers: { [questionId]: "A" /* ... all 5 */ } },
});
// result: { score, total, percent, questions: [{ id, chosen, correct, is_correct, explanation }] }
```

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
