import { Hono } from 'hono';
import { draftScoreSchema, tutorSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, fail, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { callLlm } from '../services/llmRouter';
import { loadProviderConfigs, writeCallLogs } from '../services/llmProviders';
import { buildScoreMessages, buildTutorMessages, extractJson, type TutorContext } from '../services/prompts';
import { retrieve } from '../services/rag';
import { parseMarkPoints } from '../services/grading';
import { getQuestionRow } from '../services/questions';

export const aiRoutes = new Hono<AppEnv>();

async function buildContext(env: AppEnv['Bindings'], input: { subject_code?: string; lo_id?: string; question_id?: string }): Promise<TutorContext> {
  const context: TutorContext = { subjectCode: input.subject_code };
  if (input.lo_id) {
    const lo = await env.DB.prepare('SELECT content_en, content_zh FROM learning_outcomes WHERE id = ?')
      .bind(input.lo_id)
      .first<{ content_en: string | null; content_zh: string | null }>();
    if (lo) {
      context.loContentEn = lo.content_en;
      context.loContentZh = lo.content_zh;
    }
  }
  if (input.question_id) {
    const question = await getQuestionRow(env, input.question_id);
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
  const context = await buildContext(c.env, input);
  const lastUser = [...input.messages].reverse().find((message) => message.role === 'user');
  const rag = await retrieve(c.env, lastUser?.content ?? '', { mode: c.env.RAG_MODE as 'fts' | 'vector' | 'off' });
  context.ragChunks = rag.chunks.map((chunk) => chunk.content);

  const providers = await loadProviderConfigs(c.env);
  const messages = buildTutorMessages(context, input.messages);
  const result = await callLlm({
    purpose: 'tutor',
    providers,
    allow3p: c.env.LLM_ALLOW_3P_FALLBACK === 'true',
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
  const question = await getQuestionRow(c.env, input.question_id);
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
    messages,
    stream: false,
  });
  await writeCallLogs(c.env, 'score', result.logs);
  if (!result.ok) return fail(result.code, result.message, 503);

  const payload = (await result.response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = payload.choices?.[0]?.message?.content ?? '';
  const parsed = extractJson(content);
  const suggested = Number(parsed?.suggested_marks);
  return ok({
    question_id: question.id,
    marks_max: question.marks_max,
    provider_id: user.role === 'admin' ? result.provider.id : undefined,
    parsed: Boolean(parsed),
    suggested_marks: Number.isFinite(suggested) ? Math.max(0, Math.min(suggested, question.marks_max)) : null,
    hit_points: parsed?.hit_points ?? null,
    feedback_en: parsed?.feedback_en ?? null,
    feedback_zh: parsed?.feedback_zh ?? null,
    raw: parsed ? null : content.slice(0, 4000),
  });
});
