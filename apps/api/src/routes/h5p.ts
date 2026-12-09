import { Hono } from 'hono';
import { z } from 'zod';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import type { AppEnv } from '../env';

export const h5pRoutes = new Hono<AppEnv>();

// -------- Schema --------

const h5pLibraryEnum = z.enum([
  'H5P.ImageHotspotQuestion',
  'H5P.DragText',
  'H5P.Chart',
  'H5P.MultiChoice',
  'H5P.SingleChoiceSet',
  'H5P.BranchingScenario',
  'H5P.CoursePresentation',
  'H5P.MemoryGame',
  'H5P.Flashcards',
]);

const h5pContentCreateSchema = z.object({
  subject_id: z.string().trim().min(1),
  lo_id: z.string().trim().min(1).nullish(),
  title_en: z.string().trim().min(1).max(200),
  title_zh: z.string().trim().min(1).max(200),
  description_en: z.string().trim().max(2000).nullish(),
  description_zh: z.string().trim().max(2000).nullish(),
  library: h5pLibraryEnum,
  /** H5P content.json 字符串——服务端收到后写 R2，D1 只存 key */
  content_json: z.string().min(10, 'content_json 过短').max(1_000_000),
  h5p_archive_json: z.string().max(10_000_000).nullish(),
  tags_json: z.array(z.string().trim().min(1).max(40)).default([]),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('intermediate'),
  vocab_ids_json: z.array(z.string().min(1)).default([]),
});

const h5pContentUpdateSchema = h5pContentCreateSchema
  .partial()
  .omit({ content_json: true }) // 更新接口不让改 content_json——要改内容请删了重建（或后续加 patch-content 端点）
  .extend({
    status: z.enum(['draft', 'pending', 'approved', 'rejected']).optional(),
    /** 更新时如提供新 content_json，后端替换 R2 对象 */
    content_json: z.string().min(10).max(1_000_000).optional(),
  });

const bulkStatusSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
  status: z.enum(['draft', 'pending', 'approved', 'rejected']),
});

const xapiSubmitSchema = z.object({
  h5p_content_id: z.string().min(1),
  xapi_json: z.string().min(10).max(100_000),
  score: z.number().nonnegative().optional(),
  max_score: z.number().nonnegative().optional(),
  interaction_type: z.string().trim().max(80).optional(),
  completed: z.boolean().default(true),
  session_id: z.string().trim().max(80).optional(),
});

// -------- Helpers --------

/**
 * 统一生成 H5P R2 key，路径：h5p/{subject_code}/{random}.json
 * 把 subject_code 编进路径方便后续按科目批量清理。
 */
function makeH5pR2Key(subjectCode: string, suffix: string): string {
  return `h5p/${subjectCode}/${suffix}.json`;
}

