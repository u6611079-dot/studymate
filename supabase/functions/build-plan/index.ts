// StudyMate: build-plan Edge Function (the planner)
//
// POST {}  with the student's login token in Authorization
// → 200 { sessions: [...], warnings: [...], priorities: [...], stats }
//
// Builds the study plan from scratch every time it runs, so it is also the
// replanner: call it after a quiz, a reported question, a missed session,
// or any change to exams, topics or free time.
//
// Rules: "Planner Logic Draft V1" by Arkar Ye Htun (Logic + QA), with the
// team's decisions of 14 Dec 2026. Every number is a named constant below.
//
//   1. Priority (0–100) = 0.4 × urgency + 0.3 × difficulty + 0.3 × weakness
//        urgency    days to exam: 0–1 → 100, 2–3 → 85, 4–5 → 65, 6–7 → 45, 8–14 → 25, 15+ → 10
//        difficulty (difficulty ÷ 3) × 100            (difficulty is 1–3)
//        weakness   100 − latest quiz %, or 50 with no quiz yet
//   2. Sessions needed = ceil(estimated hours × 60 ÷ 45)
//                        + 2 if latest quiz < 40 %, + 1 if 40–59 %
//                        − sessions already done (recalculated from scratch, so nothing piles up;
//                          a time slot counts once even if it was saved as done twice)
//   3. Slots: free minutes of each weekday ÷ 45, back to back from the student's
//      study_start_time (default 18:00), in their time zone. Only slots that start
//      after "now", never on or after the exam date, and never a slot that already has a
//      done or missed session (e.g. a session marked missed before it started): that time
//      is used up, so the session moves to the next free slot, or becomes an at-risk warning.
//   4. Fill slots in time order. Each slot takes the highest-priority topic that still
//      needs sessions (ties: earlier exam, then name), avoiding the same topic twice in a row on one day.
//      Deadline guard: a topic that would miss its exam unless it takes this slot (its free slots
//      left before the exam = sessions it still needs) goes before topics of a LATER exam, so a far
//      exam can't use up a near exam's evenings. Within one exam, priority decides, so when time runs
//      out the lowest-priority topics get the warning. Pass 1 allows 1 session per topic per day; pass 2 allows 2.
//      Leftovers → at-risk warning.
//   5. Saving (database function apply_plan): planned sessions that already ended become
//      "missed", future planned sessions are replaced, done/missed history is kept.

import { withSupabase, type SupabaseContext } from "npm:@supabase/server@1";

// ---------------------------------------------------------------- rules (tune here)
export const SESSION_MIN = 45;
export const WEIGHTS = { urgency: 0.4, difficulty: 0.3, weakness: 0.3 };
export const URGENCY_BANDS: [maxDays: number, score: number][] = [[1, 100], [3, 85], [5, 65], [7, 45], [14, 25]];
export const URGENCY_LATER = 10;
export const WEAKNESS_NO_QUIZ = 50;
export const EXTRA_SESSIONS: [below: number, extra: number][] = [[40, 2], [60, 1]]; // score < 40 → +2, < 60 → +1
export const MAX_PER_DAY_PASSES = [1, 2];
export const DEFAULT_START = "18:00";
export const DEFAULT_TZ = "Asia/Bangkok";
export const MAX_DAYS_AHEAD = 120; // ignore exams further away than this

// ---------------------------------------------------------------- types
export type Exam = { id: string; subject_id: string; title: string; exam_date: string }; // exam_date "YYYY-MM-DD"
export type Topic = {
  id: string; subject_id: string; exam_id: string | null; name: string;
  difficulty: number; estimated_hours: number; last_quiz_score: number | null;
};
export type ExistingSession = { topic_id: string; start_time: string; duration_min: number; status: "planned" | "done" | "missed" };
export type PlanInput = {
  now: Date;
  timezone?: string | null;
  studyStart?: string | null; // "HH:MM" or "HH:MM:SS"
  availability: { weekday: number; free_minutes: number }[]; // 1 = Mon … 7 = Sun
  exams: Exam[];
  topics: Topic[];
  sessions: ExistingSession[];
};
export type PlannedSession = { topic_id: string; start_time: string; duration_min: number };
export type TopicPlan = {
  topic_id: string; name: string; exam_id: string; exam_title: string; exam_date: string;
  days_left: number; urgency: number; difficulty: number; weakness: number; priority: number;
  base_sessions: number; extra_sessions: number; done_sessions: number;
  needed: number; scheduled: number; short: number;
};
export type Warning =
  | { type: "short"; topic_id: string; topic: string; exam: string; exam_date: string; short_sessions: number; short_minutes: number; message: string }
  | { type: "exam_today"; exam: string; exam_date: string; message: string }
  | { type: "no_free_time"; message: string };
