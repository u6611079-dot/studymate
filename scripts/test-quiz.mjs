// StudyMate quiz test: logs in as the demo student, generates a quiz for a
// topic, answers it, and prints the score and explanations.
//
// 1. Copy .env.example to .env and fill it in (.env is never committed).
// 2. Run from the repository root (Node 20.6 or newer):
//      node --env-file=.env scripts/test-quiz.mjs
//      node --env-file=.env scripts/test-quiz.mjs "Market structures"
//      node --env-file=.env scripts/test-quiz.mjs "Elasticity" 10      (5–15 questions, default 5)

const SUPABASE_URL = process.env.SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
const EMAIL = process.env.TEST_EMAIL ?? "";
const PASSWORD = process.env.TEST_PASSWORD ?? "";

const TOPIC = process.argv[2] ?? "Elasticity";
const COUNT = Number(process.argv[3] ?? 5);
if (!Number.isInteger(COUNT) || COUNT < 5 || COUNT > 15) {
  console.error("Number of questions must be 5 to 15, e.g. test-quiz.mjs \"Elasticity\" 10");
  process.exit(1);
}

async function call(path, { method = "GET", token, body } = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: PUBLISHABLE_KEY,
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) {
    console.error(`\n✗ ${method} ${path} failed (${res.status}):`, data);
    process.exit(1);
  }
  return data;
}

if (!SUPABASE_URL || !PUBLISHABLE_KEY || !EMAIL || !PASSWORD) {
  console.error("Missing settings. Copy .env.example to .env, fill it in, and run: node --env-file=.env scripts/test-quiz.mjs");
  process.exit(1);
}

// 1. log in
const login = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email: EMAIL, password: PASSWORD } });
const token = login.access_token;
console.log(`✓ Logged in as ${EMAIL}`);

// 2. find the topic (row-level security only returns this student's topics)
const topics = await call(`/rest/v1/topics?select=id,name,last_quiz_score&name=eq.${encodeURIComponent(TOPIC)}`, { token });
if (!topics.length) {
  console.error(`✗ No topic called "${TOPIC}" for this student. Run seed_demo.sql first.`);
  process.exit(1);
}
const topic = topics[0];
console.log(`✓ Topic "${topic.name}" (last quiz score: ${topic.last_quiz_score ?? "none"})`);

// 3. generate a quiz
console.log(`… Generating ${COUNT}-question quiz (rule check + AI self-check, usually ${COUNT <= 5 ? "10–30" : "20–60"} seconds)`);
const started = Date.now();
const quiz = await call("/functions/v1/generate-quiz", { method: "POST", token, body: { topic_id: topic.id, count: COUNT } });
console.log(`✓ Quiz ready in ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log(quiz.questions.length === COUNT ? `✓ ${COUNT} questions, as asked\n` : `✗ Got ${quiz.questions.length} questions, asked for ${COUNT}\n`);

for (const q of quiz.questions) {
  console.log(`${q.position}. ${q.question_text}`);
  q.options.forEach((o, i) => console.log(`   ${"ABCD"[i]}. ${o}`));
  console.log();
}
const hasKey = quiz.questions.some((q) => "correct_option" in q);
console.log(hasKey ? "✗ WARNING: the answer key was sent to the app!" : "✓ No answer key in the response (correct)");

// 4. answer A, B, C, D, A, B, … so the score is not always perfect
const answers = Object.fromEntries(quiz.questions.map((q, i) => [q.id, "ABCD"[i % 4]]));
const result = await call("/functions/v1/submit-quiz", { method: "POST", token, body: { attempt_id: quiz.attempt_id, answers } });

console.log(`\n✓ Submitted: ${result.score}/${result.total} correct (${result.percent}%)\n`);
for (const q of result.questions) {
  console.log(`${q.position}. chose ${q.chosen}, correct ${q.correct} ${q.is_correct ? "✓" : "✗"}  ${q.explanation}`);
}

// 5. the topic score should now match
const after = await call(`/rest/v1/topics?select=last_quiz_score&id=eq.${topic.id}`, { token });
console.log(`\n✓ Topic "${topic.name}" last_quiz_score is now ${after[0].last_quiz_score}%`);

// 6. submitting twice must fail
const again = await fetch(`${SUPABASE_URL}/functions/v1/submit-quiz`, {
  method: "POST",
  headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ attempt_id: quiz.attempt_id, answers }),
});
console.log(again.status === 409 ? "✓ Second submit refused (409)" : `✗ Second submit returned ${again.status}, expected 409`);
