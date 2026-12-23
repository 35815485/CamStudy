import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import type { AppPorts } from '../ports';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';

export const knowledgeRoutes = new Hono<AppEnv>();

// -------- Schema --------

const mappingStatusEnum = z.enum(['pending', 'approved', 'rejected']);
const matchTypeEnum = z.enum(['exact', 'partial', 'extension']);

const sourceCreateSchema = z.object({
  subject_id: z.string().trim().min(1).nullish(),
  subject_code: z.string().trim().min(1).nullish(),
  name: z.string().trim().min(1).max(200),
  source_type: z.enum(['textbook', 'platform', 'taxonomy', 'other']).default('other'),
  base_url: z.string().trim().max(500).nullish(),
  license_note: z.string().trim().max(500).nullish(),
});

const nodeCreateSchema = z.object({
  subject_id: z.string().trim().min(1).nullish(),
  subject_code: z.string().trim().min(1).nullish(),
  code: z.string().trim().min(1).max(80),
  title_en: z.string().trim().min(1).max(300),
  title_zh: z.string().trim().max(300).nullish(),
  stage: z.string().trim().max(80).nullish(),
});

const syncNodesSchema = z.object({
  subject_id: z.string().trim().min(1).nullish(),
  subject_code: z.string().trim().min(1).nullish(),
});

const mappingCreateSchema = z.object({
  node_id: z.string().trim().min(1),
  source_id: z.string().trim().min(1),
  source_locator: z.string().trim().max(200).default(''),
  source_title: z.string().trim().max(300).nullish(),
  source_url: z.string().trim().max(500).nullish(),
  match_type: matchTypeEnum.default('partial'),
  confidence: z.coerce.number().int().min(0).max(100).default(0),
  status: mappingStatusEnum.default('pending'),
  note: z.string().trim().max(1000).nullish(),
});

const mappingUpdateSchema = z.object({
  node_id: z.string().trim().min(1).optional(),
  source_id: z.string().trim().min(1).optional(),
  source_locator: z.string().trim().max(200).optional(),
  source_title: z.string().trim().max(300).nullish(),
  source_url: z.string().trim().max(500).nullish(),
  match_type: matchTypeEnum.optional(),
  confidence: z.coerce.number().int().min(0).max(100).optional(),
  status: mappingStatusEnum.optional(),
  note: z.string().trim().max(1000).nullish(),
});

const reviewSchema = z.object({
  status: mappingStatusEnum,
});

const bulkReviewSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
  status: mappingStatusEnum,
});

// -------- Helpers --------

async function resolveSubjectId(ports: AppPorts, subjectId?: string | null, subjectCode?: string | null): Promise<string | undefined> {
  const value = subjectId ?? subjectCode;
  if (!value) return undefined;
  const subject = await ports.repositories.subjects.findByIdOrCode(value);
  if (!subject) throw new ApiError('NOT_FOUND', `科目不存在：${value}`, 404);
  return subject.id;
}

function clampLimit(raw: string | null, max = 500): number | undefined {
  if (!raw) return undefined;
  const n = parseInt(raw, 10);
  if (Number.isNaN(n)) return undefined;
  return Math.min(Math.max(n, 1), max);
}

// ==================== 后台：节点 ====================

/**
 * POST /admin/knowledge/sync-nodes
 * 把已通过的剑桥知识点（learning_outcomes）同步成映射节点；幂等。
 */
knowledgeRoutes.post('/admin/knowledge/sync-nodes', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const raw = await c.req.json().catch(() => ({}));
  const input = syncNodesSchema.parse(raw ?? {});
  const subjectId = await resolveSubjectId(ports, input.subject_id, input.subject_code);
  const created = await ports.repositories.knowledge.syncNodesFromLearningOutcomes(subjectId);
  return ok({ created }, 200);
});

/**
 * GET /admin/knowledge/nodes?subject_code=&q=&limit=
 * 节点列表，带各状态的映射数量。
 */
knowledgeRoutes.get('/admin/knowledge/nodes', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;
  const subjectId = await resolveSubjectId(ports, params.get('subject_id'), params.get('subject_code'));
  const nodes = await ports.repositories.knowledge.listNodes({
    subjectId,
    q: params.get('q') ?? undefined,
    limit: clampLimit(params.get('limit'), 2000),
  });
  return ok({ nodes, total: nodes.length }, 200);
});

