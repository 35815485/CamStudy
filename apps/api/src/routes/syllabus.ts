import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { ApiError, ok } from '../lib/http';
import { getSessionUser } from '../lib/auth';
import { mapQuestion, type QuestionRow } from '../services/questions';

export const syllabusRoutes = new Hono<AppEnv>();

syllabusRoutes.get('/subjects/:id/syllabus', async (c) => {
  const ports = c.get('ports');
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const subject = await ports.repositories.subjects.findDetailByIdOrCode(c.req.param('id'));
  if (!subject) throw new ApiError('NOT_FOUND', '科目不存在');

  const versionRows = await ports.repositories.subjects.listVersions(subject.id);
  const unitRows = await ports.repositories.syllabus.listUnits(subject.id);

  const units = [];
  for (const unit of unitRows) {
    const loRows = await ports.repositories.syllabus.listLearningOutcomes(unit.id, { onlyApproved: !isStaff });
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
