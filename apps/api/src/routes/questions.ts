import { Hono } from 'hono';
import { questionCreateSchema, questionStatusSchema, questionUpdateSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { getSessionUser, requireRole } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import {
  getQuestionRow,
  listQuestionRows,
  mapQuestion,
  syncQuestionLoLink,
  validateQuestionPayload,
  type QuestionRow,
} from '../services/questions';

export const questionRoutes = new Hono<AppEnv>();

async function viewerRole(c: Parameters<typeof getSessionUser>[0]): Promise<string> {
  const user = await getSessionUser(c);
  return user?.role ?? 'guest';
}

function toDbPayload(input: Record<string, unknown>): Record<string, unknown> {
  const payload = { ...input };
  const jsonKeys = ['options_en_json', 'options_zh_json', 'mark_scheme_en_json', 'mark_scheme_zh_json', 'vocab_ids_json'];
  for (const key of jsonKeys) {
    if (payload[key] !== undefined && payload[key] !== null) payload[key] = JSON.stringify(payload[key]);
  }
  return payload;
}

questionRoutes.get('/questions', async (c) => {
  const role = await viewerRole(c);
  const params = new URL(c.req.url).searchParams;
  const rows = await listQuestionRows(c.env, {
    subject_id: params.get('subject_id') ?? undefined,
    qualification: params.get('qualification') ?? undefined,
    paper_type: params.get('paper_type') ?? undefined,
    status: params.get('status') ?? undefined,
    onlyApproved: role === 'student' || role === 'guest',
    limit: Number(params.get('limit') ?? 200),
  });
  const includeAnswer = role === 'admin' || role === 'tutor';
  return ok({ questions: rows.map((row) => mapQuestion(row, { includeAnswer })) });
});

questionRoutes.get('/questions/:id', async (c) => {
  const role = await viewerRole(c);
  const row = await getQuestionRow(c.env, c.req.param('id'));
  if (!row) throw new ApiError('NOT_FOUND', '题目不存在');
  if (row.status !== 'approved' && role !== 'admin' && role !== 'tutor') {
    throw new ApiError('NOT_FOUND', '题目不存在');
  }
  return ok({ question: mapQuestion(row, { includeAnswer: role === 'admin' || role === 'tutor' }) });
});

questionRoutes.post('/questions', async (c) => {
  const user = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, questionCreateSchema);
  await validateQuestionPayload(c.env, input);

  const id = `q_${randomHex(8)}`;
  const payload = toDbPayload(input as unknown as Record<string, unknown>);
  await c.env.DB.prepare(
    `INSERT INTO questions (
      id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty,
      source_type, source_ref, source_url, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer,
      marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, rubric_key, explanation_en, explanation_zh,
      examiner_note_en, examiner_note_zh, vocab_ids_json, status, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?)`,
  )
    .bind(
      id,
      payload.subject_id,
      payload.qualification,
      payload.tier ?? null,
      payload.syllabus_version_id ?? null,
      payload.paper_type,
      payload.question_type,
      payload.difficulty ?? null,
      payload.source_type ?? 'original',
      payload.source_ref ?? null,
      payload.source_url ?? null,
      payload.stem_en,
      payload.stem_zh,
      payload.options_en_json ?? null,
      payload.options_zh_json ?? null,
      payload.correct_answer ?? null,
      payload.marks_max,
      payload.mark_scheme_en_json ?? null,
      payload.mark_scheme_zh_json ?? null,
      payload.grading_mode,
      payload.rubric_key ?? null,
      payload.explanation_en ?? null,
      payload.explanation_zh ?? null,
      payload.examiner_note_en ?? null,
      payload.examiner_note_zh ?? null,
      payload.vocab_ids_json ?? null,
      user.id,
    )
    .run();

  await syncQuestionLoLink(c.env, id, (payload.source_ref as string | null | undefined) ?? null);

  const row = await getQuestionRow(c.env, id);
  return ok({ question: mapQuestion(row as QuestionRow, { includeAnswer: true }) }, 201);
});

questionRoutes.patch('/questions/:id', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const id = c.req.param('id');
  const existing = await getQuestionRow(c.env, id);
  if (!existing) throw new ApiError('NOT_FOUND', '题目不存在');
  const patch = await parseJson(c.req.raw, questionUpdateSchema);

  const merged = {
    subject_id: patch.subject_id ?? existing.subject_id,
    qualification: patch.qualification ?? existing.qualification,
    tier: patch.tier === undefined ? existing.tier : patch.tier,
    grading_mode: patch.grading_mode ?? existing.grading_mode,
    rubric_key: patch.rubric_key === undefined ? existing.rubric_key : patch.rubric_key,
    mark_scheme_en_json:
      patch.mark_scheme_en_json === undefined
        ? (existing.mark_scheme_en_json ? (JSON.parse(existing.mark_scheme_en_json) as unknown[]) : null)
        : patch.mark_scheme_en_json,
    mark_scheme_zh_json:
      patch.mark_scheme_zh_json === undefined
        ? (existing.mark_scheme_zh_json ? (JSON.parse(existing.mark_scheme_zh_json) as unknown[]) : null)
        : patch.mark_scheme_zh_json,
    question_type: patch.question_type ?? existing.question_type,
    options_en_json:
      patch.options_en_json === undefined
        ? (existing.options_en_json ? (JSON.parse(existing.options_en_json) as string[]) : null)
        : patch.options_en_json,
  };
  await validateQuestionPayload(c.env, merged as never);

  const payload = toDbPayload(patch as unknown as Record<string, unknown>);
  const fields = Object.keys(payload);
  if (fields.length === 0) return ok({ question: mapQuestion(existing, { includeAnswer: true }) });
  const assignments = fields.map((field) => `${field} = ?`).join(', ');
  await c.env.DB.prepare(`UPDATE questions SET ${assignments}, updated_at = datetime('now') WHERE id = ?`)
    .bind(...fields.map((field) => payload[field] ?? null), id)
    .run();
  if ('source_ref' in payload) {
    await syncQuestionLoLink(c.env, id, (payload.source_ref as string | null | undefined) ?? null);
  }
  const row = await getQuestionRow(c.env, id);
  return ok({ question: mapQuestion(row as QuestionRow, { includeAnswer: true }) });
});

questionRoutes.patch('/admin/questions/:id/status', async (c) => {
  const user = await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, questionStatusSchema);
  const row = await getQuestionRow(c.env, c.req.param('id'));
  if (!row) throw new ApiError('NOT_FOUND', '题目不存在');
  await c.env.DB.prepare('UPDATE questions SET status = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .bind(input.status, row.id)
    .run();
  return ok({ id: row.id, status: input.status, reviewed_by: user.id, review_note: input.review_note ?? null });
});
