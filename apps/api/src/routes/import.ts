import { Hono } from 'hono';
import { importReviewSchema, importTextSchema, questionCreateSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { parseImportText } from '../services/importParser';
import { validateQuestionPayload, type QuestionRow } from '../services/questions';

export const importRoutes = new Hono<AppEnv>();

interface DraftRow {
  id: string;
  job_id: string;
  draft_type: 'lo' | 'question' | 'vocab';
  payload_json: string;
  status: string;
}

const MAX_PDF_BYTES = 5 * 1024 * 1024;

async function resolveSubject(env: AppEnv['Bindings'], key: { code?: string; id?: string }) {
  const subject = await env.DB.prepare(
    'SELECT id, code, qualification_set_json, has_tier FROM subjects WHERE code = ? OR id = ?',
  )
    .bind(key.code ?? key.id, key.code ?? key.id)
    .first<{ id: string; code: string; qualification_set_json: string; has_tier: number }>();
  if (!subject) throw new ApiError('NOT_FOUND', `科目 ${key.code ?? key.id} 不存在`);
  const qualifications = JSON.parse(subject.qualification_set_json) as string[];
  return { ...subject, primaryQualification: qualifications[0] ?? 'IGCSE' };
}

importRoutes.post('/import/text', async (c) => {
  const user = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, importTextSchema);
  const subject = await resolveSubject(c.env, { code: input.subject_code, id: input.subject_id });

  const defaults = {
    subject_id: subject.id,
    qualification: subject.primaryQualification,
    tier: null,
  };
  const parsed = parseImportText(input.text, input.target, defaults);
  if (parsed.length === 0) throw new ApiError('IMPORT_PARSE_FAILED', '没有解析出任何可用内容', 422);

  const jobId = input.job_id ?? `imp_${randomHex(8)}`;
  if (!input.job_id) {
    await c.env.DB.prepare(
      `INSERT INTO import_jobs (id, source_type, submitted_by, status, error) VALUES (?,?,?, 'parsed', NULL)`,
    )
      .bind(jobId, input.source_type, user.id)
      .run();
  } else {
    await c.env.DB.prepare("UPDATE import_jobs SET status = 'parsed', updated_at = datetime('now') WHERE id = ?")
      .bind(jobId)
      .run();
  }

  const drafts = [];
  for (const item of parsed) {
    const id = `draft_${randomHex(8)}`;
    const payload = { ...item.payload, subject_code: subject.code, parse_errors: item.parse_errors };
    await c.env.DB.prepare(
      `INSERT INTO import_drafts (id, job_id, draft_type, payload_json, source_url, status) VALUES (?,?,?,?,?, 'pending')`,
    )
      .bind(id, jobId, item.draft_type, JSON.stringify(payload), input.source_url ?? null)
      .run();
    drafts.push({ id, draft_type: item.draft_type, status: 'pending', payload, parse_errors: item.parse_errors });
  }

  return ok({ job_id: jobId, drafts_created: drafts.length, drafts }, 201);
});

/** PDF 原文上传：只存 R2 + key，文本提取由浏览器 pdf.js 完成后再调用 /import/text */
importRoutes.post('/import/file', async (c) => {
  const user = await requireRole(c, ['admin', 'tutor']);
  const form = await c.req.raw.formData();
  const entry: unknown = form.get('file');
  if (!entry || typeof entry === 'string') throw new ApiError('VALIDATION_FAIL', '缺少 file 字段');
  const file = entry as { size: number; type: string; arrayBuffer(): Promise<ArrayBuffer> };
  if (file.size > MAX_PDF_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE', 'PDF 不得超过 5MB', 413);

  const jobId = `imp_${randomHex(8)}`;
  const r2Key = `imports/${jobId}/raw.pdf`;
  await c.env.BUCKET.put(r2Key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type || 'application/pdf' },
  });
  await c.env.DB.prepare(
    `INSERT INTO import_jobs (id, source_type, submitted_by, status, raw_r2_key) VALUES (?, 'file', ?, 'uploaded', ?)`,
  )
    .bind(jobId, user.id, r2Key)
    .run();

  return ok({ job_id: jobId, r2_key: r2Key, size: file.size, content_type: file.type || 'application/pdf' }, 201);
});

importRoutes.get('/import/jobs', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const rows = await c.env.DB.prepare(
    'SELECT id, source_type, submitted_by, status, raw_r2_key, error, created_at FROM import_jobs ORDER BY created_at DESC LIMIT 100',
  ).all<Record<string, unknown>>();
  const counts = await c.env.DB.prepare(
    'SELECT job_id, status, COUNT(*) AS total FROM import_drafts GROUP BY job_id, status',
  ).all<{ job_id: string; status: string; total: number }>();
  return ok({
    jobs: (rows.results ?? []).map((row) => ({
      ...row,
      draft_counts: (counts.results ?? [])
        .filter((count) => count.job_id === row.id)
        .reduce<Record<string, number>>((acc, count) => ({ ...acc, [count.status]: count.total }), {}),
    })),
  });
});

importRoutes.get('/import/drafts', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const status = new URL(c.req.url).searchParams.get('status');
  const statement = c.env.DB.prepare(
    `SELECT id, job_id, draft_type, payload_json, source_url, status, review_note, created_at FROM import_drafts
     ${status ? 'WHERE status = ?' : ''} ORDER BY created_at DESC LIMIT 200`,
  );
  const rows = status
    ? await statement.bind(status).all<Record<string, unknown>>()
    : await statement.all<Record<string, unknown>>();
  return ok({
    drafts: (rows.results ?? []).map((row) => ({
      ...row,
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
      payload_json: undefined,
    })),
  });
});

