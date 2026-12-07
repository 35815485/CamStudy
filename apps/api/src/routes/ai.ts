import { Hono } from 'hono';
import { aiDraftReviewSchema, draftScoreSchema, tutorSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { AppPorts } from '../ports';
import { ApiError, fail, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { buildScoreMessages, buildTutorMessages, extractJson, type TutorContext } from '../services/prompts';
import { retrieve, type RagMode } from '../services/rag';
import { parseMarkPoints } from '../services/grading';
import { getQuestionRow } from '../services/questions';
import { recordWrongAnswer } from '../services/wrongAnswers';

export const aiRoutes = new Hono<AppEnv>();

async function buildContext(
  ports: AppPorts,
  input: { subject_code?: string; lo_id?: string; question_id?: string },
): Promise<TutorContext> {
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
  const ports = c.get('ports');
  await requireUser(c);
  const input = await parseJson(c.req.raw, tutorSchema);
  const context = await buildContext(ports, input);
  const lastUser = [...input.messages].reverse().find((message) => message.role === 'user');
  const rag = await retrieve(ports.repositories.rag, lastUser?.content ?? '', {
    mode: ports.config.ragMode as RagMode,
  });
  context.ragChunks = rag.chunks.map((chunk) => chunk.content);

  const messages = buildTutorMessages(context, input.messages);
  const result = await ports.llm.streamTutor({ purpose: 'tutor', messages, stream: true });
  if (!result.ok) return fail(result.code, result.message, 503);

  return new Response(result.body, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-llm-provider': result.providerId,
      'x-rag-mode': rag.mode,
    },
  });
});

aiRoutes.post('/ai/draft-score', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, draftScoreSchema);
  const question = await getQuestionRow(ports.repositories.questions, input.question_id);
  if (!question) throw new ApiError('NOT_FOUND', '题目不存在');
  if (question.grading_mode === 'rubric') {
    throw new ApiError('VALIDATION_FAIL', 'rubric 题不得用 AI 建议分替代维度评分，请人工按 rubric 打分');
  }

  const messages = buildScoreMessages({
    questionStemEn: question.stem_en,
    questionStemZh: question.stem_zh,
    markSchemeEn: parseMarkPoints(question.mark_scheme_en_json).map((point) => point.point_en ?? ''),
    markSchemeZh: parseMarkPoints(question.mark_scheme_zh_json).map((point) => point.point_zh ?? ''),
    studentAnswer: input.answer_text,
    marksMax: question.marks_max,
  });

  const result = await ports.llm.completeScore({ purpose: 'score', messages, stream: false });
  if (!result.ok) return fail(result.code, result.message, 503);

  const content = result.content;
  const parsed = extractJson(content);
  const suggested = Number(parsed?.suggested_marks);
  const suggestedMarks = Number.isFinite(suggested) ? Math.max(0, Math.min(suggested, question.marks_max)) : null;

  // 来自某次作答时，落 ai_score_drafts（pending），人工确认后才写 marks_gained
  let draftId: string | null = null;
  if (input.attempt_answer_id && suggestedMarks !== null) {
    const answer = await ports.repositories.attempts.findAnswer(input.attempt_answer_id);
    if (!answer) throw new ApiError('NOT_FOUND', '作答记录不存在');
    if (answer.question_id !== question.id) throw new ApiError('VALIDATION_FAIL', '作答记录与题目不匹配');
    const attempt = await ports.repositories.attempts.findById(answer.attempt_id);
    if (!attempt) throw new ApiError('NOT_FOUND', '作答记录不存在');

    draftId = `asd_${randomHex(8)}`;
    await ports.repositories.attempts.createScoreDraft({
      id: draftId,
      attemptId: answer.attempt_id,
      answerId: answer.id,
      questionId: question.id,
      studentId: attempt.student_id,
      providerId: result.providerId,
      draftMarks: suggestedMarks,
      feedbackEn: typeof parsed?.feedback_en === 'string' ? parsed.feedback_en : null,
      feedbackZh: typeof parsed?.feedback_zh === 'string' ? parsed.feedback_zh : null,
    });
  }

  return ok({
    draft_id: draftId,
    question_id: question.id,
    marks_max: question.marks_max,
    provider_id: user.role === 'admin' ? result.providerId : undefined,
    parsed: Boolean(parsed),
    suggested_marks: suggestedMarks,
    hit_points: parsed?.hit_points ?? null,
    feedback_en: parsed?.feedback_en ?? null,
    feedback_zh: parsed?.feedback_zh ?? null,
    raw: parsed ? null : content.slice(0, 4000),
  });
});

/** 重建 RAG 全文索引，返回原文行数与索引行数便于核对 */
aiRoutes.post('/admin/rag/rebuild', async (c) => {
  await requireRole(c, ['admin']);
  const repo = c.get('ports').repositories.rag;
  await repo.rebuild();
  return ok(await repo.counts());
});

/** AI 建议分草稿列表（人工确认前不写分数） */
aiRoutes.get('/admin/ai-score-drafts', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const params = new URL(c.req.url).searchParams;
  const rows = await c.get('ports').repositories.attempts.listScoreDrafts({
    attemptId: params.get('attempt_id') ?? undefined,
    status: params.get('status') ?? undefined,
    limit: 200,
  });
  return ok({
    drafts: rows.map((row) => ({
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
  const ports = c.get('ports');
  const staff = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, aiDraftReviewSchema);
  const draft = await ports.repositories.attempts.findScoreDraft(c.req.param('id'));
  if (!draft) throw new ApiError('NOT_FOUND', 'AI 建议分草稿不存在');
  if (draft.status !== 'pending') throw new ApiError('CONFLICT', '该草稿已处理，不能重复确认');

  const question = await getQuestionRow(ports.repositories.questions, draft.question_id);
  if (!question) throw new ApiError('NOT_FOUND', '题目不存在');

  if (input.action === 'reject') {
    await ports.repositories.attempts.rejectScoreDraft(draft.id, staff.id);
    return ok({ draft_id: draft.id, status: 'rejected' });
  }

  const finalMarks = Math.max(
    0,
    Math.min(input.final_marks ?? draft.draft_marks, question.marks_max),
  );
  await ports.repositories.attempts.acceptScoreDraft({ id: draft.id, reviewerId: staff.id, finalMarks });

  // 只有人工确认后才把分数写进正式作答记录
  await ports.repositories.attempts.updateAnswerMarks({
    answerId: draft.answer_id,
    marks: finalMarks,
    feedbackEn: input.feedback_en ?? draft.draft_feedback_en,
    feedbackZh: input.feedback_zh ?? draft.draft_feedback_zh,
  });

  const totals = await ports.repositories.attempts.totals(draft.attempt_id);

  await ports.repositories.attempts.updateTotals(
    draft.attempt_id,
    totals?.score ?? 0,
    (totals?.pending ?? 0) > 0 ? 'pending_review' : 'reviewed',
  );

  if (finalMarks < question.marks_max) {
    await recordWrongAnswer(ports.repositories.errors, draft.student_id, question.id, {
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
