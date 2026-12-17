# Notes for Nay: building the StudyMate app

From Phongphak (backend). Last updated 1 Dec 2026.

The backend is ready: login, database, quizzes and "Report question" all work and are tested.
The React + Vite app in `app/` is already connected to Supabase. Your job: turn the Figma screens into the app.

---

## Start here (first day)

1. Install **Node 22.12 or newer** from nodejs.org (LTS). Check with `node -v`.
2. Clone the repo and start the app:
   ```bash
   git clone https://github.com/u6611079-dot/studymate.git
   cd studymate/app
   npm install
   cp .env.example .env.local
   ```
3. Put the **Project URL** and **publishable key** (I'll send them) into `.env.local`, then:
   ```bash
   npm run dev
   ```
4. Open http://localhost:5173 and log in with the test account (`magicmonday@gmail.com`, ask me for the password).
   You should see **"Hi Phong"** and the Microeconomics midterm. If you do, everything is connected.
5. On your phone: `npm run dev -- --host`, then open the "Network" address on the same Wi-Fi.

All the code you need for each screen (queries, quiz calls, errors) is in **[frontend-guide.md](frontend-guide.md)**.
The section numbers below point to it.

---

## Build order

Each step only uses backend parts that already work.

| # | What | Time | Guide |
|---|---|---|---|
| 1 | **App shell**: `react-router-dom`, bottom tab bar (Today · Plan · Subjects · Progress), send logged-out users to Login, shared colours/fonts from Figma | 1–2 days | §1 |
| 2 | **Login / Sign up / Log out**, with a "Check your email" message after sign-up | 1 day | §3 |
| 3 | **Free time per weekday**: 7 rows of minutes (onboarding after sign-up, and in Settings) | ½ day | §4 |
| 4 | **Subjects, exams, topics**: add / edit / delete, difficulty 1–3, estimated hours | 2–3 days | §5 |
| 5 | **Today + Plan**: list sessions, Done / Missed buttons (demo account has 7 sessions) | 2 days | §6 |
| 6 | **Quiz**: pick 5 / 10 / 15 questions, start (10–60 s loading), submit, results with explanations, Report button | 2–3 days | §7 |
| 7 | **Progress**: quiz history, score chart per topic (e.g. `recharts`) | 1–2 days | §8 |
| 8 | **Planner**: call `build-plan` after quizzes / changes, at-risk banner, start-time setting | 1 day | §6 |
| 9 | **Notes (optional extra)**: paste text or pick a text PDF per topic → quizzes from the notes | 1 day | §5b |

About **2–3 weeks** in total. Want a quick win to show the team? Do the **Quiz** screen right after steps 1–2.
It's the most impressive part to demo.

Tips:
- Design for phone width first (about 390 px), like the Figma frames.
- The quiz takes 10–30 seconds to make. Show a proper loading screen and disable the button so it isn't pressed twice.
- Use the demo account for everything until sign-up works. To reset its data, tell me and I'll rerun the seed.

---

## Rules

- **One branch per screen**, then a pull request into `main`:
  ```bash
  git checkout main && git pull
  git checkout -b quiz-screen
  # ...work, commit...
  git push -u origin quiz-screen
  ```
  Then open the pull request on GitHub.
- **Only work inside `app/`.** Don't change anything in `supabase/`. If something in the backend is wrong or
  missing, send me the exact error message and I'll fix it.
- **Never commit `.env.local`** or any key or password (`.gitignore` already blocks `.env.local`).
- Only the **publishable** key goes in the app. Never the secret key or an AI key.

---

## Not ready yet (backend)

- Nothing blocking. The planner is live: see `build-plan` in frontend-guide.md §6 and the rules in planner.md.

Questions → message Phongphak.
