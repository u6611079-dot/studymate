// Planner tests: deno test --allow-env --allow-read tests/
// Most tests call planStudy() directly with a fixed "now", so they never depend on the real clock.
function assert(c: unknown, msg = "assertion failed"): asserts c { if (!c) throw new Error(msg); }
function assertEquals(a: unknown, b: unknown, msg = "") { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${msg} expected ${y}, got ${x}`); }

import planModule, {
  daysBetween, extraSessions, handleBuildPlan, isoWeekday, localDate, localToInstant, planStudy, priorityOf, urgencyScore,
  type Exam, type ExistingSession, type PlanInput, type Topic,
} from "../functions/build-plan/index.ts";

// ---- fixtures: the worked example from the proposal (exam Friday, today Monday)
const BKK = "Asia/Bangkok";
const at = (local: string) => localToInstant(local.slice(0, 10), +local.slice(11, 13) * 60 + +local.slice(14, 16), BKK); // "2026-12-14 10:00"
const MICRO = "subj-micro";
const MIDTERM: Exam = { id: "exam-mid", subject_id: MICRO, title: "Microeconomics midterm", exam_date: "2026-12-18" }; // Friday
const topic = (id: string, name: string, difficulty: number, hours: number, score: number | null, extra: Partial<Topic> = {}): Topic =>
  ({ id, subject_id: MICRO, exam_id: MIDTERM.id, name, difficulty, estimated_hours: hours, last_quiz_score: score, ...extra });
const ELAS = topic("t-elas", "Elasticity", 3, 2, 40);
const MARKET = topic("t-market", "Market structures", 2, 2.25, null);
const SD = topic("t-sd", "Supply & demand", 1, 1.5, 80);
const every = (minutes: number) => [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, free_minutes: minutes }));
const base = (over: Partial<PlanInput> = {}): PlanInput => ({
  now: at("2026-12-14 10:00"), timezone: BKK, studyStart: "18:00:00",
  availability: every(90), exams: [MIDTERM], topics: [ELAS, MARKET, SD], sessions: [], ...over,
});
const bkk = (iso: string) => {
  const d = new Date(iso);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: BKK, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.hour}:${p.minute}`;
};
const names = (r: ReturnType<typeof planStudy>) => {
  const n = new Map(r.topics.map((t) => [t.topic_id, t.name]));
  return r.sessions.map((s) => `${bkk(s.start_time)} ${n.get(s.topic_id)}`);
};

// ---------------------------------------------------------------- rules
Deno.test("rules: urgency bands", () => {
  const got = [0, 1, 2, 3, 4, 5, 6, 7, 8, 14, 15, 60].map(urgencyScore);
  assertEquals(got, [100, 100, 85, 85, 65, 65, 45, 45, 25, 25, 10, 10]);
});

Deno.test("rules: extra sessions by latest quiz score", () => {
  assertEquals([0, 39, 40, 59, 60, 100, null].map((s) => extraSessions(s)), [2, 2, 1, 1, 0, 0, 0]);
});

Deno.test("rules: Arkar's example — exam in 2 days, difficulty 3, quiz 20% → 88", () => {
  assertEquals(priorityOf(2, 3, 20).priority, 88);
  assertEquals(priorityOf(2, 3, null).weakness, 50); // no quiz yet
});

Deno.test("dates: Bangkok 18:00 is 11:00 UTC, weekdays and day counts", () => {
  assertEquals(localToInstant("2026-12-14", 18 * 60, BKK).toISOString(), "2026-12-14T11:00:00.000Z");
  assertEquals(localDate(new Date("2026-12-14T18:30:00Z"), BKK), "2026-12-15"); // 01:30 next day in Bangkok
  assertEquals(isoWeekday("2026-12-14"), 1); // Monday
  assertEquals(isoWeekday("2026-12-20"), 7); // Sunday
  assertEquals(daysBetween("2026-12-14", "2026-12-18"), 4);
});

