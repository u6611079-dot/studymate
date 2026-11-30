// StudyMate: submit-quiz Edge Function
//
// POST { "attempt_id": "<uuid>", "answers": { "<question id>": "B", ... } }
//   with the student's login token in Authorization
// → 200 { attempt_id, topic_id, score, total, percent,
//         questions: [{ id, position, chosen, correct, is_correct, explanation }] }
//
// Scores the quiz once, reveals the answers and explanations, and saves the
// percentage as the topic's last_quiz_score (the planner uses it next).

import { withSupabase, type SupabaseContext } from "npm:@supabase/server@1";

const json = (body: unknown, status = 200) => Response.json(body, { status });

// Error codes raised by public.submit_quiz
const STATUS_FOR_CODE: Record<string, number> = { SM400: 400, SM404: 404, SM409: 409 };

// withSupabase has already checked the login (401 otherwise) and answered CORS preflight.
type Ctx = Pick<SupabaseContext, "supabaseAdmin" | "userClaims">;

export async function handleSubmitQuiz(req: Request, ctx: Ctx): Promise<Response> {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const studentId = ctx.userClaims?.id;
  if (!studentId) return json({ error: "Not logged in" }, 401);

  let body: { attempt_id?: unknown; answers?: unknown } = {};
  try {
    body = await req.json();
  } catch { /* handled below */ }
  const attemptId = String(body.attempt_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(attemptId)) return json({ error: "attempt_id is required" }, 400);
  if (!body.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) {
    return json({ error: "answers must be an object of question id to letter" }, 400);
  }

  const { data, error } = await ctx.supabaseAdmin.rpc("submit_quiz", {
    p_student: studentId, p_attempt: attemptId, p_answers: body.answers,
  });
  if (error) {
    const status = STATUS_FOR_CODE[error.code ?? ""];
    if (status) return json({ error: error.message }, status);
    console.error("submit_quiz failed:", error);
    return json({ error: "Could not submit the quiz" }, 500);
  }
  return json(data);
}

export default {
  fetch: withSupabase({ auth: "user" }, (req, ctx) => handleSubmitQuiz(req, ctx)),
};
