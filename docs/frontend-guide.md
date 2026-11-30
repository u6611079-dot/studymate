# StudyMate website ↔ backend guide

For: Nay Min Khant (website). Backend owner: Phongphak. Last updated 30 Nov 2026.

Everything here was tested against the real table structure. If something doesn't work, send Phongphak
the exact error message — don't change tables or SQL yourself.

---

## 1. Setup

```bash
npm install @supabase/supabase-js
```

```js
// src/lib/supabase.js
import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,             // Project URL (from Phongphak)
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY  // sb_publishable_… (from Phongphak)
);
```

Put the two values in a `.env.local` file in the website folder (never commit it):

```
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

(If you're not using Vite, use your framework's way of reading env variables — e.g. `NEXT_PUBLIC_…` for Next.js.)

**Rules**
- The website only ever uses the Project URL and the **publishable** key. Never the secret key, never an AI key.
- You never send `student_id`. The database fills it in from the logged-in user, and each student can only
  see and change their own rows (row-level security). If a query returns `[]`, check the user is logged in.
- Test login: `magicmonday@gmail.com` (ask Phongphak for the password). It has demo data: Microeconomics,
  midterm in 4 days, 3 topics, 7 study sessions.

---

## 2. Tables at a glance

| Table | What it is | Website can |
|---|---|---|
| `profiles` | name, timezone (default Asia/Bangkok) — created automatically at sign-up | read, update name/timezone |
| `weekly_availability` | free study minutes per weekday (7 rows per student, created at sign-up) | read, update |
| `subjects` | e.g. Microeconomics | read, add, rename, delete |
| `exams` | belongs to a subject: title, `exam_date` (date only) | read, add, edit, delete |
| `topics` | belongs to a subject, and to one exam of that subject (`exam_id`) | read, add, edit, delete |
| `study_sessions` | 45-min blocks made by the planner: `start_time`, `duration_min`, `status` | read, mark `done` / `missed` |
| `quiz_attempts` | one per quiz: `score` (0–5), `taken_at`, `submitted_at` | read only |
| `questions` | 5 per attempt; answer + explanation appear only after submitting | read only |

Deleting a subject deletes its exams, topics, sessions and quizzes too. Deleting an exam keeps its topics
(their `exam_id` just becomes empty).

**Don't write these yourself** — the backend does:
`topics.priority_score` (planner), `topics.last_quiz_score` (quiz), anything in `quiz_attempts` / `questions`,
and creating `study_sessions` (planner, coming with Arkar).

**Weekdays** are 1 = Monday … 7 = Sunday. In JavaScript: `const weekday = date.getDay() || 7;`

**Times**: `start_time` comes back in UTC (`2026-11-30T09:00:00+00:00`). `new Date(start_time)` converts it to
the browser's local time, so `toLocaleTimeString()` shows 16:00 in Bangkok. `exam_date` is a plain date
(`2026-12-04`), no conversion needed.

---

## 3. Sign up / log in

```js
// Sign up (the name goes into profiles automatically)
const { data, error } = await supabase.auth.signUp({
  email, password,
  options: { data: { name } },
});
// If email confirmation is on (Supabase default), data.session is null until the user clicks the email link.
// Show "Check your email" in that case.

// Log in
const { error } = await supabase.auth.signInWithPassword({ email, password });

// Log out
await supabase.auth.signOut();

// Who is logged in? (use on page load / route guard)
const { data: { session } } = await supabase.auth.getSession();

// React to login/logout anywhere
supabase.auth.onAuthStateChange((_event, session) => { /* update UI */ });
```

---

## 4. Onboarding / Settings: free time per weekday

```js
// Read (always 7 rows)
const { data: days } = await supabase
  .from("weekly_availability")
  .select("weekday, free_minutes")
  .order("weekday");
// → [{ weekday: 1, free_minutes: 90 }, … { weekday: 7, free_minutes: 180 }]

// Save one day
await supabase.from("weekly_availability")
  .update({ free_minutes: 240 })
  .eq("weekday", 6);                       // Saturday

// Save all 7 from a form (minutesByDay = { 1: 90, 2: 90, … 7: 180 })
await Promise.all(Object.entries(minutesByDay).map(([weekday, free_minutes]) =>
  supabase.from("weekly_availability").update({ free_minutes }).eq("weekday", Number(weekday))
));
```

`free_minutes` must be 0–1440. Use 0 for "no study this day".

```js
// Profile
const { data: profile } = await supabase.from("profiles").select("name, timezone").single();
await supabase.from("profiles").update({ name: "Phong" }).eq("id", session.user.id);
```

---

## 5. Subjects, exams and topics

```js
// Add a subject → returns the new id
const { data: subject, error } = await supabase
  .from("subjects").insert({ name: "Statistics" }).select("id, name").single();

// Add an exam to it
const { data: exam } = await supabase
  .from("exams")
  .insert({ subject_id: subject.id, title: "Stats final", exam_date: "2026-12-15" })
  .select("id").single();