// ---------------------------------------------------------------- the worked example
Deno.test("worked example: priorities, 9 needed vs 8 slots, Supply & demand 1 short", () => {
  const r = planStudy(base());
  assertEquals(r.topics.map((t) => [t.name, t.priority, t.needed]), [["Elasticity", 74, 4], ["Market structures", 61, 3], ["Supply & demand", 42, 2]]);
  // exactly the plan on the proposal slide
  assertEquals(names(r), [
    "Mon 18:00 Elasticity", "Mon 18:45 Market structures",
    "Tue 18:00 Elasticity", "Tue 18:45 Market structures",
    "Wed 18:00 Elasticity", "Wed 18:45 Market structures",
    "Thu 18:00 Elasticity", "Thu 18:45 Supply & demand",
  ]);
  assertEquals(r.warnings.map((w) => w.type === "short" ? [w.topic, w.short_sessions, w.short_minutes] : w.type), [["Supply & demand", 1, 45]]);
  assertEquals(r.stats, { slots: 8, scheduled: 8, short: 1 });
});

Deno.test("nothing is planned on or after the exam date", () => {
  const r = planStudy(base({ availability: every(300) }));
  assert(r.sessions.every((s) => localDate(new Date(s.start_time), BKK) < MIDTERM.exam_date));
});

Deno.test("slots that already started today are skipped", () => {
  const r = planStudy(base({ now: at("2026-12-14 18:30") }));
  const monday = r.sessions.filter((s) => bkk(s.start_time).startsWith("Mon"));
  assertEquals(monday.map((s) => bkk(s.start_time)), ["Mon 18:45"]);
});

// ---------------------------------------------------------------- spreading
Deno.test("spreading: max 1 per topic per day first, then 2", () => {
  // one topic, 6 sessions needed, 3 days of 3 slots → pass 1 gives 1/day, pass 2 tops up to 2/day
  const big = topic("t-big", "Big topic", 3, 4.5, 70); // 270 min → 6 sessions
  const r = planStudy(base({ topics: [big], availability: every(135), exams: [{ ...MIDTERM, exam_date: "2026-12-17" }] }));
  const perDay = new Map<string, number>();
  for (const s of r.sessions) { const d = localDate(new Date(s.start_time), BKK); perDay.set(d, (perDay.get(d) ?? 0) + 1); }
  assertEquals([...perDay.values()], [2, 2, 2]);
  assertEquals(r.stats.short, 0);
});

Deno.test("spreading: topics are mixed within an evening (no back-to-back repeat while another fits)", () => {
  const a = topic("t-a", "A", 3, 3, 10); // 4 + 2 = 6 sessions, top priority
  const b = topic("t-b", "B", 1, 3, 90); // 4 sessions
  const r = planStudy(base({ topics: [a, b], availability: every(135) }));
  assertEquals(names(r), [
    "Mon 18:00 A", "Mon 18:45 B", "Mon 19:30 A",
    "Tue 18:00 A", "Tue 18:45 B", "Tue 19:30 A",
    "Wed 18:00 A", "Wed 18:45 B",
    "Thu 18:00 A", "Thu 18:45 B",
  ]);
  assertEquals(r.stats.short, 0);
});

// ---------------------------------------------------------------- replanning
Deno.test("replanning: done sessions reduce what's needed, missed ones don't", () => {
  const past = (day: string, t: string, status: ExistingSession["status"]): ExistingSession => ({ topic_id: t, start_time: at(`${day} 18:00`).toISOString(), duration_min: 45, status });
  const r = planStudy(base({
    now: at("2026-12-15 10:00"), // Tuesday
    sessions: [past("2026-12-14", ELAS.id, "done"), past("2026-12-14", MARKET.id, "missed")],
  }));
  const e = r.topics.find((t) => t.name === "Elasticity")!;
  const m = r.topics.find((t) => t.name === "Market structures")!;
  assertEquals([e.done_sessions, e.needed], [1, 3]);
  assertEquals([m.done_sessions, m.needed], [0, 3]);
});

Deno.test("replanning: a session running right now counts as done and its slot is not reused", () => {
  const running: ExistingSession = { topic_id: ELAS.id, start_time: at("2026-12-14 18:00").toISOString(), duration_min: 45, status: "planned" };
  const r = planStudy(base({ now: at("2026-12-14 18:20"), sessions: [running] }));
  assertEquals(r.topics.find((t) => t.name === "Elasticity")!.done_sessions, 1);
  assert(!r.sessions.some((s) => bkk(s.start_time) === "Mon 18:00"));
});