importRoutes.patch('/admin/import-drafts/:id', async (c) => {
  const user = await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, importReviewSchema);
  const draft = await c.env.DB.prepare('SELECT * FROM import_drafts WHERE id = ?')
    .bind(c.req.param('id'))
    .first<DraftRow>();
  if (!draft) throw new ApiError('NOT_FOUND', '草稿不存在');
  if (draft.status !== 'pending') throw new ApiError('CONFLICT', '该草稿已审核');

  const payload = {
    ...(JSON.parse(draft.payload_json) as Record<string, unknown>),
    ...(input.payload_patch ?? {}),
  };

  if (input.action === 'reject') {
    await c.env.DB.prepare(
      `UPDATE import_drafts SET status = 'rejected', reviewed_by = ?, review_note = ?, updated_at = datetime('now') WHERE id = ?`,
    )
      .bind(user.id, input.review_note ?? null, draft.id)
      .run();
    return ok({ id: draft.id, status: 'rejected' });
  }

  let createdId: string | null = null;

  if (draft.draft_type === 'question') {
    const parsed = questionCreateSchema.safeParse({ ...payload, status: undefined });
    if (!parsed.success) {
      throw new ApiError(
        'VALIDATION_FAIL',
        `草稿不能直接入库：${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`,
      );
    }
    await validateQuestionPayload(c.get('ports').repositories.subjects, parsed.data);
    createdId = `q_${randomHex(8)}`;
    const q = parsed.data;
    await c.env.DB.prepare(
      `INSERT INTO questions (id, subject_id, qualification, tier, paper_type, question_type, difficulty, source_type,
        source_ref, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json,
        mark_scheme_zh_json, grading_mode, rubric_key, status, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'approved', ?)`,
    )
      .bind(
        createdId,
        q.subject_id,
        q.qualification,
        q.tier ?? null,
        q.paper_type,
        q.question_type,
        q.difficulty ?? null,
        q.source_type ?? 'import',
        q.source_ref ?? null,
        q.stem_en,
        q.stem_zh,
        q.options_en_json ? JSON.stringify(q.options_en_json) : null,
        q.options_zh_json ? JSON.stringify(q.options_zh_json) : null,
        q.correct_answer ?? null,
        q.marks_max,
        q.mark_scheme_en_json ? JSON.stringify(q.mark_scheme_en_json) : null,
        q.mark_scheme_zh_json ? JSON.stringify(q.mark_scheme_zh_json) : null,
        q.grading_mode,
        q.rubric_key ?? null,
        user.id,
      )
      .run();
  } else if (draft.draft_type === 'lo') {
    if (!input.unit_id || !input.code) throw new ApiError('VALIDATION_FAIL', '批准知识点草稿必须提供 unit_id 与 code');
    const unit = await c.env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(input.unit_id).first<{ id: string }>();
    if (!unit) throw new ApiError('NOT_FOUND', '单元不存在');
    createdId = `lo_${randomHex(8)}`;
    await c.env.DB.prepare(
      `INSERT INTO learning_outcomes (id, unit_id, code, title_en, title_zh, content_en, content_zh, status)
       VALUES (?,?,?,?,?,?,?, 'approved')`,
    )
      .bind(
        createdId,
        input.unit_id,
        input.code,
        String(payload.title_en ?? input.code),
        String(payload.title_zh ?? ''),
        String(payload.content_en ?? ''),
        String(payload.content_zh ?? ''),
      )
      .run();
  } else {
    if (!payload.term_en) throw new ApiError('VALIDATION_FAIL', '词条草稿缺少 term_en');
    createdId = `v_${randomHex(8)}`;
    await c.env.DB.prepare(
      `INSERT INTO vocabulary (id, term_en, term_zh, definition_en, definition_zh, subject_code, source_type,
        translation_status, status, audio_status)
       VALUES (?,?,?,?,?,?, 'import', 'machine', 'approved', 'none')
       ON CONFLICT DO NOTHING`,
    )
      .bind(
        createdId,
        payload.term_en,
        payload.term_zh ?? null,
        payload.definition_en ?? null,
        payload.definition_zh ?? null,
        payload.subject_code ?? null,
      )
      .run();
  }

  await c.env.DB.prepare(
    `UPDATE import_drafts SET status = 'approved', reviewed_by = ?, review_note = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(user.id, input.review_note ?? null, draft.id)
    .run();

  return ok({ id: draft.id, status: 'approved', created_id: createdId });
});

/** 供审核界面确认题目是否真的入库 */
importRoutes.get('/admin/import-drafts/:id', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const draft = await c.env.DB.prepare('SELECT * FROM import_drafts WHERE id = ?')
    .bind(c.req.param('id'))
    .first<DraftRow>();
  if (!draft) throw new ApiError('NOT_FOUND', '草稿不存在');
  const question =
    draft.status === 'approved'
      ? await c.env.DB.prepare('SELECT * FROM questions WHERE source_type = ? ORDER BY created_at DESC LIMIT 1')
          .bind('import')
          .first<QuestionRow>()
      : null;
  return ok({
    draft: {
      ...draft,
      payload: JSON.parse(draft.payload_json) as Record<string, unknown>,
      payload_json: undefined,
    },
    related_question_id: question?.id ?? null,
  });
});
