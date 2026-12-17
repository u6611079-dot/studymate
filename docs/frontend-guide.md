# StudyMate app ↔ backend guide

For: Nay Min Khant (app). Backend owner: Phongphak. Last updated 1 Dec 2026.

Everything here was tested against the real table structure. If something doesn't work, send Phongphak
the exact error message — don't change tables or SQL yourself.

---

## 1. Setup

The app is React + Vite, in the `app/` folder. Supabase is already installed and connected:

```bash
cd app
npm install
cp .env.example .env.local   # fill in the Project URL and publishable key from Phongphak
npm run dev
```

Log in with the test account and you should see "Hi Phong" and the Microeconomics midterm.
That proves the connection works; then replace `src/App.jsx` with the real screens.

The connection lives in `app/src/lib/supabase.js`. Import it anywhere:

```js
import { supabase } from "./lib/supabase";   // adjust the path from your file
```

**Rules**
- The app only ever uses the Project URL and the **publishable** key. Never the secret key, never an AI key.
- `.env.local` is never committed (`.gitignore` blocks it). Each person makes their own.
- You never send `student_id`. The database fills it in from the logged-in user, and each student can only
  see and change their own rows (row-level security). If a query returns `[]`, check the user is logged in.
- Test login: `magicmonday@gmail.com` (ask Phongphak for the password). It has demo data: Microeconomics,
  midterm in 4 days, 3 topics, 7 study sessions.
- **On a phone:** `npm run dev -- --host`, then open the "Network" address on a phone on the same Wi-Fi.
  Design for phone width first (about 390 px), like the Figma screens.
- After login, Supabase keeps the user logged in (saved in the browser) until they log out.

---

## 2. Tables at a glance

| Table | What it is | App can |
|---|---|---|
| `profiles` | name, timezone (default Asia/Bangkok), `study_start_time` (default 18:00) — created automatically at sign-up | read, update name/timezone/start time |
| `weekly_availability` | free study minutes per weekday (7 rows per student, created at sign-up) | read, update |
| `subjects` | e.g. Microeconomics | read, add, rename, delete |
| `exams` | belongs to a subject: title, `exam_date` (date only) | read, add, edit, delete |
| `topics` | belongs to a subject, and to one exam of that subject (`exam_id`) | read, add, edit, delete |
| `study_sessions` | 45-min blocks made by the planner: `start_time`, `duration_min`, `status` | read, change `status` only (`done` / `missed`) |
| `planner_runs` | one row per plan built: time taken, sessions, `warnings` | read only |
| `topic_notes` | the student's notes for a topic (pasted text or text from a PDF), used to make quizzes | read, add, rename, delete |
| `quiz_attempts` | one per quiz: `question_count` (5–15), `score` out of `total` (= question_count, less if questions were reported), `taken_at`, `submitted_at` | read only |
| `questions` | 5–15 per attempt; answer + explanation appear only after submitting | read only (report one with `report_question`, section 7) |

Deleting a subject deletes its exams, topics, sessions and quizzes too. Deleting an exam keeps its topics
(their `exam_id` just becomes empty).

**Don't write these yourself** — the backend does:
`topics.priority_score` (planner), `topics.last_quiz_score` (quiz), anything in `quiz_attempts` / `questions`,
and creating, moving or deleting `study_sessions` (only the planner does that; the database refuses it from the app).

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

## 5b. Notes for a topic (pasted text or a PDF) → quizzes from the student's own notes

If a topic has notes, **every quiz on that topic is written from the notes** (and checked against them).
No notes → quizzes come from the topic name, as before. Nothing else changes in the quiz calls;
the quiz response has `from_notes: true/false` if you want to show "Quiz from your notes".

**Paste text**

```js
const { error } = await supabase.from("topic_notes").insert({
  topic_id: topic.id,
  title: "My notes",          // 1–200 characters, shown in the list
  source: "paste",
  content: pastedText,        // 20–30,000 characters
});
```

**Upload a PDF (text-based only)**. The PDF is read **on the phone** and only its text is saved.
Helper: `app/src/lib/pdfText.js` (run `npm install pdfjs-dist` once). Load it only when a PDF is
picked, because pdf.js is big:

```jsx
<input type="file" accept="application/pdf" onChange={async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const { pdfToText } = await import("./lib/pdfText");      // loaded only now
  const pdf = await pdfToText(file);
  if (pdf.scanned) return alert("This PDF has no text (it's a scan or photos). Paste the text instead.");
  // optional: show pdf.text in a box so the student can check/trim it before saving
  const { error } = await supabase.from("topic_notes").insert({
    topic_id: topic.id, title: file.name.slice(0, 200), source: "pdf", content: pdf.text,
  });
  if (pdf.truncated) { /* tell them: "Only the first ~30,000 characters were kept." */ }
}} />
```

**List, rename, delete**

```js
const { data: notes } = await supabase
  .from("topic_notes").select("id, title, source, created_at, content")
  .eq("topic_id", topic.id).order("created_at", { ascending: false });

await supabase.from("topic_notes").update({ title: "Lecture 3" }).eq("id", noteId);   // only the title can change
await supabase.from("topic_notes").delete().eq("id", noteId);
```

Limits (the database enforces them, show `error.message`): 20–30,000 characters per note, at most
**10 notes per topic**. Quizzes use the newest notes up to 30,000 characters in total.
Scanned PDFs and photos are **not supported** (no text inside).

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