Deno.test("replanning: a new weak quiz score adds sessions and raises priority", () => {
  const before = planStudy(base()).topics.find((t) => t.name === "Supply & demand")!;
  const after = planStudy(base({ topics: [ELAS, MARKET, { ...SD, last_quiz_score: 20 }] })).topics.find((t) => t.name === "Supply & demand")!;
  assertEquals([before.needed, after.needed], [2, 4]);
  assert(after.priority > before.priority);
});

Deno.test("replanning: running twice gives the same plan (future planned sessions are ignored, no duplicates)", () => {
  const first = planStudy(base());
  const second = planStudy(base({ sessions: first.sessions.map((s) => ({ ...s, status: "planned" as const })) }));
  assertEquals(second.sessions, first.sessions);
});

// ---------------------------------------------------------------- edge cases (proposal + Arkar's list)
Deno.test("edge: no free time at all → warning, every topic short", () => {
  const r = planStudy(base({ availability: every(0) }));
  assertEquals(r.sessions.length, 0);
  assert(r.warnings.some((w) => w.type === "no_free_time"));
  assertEquals(r.warnings.filter((w) => w.type === "short").length, 3);
});

Deno.test("edge: two exams close together share the same evenings without double-booking", () => {
  const STATS = "subj-stats";
  const statsExam: Exam = { id: "exam-stats", subject_id: STATS, title: "Statistics final", exam_date: "2026-12-17" };
  const reg: Topic = { id: "t-reg", subject_id: STATS, exam_id: null, name: "Regression", difficulty: 3, estimated_hours: 1.5, last_quiz_score: 50 };
  const r = planStudy(base({ exams: [MIDTERM, statsExam], topics: [ELAS, MARKET, SD, reg] }));
  const starts = r.sessions.map((s) => s.start_time);
  assertEquals(new Set(starts).size, starts.length, "no two sessions at the same time");
  const regDates = r.sessions.filter((s) => s.topic_id === "t-reg").map((s) => localDate(new Date(s.start_time), BKK));
  assert(regDates.every((d) => d < "2026-12-17"), "Regression only before its own exam");
  assertEquals(r.topics.find((t) => t.name === "Regression")!.exam_title, "Statistics final"); // no exam_id → subject's next exam
});

Deno.test("edge: a far exam's hard topic can't use up a near exam's evenings (deadline guard)", () => {
  const near: Exam = { id: "near", subject_id: "s1", title: "Near exam", exam_date: "2026-12-17" }; // Thursday
  const far: Exam = { id: "far", subject_id: "s2", title: "Far exam", exam_date: "2027-01-03" };
  const nearEasy: Topic = { id: "N", subject_id: "s1", exam_id: "near", name: "Near-easy", difficulty: 1, estimated_hours: 1.5, last_quiz_score: 90 }; // priority 47, 2 sessions
  const farHard: Topic = { id: "F", subject_id: "s2", exam_id: "far", name: "Far-hard", difficulty: 3, estimated_hours: 6, last_quiz_score: 0 }; // priority 64, 10 sessions
  const r = planStudy(base({ exams: [near, far], topics: [nearEasy, farHard], availability: every(45) }));
  assertEquals(r.topics.map((t) => t.name), ["Far-hard", "Near-easy"]); // Far-hard really has the higher priority
  assertEquals(names(r).slice(0, 3), ["Mon 18:00 Far-hard", "Tue 18:00 Near-easy", "Wed 18:00 Near-easy"]);
  assertEquals(r.stats.short, 0);
});

Deno.test("edge: same exam, not enough time → the lowest-priority topic gets the warning, not the weakest", () => {
  // the real demo data run on Monday evening: only Tue–Thu left, 6 slots for 8 sessions
  const r = planStudy(base({ now: at("2026-12-14 21:00"), topics: [ELAS, { ...MARKET, last_quiz_score: null }, SD] }));
  const short = Object.fromEntries(r.topics.map((t) => [t.name, t.short]));
  assertEquals(short["Elasticity"], 1);       // 4 needed, 1 per day pass 1 → Tue/Wed/Thu
  assert(short["Supply & demand"] >= 1, "lowest priority is short");
  assert(r.warnings.some((w) => w.type === "short" && w.topic === "Supply & demand"));
});

