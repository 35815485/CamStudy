import { Hono } from 'hono';
import {
  questionBatchImportSchema,
  questionCreateSchema,
  questionStatusSchema,
  questionUpdateSchema,
} from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { AppPorts, QuestionInsertRecord } from '../ports';
import { ApiError, ok, parseJson } from '../lib/http';
import { getSessionUser, requireRole } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { detectCommandWord } from '../services/commandWords';
import {
  getQuestionRow,
  listQuestionRows,
  mapQuestion,
  syncQuestionLoLink,
  validateQuestionPayload,
} from '../services/questions';

export const questionRoutes = new Hono<AppEnv>();

async function viewerRole(c: Parameters<typeof getSessionUser>[0]): Promise<string> {
  const user = await getSessionUser(c);
  return user?.role ?? 'guest';
}

function toDbPayload(input: Record<string, unknown>): Record<string, unknown> {  const payload = { ...input };
  const jsonKeys = ['options_en_json', 'options_zh_json', 'mark_scheme_en_json', 'mark_scheme_zh_json', 'vocab_ids_json'];
  for (const key of jsonKeys) {
    if (payload[key] !== undefined && payload[key] !== null) payload[key] = JSON.stringify(payload[key]);
  }
  return payload;
}

/**
 * 确定 command word：显式传入优先；否则按题干首词匹配已登记词条。
 * 识别不出返回 null，不猜测。
 */
async function resolveCommandWord(
  ports: AppPorts,
  input: { stem_en: string; command_word?: string | null },
): Promise<string | null> {
  if (input.command_word !== undefined) return input.command_word ?? null;
  const words = await ports.repositories.commandWords.list({ enabledOnly: true });
  return detectCommandWord(input.stem_en, words.map((word) => word.key));
}

questionRoutes.get('/questions', async (c) => {
  const role = await viewerRole(c);
  const params = new URL(c.req.url).searchParams;
  const rows = await listQuestionRows(c.get('ports').repositories.questions, {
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
  const row = await getQuestionRow(c.get('ports').repositories.questions, c.req.param('id'));
  if (!row) throw new ApiError('NOT_FOUND', '题目不存在');
  if (row.status !== 'approved' && role !== 'admin' && role !== 'tutor') {
    throw new ApiError('NOT_FOUND', '题目不存在');
  }
  return ok({ question: mapQuestion(row, { includeAnswer: role === 'admin' || role === 'tutor' }) });
});

questionRoutes.post('/questions', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, questionCreateSchema);
  await validateQuestionPayload(ports.repositories.subjects, input);

  const id = `q_${randomHex(8)}`;
  const payload = toDbPayload(input as unknown as Record<string, unknown>);
  await ports.repositories.questions.insert({
    id,
    subject_id: payload.subject_id as string,
    qualification: payload.qualification as string,
    tier: (payload.tier as string | null | undefined) ?? null,
    syllabus_version_id: (payload.syllabus_version_id as string | null | undefined) ?? null,
    paper_type: (payload.paper_type as string | null | undefined) ?? null,
    question_type: payload.question_type as string,
    difficulty: (payload.difficulty as number | null | undefined) ?? null,
    source_type: (payload.source_type as string | null | undefined) ?? 'original',
    source_ref: (payload.source_ref as string | null | undefined) ?? null,
    source_url: (payload.source_url as string | null | undefined) ?? null,
    stem_en: payload.stem_en as string,
    stem_zh: payload.stem_zh as string,
    options_en_json: (payload.options_en_json as string | null | undefined) ?? null,
    options_zh_json: (payload.options_zh_json as string | null | undefined) ?? null,
    correct_answer: (payload.correct_answer as string | null | undefined) ?? null,
    marks_max: payload.marks_max as number,
    mark_scheme_en_json: (payload.mark_scheme_en_json as string | null | undefined) ?? null,
    mark_scheme_zh_json: (payload.mark_scheme_zh_json as string | null | undefined) ?? null,
    grading_mode: payload.grading_mode as QuestionInsertRecord['grading_mode'],
    rubric_key: (payload.rubric_key as string | null | undefined) ?? null,
    explanation_en: (payload.explanation_en as string | null | undefined) ?? null,
    explanation_zh: (payload.explanation_zh as string | null | undefined) ?? null,
    examiner_note_en: (payload.examiner_note_en as string | null | undefined) ?? null,
    examiner_note_zh: (payload.examiner_note_zh as string | null | undefined) ?? null,
    vocab_ids_json: (payload.vocab_ids_json as string | null | undefined) ?? null,
    command_word: await resolveCommandWord(ports, input),
    status: 'pending',
    created_by: user.id,
  });

  await syncQuestionLoLink(
    ports.repositories.questions,
    id,
    (payload.source_ref as string | null | undefined) ?? null,
  );

  const row = await getQuestionRow(ports.repositories.questions, id);
  return ok({ question: mapQuestion(row!, { includeAnswer: true }) }, 201);
});

