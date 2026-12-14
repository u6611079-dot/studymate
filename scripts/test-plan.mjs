// StudyMate planner test: builds a plan for the test account on the LIVE backend.
//
// Needs Node 22.12+ and a .env file (same as test-quiz.mjs):
//   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, TEST_EMAIL, TEST_PASSWORD
// Run:  node --env-file=.env scripts/test-plan.mjs
//
// It builds the plan twice (the second run must not create duplicates), prints the
// sessions, priorities and warnings, and checks the student can't create sessions.

const SUPABASE_URL = process.env.SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
const EMAIL = process.env.TEST_EMAIL ?? "";
const PASSWORD = process.env.TEST_PASSWORD ?? "";
if (!SUPABASE_URL || !PUBLISHABLE_KEY || !EMAIL || !PASSWORD) {
  console.error("Missing settings. Copy .env.example to .env, fill it in, and run with --env-file=.env");
  process.exit(1);
}

async function call(path, { method = "GET", token, body } = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token ?? PUBLISHABLE_KEY}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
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

const tz = "Asia/Bangkok";
const when = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

// 1. log in
const login = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email: EMAIL, password: PASSWORD } });
const token = login.access_token;
console.log(`✓ Logged in as ${EMAIL}`);

// 2. build the plan
let t = Date.now();
const plan = await call("/functions/v1/build-plan", { method: "POST", token, body: {} });
console.log(`✓ Plan built in ${Date.now() - t} ms (server: ${plan.stats.ms} ms)${plan.stats.ms < 3000 ? " — under the 3-second goal" : " ✗ OVER 3 seconds"}`);
console.log(`  ${plan.stats.scheduled} sessions planned, ${plan.stats.short} short, ${plan.stats.missed_marked} old sessions marked missed\n`);

console.log("Priorities:");
for (const p of plan.priorities) {
  console.log(`  ${p.name.padEnd(20)} ${String(p.priority).padStart(6)}  (urgency ${p.urgency}, difficulty ${p.difficulty}, weakness ${p.weakness})  needs ${p.needed}, scheduled ${p.scheduled}${p.short ? `, ${p.short} short` : ""}`);
}
console.log("\nPlan:");
for (const s of plan.sessions) console.log(`  ${when(s.start_time)}  ${s.topic}`);
console.log(plan.warnings.length ? "\nWarnings:" : "\n✓ No warnings");
for (const w of plan.warnings) console.log(`  ⚠ ${w.message}`);

// 3. build again: same number of future sessions, no duplicates
t = Date.now();
const again = await call("/functions/v1/build-plan", { method: "POST", token, body: {} });
const future = await call(`/rest/v1/study_sessions?select=start_time&status=eq.planned&start_time=gt.${encodeURIComponent(new Date().toISOString())}`, { token });
const unique = new Set(future.map((s) => s.start_time)).size;
console.log(`\n✓ Rebuilt in ${Date.now() - t} ms: ${again.stats.scheduled} sessions`);
console.log(future.length === again.stats.scheduled && unique === future.length
  ? `✓ ${future.length} future sessions in the database, no duplicates`
  : `✗ Expected ${again.stats.scheduled} future sessions without duplicates, found ${future.length} (${unique} unique)`);

// 4. the app must not be able to create sessions itself
const sneak = await fetch(`${SUPABASE_URL}/rest/v1/study_sessions`, {
  method: "POST",
  headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ topic_id: plan.priorities[0]?.topic_id, start_time: new Date().toISOString() }),
});
console.log(sneak.status >= 400 ? `✓ App can't create sessions directly (${sneak.status})` : `✗ App created a session directly (${sneak.status})`);

// 5. the run was logged
const runs = await call("/rest/v1/planner_runs?select=plan_ms,scheduled,short&order=ran_at.desc&limit=2", { token });
console.log(runs.length ? `✓ Logged in planner_runs (latest: ${runs[0].plan_ms} ms to plan)` : "✗ No planner_runs rows");