function buildPublicItem(row: any, contentUrl: string | null) {
  return {
    id: row.id,
    subject_id: row.subject_id,
    lo_id: row.lo_id,
    title_en: row.title_en,
    title_zh: row.title_zh,
    description_en: row.description_en,
    description_zh: row.description_zh,
    library: row.library,
    content_size: row.content_size,
    content_url: contentUrl, // 指向 /api/v1/h5p/content/:id/raw（Worker 代理，不暴露桶直链）
    tags: JSON.parse(row.tags_json || '[]'),
    difficulty: row.difficulty,
    vocab_ids: JSON.parse(row.vocab_ids_json || '[]'),
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ==================== H5P 内容 CRUD ====================

/**
 * GET /h5p/content
 * 列出 H5P 互动内容。学生只看 approved；admin 可查全部。
 * 注意：不返回 content_json 本体，只给 content_url（R2 代理）。
 */
h5pRoutes.get('/h5p/content', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;

  const isAdmin = user.role === 'admin';
  const statusParam = params.get('status');
  const status = statusParam ?? (isAdmin ? undefined : 'approved');

  const subjectIdRaw = params.get('subject_id') ?? params.get('subject_code') ?? undefined;
  let subjectId: string | undefined;
  let subjectCode: string | undefined;
  if (subjectIdRaw) {
    const subject = await ports.repositories.subjects.findByIdOrCode(subjectIdRaw);
    if (!subject) throw new ApiError('NOT_FOUND', `科目不存在：${subjectIdRaw}`, 404);
    subjectId = subject.id;
    subjectCode = subject.code;
  }

  const limitRaw = params.get('limit');
  const limit = limitRaw ? Math.min(Math.max(parseInt(limitRaw, 10) || 20, 1), 100) : undefined;

  const rows = await ports.repositories.h5pContent.list({
    subject_id: subjectId,
    lo_id: params.get('lo_id') ?? undefined,
    library: params.get('library') ?? undefined,
    status: status as any,
    difficulty: params.get('difficulty') ?? undefined,
    limit,
  });

  const items = rows.map((row) =>
    buildPublicItem(row, row.h5p_r2_key ? `/api/v1/h5p/content/${row.id}/raw` : null),
  );

  return ok({ items, total: items.length });
});

/**
 * GET /h5p/content/:id
 * 单个 H5P 内容元数据。返回 content_url 指向 /raw 代理端点，前端按需拉 content.json。
 */
h5pRoutes.get('/h5p/content/:id', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const row = await ports.repositories.h5pContent.findById(id);
  if (!row) throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);

  if (row.status !== 'approved' && user.role !== 'admin') {
    throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);
  }

  return ok({
    item: buildPublicItem(
      row,
      row.h5p_r2_key ? `/api/v1/h5p/content/${id}/raw` : null,
    ),
  });
});

/**
 * GET /h5p/content/:id/raw
 * R2 代理：返回 content.json。不暴露桶直链；内容不存在即 404。
 * 权限同详情端点（学生只能拿 approved 的）。
 */
h5pRoutes.get('/h5p/content/:id/raw', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const row = await ports.repositories.h5pContent.findById(id);
  if (!row) throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);
  if (row.status !== 'approved' && user.role !== 'admin') {
    throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);
  }
  if (!row.h5p_r2_key) throw new ApiError('NOT_FOUND', '该 H5P 内容暂未就绪', 404);

  const object = await ports.blob.get(row.h5p_r2_key);
  if (!object) throw new ApiError('NOT_FOUND', 'content.json 对象不存在', 404);

  const headers = new Headers();
  headers.set('content-type', object.contentType ?? 'application/json; charset=utf-8');
  headers.set('cache-control', 'public, max-age=3600');
  if (object.size) headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
});

/**
 * POST /admin/h5p/content
 * 创建 H5P 互动内容：content_json 写 R2 → D1 存元数据 + h5p_r2_key。
 * 默认 status=pending，审核通过后对学生可见。
 */
h5pRoutes.post('/admin/h5p/content', async (c) => {
  const user = await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, h5pContentCreateSchema);

  const subject = await ports.repositories.subjects.findByIdOrCode(input.subject_id);
  if (!subject) throw new ApiError('NOT_FOUND', `科目不存在：${input.subject_id}`, 404);

  // 1. content.json 写 R2
  const r2Key = makeH5pR2Key(subject.code, `h5p_${randomHex(8)}`);
  const contentBytes = new TextEncoder().encode(input.content_json).buffer as ArrayBuffer;
  await ports.blob.put(r2Key, contentBytes, { contentType: 'application/json' });

  // 2. D1 存元数据 + key
  const row = await ports.repositories.h5pContent.create({
    subjectId: subject.id,
    loId: input.lo_id ?? null,
    titleEn: input.title_en,
    titleZh: input.title_zh,
    descriptionEn: input.description_en ?? null,
    descriptionZh: input.description_zh ?? null,
    library: input.library,
    h5pR2Key: r2Key,
    tags: input.tags_json,
    difficulty: input.difficulty,
    vocabIds: input.vocab_ids_json,
    contentSize: contentBytes.byteLength,
    status: 'pending',
    createdBy: user.id,
  });

  return ok({ id: row.id, status: row.status, content_url: `/api/v1/h5p/content/${row.id}/raw` }, 201);
});