export type PlanResult = { sessions: PlannedSession[]; topics: TopicPlan[]; warnings: Warning[]; stats: { slots: number; scheduled: number; short: number } };

// ---------------------------------------------------------------- dates and time zones
const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD" of an instant, in a time zone */
export function localDate(instant: Date, tz: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(instant).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const dayNumber = (d: string) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY_MS);
const fromDayNumber = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
/** days between two "YYYY-MM-DD" dates (b − a) */
export const daysBetween = (a: string, b: string) => dayNumber(b) - dayNumber(a);
/** 1 = Monday … 7 = Sunday */
export const isoWeekday = (d: string) => new Date(dayNumber(d) * DAY_MS).getUTCDay() || 7;

/** time-zone offset (ms) at an instant, e.g. +7 h for Bangkok */
function tzOffset(instant: Date, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(instant).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}
/** the instant of a local date + minutes after midnight in a time zone */
export function localToInstant(date: string, minutesAfterMidnight: number, tz: string): Date {
  const guess = (dayNumber(date) * 1440 + minutesAfterMidnight) * 60_000;
  let t = guess - tzOffset(new Date(guess), tz);
  t = guess - tzOffset(new Date(t), tz); // second pass handles daylight-saving edges
  return new Date(t);
}
function parseStart(s: string | null | undefined): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(s ?? "") ?? /^(\d{1,2}):(\d{2})/.exec(DEFAULT_START)!;
  return Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]);
}
function validTz(tz: string | null | undefined): string {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz ?? DEFAULT_TZ }); return tz ?? DEFAULT_TZ; } catch { return DEFAULT_TZ; }
}

// ---------------------------------------------------------------- the rules
export function urgencyScore(daysLeft: number): number {
  for (const [maxDays, score] of URGENCY_BANDS) if (daysLeft <= maxDays) return score;
  return URGENCY_LATER;
}
export function extraSessions(score: number | null): number {
  if (score === null || score === undefined) return 0; // no quiz yet: weakness 50 raises priority, but no extra time
  for (const [below, extra] of EXTRA_SESSIONS) if (score < below) return extra;
  return 0;
}
export function priorityOf(daysLeft: number, difficulty: number, lastScore: number | null) {
  const urgency = urgencyScore(daysLeft);
  const diff = (Math.min(3, Math.max(1, difficulty)) / 3) * 100;
  const weakness = lastScore === null || lastScore === undefined ? WEAKNESS_NO_QUIZ : 100 - Math.min(100, Math.max(0, lastScore));
  const priority = WEIGHTS.urgency * urgency + WEIGHTS.difficulty * diff + WEIGHTS.weakness * weakness;
  return { urgency, difficulty: round2(diff), weakness, priority: round2(priority) };
}
const round2 = (x: number) => Math.round(x * 100) / 100;

