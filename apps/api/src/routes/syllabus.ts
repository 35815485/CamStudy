import { Hono } from 'hono';
import { loStatusSchema, loUpdateSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { getSessionUser, requireRole } from '../lib/auth';
import { getPublishedOutline } from '../services/subjectBuild';
import { mapQuestion, type QuestionRow } from '../services/questions';

export const syllabusRoutes = new Hono<AppEnv>();

syllabusRoutes.get('/subjects/:id/syllabus', async (c) => {
  const ports = c.get('ports');
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  // 学生端/词汇表只显示已通过（approved）的知识点；管理端需要看全部时用 /admin/subjects/:code/syllabus
  const includePending = isStaff && new URL(c.req.url).searchParams.get('include_pending') === '1';
  const subject = await ports.repositories.subjects.findDetailByIdOrCode(c.req.param('id'));
  if (!subject) throw new ApiError('NOT_FOUND', '科目不存在');

  const versionRows = await ports.repositories.subjects.listVersions(subject.id);
  const unitRows = await ports.repositories.syllabus.listUnits(subject.id);

  const units = [];
  for (const unit of unitRows) {
    const loRows = await ports.repositories.syllabus.listLearningOutcomes(unit.id, { onlyApproved: !includePending });
    units.push({
      id: unit.id,
      syllabus_version_id: unit.syllabus_version_id,
      parent_id: unit.parent_id,
      order_index: unit.order_index,
      title_en: unit.title_en,
      title_zh: unit.title_zh,
      los: loRows.map((lo) => ({
        id: lo.id,
        code: lo.code,
        title_en: lo.title_en,
        title_zh: lo.title_zh,
        tier_scope: lo.tier_scope,
        content_stage: lo.content_stage,
        status: lo.status,
      })),
    });
  }

  return ok({
    subject: {
      id: subject.id,
      code: subject.code,
      name_en: subject.name_en,
      name_zh: subject.name_zh,
      qualifications: JSON.parse(subject.qualification_set_json) as string[],
      has_tier: Boolean(subject.has_tier),
      grading_scale: subject.grading_scale,
      site_section: subject.site_section,
    },
    versions: versionRows.map((v) => ({
      id: v.id,
      version: v.version,
      exam_years: JSON.parse(v.exam_years_json) as string[],
      valid_from: v.valid_from,
      valid_to: v.valid_to,
    })),
    units,
  });
});

/** 管理员：当前已发布大纲（按 order_index 排列，含每个知识点的 status） */
syllabusRoutes.get('/admin/subjects/:code/syllabus', async (c) => {
  await requireRole(c, ['admin']);
  const { subjects } = c.get('ports').repositories;
  const subject = await subjects.findDetailByIdOrCode(c.req.param('code'));
  if (!subject) throw new ApiError('NOT_FOUND', '科目不存在');
  const units = await getPublishedOutline(c.get('ports'), subject.id);
  return ok({
    subject: { id: subject.id, code: subject.code, name_en: subject.name_en, name_zh: subject.name_zh },
    units,
  });
});

/** 管理员：单个知识点审核（approved / pending / rejected） */
syllabusRoutes.patch('/admin/los/:id/status', async (c) => {
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, loStatusSchema);
  const { syllabus } = c.get('ports').repositories;
  const lo = await syllabus.findLearningOutcome(c.req.param('id'));
  if (!lo) throw new ApiError('NOT_FOUND', '知识点不存在');
  await syllabus.updateLearningOutcomeStatus(lo.id, input.status);
  return ok({ id: lo.id, status: input.status });
});

