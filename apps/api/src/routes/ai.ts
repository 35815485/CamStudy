import { Hono } from 'hono';
import { aiDraftReviewSchema, draftScoreSchema, tutorSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { AppPorts } from '../ports';
import { ApiError, fail, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { callLlm } from '../services/llmRouter';
import { loadProviderConfigs, writeCallLogs } from '../services/llmProviders';
import { buildScoreMessages, buildTutorMessages, extractJson, type TutorContext } from '../services/prompts';
import { retrieve } from '../services/rag';
import { parseMarkPoints } from '../services/grading';
import { getQuestionRow } from '../services/questions';
import { recordWrongAnswer } from '../services/wrongAnswers';

export const aiRoutes = new Hono<AppEnv>();

async function buildContext(ports: AppPorts, input: { subject_code?: string; lo_id?: string; question_id?: string }): Promise<TutorContext> {
  const context: TutorContext = { subjectCode: input.subject_code };
  if (input.lo_id) {
    const lo = await ports.repositories.syllabus.findLearningOutcome(input.lo_id);
    if (lo) {
      context.loContentEn = lo.content_en;
      context.loContentZh = lo.content_zh;
    }
  }
  if (input.question_id) {
    const question = await getQuestionRow(ports.repositories.questions, input.question_id);
    if (!question) throw new ApiError('NOT_FOUND', '题目不存在');
    context.questionStemEn = question.stem_en;
    context.questionStemZh = question.stem_zh;
    context.markSchemeEn = parseMarkPoints(question.mark_scheme_en_json).map((point) => point.point_en ?? '');
    context.markSchemeZh = parseMarkPoints(question.mark_scheme_zh_json).map((point) => point.point_zh ?? '');
  }
  return context;
}

aiRoutes.post('/ai/tutor', async (c) => {
  await requireUser(c);
  const input = await parseJson(c.req.raw, tutorSchema);
  const context = await buildContext(c.get('ports'), input);
  const lastUser = [...input.messages].reverse().find((message) => message.role === 'user');
  const rag = await retrieve(c.env, lastUser?.content ?? '', { mode: c.env.RAG_MODE as 'fts' | 'vector' | 'off' });
  context.ragChunks = rag.chunks.map((chunk) => chunk.content);

  const providers = await loadProviderConfigs(c.env);
  const messages = buildTutorMessages(context, input.messages);
  const result = await callLlm({
    purpose: 'tutor',
    providers,
    allow3p: c.env.LLM_ALLOW_3P_FALLBACK === 'true',
    aiBinding: c.env.AI,
    messages,
    stream: true,
  });
  await writeCallLogs(c.env, 'tutor', result.logs);
  if (!result.ok) return fail(result.code, result.message, 503);

  return new Response(result.response.body, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-llm-provider': result.provider.id,
      'x-rag-mode': rag.mode,
    },
  });
});

aiRoutes.post('/ai/draft-score', async (c) => {
  const user = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, draftScoreSchema);
  const question = await getQuestionRow(c.get('ports').repositories.questions, input.question_id);
  if (!question) throw new ApiError('NOT_FOUND', '题目不存在');
  if (question.grading_mode === 'rubric') {
    throw new ApiError('VALIDATION_FAIL', 'rubric 题不得用 AI 建议分替代维度评分，请人工按 rubric 打分');
  }

  const providers = await loadProviderConfigs(c.env);
  const messages = buildScoreMessages({
    questionStemEn: question.stem_en,
    questionStemZh: question.stem_zh,
    markSchemeEn: parseMarkPoints(question.mark_scheme_en_json).map((point) => point.point_en ?? ''),
    markSchemeZh: parseMarkPoints(question.mark_scheme_zh_json).map((point) => point.point_zh ?? ''),
    studentAnswer: input.answer_text,
    marksMax: question.marks_max,
  });

  const result = await callLlm({
    purpose: 'score',
    providers,
    allow3p: c.env.LLM_ALLOW_3P_FALLBACK === 'true',
    aiBinding: c.env.AI,
    messages,
    stream: false,
  });
  await writeCallLogs(c.env, 'score', result.logs);
  if (!result.ok) return fail(result.code, result.message, 503);

  const payload = (await result.response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = payload.choices?.[0]?.message?.content ?? '';
  const parsed = extractJson(content);
  const suggested = Number(parsed?.suggested_marks);
  const suggestedMarks = Number.isFinite(suggested) ? Math.max(0, Math.min(suggested, question.marks_max)) : null;

  // 来自某次作答时，落 ai_score_drafts（pending），人工确认后才写 marks_gained
  let draftId: string | null = null;
  if (input.attempt_answer_id && suggestedMarks !== null) {
    const answer = await c.env.DB.prepare('SELECT id, attempt_id, question_id FROM attempt_answers WHERE id = ?')
      .bind(input.attempt_answer_id)
      .first<{ id: string; attempt_id: string; question_id: string }>();
    if (!answer) throw new ApiError('NOT_FOUND', '作答记录不存在');
    if (answer.question_id !== question.id) throw new ApiError('VALIDATION_FAIL', '作答记录与题目不匹配');
    const attempt = await c.env.DB.prepare('SELECT student_id FROM attempts WHERE id = ?')
      .bind(answer.attempt_id)
      .first<{ student_id: string }>();
    if (!attempt) throw new ApiError('NOT_FOUND', '作答记录不存在');

    draftId = `asd_${randomHex(8)}`;
    await c.env.DB.prepare(
      `INSERT INTO ai_score_drafts (id, attempt_id, answer_id, question_id, student_id, provider_id,
        draft_marks, draft_feedback_en, draft_feedback_zh, status) VALUES (?,?,?,?,?,?,?,?,?, 'pending')`,
    )
      .bind(
        draftId,
        answer.attempt_id,
        answer.id,
        question.id,
        attempt.student_id,
        result.provider.id,
        suggestedMarks,
        typeof parsed?.feedback_en === 'string' ? parsed.feedback_en : null,
        typeof parsed?.feedback_zh === 'string' ? parsed.feedback_zh : null,
      )
      .run();
  }

  return ok({
    draft_id: draftId,
    question_id: question.id,
    marks_max: question.marks_max,
    provider_id: user.role === 'admin' ? result.provider.id : undefined,
    parsed: Boolean(parsed),
    suggested_marks: suggestedMarks,
    hit_points: parsed?.hit_points ?? null,
    feedback_en: parsed?.feedback_en ?? null,
    feedback_zh: parsed?.feedback_zh ?? null,
    raw: parsed ? null : content.slice(0, 4000),
  });
});