// Add topics to that exam (several at once)
await supabase.from("topics").insert([
  { subject_id: subject.id, exam_id: exam.id, name: "Regression",  difficulty: 3, estimated_hours: 2 },
  { subject_id: subject.id, exam_id: exam.id, name: "Probability", difficulty: 2, estimated_hours: 1.5 },
]);
```

- `difficulty`: 1 = easy, 2 = medium, 3 = hard. `estimated_hours`: more than 0 (e.g. 1.5).
- A topic's `exam_id` must be an exam **of the same subject**, or the database refuses it.
- `exam_id` can be left out (topic not tied to one exam); the planner then uses the subject's next exam.

```js
// Everything for the "My subjects" screen in one call
const { data: subjects } = await supabase
  .from("subjects")
  .select(`id, name,
           exams ( id, title, exam_date ),
           topics ( id, name, exam_id, difficulty, estimated_hours, last_quiz_score, priority_score )`)
  .order("name");

// One exam with its topics, most urgent first (exam detail / plan header)
const { data: exams } = await supabase
  .from("exams")
  .select(`id, title, exam_date, subjects ( name ),
           topics ( id, name, difficulty, last_quiz_score, priority_score )`)
  .gte("exam_date", new Date().toISOString().slice(0, 10))   // upcoming only
  .order("exam_date");

// Edit / delete
await supabase.from("topics").update({ difficulty: 2 }).eq("id", topicId);
await supabase.from("exams").delete().eq("id", examId);
```

`last_quiz_score` is a percent (0–100) or `null` if no quiz yet. `priority_score` is higher = study first.

---

## 6. Today / Plan: study sessions

```js
// Today's sessions (local day)
const start = new Date(); start.setHours(0, 0, 0, 0);
const end = new Date(start); end.setDate(end.getDate() + 1);

const { data: sessions } = await supabase
  .from("study_sessions")
  .select("id, start_time, duration_min, status, topics ( id, name, subjects ( name ) )")
  .gte("start_time", start.toISOString())
  .lt("start_time", end.toISOString())
  .order("start_time");
// → [{ id, start_time, duration_min: 45, status: "planned",
//      topics: { id, name: "Elasticity", subjects: { name: "Microeconomics" } } }, …]

// For the week view, use end.setDate(end.getDate() + 7).

// "Done" / "Missed" buttons
await supabase.from("study_sessions").update({ status: "done" }).eq("id", sessionId);
await supabase.from("study_sessions").update({ status: "missed" }).eq("id", sessionId);
```

Sessions are created by the planner (coming soon). Until then, the demo account already has 7 sessions.

---

## 7. Quiz

Two Edge Functions. `supabase.functions.invoke` sends the user's login automatically.

**Start a quiz** — takes about 10–30 seconds (the AI writes and double-checks 5 questions).
Show a loading state, and don't let the user click twice.

```js
const { data, error } = await supabase.functions.invoke("generate-quiz", {
  body: { topic_id: topic.id },
});
// data = {
//   attempt_id: "…",
//   topic: "Elasticity",
//   questions: [ { id, position: 1, question_text, options: ["…", "…", "…", "…"] }, … 5 ]
// }
// Options are shown as A, B, C, D in that order. There is NO answer in this response (by design).
```

**Submit** — all 5 must be answered, with a letter A–D.

```js
const { data: result, error } = await supabase.functions.invoke("submit-quiz", {
  body: {
    attempt_id: data.attempt_id,
    answers: { [q1.id]: "A", [q2.id]: "C", [q3.id]: "B", [q4.id]: "D", [q5.id]: "A" },
  },
});
// result = {
//   score: 3, total: 5, percent: 60,
//   questions: [ { id, position, chosen: "A", correct: "B", is_correct: false, explanation: "…" }, … ]
// }
// The topic's last_quiz_score is updated to `percent` automatically.
```

**Errors** — read the message from the response:

```js
import { FunctionsHttpError } from "@supabase/supabase-js";

if (error instanceof FunctionsHttpError) {
  const status = error.context.status;
  const body = await error.context.json();   // { error: "…" }
  // show body.error to the student
}
```

| Status | Meaning | What to show |
|---|---|---|
| 401 | not logged in | send to login |
| 400 | missing topic / not all 5 answered | the message |
| 404 | topic or quiz not found | the message |
| 409 | quiz already submitted | "Already submitted" + show results |
| 502 | AI couldn't make a good quiz | "Couldn't create the quiz, please try again" + Retry button |
| 500 | server problem | "Something went wrong" — tell Phongphak |

A 502 response also has a `detail` field — useful for you while testing, but don't show it to students.

---

## 8. Progress: quiz history

```js
// All finished quizzes, newest first
const { data: history } = await supabase
  .from("quiz_attempts")
  .select("id, score, taken_at, submitted_at, topics ( id, name )")
  .not("submitted_at", "is", null)
  .order("submitted_at", { ascending: false });
// score is out of 5 → percent = score * 20

// One topic's scores over time (for a line chart)
const { data: points } = await supabase
  .from("quiz_attempts")
  .select("score, submitted_at")
  .eq("topic_id", topicId)
  .not("submitted_at", "is", null)
  .order("submitted_at");

// Re-open an old quiz with answers and explanations
const { data: qs } = await supabase
  .from("questions")
  .select("position, question_text, options, chosen_option, correct_option, is_correct, explanation")
  .eq("attempt_id", attemptId)
  .order("position");
```

---

## 9. Not ready yet (backend)

- **Planner**: creates `study_sessions`, sets `priority_score`, at-risk warning. Phongphak + Arkar.
  Design the screens now using the demo data.
- **"Report question"** button on a quiz result. The table has a `status` column for it, but the
  backend call isn't written yet — design the button, wire it later.

Questions or anything missing → message Phongphak.
