import { Hono } from 'hono';
import {
  experimentCreateSchema,
  experimentQuerySchema,
  experimentScoreQuerySchema,
  experimentScoreSubmitSchema,
  experimentUpdateSchema,
} from '@camstudy/shared';
import type { Env } from '../env';
import type { AppPorts } from '../ports';
import { ApiError, fail, ok, parseJson, parseQuery } from '../lib/http';
import { getSessionUser, requireRole, requireUser, type SessionUser } from '../lib/auth';

const experimentRoutes = new Hono<{ Bindings: Env; Variables: { ports: AppPorts } }>();

// =============== 学生端（只读 published）= 注意：scores 必须在 :id 之前注册 ===============

/** GET /experiments 列表（学生只看 published；admin 能看全部） */
experimentRoutes.get('/experiments', async (c) => {
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const user = await getSessionUser(c);

  const rawQuery = c.req.query();
  const parsed = parseQuery(rawQuery, experimentQuerySchema);

  // 学生：强制 published
  let listQuery: { subject_id?: string; status?: 'draft' | 'published'; limit?: number } = {
    limit: parsed.limit ?? 100,
  };
  if (user?.role !== 'admin') {
    listQuery.status = 'published';
  } else if (parsed.status) {
    listQuery.status = parsed.status;
  }
  if (parsed.subject_id) listQuery.subject_id = parsed.subject_id;

  const items = await ctx.experiments.list(listQuery);
  return ok({ items, total: items.length });
});

/** GET /experiments/scores 查询（必须在 /experiments/:id 之前注册）
 *  - admin 可看全部；
 *  - 学生只能看自己的（后端强制覆盖 student_id）。
 *  - 未登录 → 401。
 */
experimentRoutes.get('/experiments/scores', async (c) => {
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const user = await requireUser(c);

  const rawQuery = c.req.query();
  const parsed = parseQuery(rawQuery, experimentScoreQuerySchema.partial());

  let listQuery: { experiment_id?: string; student_id?: string; limit?: number } = {
    limit: parsed.limit ?? 200,
  };
  if (user.role !== 'admin') {
    listQuery.student_id = user.id; // 强制覆盖
  } else {
    if (parsed.student_id) listQuery.student_id = parsed.student_id;
  }
  if (parsed.experiment_id) listQuery.experiment_id = parsed.experiment_id;

  const items = await ctx.experimentScores.list(listQuery);
  return ok({ items, total: items.length });
});

/** GET /experiments/:id 详情（学生看不到 draft） */
experimentRoutes.get('/experiments/:id', async (c) => {
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const user = await getSessionUser(c);
  const item = await ctx.experiments.getById(c.req.param('id'));
  if (!item) return fail('NOT_FOUND', '实验不存在');
  if (item.status === 'draft' && user?.role !== 'admin') {
    return fail('NOT_FOUND', '实验不存在（未发布）');
  }
  return ok({ item });
});

// =============== Admin CRUD ===============

/** POST /admin/experiments 创建 */
experimentRoutes.post('/admin/experiments', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const input = await parseJson(c.req.raw, experimentCreateSchema);

  // total_marks = rubric 各项 max_marks 之和
  const total_marks = input.rubric.reduce((sum, r) => sum + r.max_marks, 0);

  const created = await ctx.experiments.create({
    ...input,
    total_marks,
    learning_objective: null,
  });
  return ok({ item: created }, 201);
});

/** PATCH /admin/experiments/:id 更新 */
experimentRoutes.patch('/admin/experiments/:id', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const id = c.req.param('id');
  const patch = await parseJson(c.req.raw, experimentUpdateSchema);
  const existing = await ctx.experiments.getById(id);
  if (!existing) return fail('NOT_FOUND', '实验不存在');

  // rubric 变了重算 total_marks
  const mergedRubric = patch.rubric ?? existing.rubric;
  let total_marks = existing.total_marks;
  if (Array.isArray(mergedRubric)) {
    total_marks = (mergedRubric as Array<{ max_marks: number }>).reduce(
      (s, r) => s + Number(r.max_marks),
      0,
    );
  }

  const updated = await ctx.experiments.update(id, { ...(patch as any), total_marks });
  if (!updated) return fail('NOT_FOUND', '更新失败');
  return ok({ item: updated });
});

/** DELETE /admin/experiments/:id 删除 */
experimentRoutes.delete('/admin/experiments/:id', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const removed = await ports.repositories.experiments.delete(c.req.param('id'));
  if (!removed) return fail('NOT_FOUND', '实验不存在');
  return ok({ removed: true });
});

// =============== Admin 打分 + 查询 ===============

/** POST /admin/experiments/scores 给某学生的某实验打分 */
experimentRoutes.post('/admin/experiments/scores', async (c) => {
  const admin = await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const input = await parseJson(c.req.raw, experimentScoreSubmitSchema);

  const exp = await ctx.experiments.getById(input.experiment_id);
  if (!exp) return fail('NOT_FOUND', '实验不存在');

  let total = 0;
  for (const g of input.grade_json) total += Number(g.awarded);
  const score = await ctx.experimentScores.submit({
    experiment_id: input.experiment_id,
    student_id: input.student_id,
    grade_json: input.grade_json,
    total_marks: total,
    max_marks: exp.total_marks,
    notes: input.notes,
    graded_by: admin.id,
  });
  return ok({ item: score }, 201);
});

export { experimentRoutes };
export type { SessionUser };
