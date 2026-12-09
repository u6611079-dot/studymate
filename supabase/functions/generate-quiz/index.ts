// StudyMate: generate-quiz Edge Function
//
// POST { "topic_id": "<uuid>", "count": 10 }  with the student's login token in Authorization
//   count is optional: 5–15 questions, default 5
// → 200 { attempt_id, topic, questions: [{ id, position, question_text, options }] }
//
// Steps (matching the quiz sequence diagram):
//   1. check who is asking and that the topic is theirs
//   2. ask the AI (Gemini or Claude) for multiple-choice questions as JSON
//   3. rule check: 4 options, exactly one correct letter, sensible lengths, no duplicates
//   4. AI self-check: a second call answers without the key and must agree
//   5. failed questions are regenerated (at most 2 retries), then save and return
//      the quiz WITHOUT the answer key
//
// Login, CORS and the Supabase clients come from @supabase/server (withSupabase),
// which uses the project's publishable/secret keys.
//
// Secrets (Edge Functions → Secrets):
//   GEMINI_API_KEY     use Google Gemini (default models gemini-3.8-flash → 3.6-flash → 3.5-flash-lite,
//                      change with GEMINI_MODEL, one name or a comma-separated list;
//                      thinking level "low" by default, change with GEMINI_THINKING)
//   ANTHROPIC_API_KEY  use Claude (default model claude-haiku-5-5, change with CLAUDE_MODEL)
//   AI_PROVIDER        optional: "gemini" or "claude" when both keys are set (Gemini wins otherwise)
// SUPABASE_URL and the project keys are provided by Supabase automatically.

import { withSupabase, type SupabaseContext } from "npm:@supabase/server@1";

export const MIN_QUESTIONS = 5;
export const MAX_QUESTIONS = 15;
export const DEFAULT_QUESTIONS = 5;
export const MAX_ROUNDS = 3; // first attempt + 2 retries
export const CALL_TIMEOUT_MS = 50_000; // one Claude call, and the most one Gemini call may take across models (15 questions ≈ 30 s)
export const GEMINI_ATTEMPT_TIMEOUT_MS = 30_000; // one try on one Gemini model, then move on
export const QUIZ_BUDGET_MS = 90_000; // no new AI call after this (Supabase free plan stops functions at 150 s)
const LETTERS = ["A", "B", "C", "D"] as const;
type Letter = (typeof LETTERS)[number];

export type Question = { question: string; options: string[]; correct: Letter; explanation: string };
export type Llm = (prompt: string, schema: Record<string, unknown>) => Promise<string>;
export class QuizError extends Error {}

const json = (body: unknown, status = 200) => Response.json(body, { status });