// ---------------------------------------------------------------- the planner
export function planStudy(input: PlanInput): PlanResult {
  const tz = validTz(input.timezone);
  const now = input.now;
  const today = localDate(now, tz);
  const startMin = parseStart(input.studyStart);
  const warnings: Warning[] = [];

  // 1. which exam does each topic belong to? (its own, or the subject's next one)
  const upcoming = input.exams
    .filter((e) => daysBetween(today, e.exam_date) >= 0 && daysBetween(today, e.exam_date) <= MAX_DAYS_AHEAD)
    .sort((a, b) => a.exam_date.localeCompare(b.exam_date) || a.title.localeCompare(b.title));
  const examById = new Map(upcoming.map((e) => [e.id, e]));
  const nextExamOfSubject = new Map<string, Exam>();
  for (const e of upcoming) if (!nextExamOfSubject.has(e.subject_id)) nextExamOfSubject.set(e.subject_id, e);

  for (const e of upcoming) {
    if (e.exam_date === today && input.topics.some((t) => (t.exam_id ?? "") === e.id || (!t.exam_id && nextExamOfSubject.get(t.subject_id)?.id === e.id))) {
      warnings.push({ type: "exam_today", exam: e.title, exam_date: e.exam_date, message: `${e.title} is today, so there is no study time left to plan for it.` });
    }
  }

  // 2. sessions already done (or running right now) count towards each topic, once per time slot;
  //    done, missed and running sessions also block their time so it is never booked again
  const doneByTopic = new Map<string, number>();
  const countedSlots = new Set<number>();
  const blocked: [from: number, to: number][] = [];
  const byTime = [...input.sessions].sort((a, b) =>
    Date.parse(a.start_time) - Date.parse(b.start_time) || (a.status === "done" ? -1 : 0) - (b.status === "done" ? -1 : 0));
  for (const s of byTime) {
    const start = Date.parse(s.start_time);
    if (Number.isNaN(start)) continue;
    const end = start + Math.max(1, s.duration_min || SESSION_MIN) * 60_000;
    const running = s.status === "planned" && start <= now.getTime() && now.getTime() < end;
    if ((s.status === "done" || running) && !countedSlots.has(start)) {
      countedSlots.add(start);
      doneByTopic.set(s.topic_id, (doneByTopic.get(s.topic_id) ?? 0) + 1);
    }
    if (s.status === "done" || s.status === "missed" || running) blocked.push([start, end]);
  }
  const isBlocked = (start: number) => blocked.some(([from, to]) => start < to && start + SESSION_MIN * 60_000 > from);

  // 3. priority and sessions needed per topic
  const plans: TopicPlan[] = [];
  for (const t of input.topics) {
    const exam = t.exam_id ? examById.get(t.exam_id) : nextExamOfSubject.get(t.subject_id);
    if (!exam) continue; // exam passed, too far away, or the subject has no exam yet
    const daysLeft = daysBetween(today, exam.exam_date);
    const p = priorityOf(daysLeft, t.difficulty, t.last_quiz_score);
    const base = Math.ceil((Number(t.estimated_hours) * 60) / SESSION_MIN - 1e-9);
    const extra = extraSessions(t.last_quiz_score);
    const done = doneByTopic.get(t.id) ?? 0;
    plans.push({
      topic_id: t.id, name: t.name, exam_id: exam.id, exam_title: exam.title, exam_date: exam.exam_date,
      days_left: daysLeft, ...p, base_sessions: base, extra_sessions: extra, done_sessions: done,
      needed: Math.max(0, base + extra - done), scheduled: 0, short: 0,
    });
  }
  const order = [...plans].sort((a, b) => b.priority - a.priority || a.exam_date.localeCompare(b.exam_date) || a.name.localeCompare(b.name));

  // 4. free 45-minute slots from now until the last exam (exam days themselves excluded)
  const minutesByDay = new Map(input.availability.map((a) => [a.weekday, Math.max(0, a.free_minutes)]));
  const lastExam = plans.reduce((m, p) => (p.exam_date > m ? p.exam_date : m), today);
  type Slot = { date: string; start: Date; topic?: string };
  const slots: Slot[] = [];
  for (let d = dayNumber(today); d < dayNumber(lastExam); d++) {
    const date = fromDayNumber(d);
    const count = Math.floor((minutesByDay.get(isoWeekday(date)) ?? 0) / SESSION_MIN);
    for (let k = 0; k < count; k++) {
      const minute = startMin + k * SESSION_MIN;
      if (minute + SESSION_MIN > 24 * 60) break; // don't run past midnight
      const start = localToInstant(date, minute, tz);
      if (start.getTime() > now.getTime() && !isBlocked(start.getTime())) slots.push({ date, start });
    }
  }
  if (plans.some((p) => p.needed > 0) && slots.length === 0 && [...minutesByDay.values()].every((m) => m < SESSION_MIN)) {
    warnings.push({ type: "no_free_time", message: "You have no free study time set. Add free time in Settings to get a plan." });
  }

  // 5. fill the slots: pass 1 = max 1 per topic per day, pass 2 = max 2
  const left = new Map(plans.map((p) => [p.topic_id, p.needed]));
  const perDay = new Map<string, number>(); // "topic|date" → count
  for (const cap of MAX_PER_DAY_PASSES) {
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (slot.topic) continue;
      const prev = slots[i - 1]?.date === slot.date ? slots[i - 1].topic : undefined; // back to back on the same evening
      const fits = (p: TopicPlan) =>
        (left.get(p.topic_id) ?? 0) > 0 && slot.date < p.exam_date && (perDay.get(`${p.topic_id}|${slot.date}`) ?? 0) < cap;
      // deadline guard: free slots this topic can still use before its exam, minus what it needs
      const slack = (p: TopicPlan) => {
        let free = 0, day = "", usedToday = 0;
        for (let j = i; j < slots.length && slots[j].date < p.exam_date; j++) {
          if (slots[j].date !== day) { day = slots[j].date; usedToday = perDay.get(`${p.topic_id}|${day}`) ?? 0; }
          if (!slots[j].topic && usedToday < cap) { free++; usedToday++; }
        }
        return free - (left.get(p.topic_id) ?? 0);
      };
      const candidates = order.filter(fits);
      const top = candidates.find((p) => p.topic_id !== prev) ?? candidates[0];
      if (!top) continue;
      // slack 0 = must start now to finish in time (below 0 = will be short anyway, so it doesn't jump the queue)
      const pick = candidates.find((p) => p.exam_date < top.exam_date && slack(p) === 0) ?? top;
      slot.topic = pick.topic_id;
      left.set(pick.topic_id, left.get(pick.topic_id)! - 1);
      perDay.set(`${pick.topic_id}|${slot.date}`, (perDay.get(`${pick.topic_id}|${slot.date}`) ?? 0) + 1);
    }
  }

  // 6. results and at-risk warnings
  for (const p of plans) {
    p.short = left.get(p.topic_id) ?? 0;
    p.scheduled = p.needed - p.short;
    if (p.short > 0 && p.days_left > 0) {
      warnings.push({
        type: "short", topic_id: p.topic_id, topic: p.name, exam: p.exam_title, exam_date: p.exam_date,
        short_sessions: p.short, short_minutes: p.short * SESSION_MIN,
        message: `${p.name} is ${p.short} session${p.short > 1 ? "s" : ""} short (${p.short * SESSION_MIN} min) before ${p.exam_title}. Add free time or start earlier.`,
      });
    }
  }
  const sessions = slots.filter((s) => s.topic).map((s) => ({ topic_id: s.topic!, start_time: s.start.toISOString(), duration_min: SESSION_MIN }));
  return {
    sessions,
    topics: order,
    warnings,
    stats: { slots: slots.length, scheduled: sessions.length, short: plans.reduce((n, p) => n + p.short, 0) },
  };
}

