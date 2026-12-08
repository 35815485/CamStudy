import { Hono } from 'hono';
import { gradeBoundarySetSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { AppPorts } from '../ports';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';

export const gradeBoundaryRoutes = new Hono<AppEnv>();

/** 把 subject_id / subject_code 统一解析成 subject_id，解析不到返回 404 */
async function resolveSubjectId(ports: AppPorts, subjectId?: string, subjectCode?: string): Promise<string> {
  const value = subjectId ?? subjectCode;
  if (!value) throw new ApiError('VALIDATION_FAIL', '需提供 subject_id 或 subject_code', 400);
  const subject = await ports.repositories.subjects.findByIdOrCode(value);
  if (!subject) throw new ApiError('NOT_FOUND', `科目不存在：${value}`, 404);
  return subject.id;
}

/**
 * GET /grade-boundaries?subject_id=&exam_series=&component=
 * 查询已录入的分数线档位（登录用户可读）。没有数据时返回空数组，不补默认值。
 */
gradeBoundaryRoutes.get('/grade-boundaries', async (c) => {
  await requireUser(c);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;
  const subjectIdRaw = params.get('subject_id') ?? params.get('subject_code') ?? undefined;

  let subjectId: string | undefined;
  if (subjectIdRaw) subjectId = await resolveSubjectId(ports, params.get('subject_id') ?? undefined, params.get('subject_code') ?? undefined);

  const boundaries = await ports.repositories.gradeBoundaries.list({
    subjectId,
    examSeries: params.get('exam_series') ?? undefined,
    component: params.get('component') ?? undefined,
  });
  return ok({ boundaries }, 200);
});

/**
 * PUT /admin/grade-boundaries
 * 整体替换某个「科目 + 考季 + 组件」下的全套档位（幂等）。
 */
gradeBoundaryRoutes.put('/admin/grade-boundaries', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, gradeBoundarySetSchema);

  const subjectId = await resolveSubjectId(ports, input.subject_id, input.subject_code);
  const bands = input.bands.map((band) => ({
    id: `gb_${randomHex(8)}`,
    grade: band.grade,
    min_marks: band.min_marks ?? null,
    min_percent: band.min_percent ?? null,
  }));

  const inserted = await ports.repositories.gradeBoundaries.replaceSet({
    subjectId,
    qualification: input.qualification,
    examSeries: input.exam_series,
    component: input.component,
    maxMarks: input.max_marks ?? null,
    source: input.source,
    note: input.note ?? null,
    bands,
  });

  return ok(
    {
      subject_id: subjectId,
      exam_series: input.exam_series,
      component: input.component,
      inserted,
    },
    200,
  );
});

/**
 * DELETE /admin/grade-boundaries?subject_id=&exam_series=&component=
 * 删除某组合的全套档位（用于撤回误录数据）。
 */
gradeBoundaryRoutes.delete('/admin/grade-boundaries', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;
  const subjectId = await resolveSubjectId(
    ports,
    params.get('subject_id') ?? undefined,
    params.get('subject_code') ?? undefined,
  );
  const examSeries = params.get('exam_series');
  const component = params.get('component');
  if (!examSeries || !component) {
    throw new ApiError('VALIDATION_FAIL', '需提供 exam_series 与 component', 400);
  }

  const removed = await ports.repositories.gradeBoundaries.removeSet({ subjectId, examSeries, component });
  return ok({ subject_id: subjectId, exam_series: examSeries, component, removed }, 200);
});