// ---------------------------------------------------------------- Claude
// Messages API with structured outputs: Claude's reply must match the JSON schema.
export function claudeLlm(apiKey: string, model: string): Llm {
  return async (prompt, schema) => {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2026-10-21",
      },
      body: JSON.stringify({
        model,
        max_tokens: 8192, // 15 questions with explanations ≈ 4,000 tokens
        messages: [{ role: "user", content: prompt }],
        output_config: { format: { type: "json_schema", schema } },
      }),
    });
    if (!res.ok) throw new Error(`Claude API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    // A cut-off or refused reply may not match the schema: treat it as a failed round
    if (data?.stop_reason === "max_tokens" || data?.stop_reason === "refusal") return "";
    return (data?.content ?? [])
      .filter((b: { type?: string }) => b.type === "text")
      .map((b: { text?: string }) => b.text ?? "")
      .join("");
  };
}

// ---------------------------------------------------------------- Gemini
// generateContent with a JSON schema. If Gemini rejects the schema fields
// (Google has changed their names before), it retries once without them:
// the prompt already asks for JSON, and checkQuestion validates everything.
//
// Free-tier Gemini is often overloaded (503) or rate-limited (429), so each call
// retries once after a short pause, then moves on to the next model in the list.
// The model that last worked is tried first next time.
class ModelUnavailable extends Error {}
const TRANSIENT = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const DEFAULT_GEMINI_MODELS = "gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite";

export function geminiLlm(apiKey: string, models: string | string[], thinkingLevel = "low", retryPauseMs = 1500, attemptTimeoutMs = GEMINI_ATTEMPT_TIMEOUT_MS): Llm {
  const list = (Array.isArray(models) ? models : models.split(",")).map((m) => m.trim()).filter(Boolean);
  let preferred = 0;

  const callOnce = async (model: string, prompt: string, schema: Record<string, unknown>) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const post = (body: unknown) =>
      fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(attemptTimeoutMs),
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
      });
    const contents = [{ role: "user", parts: [{ text: prompt }] }];
    try {
      return await request(model, post, contents, schema);
    } catch (e) {
      // a slow, overloaded model: try the next one instead of failing the quiz
      if (e instanceof Error && e.name === "TimeoutError") throw new ModelUnavailable(`Gemini timeout (${model}) after ${attemptTimeoutMs / 1000} s`);
      throw e;
    }
  };

  const request = async (model: string, post: (body: unknown) => Promise<Response>, contents: unknown, schema: Record<string, unknown>) => {
    // Gemini 3 thinks at "high" by default, which is slow; "low" is plenty for quiz questions
    let res = await post({
      contents,
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema, thinkingConfig: { thinkingLevel } },
    });
    if (res.status === 400) {
      const detail = await res.text();
      if (!/responseJsonSchema|responseMimeType|thinking|Unknown name|Invalid JSON payload|schema/i.test(detail)) {
        throw new Error(`Gemini error 400: ${detail.slice(0, 300)}`);
      }
      res = await post({ contents });
    }
    if (!res.ok) {
      const msg = `Gemini error ${res.status} (${model}): ${(await res.text()).slice(0, 300)}`;
      // overloaded, rate-limited or unknown model name: worth trying again / another model
      if (TRANSIENT.has(res.status) || res.status === 404) throw new ModelUnavailable(msg);
      throw new Error(msg);
    }
    const data = await res.json();
    const candidate = data?.candidates?.[0];
    // Cut off or blocked: treat it as a failed round
    if (!candidate || ["MAX_TOKENS", "SAFETY", "RECITATION", "PROHIBITED_CONTENT"].includes(candidate.finishReason)) return "";
    return (candidate.content?.parts ?? [])
      .filter((p: { thought?: boolean }) => !p.thought)
      .map((p: { text?: string }) => p.text ?? "")
      .join("");
  };

  return async (prompt, schema) => {
    const began = Date.now();
    let lastError: unknown = new Error("No Gemini model configured");
    for (let k = 0; k < list.length; k++) {
      const index = (preferred + k) % list.length;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (Date.now() - began > CALL_TIMEOUT_MS) throw lastError; // keep inside the time budget
        try {
          const out = await callOnce(list[index], prompt, schema);
          preferred = index;
          return out;
        } catch (e) {
          lastError = e;
          if (!(e instanceof ModelUnavailable)) throw e; // bad key, bad request, timeout: stop
          console.warn(e.message.slice(0, 120));
          if (/ error 404 |timeout/.test(e.message)) break; // unknown or slow model: go straight to the next one
          if (attempt === 0) await sleep(retryPauseMs);
        }
      }
    }
    throw lastError;
  };
}

// Pick the AI from the secrets that are set
export function pickLlm(env: (name: string) => string | undefined): { llm: Llm; name: string } | null {
  const gemini = env("GEMINI_API_KEY");
  const claude = env("ANTHROPIC_API_KEY");
  const wanted = (env("AI_PROVIDER") ?? "").toLowerCase();
  if (claude && (wanted === "claude" || !gemini)) {
    const model = env("CLAUDE_MODEL") ?? "claude-haiku-5-5";
    return { llm: claudeLlm(claude, model), name: model };
  }
  if (gemini) {
    const models = env("GEMINI_MODEL") ?? DEFAULT_GEMINI_MODELS;
    return { llm: geminiLlm(gemini, models, env("GEMINI_THINKING") ?? "low"), name: models };
  }
  return null;
}

// JSON schemas for the two calls (Claude's structured outputs do not support maxItems,
// so "exactly 4 options" is enforced by checkQuestion instead)
const QUESTION_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          options: { type: "array", items: { type: "string" } },
          correct: { type: "string", enum: [...LETTERS] },
          explanation: { type: "string" },
        },
        required: ["question", "options", "correct", "explanation"],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
};

const ANSWER_SCHEMA = {
  type: "object",
  properties: { answers: { type: "array", items: { type: "string", enum: [...LETTERS] } } },
  required: ["answers"],
  additionalProperties: false,
};

// ---------------------------------------------------------------- prompts
export function generationPrompt(subject: string, topic: string, count: number, avoid: string[]): string {
  return [
    `You write practice questions for university students.`,
    `Subject: ${subject}`,
    `Topic: ${topic}`,
    ``,
    `Write ${count} multiple-choice question(s) that test understanding of this topic, not trivia.`,
    `Rules:`,
    `- Exactly 4 options per question, all different and plausible.`,
    `- Exactly one option is correct. Do not use "all of the above" or "none of the above".`,
    `- "correct" is the letter of the right option: "A", "B", "C" or "D" (A is the first option).`,
    `- "explanation" says in one or two sentences why the correct option is right.`,
    `- Keep questions under 300 characters and options under 150 characters.`,
    avoid.length ? `- Do not repeat these questions:\n${avoid.map((q) => `  * ${q}`).join("\n")}` : ``,
    ``,
    `Reply with JSON only, in this shape:`,
    `{"questions":[{"question":"...","options":["...","...","...","..."],"correct":"B","explanation":"..."}]}`,
  ].filter((line) => line !== ``).join("\n");
}

export function selfCheckPrompt(subject: string, topic: string, questions: Question[]): string {
  const body = questions
    .map((q, i) => `${i + 1}. ${q.question}\n${q.options.map((o, j) => `   ${LETTERS[j]}. ${o}`).join("\n")}`)
    .join("\n\n");
  return [
    `Answer these ${subject} multiple-choice questions about "${topic}".`,
    `For each question pick the single best option letter.`,
    ``,
    body,
    ``,
    `Reply with JSON only: {"answers":["A","C", ...]} with one letter per question, in order.`,
  ].join("\n");
}

// ---------------------------------------------------------------- checks
export function parseJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

// Rule check for one question. Returns the cleaned question, or null if it breaks a rule.
export function checkQuestion(raw: unknown): Question | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const question = typeof r.question === "string" ? r.question.trim() : "";
  const explanation = typeof r.explanation === "string" ? r.explanation.trim() : "";
  const correct = typeof r.correct === "string" ? r.correct.trim().toUpperCase() : "";
  if (question.length < 10 || question.length > 400) return null;
  if (explanation.length < 5 || explanation.length > 600) return null;
  if (!LETTERS.includes(correct as Letter)) return null;
  if (!Array.isArray(r.options) || r.options.length !== 4) return null;
  const options = r.options.map((o) => (typeof o === "string" ? o.trim() : ""));
  if (options.some((o) => o.length < 1 || o.length > 200)) return null;
  if (new Set(options.map((o) => o.toLowerCase())).size !== 4) return null;
  if (options.some((o) => /^(all|none) of the above\.?$/i.test(o))) return null;
  return { question, options, correct: correct as Letter, explanation };
}

const sameText = (a: string, b: string) => a.toLowerCase().replace(/\W+/g, " ").trim() === b.toLowerCase().replace(/\W+/g, " ").trim();

// ---------------------------------------------------------------- build a checked quiz
export async function buildQuiz(llm: Llm, subject: string, topic: string, count = DEFAULT_QUESTIONS, budgetMs = QUIZ_BUDGET_MS) {
  const accepted: Question[] = [];
  const stats = { rounds: 0, failedRuleCheck: 0, failedSelfCheck: 0, ms: 0 };
  const started = Date.now();
  const outOfTime = () => Date.now() - started > budgetMs;
  const timed = async (label: string, prompt: string, schema: Record<string, unknown>) => {
    const t = Date.now();
    const out = await llm(prompt, schema);
    console.log(`${label} took ${Date.now() - t} ms`);
    return out;
  };

  while (accepted.length < count && stats.rounds < MAX_ROUNDS && !outOfTime()) {
    stats.rounds++;
    const need = count - accepted.length;

    const generated = parseJson(await timed(`round ${stats.rounds}: write ${need}`, generationPrompt(subject, topic, need, accepted.map((q) => q.question)), QUESTION_SCHEMA));
    const list = Array.isArray((generated as { questions?: unknown })?.questions) ? (generated as { questions: unknown[] }).questions : [];

    const candidates: Question[] = [];
    for (const raw of list) {
      const q = checkQuestion(raw);
      if (!q || [...accepted, ...candidates].some((a) => sameText(a.question, q.question))) {
        stats.failedRuleCheck++;
        continue;
      }
      if (candidates.length < need) candidates.push(q);
    }
    if (list.length === 0) stats.failedRuleCheck += need;
    if (candidates.length === 0 || outOfTime()) continue;

    const checked = parseJson(await timed(`round ${stats.rounds}: self-check ${candidates.length}`, selfCheckPrompt(subject, topic, candidates), ANSWER_SCHEMA));
    const answers = Array.isArray((checked as { answers?: unknown })?.answers) ? (checked as { answers: unknown[] }).answers : [];
    candidates.forEach((q, i) => {
      const a = typeof answers[i] === "string" ? (answers[i] as string).trim().toUpperCase() : "";
      if (a === q.correct) accepted.push(q);
      else stats.failedSelfCheck++;
    });
  }

  stats.ms = Date.now() - started;
  if (accepted.length < count) {
    console.warn(`gave up: ${accepted.length}/${count} accepted after ${stats.ms} ms`, stats);
    throw new QuizError(`Could not create ${count} reliable questions for this topic. Please try again.`);
  }
  return { questions: accepted, stats };
}

// ---------------------------------------------------------------- HTTP handler
// withSupabase has already checked the login (401 otherwise) and answered CORS preflight.
type Ctx = Pick<SupabaseContext, "supabase" | "supabaseAdmin" | "userClaims">;
type Env = (name: string) => string | undefined;

export async function handleGenerateQuiz(req: Request, ctx: Ctx, env: Env = (n) => Deno.env.get(n)): Promise<Response> {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const studentId = ctx.userClaims?.id;
  if (!studentId) return json({ error: "Not logged in" }, 401);

  let topicId = "";
  let count: unknown = DEFAULT_QUESTIONS;
  try {
    const body = await req.json();
    topicId = String(body?.topic_id ?? "");
    count = body?.count ?? DEFAULT_QUESTIONS;
  } catch { /* handled below */ }
  if (!/^[0-9a-f-]{36}$/i.test(topicId)) return json({ error: "topic_id is required" }, 400);
  if (!Number.isInteger(count) || (count as number) < MIN_QUESTIONS || (count as number) > MAX_QUESTIONS) {
    return json({ error: `count must be a whole number from ${MIN_QUESTIONS} to ${MAX_QUESTIONS}` }, 400);
  }

  // Row-level security makes this return nothing unless the topic is the student's own
  const { data: topic } = await ctx.supabase
    .from("topics").select("id, name, subjects(name)").eq("id", topicId).maybeSingle();
  if (!topic) return json({ error: "Topic not found" }, 404);
  const subjectName = (topic as { subjects?: { name?: string } }).subjects?.name ?? "";

  const ai = pickLlm(env);
  if (!ai) return json({ error: "Server is missing GEMINI_API_KEY or ANTHROPIC_API_KEY" }, 500);

  let quiz;
  try {
    quiz = await buildQuiz(ai.llm, subjectName, topic.name, count as number);
  } catch (e) {
    console.error("quiz generation failed:", e);
    // "detail" helps while testing; the app should show only "error" to students
    const detail = e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 400) : String(e);
    return json({ error: e instanceof QuizError ? e.message : "The AI service is not available. Please try again.", detail }, 502);
  }

  const { data: attemptId, error: saveError } = await ctx.supabaseAdmin.rpc("create_quiz", {
    p_student: studentId, p_topic: topicId, p_questions: quiz.questions,
  });
  if (saveError) {
    console.error("create_quiz failed:", saveError);
    return json({ error: "Could not save the quiz" }, 500);
  }

  // Return the questions without the answer key
  const { data: questions } = await ctx.supabaseAdmin
    .from("questions").select("id, position, question_text, options").eq("attempt_id", attemptId).order("position");

  console.log(`quiz ${attemptId} (${ai.name}, ${count} questions): ${quiz.stats.ms} ms, rounds=${quiz.stats.rounds} ruleFails=${quiz.stats.failedRuleCheck} selfCheckFails=${quiz.stats.failedSelfCheck}`);
  return json({ attempt_id: attemptId, topic: topic.name, questions });
}

export default {
  fetch: withSupabase({ auth: "user" }, (req, ctx) => handleGenerateQuiz(req, ctx)),
};