/** 管理员：审核后编辑知识点（编号 / 中英标题 / 中英正文） */
syllabusRoutes.patch('/admin/los/:id', async (c) => {
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, loUpdateSchema);
  const { syllabus } = c.get('ports').repositories;
  const lo = await syllabus.findLearningOutcome(c.req.param('id'));
  if (!lo) throw new ApiError('NOT_FOUND', '知识点不存在');

  if (input.code && input.code !== lo.code) {
    const siblings = await syllabus.listLearningOutcomes(lo.unit_id);
    if (siblings.some((item) => item.id !== lo.id && item.code === input.code)) {
      throw new ApiError('CONFLICT', `编号 ${input.code} 在该单元已存在`);
    }
  }

  const patch: Parameters<typeof syllabus.updateLearningOutcome>[1] = {};
  if (input.code !== undefined) patch.code = input.code;
  if (input.title_en !== undefined) patch.title_en = input.title_en;
  if (input.title_zh !== undefined) patch.title_zh = input.title_zh || null;
  if (input.tier_scope !== undefined) patch.tier_scope = input.tier_scope;
  if (input.content_stage !== undefined) patch.content_stage = input.content_stage;
  if (input.content_en !== undefined) patch.content_en = input.content_en || null;
  if (input.content_zh !== undefined) patch.content_zh = input.content_zh || null;
  await syllabus.updateLearningOutcome(lo.id, patch);
  const updated = await syllabus.findLearningOutcome(lo.id);
  return ok({ lo: updated });
});

/** 管理员：审核后删除知识点（同时清掉题目关联与 H5P 挂接） */
syllabusRoutes.delete('/admin/los/:id', async (c) => {
  await requireRole(c, ['admin']);
  const { syllabus } = c.get('ports').repositories;
  const lo = await syllabus.findLearningOutcome(c.req.param('id'));
  if (!lo) throw new ApiError('NOT_FOUND', '知识点不存在');
  await syllabus.deleteLearningOutcome(lo.id);
  return ok({ id: lo.id, deleted: true });
});

/** 管理员：删除单元（同时删除该单元下全部知识点及题目关联、H5P 挂接） */
syllabusRoutes.delete('/admin/units/:id', async (c) => {
  await requireRole(c, ['admin']);
  const { syllabus } = c.get('ports').repositories;
  const unit = await syllabus.findUnit(c.req.param('id'));
  if (!unit) throw new ApiError('NOT_FOUND', '单元不存在');
  await syllabus.deleteUnit(unit.id);
  return ok({ id: unit.id, deleted: true });
});

/** 管理员：批量通过某科目全部待审核知识点 */
syllabusRoutes.post('/admin/subjects/:code/approve-los', async (c) => {
  await requireRole(c, ['admin']);
  const { subjects, syllabus } = c.get('ports').repositories;
  const subject = await subjects.findDetailByIdOrCode(c.req.param('code'));
  if (!subject) throw new ApiError('NOT_FOUND', '科目不存在');
  const approved = await syllabus.approvePendingLearningOutcomes(subject.id);
  return ok({ subject_code: subject.code, approved });
});

syllabusRoutes.get('/los/:id', async (c) => {
  const { subjects, syllabus } = c.get('ports').repositories;
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const lo = await syllabus.findLearningOutcome(c.req.param('id'));
  if (!lo) throw new ApiError('NOT_FOUND', '知识点不存在');
  if (lo.status !== 'approved' && !isStaff) throw new ApiError('NOT_FOUND', '知识点不存在');

  const unit = await syllabus.findUnit(lo.unit_id);
  const subject = unit ? await subjects.findDetailByIdOrCode(unit.subject_id) : null;

  return ok({
    lo: {
      id: lo.id,
      code: lo.code,
      title_en: lo.title_en,
      title_zh: lo.title_zh,
      tier_scope: lo.tier_scope,
      content_stage: lo.content_stage,
      content_en: lo.content_en,
      content_zh: lo.content_zh,
      status: lo.status,
      unit_id: lo.unit_id,
    },
    unit: unit ?? null,
    subject: subject
      ? { id: subject.id, code: subject.code, name_en: subject.name_en, name_zh: subject.name_zh, has_tier: Boolean(subject.has_tier) }
      : null,
  });
});

syllabusRoutes.get('/los/:id/questions', async (c) => {
  const { syllabus } = c.get('ports').repositories;
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const lo = await syllabus.findLearningOutcome(c.req.param('id'));
  if (!lo) throw new ApiError('NOT_FOUND', '知识点不存在');

  const unit = await syllabus.findUnitSubjectId(lo.unit_id);
  if (!unit) throw new ApiError('NOT_FOUND', '知识点所属单元不存在');

  const rows = await syllabus.listQuestionsByLearningOutcome(unit.subject_id, lo.id, { onlyApproved: !isStaff });

  return ok({
    lo_id: lo.id,
    lo_code: lo.code,
    questions: rows.map((row: QuestionRow) => mapQuestion(row, { includeAnswer: isStaff })),
  });
});