/** POST /admin/knowledge/nodes —— 手工新增节点（非大纲知识点可用） */
knowledgeRoutes.post('/admin/knowledge/nodes', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, nodeCreateSchema);
  const subjectId = await resolveSubjectId(ports, input.subject_id, input.subject_code);
  if (!subjectId) throw new ApiError('VALIDATION_FAIL', '需提供 subject_id 或 subject_code', 400);
  const existing = await ports.repositories.knowledge.findNodeBySubjectCode(subjectId, input.code);
  if (existing) throw new ApiError('DUPLICATE', `该科目下已存在节点编号 ${input.code}`, 409);
  const node = await ports.repositories.knowledge.createNode({
    id: `kn_${randomHex(8)}`,
    subjectId,
    code: input.code,
    titleEn: input.title_en,
    titleZh: input.title_zh ?? null,
    stage: input.stage ?? null,
  });
  return ok({ node }, 201);
});

// ==================== 后台：来源 ====================

/** GET /admin/knowledge/sources?subject_code= */
knowledgeRoutes.get('/admin/knowledge/sources', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;
  const subjectId = await resolveSubjectId(ports, params.get('subject_id'), params.get('subject_code'));
  const sources = await ports.repositories.knowledge.listSources(subjectId);
  return ok({ sources, total: sources.length }, 200);
});

/** POST /admin/knowledge/sources —— 登记来源（教材 / 平台 / 课标分类） */
knowledgeRoutes.post('/admin/knowledge/sources', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, sourceCreateSchema);
  const subjectId = await resolveSubjectId(ports, input.subject_id, input.subject_code);
  const source = await ports.repositories.knowledge.createSource({
    id: `ks_${randomHex(8)}`,
    subjectId: subjectId ?? null,
    name: input.name,
    sourceType: input.source_type,
    baseUrl: input.base_url ?? null,
    licenseNote: input.license_note ?? null,
  });
  return ok({ source }, 201);
});

/** DELETE /admin/knowledge/sources/:id —— 删除来源（同时级联删除其映射） */
knowledgeRoutes.delete('/admin/knowledge/sources/:id', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const removed = await ports.repositories.knowledge.removeSource(id);
  if (!removed) throw new ApiError('NOT_FOUND', '来源不存在', 404);
  return ok({ id, removed }, 200);
});

// ==================== 后台：映射校对 ====================

/** GET /admin/knowledge/mappings?status=&subject_code=&node_id=&source_id=&match_type=&q=&limit= */
knowledgeRoutes.get('/admin/knowledge/mappings', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;
  const statusRaw = params.get('status');
  const matchRaw = params.get('match_type');
  const subjectId = await resolveSubjectId(ports, params.get('subject_id'), params.get('subject_code'));
  const mappings = await ports.repositories.knowledge.listMappings({
    nodeId: params.get('node_id') ?? undefined,
    subjectId,
    sourceId: params.get('source_id') ?? undefined,
    status: statusRaw && mappingStatusEnum.safeParse(statusRaw).success ? (statusRaw as 'pending' | 'approved' | 'rejected') : undefined,
    matchType: matchRaw && matchTypeEnum.safeParse(matchRaw).success ? (matchRaw as 'exact' | 'partial' | 'extension') : undefined,
    q: params.get('q') ?? undefined,
    limit: clampLimit(params.get('limit')),
  });
  const stats = await ports.repositories.knowledge.mappingStats();
  return ok({ mappings, stats, total: mappings.length }, 200);
});

/** POST /admin/knowledge/mappings —— 新增映射（默认 pending，需人工校对） */
knowledgeRoutes.post('/admin/knowledge/mappings', async (c) => {
  const user = await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, mappingCreateSchema);
  const node = await ports.repositories.knowledge.findNodeById(input.node_id);
  if (!node) throw new ApiError('NOT_FOUND', '节点不存在', 404);
  const source = await ports.repositories.knowledge.findSourceById(input.source_id);
  if (!source) throw new ApiError('NOT_FOUND', '来源不存在', 404);
  try {
    const mapping = await ports.repositories.knowledge.createMapping({
      id: `km_${randomHex(8)}`,
      nodeId: input.node_id,
      sourceId: input.source_id,
      sourceLocator: input.source_locator ?? '',
      sourceTitle: input.source_title ?? null,
      sourceUrl: input.source_url ?? null,
      matchType: input.match_type,
      confidence: input.confidence,
      status: input.status,
      note: input.note ?? null,
      reviewedBy: input.status === 'pending' ? null : user.id,
    });
    return ok({ mapping }, 201);
  } catch (e) {
    if (String(e).toUpperCase().includes('UNIQUE')) {
      throw new ApiError('DUPLICATE', '同一节点 + 来源 + 位置 的映射已存在', 409);
    }
    throw e;
  }
});