/**
 * PATCH /admin/h5p/content/bulk-status
 * 批量审核（approve/reject/draft/pending）。
 * ⚠️ 必须注册在 `/admin/h5p/content/:id` **之前**，否则 Hono 先匹配动态段。
 */
h5pRoutes.patch('/admin/h5p/content/bulk-status', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, bulkStatusSchema);

  const updated = await ports.repositories.h5pContent.bulkUpdateStatus(input.ids, input.status);
  return ok({ ids: input.ids, status: input.status, updated });
});

/**
 * PATCH /admin/h5p/content/:id
 * 更新元数据；如携带 content_json 则替换 R2 对象。
 * 必须注册在 bulk-status **之后**。
 */
h5pRoutes.patch('/admin/h5p/content/:id', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const existing = await ports.repositories.h5pContent.findById(id);
  if (!existing) throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);

  const input = await parseJson(c.req.raw, h5pContentUpdateSchema);

  // 如传了新 content_json，替换 R2 对象（key 沿用原来的，避免 D1 还要改）
  let newR2Key: string | undefined;
  let newContentSize: number | undefined;
  if (input.content_json !== undefined && existing.h5p_r2_key) {
    const contentBytes = new TextEncoder().encode(input.content_json).buffer as ArrayBuffer;
    await ports.blob.put(existing.h5p_r2_key, contentBytes, { contentType: 'application/json' });
    newR2Key = existing.h5p_r2_key;
    newContentSize = contentBytes.byteLength;
  }

  const updated = await ports.repositories.h5pContent.update(id, {
    titleEn: input.title_en,
    titleZh: input.title_zh,
    descriptionEn: input.description_en,
    descriptionZh: input.description_zh,
    library: input.library,
    tags: input.tags_json,
    difficulty: input.difficulty,
    vocabIds: input.vocab_ids_json,
    h5pR2Key: newR2Key,
    contentSize: newContentSize,
    status: input.status,
  });

  if (!updated) throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);
  return ok({ id: updated.id, updated_at: updated.updated_at });
});

/**
 * DELETE /admin/h5p/content/:id
 * 删除 H5P 内容：D1 记录级联删除 h5p_results；**同时清理 R2 对象**。
 */
h5pRoutes.delete('/admin/h5p/content/:id', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const row = await ports.repositories.h5pContent.findById(id);
  if (!row) throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);

  // 1. D1 删除（级联 h5p_results）
  const removed = await ports.repositories.h5pContent.remove(id);

  // 2. 清理 R2 对象（content.json + archive zip，有则删）
  const deletedR2: string[] = [];
  if (row.h5p_r2_key) {
    try {
      await ports.blob.delete(row.h5p_r2_key);
      deletedR2.push(row.h5p_r2_key);
    } catch {
      // R2 删除失败不阻塞——D1 记录已删干净，R2 残留可忽略
    }
  }
  if (row.h5p_archive_r2_key) {
    try {
      await ports.blob.delete(row.h5p_archive_r2_key);
      deletedR2.push(row.h5p_archive_r2_key);
    } catch {
      // ignore
    }
  }

  return ok({ id, removed, deleted_r2_keys: deletedR2 });
});

// ==================== xAPI 结果 ====================

/**
 * POST /h5p/results
 * 学生完成 H5P interaction 后回传 xAPI 结果。
 */