// "Done" / "Missed" buttons (only `status` can be changed), then rebuild the plan
await supabase.from("study_sessions").update({ status: "done" }).eq("id", sessionId);
await supabase.from("study_sessions").update({ status: "missed" }).eq("id", sessionId);
await supabase.functions.invoke("build-plan");
```

Past sessions the student never marked become `missed` automatically the next time the plan is built.

### Build / rebuild the plan

The planner makes all the sessions. Call it, then re-read `study_sessions`.
It takes well under a second. Rules: [planner.md](planner.md).

```js
const { data: plan, error } = await supabase.functions.invoke("build-plan");
// plan = {
//   sessions:   [ { topic_id, topic: "Elasticity", start_time, duration_min: 45 }, … ],   // future planned sessions
//   warnings:   [ { type: "short", topic: "Supply & demand", exam: "Microeconomics midterm",
//                   short_sessions: 1, short_minutes: 45, message: "Supply & demand is 1 session short …" },
//                 { type: "no_free_time", message: "…" }, { type: "exam_today", … } ],
//   priorities: [ { topic_id, name, priority: 74, urgency, difficulty, weakness, needed, scheduled, short, exam_title, exam_date }, … ],
//   stats:      { slots, scheduled, short, missed_marked, ms }
// }
```

**Call it after:** submitting a quiz · reporting a question · marking a session done or missed ·
adding/editing/deleting an exam or topic · changing free time or start time ·
opening the app if the latest plan isn't from today.

**At-risk banner:** show `warning.message` for each warning (orange). To show it later without rebuilding,
read the latest run:

```js
const { data: last } = await supabase
  .from("planner_runs").select("ran_at, warnings").order("ran_at", { ascending: false }).limit(1).maybeSingle();
const needsRebuild = !last || new Date(last.ran_at).toDateString() !== new Date().toDateString();
```

**Why is a topic first?** `priorities` has the breakdown (urgency, difficulty, weakness), nice for a
"why this topic?" info sheet. `topics.priority_score` is also updated on every build.

**Start time setting:** sessions start at `profiles.study_start_time` (default 18:00) and run back to back.

```js
await supabase.from("profiles").update({ study_start_time: "19:30" }).eq("id", session.user.id);
await supabase.functions.invoke("build-plan");
```

---

## 7. Quiz

Two Edge Functions. `supabase.functions.invoke` sends the user's login automatically.

**Start a quiz** — the student picks how many questions: **5, 10 or 15** (any whole number 5–15 works;
leave `count` out for 5). The AI writes and double-checks every question, so it takes a while:
about 10–30 s for 5, 20–60 s for 15. Show a loading state, and don't let the user click twice.

```js
const { data, error } = await supabase.functions.invoke("generate-quiz", {
  body: { topic_id: topic.id, count: 10 },   // count: 5–15, optional (default 5)
});
// data = {
//   attempt_id: "…",
//   topic: "Elasticity",
//   questions: [ { id, position: 1, question_text, options: ["…", "…", "…", "…"] }, … as many as count ]
// }
// Options are shown as A, B, C, D in that order. There is NO answer in this response (by design).
```

**Submit** — every question must be answered, with a letter A–D.

```js
const { data: result, error } = await supabase.functions.invoke("submit-quiz", {
  body: {
    attempt_id: data.attempt_id,
    answers: { [q1.id]: "A", [q2.id]: "C", /* … one per question */ },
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
| 400 | missing topic / count not 5–15 / not every question answered | the message |
| 404 | topic or quiz not found | the message |
| 409 | quiz already submitted | "Already submitted" + show results |
| 502 | AI couldn't make a good quiz | "Couldn't create the quiz, please try again" + Retry button |
| 500 | server problem | "Something went wrong" — tell Phongphak |

A 502 response also has a `detail` field — useful for you while testing, but don't show it to students.

**Report a question** (on the results screen, after submitting). For a question the student thinks is
wrong or unclear. The question stops counting, so 3/5 becomes 3/4, and the topic score updates.
Max 2 per 5 questions (5 → 2, 10 → 4, 15 → 6). This one is a database function, so it uses `rpc`, not `functions.invoke`:

```js
const { data, error } = await supabase.rpc("report_question", {
  p_question: question.id,
  p_reason: "Two answers are correct",     // optional, max 500 characters
});
// data = { attempt_id, score: 3, total: 4, percent: 75, reports_left: 1 }
// error.message is ready to show, e.g. "You can report at most 2 questions in this quiz",
// "This question is already reported", "Submit the quiz before reporting a question".
```

Hide the Report button once `reports_left` is 0, and show reported questions greyed out
(`status === "reported"` when you read `questions`).

---

## 8. Progress: quiz history

```js
// All finished quizzes, newest first
const { data: history } = await supabase
  .from("quiz_attempts")
  .select("id, score, total, taken_at, submitted_at, topics ( id, name )")
  .not("submitted_at", "is", null)
  .order("submitted_at", { ascending: false });
// percent = Math.round(score * 100 / total)

// One topic's scores over time (for a line chart)
const { data: points } = await supabase
  .from("quiz_attempts")
  .select("score, total, submitted_at")
  .eq("topic_id", topicId)
  .not("submitted_at", "is", null)
  .order("submitted_at");

// Re-open an old quiz with answers and explanations
const { data: qs } = await supabase
  .from("questions")
  .select("id, position, question_text, options, chosen_option, correct_option, is_correct, explanation, status")
  .eq("attempt_id", attemptId)
  .order("position");
```

---

## 9. Not ready yet (backend)

Nothing blocking: login, data, quizzes, Report question and the planner are all live.

Questions or anything missing → message Phongphak.