Deno.test("edge: the deadline guard only helps an EARLIER exam, never a later one", () => {
  const near: Exam = { id: "near", subject_id: "s1", title: "Near exam", exam_date: "2026-12-16" };
  const far: Exam = { id: "far", subject_id: "s2", title: "Far exam", exam_date: "2026-12-20" };
  const nearHard: Topic = { id: "N", subject_id: "s1", exam_id: "near", name: "Near-hard", difficulty: 3, estimated_hours: 1.5, last_quiz_score: 30 };
  const farEasy: Topic = { id: "F", subject_id: "s2", exam_id: "far", name: "Far-easy", difficulty: 1, estimated_hours: 3, last_quiz_score: 90 };
  const r = planStudy(base({ exams: [near, far], topics: [nearHard, farEasy], availability: every(45) }));
  // Near-hard has higher priority AND the earlier exam: it takes Mon + Tue even though Far-easy is tight later
  assertEquals(names(r).slice(0, 2), ["Mon 18:00 Near-hard", "Tue 18:00 Near-hard"]);
});

Deno.test("edge: exam already passed → topic ignored; exam today → warning, nothing planned", () => {
  const passed = planStudy(base({ exams: [{ ...MIDTERM, exam_date: "2026-12-10" }] }));
  assertEquals([passed.sessions.length, passed.topics.length, passed.warnings.length], [0, 0, 0]);
  const today = planStudy(base({ exams: [{ ...MIDTERM, exam_date: "2026-12-14" }] }));
  assertEquals(today.sessions.length, 0);
  assert(today.warnings.some((w) => w.type === "exam_today"));
  assert(!today.warnings.some((w) => w.type === "short"), "no 'short' warnings for an exam that is today");
});

Deno.test("edge: subject without an exam is skipped; topic linked to another exam stays with it", () => {
  const orphan: Topic = { id: "t-orphan", subject_id: "subj-none", exam_id: null, name: "Orphan", difficulty: 2, estimated_hours: 1, last_quiz_score: null };
  const r = planStudy(base({ topics: [ELAS, orphan] }));
  assert(!r.topics.some((t) => t.name === "Orphan"));
});

Deno.test("edge: low quiz scores (0%) and odd inputs don't break anything", () => {
  const r = planStudy(base({
    topics: [{ ...ELAS, last_quiz_score: 0 }, { ...MARKET, difficulty: 9 }, { ...SD, estimated_hours: 0.1 }],
    timezone: "Not/AZone", studyStart: "garbage",
  }));
  const e = r.topics.find((t) => t.name === "Elasticity")!;
  assertEquals([e.weakness, e.extra_sessions], [100, 2]);
  assert(r.topics.every((t) => t.priority >= 0 && t.priority <= 100));
  assertEquals(bkk(r.sessions[0].start_time), "Mon 18:00"); // falls back to Bangkok + 18:00
});

Deno.test("edge: a late start time never runs past midnight", () => {
  const r = planStudy(base({ studyStart: "23:00", availability: every(180) }));
  assert(r.sessions.every((s) => bkk(s.start_time) === "Mon 23:00" || bkk(s.start_time).endsWith("23:00")));
});

Deno.test("performance: 10 exams × 10 topics over 4 months plans well under the 3-second goal", () => {
  const exams: Exam[] = Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, subject_id: `s${i}`, title: `Exam ${i}`, exam_date: localDate(new Date(Date.UTC(2026, 11, 20 + i * 10)), BKK) }));
  const topics: Topic[] = exams.flatMap((e, i) => Array.from({ length: 10 }, (_, j) => ({ id: `t${i}-${j}`, subject_id: e.subject_id, exam_id: e.id, name: `T${i}-${j}`, difficulty: 1 + (j % 3), estimated_hours: 2 + (j % 4), last_quiz_score: j % 2 ? null : 30 + j * 5 })));
  const t = performance.now();
  const r = planStudy(base({ exams, topics, availability: every(180) }));
  const ms = performance.now() - t;
  assert(ms < 500, `took ${ms.toFixed(0)} ms`);
  assert(r.sessions.length > 100);
});