h5pRoutes.post('/h5p/results', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, xapiSubmitSchema);

  const content = await ports.repositories.h5pContent.findById(input.h5p_content_id);
  if (!content) throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);
  if (content.status !== 'approved' && user.role !== 'admin') {
    throw new ApiError('VALIDATION_FAIL', '该 H5P 内容尚未审核', 400);
  }

  const result = await ports.repositories.h5pResults.submit({
    h5pContentId: input.h5p_content_id,
    studentId: user.id,
    xapiJson: input.xapi_json,
    score: input.score ?? null,
    maxScore: input.max_score ?? null,
    interactionType: input.interaction_type ?? null,
    completed: input.completed,
    sessionId: input.session_id ?? null,
  });

  return ok({ id: result.id, created_at: result.created_at }, 201);
});

/**
 * GET /h5p/results?h5p_content_id=&student_id=
 * 结果历史。学生只能查自己的；admin 可查全部。
 */
h5pRoutes.get('/h5p/results', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;

  const h5pContentId = params.get('h5p_content_id') ?? undefined;
  let studentId = params.get('student_id') ?? undefined;
  if (user.role !== 'admin') studentId = user.id;

  const limitRaw = params.get('limit');
  const limit = limitRaw ? Math.min(Math.max(parseInt(limitRaw, 10) || 20, 1), 50) : undefined;

  const rows = await ports.repositories.h5pResults.list({ h5pContentId, studentId, limit });
  return ok({
    items: rows.map((r) => ({
      id: r.id,
      h5p_content_id: r.h5p_content_id,
      score: r.score,
      max_score: r.max_score,
      interaction_type: r.interaction_type,
      completed: Boolean(r.completed),
      created_at: r.created_at,
    })),
  });
});

/**
 * GET /h5p/content/:id/stats
 * D1 原生聚合，Worker 只做 I/O。
 */
h5pRoutes.get('/h5p/content/:id/stats', async (c) => {
  await requireUser(c);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const content = await ports.repositories.h5pContent.findById(id);
  if (!content) throw new ApiError('NOT_FOUND', 'H5P 内容不存在', 404);

  const stats = await ports.repositories.h5pResults.getStats(id);
  return ok({ content_id: id, ...stats });
});

// ==================== AI [[LAB:key]] 标记解析 ====================

h5pRoutes.post('/h5p/resolve-labels', async (c) => {
  await requireUser(c);
  const ports = c.get('ports');
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
  const text = (body.text as string) ?? '';
  const subjectCode = (body.subject_code as string) ?? undefined;

  const labelRegex = /\[\[LAB:([^\]]+)\]\]/g;
  const matches = text.matchAll(labelRegex);
  const keys = [...new Set([...matches].map((m) => m[1]))];

  if (!keys.length) return ok({ resolved: false, replacements: {}, html: text });

  const subjectId = subjectCode
    ? (await ports.repositories.subjects.findByIdOrCode(subjectCode))?.id
    : undefined;

  const replacements: Record<string, { h5p_content_id: string; library: string; title_en: string }> = {};
  for (const key of keys) {
    const allContent = await ports.repositories.h5pContent.list({
      subject_id: subjectId,
      status: 'approved',
      limit: 20,
    });
    const normalizedKey = key.toLowerCase();
    const found = allContent.find(
      (item) =>
        item.title_en.toLowerCase().includes(normalizedKey) ||
        item.title_zh.includes(key) ||
        JSON.parse(item.tags_json || '[]').some((t: string) => t.toLowerCase() === normalizedKey),
    );
    if (found) {
      replacements[key] = {
        h5p_content_id: found.id,
        library: found.library,
        title_en: found.title_en,
      };
    }
  }

  let html = text;
  for (const key of keys) {
    if (replacements[key]) {
      html = html.replaceAll(
        `[[LAB:${key}]]`,
        `<span class="h5p-placeholder" data-h5p-id="${replacements[key].h5p_content_id}" data-key="${key}">🎯 ${replacements[key].title_en}</span>`,
      );
    } else {
      html = html.replaceAll(`[[LAB:${key}]]`, `<!-- H5P 未匹配: ${key} -->`);
    }
  }

  return ok({ resolved: Object.keys(replacements).length > 0, replacements, html });
});