/** AI 建议分草稿列表（人工确认前不写分数） */
aiRoutes.get('/admin/ai-score-drafts', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const params = new URL(c.req.url).searchParams;
  const attemptId = params.get('attempt_id');
  const status = params.get('status');
  const conditions: string[] = [];
  const bindings: string[] = [];
  if (attemptId) {
    conditions.push('attempt_id = ?');
    bindings.push(attemptId);
  }
  if (status) {
    conditions.push('status = ?');
    bindings.push(status);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await c.env.DB.prepare(`SELECT * FROM ai_score_drafts ${where} ORDER BY created_at DESC LIMIT 200`)
    .bind(...bindings)
    .all<{
      id: string;
      attempt_id: string;
      answer_id: string;
      question_id: string;
      student_id: string;
      provider_id: string | null;
      draft_marks: number;
      draft_feedback_en: string | null;
      draft_feedback_zh: string | null;
      status: string;
      final_marks: number | null;
      created_at: string;
    }>();
  return ok({
    drafts: (rows.results ?? []).map((row) => ({
      id: row.id,
      attempt_id: row.attempt_id,
      answer_id: row.answer_id,
      question_id: row.question_id,
      student_id: row.student_id,
      provider_id: row.provider_id,
      draft_marks: row.draft_marks,
      draft_feedback_en: row.draft_feedback_en,
      draft_feedback_zh: row.draft_feedback_zh,
      status: row.status,
      final_marks: row.final_marks,
      created_at: row.created_at,
    })),
  });
});

/** 人工确认 AI 建议分：accept 才写 attempt_answers.marks_gained */
aiRoutes.patch('/admin/ai-score-drafts/:id', async (c) => {
  const staff = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, aiDraftReviewSchema);
  const draft = await c.env.DB.prepare('SELECT * FROM ai_score_drafts WHERE id = ?')
    .bind(c.req.param('id'))
    .first<{
      id: string;
      attempt_id: string;
      answer_id: string;
      question_id: string;
      student_id: string;
      draft_marks: number;
      draft_feedback_en: string | null;
      draft_feedback_zh: string | null;
      status: string;
    }>();
  if (!draft) throw new ApiError('NOT_FOUND', 'AI 建议分草稿不存在');
  if (draft.status !== 'pending') throw new ApiError('CONFLICT', '该草稿已处理，不能重复确认');

  const question = await getQuestionRow(c.get('ports').repositories.questions, draft.question_id);
  if (!question) throw new ApiError('NOT_FOUND', '题目不存在');

  if (input.action === 'reject') {
    await c.env.DB.prepare(
      "UPDATE ai_score_drafts SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
    )
      .bind(staff.id, draft.id)
      .run();
    return ok({ draft_id: draft.id, status: 'rejected' });
  }

  const finalMarks = Math.max(
    0,
    Math.min(input.final_marks ?? draft.draft_marks, question.marks_max),
  );
  await c.env.DB.prepare(
    `UPDATE ai_score_drafts SET status = 'accepted', reviewed_by = ?, reviewed_at = datetime('now'),
      final_marks = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(staff.id, finalMarks, draft.id)
    .run();

  // 只有人工确认后才把分数写进正式作答记录
  await c.env.DB.prepare(
    `UPDATE attempt_answers SET marks_gained = ?, feedback_en = ?, feedback_zh = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(
      finalMarks,
      input.feedback_en ?? draft.draft_feedback_en,
      input.feedback_zh ?? draft.draft_feedback_zh,
      draft.answer_id,
    )
    .run();

  const totals = await c.env.DB.prepare(
    'SELECT COALESCE(SUM(COALESCE(marks_gained, 0)), 0) AS score, SUM(CASE WHEN marks_gained IS NULL THEN 1 ELSE 0 END) AS pending FROM attempt_answers WHERE attempt_id = ?',
  )
    .bind(draft.attempt_id)
    .first<{ score: number; pending: number }>();

  await c.env.DB.prepare("UPDATE attempts SET score = ?, review_status = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(totals?.score ?? 0, (totals?.pending ?? 0) > 0 ? 'pending_review' : 'reviewed', draft.attempt_id)
    .run();

  if (finalMarks < question.marks_max) {
    await recordWrongAnswer(c.get('ports').repositories.errors, draft.student_id, question.id, {
      loCodes: question.source_ref ? [question.source_ref] : [],
    });
  }

  return ok({
    draft_id: draft.id,
    status: 'accepted',
    marks_gained: finalMarks,
    marks_max: question.marks_max,
    attempt_score: totals?.score ?? 0,
    pending_review: totals?.pending ?? 0,
  });
});