questionRoutes.patch('/questions/:id', async (c) => {
  const ports = c.get('ports');
  await requireRole(c, ['admin', 'tutor']);
  const id = c.req.param('id');
  const existing = await getQuestionRow(ports.repositories.questions, id);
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
  await validateQuestionPayload(ports.repositories.subjects, merged as never);

  const payload = toDbPayload(patch as unknown as Record<string, unknown>);
  if (Object.keys(payload).length === 0) {
    return ok({ question: mapQuestion(existing, { includeAnswer: true }) });
  }
  await ports.repositories.questions.updateFields(id, payload);
  if ('source_ref' in payload) {
    await syncQuestionLoLink(
      ports.repositories.questions,
      id,
      (payload.source_ref as string | null | undefined) ?? null,
    );
  }
  const row = await getQuestionRow(ports.repositories.questions, id);
  return ok({ question: mapQuestion(row!, { includeAnswer: true }) });
});

questionRoutes.patch('/admin/questions/:id/status', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, questionStatusSchema);
  const row = await getQuestionRow(ports.repositories.questions, c.req.param('id'));
  if (!row) throw new ApiError('NOT_FOUND', '题目不存在');
  await ports.repositories.questions.updateStatus(row.id, input.status);
  return ok({ id: row.id, status: input.status, reviewed_by: user.id, review_note: input.review_note ?? null });
});

/** 硬删除单个题目（同时清理关联数据） */
questionRoutes.delete('/admin/questions/:id', async (c) => {
  const ports = c.get('ports');
  await requireRole(c, ['admin']);
  const id = c.req.param('id');
  const existing = await getQuestionRow(ports.repositories.questions, id);
  if (!existing) throw new ApiError('NOT_FOUND', '题目不存在');
  await ports.repositories.questions.remove(id);
  return ok({ id, deleted: true });
});

/** 批量硬删除题目 */
questionRoutes.post('/admin/questions/batch-delete', async (c) => {
  const ports = c.get('ports');
  await requireRole(c, ['admin']);
  const body = (await c.req.json()) as { ids?: unknown };
  if (!Array.isArray(body.ids)) throw new ApiError('VALIDATION_FAIL', 'ids 必须是数组');
  const ids = body.ids.filter((v): v is string => typeof v === 'string' && v.length > 0);
  if (ids.length === 0) throw new ApiError('VALIDATION_FAIL', '请选择题目');
  let deleted = 0;
  for (const id of ids) {
    if (await ports.repositories.questions.remove(id)) deleted += 1;
  }
  return ok({ deleted });
});

/** P3-05 E：批量导入（浏览器解析 xlsx/csv → POST 本端点）逐行转 question 草稿 */
questionRoutes.post('/admin/questions/batch', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, questionBatchImportSchema);

  const created = [];
  const errors = [];
  let index = 0;
  for (const row of input.rows) {
    index += 1;
    const base = {
      subject_id: input.subject_id,
      qualification: input.qualification,
      paper_type: input.paper_type,
      question_type: row.question_type,
      marks_max: row.marks_max,
      grading_mode: row.grading_mode,
    };
    try {
      await validateQuestionPayload(ports.repositories.subjects, {
        ...base,
        tier: input.tier ?? null,
        options_en_json: row.options_en_json,
        mark_scheme_en_json: row.mark_scheme_en_json,
        mark_scheme_zh_json: row.mark_scheme_zh_json,
        rubric_key: undefined,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '校验失败';
      errors.push({ row: index, stem: row.stem_en.slice(0, 60), reason: message });
      continue;
    }

    const id = `q_${randomHex(8)}`;
    await ports.repositories.questions.insert({
      id,
      subject_id: input.subject_id,
      qualification: input.qualification,
      tier: input.tier ?? null,
      syllabus_version_id: null,
      paper_type: input.paper_type,
      question_type: row.question_type,
      difficulty: null,
      source_type: 'imported',
      source_ref: row.lo_source_refs?.[0] ?? null,
      source_url: null,
      stem_en: row.stem_en,
      stem_zh: row.stem_zh ?? '',
      options_en_json: row.options_en_json?.length ? JSON.stringify(row.options_en_json) : null,
      options_zh_json: row.options_zh_json?.length ? JSON.stringify(row.options_zh_json) : null,
      correct_answer: row.correct_answer || null,
      marks_max: row.marks_max,
      mark_scheme_en_json: row.mark_scheme_en_json?.length ? JSON.stringify(row.mark_scheme_en_json) : null,
      mark_scheme_zh_json: row.mark_scheme_zh_json?.length ? JSON.stringify(row.mark_scheme_zh_json) : null,
      grading_mode: row.grading_mode,
      rubric_key: null,
      explanation_en: null,
      explanation_zh: null,
      examiner_note_en: null,
      examiner_note_zh: null,
      vocab_ids_json: null,
      command_word: await resolveCommandWord(ports, { stem_en: row.stem_en }),
      status: 'pending',
      created_by: user.id,
    });

    // 多个 LO source_ref：逐个 INSERT 关联行（不能循环调 syncLearningOutcomeLink，
    // 因为它每次调用都会 DELETE 旧的关联行）
    for (const ref of row.lo_source_refs ?? []) {
      if (!ref) continue;
      await ports.repositories.questions.addLearningOutcomeLink(id, ref);
    }

    const questionRow = await getQuestionRow(ports.repositories.questions, id);
    created.push(mapQuestion(questionRow!, { includeAnswer: true }));
  }

  return ok(
    {
      created,
      errors,
      total: input.rows.length,
      succeeded: created.length,
      failed: errors.length,
    },
    201,
  );
});