/**
 * PATCH /admin/knowledge/mappings/bulk-review
 * 批量通过 / 驳回。必须注册在 /:id 之前。
 */
knowledgeRoutes.patch('/admin/knowledge/mappings/bulk-review', async (c) => {
  const user = await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, bulkReviewSchema);
  const updated = await ports.repositories.knowledge.bulkReviewMappings(input.ids, input.status, user.id);
  return ok({ ids: input.ids, status: input.status, updated }, 200);
});

/** PATCH /admin/knowledge/mappings/:id —— 编辑映射内容 */
knowledgeRoutes.patch('/admin/knowledge/mappings/:id', async (c) => {
  const user = await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const existing = await ports.repositories.knowledge.findMappingById(id);
  if (!existing) throw new ApiError('NOT_FOUND', '映射不存在', 404);
  const input = await parseJson(c.req.raw, mappingUpdateSchema);
  try {
    const mapping = await ports.repositories.knowledge.updateMapping(id, {
      nodeId: input.node_id,
      sourceId: input.source_id,
      sourceLocator: input.source_locator,
      sourceTitle: input.source_title,
      sourceUrl: input.source_url,
      matchType: input.match_type,
      confidence: input.confidence,
      status: input.status,
      note: input.note,
      reviewedBy: user.id,
    });
    return ok({ mapping }, 200);
  } catch (e) {
    if (String(e).toUpperCase().includes('UNIQUE')) {
      throw new ApiError('DUPLICATE', '同一节点 + 来源 + 位置 的映射已存在', 409);
    }
    throw e;
  }
});

/** PATCH /admin/knowledge/mappings/:id/review —— 单个通过 / 驳回 / 退回待校对 */
knowledgeRoutes.patch('/admin/knowledge/mappings/:id/review', async (c) => {
  const user = await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const existing = await ports.repositories.knowledge.findMappingById(id);
  if (!existing) throw new ApiError('NOT_FOUND', '映射不存在', 404);
  const input = await parseJson(c.req.raw, reviewSchema);
  const mapping = await ports.repositories.knowledge.reviewMapping(id, input.status, user.id);
  return ok({ mapping }, 200);
});

/** DELETE /admin/knowledge/mappings/:id */
knowledgeRoutes.delete('/admin/knowledge/mappings/:id', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const removed = await ports.repositories.knowledge.removeMapping(id);
  if (!removed) throw new ApiError('NOT_FOUND', '映射不存在', 404);
  return ok({ id, removed }, 200);
});

// ==================== 学生端：只读已通过 ====================

/**
 * GET /knowledge/mappings?subject_code=&lo_id=&node_id=
 * 学生端只返回 approved 的映射（未校对的 pending / rejected 不可见）。
 */
knowledgeRoutes.get('/knowledge/mappings', async (c) => {
  await requireUser(c);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;
  // 允许用 lo_id 直接查（对应 knowledge_nodes.lo_id）
  let nodeId = params.get('node_id') ?? undefined;
  const loId = params.get('lo_id');
  if (!nodeId && loId) {
    const nodes = await ports.repositories.knowledge.listNodes({ limit: 2000 });
    nodeId = nodes.find((n) => n.lo_id === loId)?.id;
    if (!nodeId) return ok({ mappings: [] }, 200);
  }
  const subjectId = await resolveSubjectId(ports, params.get('subject_id'), params.get('subject_code'));
  const mappings = await ports.repositories.knowledge.listMappings({
    nodeId,
    subjectId,
    status: 'approved',
    limit: clampLimit(params.get('limit'), 200),
  });
  return ok({ mappings, total: mappings.length }, 200);
});
