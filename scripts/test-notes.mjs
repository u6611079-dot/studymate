// StudyMate notes test: proves quizzes are written from a topic's notes, on the LIVE backend.
//
// Needs Node 22.12+ and a .env file (same as test-quiz.mjs):
//   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, TEST_EMAIL, TEST_PASSWORD
// Run:  node --env-file=.env scripts/test-notes.mjs ["Topic name"]
//
// It adds a note full of MADE-UP facts ("zorblat", "glimmer", "plonk") to the topic, makes a
// quiz, and checks the questions use those made-up words. A quiz written from the topic name
// alone could never contain them. Then it deletes the note again.

const SUPABASE_URL = process.env.SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
const EMAIL = process.env.TEST_EMAIL ?? "";
const PASSWORD = process.env.TEST_PASSWORD ?? "";
const TOPIC = process.argv[2] ?? "Elasticity";
if (!SUPABASE_URL || !PUBLISHABLE_KEY || !EMAIL || !PASSWORD) {
  console.error("Missing settings. Copy .env.example to .env, fill it in, and run with --env-file=.env");
  process.exit(1);
}

const NOTE = `Lecture 9 (fictional, for testing): Zorblat elasticity
Zorblat elasticity measures how strongly glimmer responds to a change in plonk.
It is calculated as the percentage change in glimmer divided by the percentage change in plonk.
If zorblat elasticity is above 2, glimmer is called "hyper-zorbic"; between 0 and 2 it is "calm".
Plonk is always measured in zarks; one zark equals 12 plonk units.
The Fenwick rule says glimmer doubles whenever plonk falls by a third.
A negative zorblat elasticity means glimmer and plonk move in opposite directions, called "inverse zorbing".
Professor Quell introduced zorblat elasticity in 1987 to study floating markets.`;
const MADE_UP = /zorbl|glimmer|plonk|zark|fenwick|zorbic|zorbing|quell/i;

async function call(path, { method = "GET", token, body, prefer } = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token ?? PUBLISHABLE_KEY}`, "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}
const must = (r, what) => {
  if (!r.ok) { console.error(`\n✗ ${what} failed (${r.status}):`, r.data); process.exit(1); }
  return r.data;
};

// 1. log in, find the topic
const { access_token: token } = must(await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email: EMAIL, password: PASSWORD } }), "Login");
console.log(`✓ Logged in as ${EMAIL}`);
const topics = must(await call(`/rest/v1/topics?select=id,name&name=eq.${encodeURIComponent(TOPIC)}`, { token }), "Find topic");
if (!topics.length) { console.error(`✗ No topic called "${TOPIC}". Run supabase/seed_demo.sql first.`); process.exit(1); }
const topic = topics[0];
console.log(`✓ Topic "${topic.name}"`);

// 2. add the made-up note
const [note] = must(await call("/rest/v1/topic_notes", {
  method: "POST", token, prefer: "return=representation",
  body: { topic_id: topic.id, title: "Test note (made-up facts)", source: "paste", content: NOTE },
}), "Add note (did you run migration 7?)");
console.log(`✓ Note added (${NOTE.length} characters)`);

let failed = false;
try {
  // 3. make a quiz
  console.log("… Generating quiz from the note (10–30 seconds)");
  const t = Date.now();
  const quiz = await call("/functions/v1/generate-quiz", { method: "POST", token, body: { topic_id: topic.id } });
  if (!quiz.ok) {
    console.error(`✗ generate-quiz failed (${quiz.status}):`, quiz.data);
    failed = true;
  } else {
    const q = quiz.data;
    console.log(`✓ Quiz ready in ${((Date.now() - t) / 1000).toFixed(1)} s`);
    console.log(q.from_notes ? "✓ from_notes: true" : "✗ from_notes is not true (is the new generate-quiz deployed?)");
    if (!q.from_notes) failed = true;
    const usesNote = q.questions.filter((x) => MADE_UP.test(x.question_text + " " + x.options.join(" ")));
    console.log("");
    for (const x of q.questions) console.log(`${MADE_UP.test(x.question_text + " " + x.options.join(" ")) ? "📝" : "  "} ${x.position}. ${x.question_text}`);
    console.log(`\n${usesNote.length >= 4 ? "✓" : "✗"} ${usesNote.length} of ${q.questions.length} questions use the made-up facts from the note (📝)`);
    if (usesNote.length < 4) failed = true;

    // finish the quiz so it isn't left open
    const answers = Object.fromEntries(q.questions.map((x) => [x.id, "A"]));
    await call("/functions/v1/submit-quiz", { method: "POST", token, body: { attempt_id: q.attempt_id, answers } });
  }

  // 4. another student's topic is refused
  const sneak = await call("/rest/v1/topic_notes", {
    method: "POST", token, body: { topic_id: "00000000-0000-0000-0000-000000000000", content: "this should never be saved anywhere" },
  });
  console.log(sneak.ok ? "✗ A note was saved on a topic that isn't yours" : `✓ Can't add notes to a topic that isn't yours (${sneak.status})`);
  if (sneak.ok) failed = true;
} finally {
  // 5. clean up
  const del = await call(`/rest/v1/topic_notes?id=eq.${note.id}`, { method: "DELETE", token });
  console.log(del.ok ? "✓ Test note deleted (the topic is back to quizzes from its name)" : `✗ Could not delete the test note (${del.status})`);
}
process.exit(failed ? 1 : 0);