// ---------------------------------------------------------------- HTTP handler (fake Supabase)
type Rows = Record<string, unknown[] | Record<string, unknown> | null>;
function fakeCtx(rows: Rows, opts: { userId?: string | null; rpcError?: unknown; readError?: string } = {}) {
  const log: { rpc?: { fn: string; args: Record<string, unknown> } } = {};
  const query = (table: string) => {
    const result = () => (opts.readError === table ? { data: null, error: { message: "boom" } } : { data: rows[table] ?? [], error: null });
    const q: Record<string, unknown> = {
      select: () => q, in: () => q, eq: () => q,
      maybeSingle: () => Promise.resolve(opts.readError === table ? { data: null, error: { message: "boom" } } : { data: rows[table] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
    };
    return q;
  };
  const ctx = {
    userClaims: opts.userId === null ? null : { id: opts.userId ?? "student-1" },
    supabase: { from: query },
    supabaseAdmin: {
      rpc: (fn: string, args: Record<string, unknown>) => { log.rpc = { fn, args }; return Promise.resolve(opts.rpcError ? { data: null, error: opts.rpcError } : { data: { missed_marked: 2 }, error: null }); },
    },
  } as unknown as Parameters<typeof handleBuildPlan>[1];
  return { ctx, log };
}
const demoRows: Rows = {
  profiles: { timezone: BKK, study_start_time: "18:00:00" },
  weekly_availability: every(90), exams: [MIDTERM], topics: [ELAS, MARKET, SD], study_sessions: [],
};
const post = () => new Request("http://x", { method: "POST", body: "{}" });
const clock = () => at("2026-12-14 10:00");

Deno.test("build-plan: method and login checks", async () => {
  assertEquals((await handleBuildPlan(new Request("http://x"), fakeCtx(demoRows).ctx, clock)).status, 405);
  assertEquals((await handleBuildPlan(post(), fakeCtx(demoRows, { userId: null }).ctx, clock)).status, 401);
});

Deno.test("build-plan: reads, plans, saves through apply_plan and returns the plan", async () => {
  const { ctx, log } = fakeCtx(demoRows);
  const res = await handleBuildPlan(post(), ctx, clock);
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.sessions.length, 8);
  assertEquals(body.sessions[0].topic, "Elasticity");
  assertEquals(body.warnings[0].type, "short");
  assertEquals(body.stats.missed_marked, 2);
  assertEquals(log.rpc!.fn, "apply_plan");
  assertEquals(log.rpc!.args.p_student, "student-1");
  assertEquals(log.rpc!.args.p_now, "2026-12-14T03:00:00.000Z");
  assertEquals((log.rpc!.args.p_sessions as unknown[]).length, 8);
  assertEquals((log.rpc!.args.p_priorities as { priority: number }[]).map((p) => p.priority), [74, 61, 42]);
  assert(typeof (log.rpc!.args.p_run as { plan_ms: number }).plan_ms === "number");
});

Deno.test("build-plan: read or save failures give 500 without details", async () => {
  const r1 = await handleBuildPlan(post(), fakeCtx(demoRows, { readError: "topics" }).ctx, clock);
  assertEquals([r1.status, (await r1.json()).error], [500, "Could not read your study data"]);
  const r2 = await handleBuildPlan(post(), fakeCtx(demoRows, { rpcError: { message: "x" } }).ctx, clock);
  assertEquals([r2.status, (await r2.json()).error], [500, "Could not save the plan"]);
});

Deno.test("build-plan: login gate (no token → 401, preflight → 204)", async () => {
  Deno.env.set("SUPABASE_URL", Deno.env.get("SUPABASE_URL") ?? "http://localhost:54321");
  Deno.env.set("SUPABASE_PUBLISHABLE_KEYS", Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? '{"default":"sb_publishable_test"}');
  Deno.env.set("SUPABASE_SECRET_KEYS", Deno.env.get("SUPABASE_SECRET_KEYS") ?? '{"default":"sb_secret_test"}');
  const pre = await planModule.fetch(new Request("http://x", { method: "OPTIONS", headers: { Origin: "http://localhost:5173", "Access-Control-Request-Method": "POST" } }));
  assertEquals(pre.status, 204);
  const noAuth = await planModule.fetch(new Request("http://x", { method: "POST", body: "{}" }));
  assertEquals(noAuth.status, 401);
});

Deno.test("Arkar QA: last free slot goes to the earlier exam", () => {
  const near: Exam = {
    id: "math-exam", subject_id: "math",
    title: "Mathematics", exam_date: "2026-12-16"
  };

  const far: Exam = {
    id: "stats-exam", subject_id: "stats",
    title: "Statistics", exam_date: "2026-12-20"
  };

  const math: Topic = {
    id: "math-topic", subject_id: "math", exam_id: "math-exam",
    name: "Math", difficulty: 1,
    estimated_hours: 0.75, last_quiz_score: 90
  };

  const stats: Topic = {
    id: "stats-topic", subject_id: "stats", exam_id: "stats-exam",
    name: "Stats", difficulty: 3,
    estimated_hours: 0.75, last_quiz_score: 0
  };

  const availability = every(0);
  availability[1].free_minutes = 45; // Tuesday only

  const result = planStudy(base({
    exams: [near, far],
    topics: [math, stats],
    availability
  }));

  assertEquals(names(result), ["Tue 18:00 Math"]);
  assertEquals(
    result.topics.find((t) => t.name === "Math")?.short,
    0
  );
});


// ---- Nay's bug report (17 Dec): a slot marked missed/done early must not be booked again
const slotAt = (local: string, t: string, status: ExistingSession["status"]): ExistingSession =>
  ({ topic_id: t, start_time: at(local).toISOString(), duration_min: 45, status });

Deno.test("bug fix: a session marked missed before it starts frees nothing — its slot is not booked again", () => {
  // Wednesday has only 90 minutes (18:00, 18:45). The student marks Wednesday 18:00 missed on Monday.
  const only = topic("t-only", "Only topic", 2, 1.5, 70); // 2 sessions
  const exam = { ...MIDTERM, exam_date: "2026-12-17" };    // Thursday → Mon, Tue, Wed available
  const r = planStudy(base({
    topics: [only], exams: [exam], availability: every(0).map((d) => d.weekday === 3 ? { ...d, free_minutes: 90 } : d),
    sessions: [slotAt("2026-12-16 18:00", only.id, "missed")],
  }));
  assertEquals(names(r), ["Wed 18:45 Only topic"]);           // the missed 18:00 is skipped, next free slot used
  assertEquals(r.topics[0].short, 1);
  assert(r.warnings.some((w) => w.type === "short" && w.short_sessions === 1), "no room left → warning");
});

Deno.test("bug fix: two 'done' copies of the same slot count as ONE session (45 min, not 90)", () => {
  const r = planStudy(base({
    now: at("2026-12-15 10:00"),
    sessions: [slotAt("2026-12-14 18:00", ELAS.id, "done"), slotAt("2026-12-14 18:00", ELAS.id, "done")],
  }));
  const e = r.topics.find((t) => t.name === "Elasticity")!;
  assertEquals([e.done_sessions, e.needed], [1, 3]);
});

Deno.test("bug fix: a future session marked done early counts once and its slot isn't reused", () => {
  const done = slotAt("2026-12-16 18:00", ELAS.id, "done");
  const r = planStudy(base({ sessions: [done] }));
  assertEquals(r.topics.find((t) => t.name === "Elasticity")!.done_sessions, 1);
  assert(!r.sessions.some((s) => s.start_time === done.start_time), "Wed 18:00 stays free of new bookings");
});

Deno.test("bug fix: rebuilding after marking a future slot missed never creates two sessions at one time", () => {
  const first = planStudy(base());
  const target = first.sessions[3]; // some future planned session
  const marked = first.sessions.map((s) => ({ ...s, status: (s === target ? "missed" : "planned") as ExistingSession["status"] }));
  const second = planStudy(base({ sessions: marked }));
  assert(!second.sessions.some((s) => s.start_time === target.start_time));
  const all = [target.start_time, ...second.sessions.map((s) => s.start_time)];
  assertEquals(new Set(all).size, all.length, "every time slot used once");
});
