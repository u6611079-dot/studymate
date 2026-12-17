import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';

export type Subject = { id: string; name: string };
export type Exam = { id: string; subject_id: string; title: string; exam_date: string };
export type Topic = {
  id: string;
  subject_id: string;
  exam_id: string | null;
  name: string;
  difficulty: number;
  estimated_hours: number;
  last_quiz_score: number | null;
  priority_score: number | null;
};
export type SessionStatus = 'planned' | 'done' | 'missed';
export type StudySession = {
  id: string;
  topic_id: string;
  start_time: string;
  duration_min: number;
  status: SessionStatus;
};
export type PlanChange = { kind: 'Added' | 'Removed'; session: StudySession };
export type Availability = { weekday: number; free_minutes: number };
export type QuizHistory = { id: string; topic_id: string; score: number; total: number; submitted_at: string };
export type PlannerWarning = { type: 'short' | 'exam_today' | 'no_free_time'; message: string };
export type PlannerRun = { ran_at: string; warnings: PlannerWarning[] };

export type StudyData = {
  name: string;
  timezone: string;
  studyStartTime: string;
  lastPlan: PlannerRun | null;
  subjects: Subject[];
  exams: Exam[];
  topics: Topic[];
  sessions: StudySession[];
  availability: Availability[];
  history: QuizHistory[];
};

export const answers = ['A', 'B', 'C', 'D'] as const;
export type Answer = typeof answers[number];
export type Question = { id: string; position: number; question_text: string; options: string[] };
export type Quiz = { attempt_id: string; topic: string; questions: Question[] };
export type ReviewedQuestion = Question & {
  chosen_option: Answer | null;
  correct_option: Answer | null;
  is_correct: boolean | null;
  explanation: string | null;
  status: 'ok' | 'reported';
};
export type QuizReview = { attempt: QuizHistory; questions: ReviewedQuestion[] };

function client() {
  if (!supabase) throw new Error('StudyMate needs its Supabase configuration.');
  return supabase;
}

function resultData<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export function messageFor(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function examDateLabel(key: string) {
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

export function addDays(date: Date, count: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + count);
  return result;
}

export function startOfWeek(date: Date) {
  const monday = addDays(date, 1 - (date.getDay() || 7));
  monday.setHours(0, 0, 0, 0);
  return monday;
}

export function studyWindow() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const weekStart = startOfWeek(start);
  return { start, weekStart, end: addDays(weekStart, 14) };
}

function plannerDay(date: Date, timeZone: string) {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-GB', { ...options, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'Asia/Bangkok' });
  }
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function hasPlannerInputs(data: StudyData, now = new Date()) {
  const today = plannerDay(now, data.timezone);
  return data.exams.some(exam => exam.exam_date >= today && data.topics.some(topic =>
    topic.subject_id === exam.subject_id && (topic.exam_id === null || topic.exam_id === exam.id),
  ));
}

export function hasPlanToday(data: StudyData, now = new Date()) {
  return data.lastPlan !== null &&
    plannerDay(new Date(data.lastPlan.ran_at), data.timezone) === plannerDay(now, data.timezone);
}

export function planChanges(before: StudySession[], after: StudySession[]): PlanChange[] {
  const slotKey = (session: StudySession) =>
    `${session.topic_id}:${new Date(session.start_time).getTime()}:${session.duration_min}`;
  const beforeSlots = new Map(before.filter(item => item.status === 'planned').map(item => [slotKey(item), item]));
  const afterSlots = new Map(after.filter(item => item.status === 'planned').map(item => [slotKey(item), item]));
  return [
    ...[...afterSlots].filter(([key]) => !beforeSlots.has(key))
      .map(([, session]): PlanChange => ({ kind: 'Added', session })),
    ...[...beforeSlots].filter(([key]) => !afterSlots.has(key))
      .map(([, session]): PlanChange => ({ kind: 'Removed', session })),
  ];
}