// ---------------------------------------------------------------- HTTP handler
type Ctx = Pick<SupabaseContext, "supabase" | "supabaseAdmin" | "userClaims">;
const json = (body: unknown, status = 200) => Response.json(body, { status });

export async function handleBuildPlan(req: Request, ctx: Ctx, clock: () => Date = () => new Date()): Promise<Response> {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const studentId = ctx.userClaims?.id;
  if (!studentId) return json({ error: "Not logged in" }, 401);
  const started = Date.now();
  const now = clock();

  // Everything is read with the student's own login: row-level security returns only their rows
  const db = ctx.supabase;
  const [profile, availability, exams, topics, sessions] = await Promise.all([
    db.from("profiles").select("timezone, study_start_time").maybeSingle(),
    db.from("weekly_availability").select("weekday, free_minutes"),
    db.from("exams").select("id, subject_id, title, exam_date"),
    db.from("topics").select("id, subject_id, exam_id, name, difficulty, estimated_hours, last_quiz_score"),
    db.from("study_sessions").select("topic_id, start_time, duration_min, status").in("status", ["planned", "done", "missed"]),
  ]);
  const failed = [profile, availability, exams, topics, sessions].find((r) => r.error);
  if (failed) {
    console.error("build-plan read failed:", failed.error);
    return json({ error: "Could not read your study data" }, 500);
  }

  const plan = planStudy({
    now,
    timezone: profile.data?.timezone,
    studyStart: profile.data?.study_start_time,
    availability: (availability.data ?? []) as PlanInput["availability"],
    exams: (exams.data ?? []) as Exam[],
    topics: (topics.data ?? []) as Topic[],
    sessions: (sessions.data ?? []) as ExistingSession[],
  });
  const planMs = Date.now() - started;

  const { data: saved, error } = await ctx.supabaseAdmin.rpc("apply_plan", {
    p_student: studentId,
    p_now: now.toISOString(),
    p_sessions: plan.sessions,
    p_priorities: plan.topics.map((t) => ({ topic_id: t.topic_id, priority: t.priority })),
    p_run: { plan_ms: planMs, slots: plan.stats.slots, scheduled: plan.stats.scheduled, short: plan.stats.short, warnings: plan.warnings },
  });
  if (error) {
    console.error("apply_plan failed:", error);
    return json({ error: "Could not save the plan" }, 500);
  }

  const totalMs = Date.now() - started;
  const names = new Map(plan.topics.map((t) => [t.topic_id, t.name]));
  console.log(`plan for ${studentId}: ${plan.stats.scheduled} sessions, ${plan.stats.short} short, ${totalMs} ms`);
  return json({
    sessions: plan.sessions.map((s) => ({ ...s, topic: names.get(s.topic_id) })),
    warnings: plan.warnings,
    priorities: plan.topics,
    stats: { ...plan.stats, missed_marked: (saved as { missed_marked?: number } | null)?.missed_marked ?? 0, ms: totalMs },
  });
}

export default {
  fetch: withSupabase({ auth: "user" }, (req, ctx) => handleBuildPlan(req, ctx)),
};