export async function loadStudyData(): Promise<StudyData> {
  const db = client();
  const { weekStart, end } = studyWindow();
  const [profile, subjects, exams, topics, sessions, availability, history, lastPlan] = await Promise.all([
    db.from('profiles').select('name,timezone,study_start_time').maybeSingle(),
    db.from('subjects').select('id,name').order('name'),
    db.from('exams').select('id,subject_id,title,exam_date').order('exam_date'),
    db.from('topics')
      .select('id,subject_id,exam_id,name,difficulty,estimated_hours,last_quiz_score,priority_score')
      .order('name'),
    db.from('study_sessions').select('id,topic_id,start_time,duration_min,status')
      .gte('start_time', weekStart.toISOString()).lt('start_time', end.toISOString()).order('start_time'),
    db.from('weekly_availability').select('weekday,free_minutes').order('weekday'),
    db.from('quiz_attempts').select('id,topic_id,score,total,submitted_at')
      .not('submitted_at', 'is', null).order('submitted_at', { ascending: false }),
    db.from('planner_runs').select('ran_at,warnings').order('ran_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const settings = resultData(profile);
  return {
    name: settings?.name ?? '',
    timezone: settings?.timezone ?? 'Asia/Bangkok',
    studyStartTime: settings?.study_start_time?.slice(0, 5) ?? '18:00',
    lastPlan: (resultData(lastPlan) ?? null) as PlannerRun | null,
    subjects: resultData(subjects) ?? [],
    exams: resultData(exams) ?? [],
    topics: resultData(topics) ?? [],
    sessions: (resultData(sessions) ?? []) as StudySession[],
    availability: resultData(availability) ?? [],
    history: resultData(history) ?? [],
  };
}

export async function saveSubject(name: string, id?: string) {
  const table = client().from('subjects');
  const values = { name };
  if (id) resultData(await table.update(values).eq('id', id));
  else resultData(await table.insert(values));
}

export async function saveExam(values: Omit<Exam, 'id'>, id?: string) {
  const table = client().from('exams');
  if (id) resultData(await table.update(values).eq('id', id));
  else resultData(await table.insert(values));
}

export async function saveTopic(
  values: Pick<Topic, 'subject_id' | 'exam_id' | 'name' | 'difficulty' | 'estimated_hours'>,
  id?: string,
) {
  const table = client().from('topics');
  if (id) resultData(await table.update(values).eq('id', id));
  else resultData(await table.insert(values));
}

export async function deleteEntry(table: 'subjects' | 'exams' | 'topics', id: string) {
  resultData(await client().from(table).delete().eq('id', id));
}

export async function saveAvailability(days: Availability[]) {
  const db = client();
  const results = await Promise.all(days.map(({ weekday, free_minutes }) =>
    db.from('weekly_availability').update({ free_minutes }).eq('weekday', weekday),
  ));
  results.forEach(resultData);
}

export async function saveStudyStartTime(userId: string, time: string) {
  resultData(await client().from('profiles').update({ study_start_time: time }).eq('id', userId));
}

export async function setSessionStatus(id: string, status: SessionStatus) {
  resultData(await client().from('study_sessions').update({ status }).eq('id', id));
}

async function functionError(error: unknown, fallback = 'The quiz service could not complete the request. Try again.') {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      if (typeof body.error === 'string') return new Error(body.error);
    } catch {
      return new Error(fallback);
    }
  }
  return error;
}

export async function buildStudyPlan() {
  const { error } = await client().functions.invoke('build-plan', { body: {} });
  if (error) throw await functionError(error, 'The planner could not complete the request. Try again.');
}

export async function startQuiz(topicId: string): Promise<Quiz> {
  const { data, error } = await client().functions.invoke<Quiz>('generate-quiz', {
    body: { topic_id: topicId },
  });
  if (error) throw await functionError(error);
  if (!data?.attempt_id || data.questions?.length !== 5) {
    throw new Error('The quiz service returned an incomplete quiz. Try again.');
  }
  return { ...data, questions: [...data.questions].sort((first, second) => first.position - second.position) };
}

export async function submitQuiz(attemptId: string, selected: Record<string, Answer>) {
  const { error } = await client().functions.invoke('submit-quiz', {
    body: { attempt_id: attemptId, answers: selected },
  });
  if (error && !(error instanceof FunctionsHttpError && error.context.status === 409)) {
    throw await functionError(error);
  }
}

export async function loadReview(attemptId: string): Promise<QuizReview> {
  const db = client();
  const [attemptResult, questionsResult] = await Promise.all([
    db.from('quiz_attempts').select('id, topic_id, score, total, submitted_at')
      .eq('id', attemptId).not('submitted_at', 'is', null).single(),
    db.from('questions')
      .select('id,position,question_text,options,chosen_option,correct_option,is_correct,explanation,status')
      .eq('attempt_id', attemptId).order('position'),
  ]);
  const attempt = resultData(attemptResult);
  if (!attempt) throw new Error('This quiz result is unavailable.');
  return { attempt, questions: (resultData(questionsResult) ?? []) as ReviewedQuestion[] };
}

export async function reportQuestion(id: string) {
  resultData(await client().rpc('report_question', { p_question: id }));
}

export function percent(score: number, total: number) {
  return total > 0 ? Math.round(score * 100 / total) : 0;
}
