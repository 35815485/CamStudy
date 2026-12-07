import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { ApiError, ok } from '../lib/http';
import { getSessionUser } from '../lib/auth';
import { mapQuestion, type QuestionRow } from '../services/questions';

export const syllabusRoutes = new Hono<AppEnv>();

interface SubjectRow {
  id: string;
  code: string;
  name_en: string;
  name_zh: string | null;
  qualification_set_json: string;
  has_tier: number;
  grading_scale: string | null;
  site_section: string | null;
}

interface UnitRow {
  id: string;
  subject_id: string;
  syllabus_version_id: string | null;
  parent_id: string | null;
  order_index: number;
  title_en: string;
  title_zh: string | null;
}

interface LoRow {
  id: string;
  unit_id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  tier_scope: string | null;
  content_stage: string | null;
  content_en: string | null;
  content_zh: string | null;
  status: string;
}

async function findSubject(env: AppEnv['Bindings'], idOrCode: string): Promise<SubjectRow | null> {
  return env.DB.prepare(
    `SELECT s.id, s.code, s.name_en, s.name_zh, s.qualification_set_json, s.has_tier, s.grading_scale, sc.site_section
     FROM subjects s LEFT JOIN subject_codes sc ON sc.code = s.code WHERE s.id = ? OR s.code = ?`,
  )
    .bind(idOrCode, idOrCode)
    .first<SubjectRow>();
}

syllabusRoutes.get('/subjects/:id/syllabus', async (c) => {
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const subject = await findSubject(c.env, c.req.param('id'));
  if (!subject) throw new ApiError('NOT_FOUND', '科目不存在');

  const versionRows = await c.env.DB.prepare(
    'SELECT id, version, exam_years_json, valid_from, valid_to FROM syllabus_versions WHERE subject_id = ? ORDER BY valid_from',
  )
    .bind(subject.id)
    .all<{ id: string; version: string; exam_years_json: string; valid_from: string | null; valid_to: string | null }>();

  const unitRows = await c.env.DB.prepare(
    'SELECT id, subject_id, syllabus_version_id, parent_id, order_index, title_en, title_zh FROM units WHERE subject_id = ? ORDER BY order_index, id',
  )
    .bind(subject.id)
    .all<UnitRow>();

  const units = [];
  for (const unit of unitRows.results ?? []) {
    const loStatement = c.env.DB.prepare(
      `SELECT id, unit_id, code, title_en, title_zh, tier_scope, content_stage, content_en, content_zh, status
       FROM learning_outcomes WHERE unit_id = ? ${isStaff ? '' : "AND status = 'approved'"} ORDER BY code`,
    );
    const loRows = await loStatement.bind(unit.id).all<LoRow>();
    units.push({
      id: unit.id,
      syllabus_version_id: unit.syllabus_version_id,
      parent_id: unit.parent_id,
      order_index: unit.order_index,
      title_en: unit.title_en,
      title_zh: unit.title_zh,
      los: (loRows.results ?? []).map((lo) => ({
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
    versions: (versionRows.results ?? []).map((v) => ({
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
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const lo = await c.env.DB.prepare('SELECT * FROM learning_outcomes WHERE id = ?').bind(c.req.param('id')).first<LoRow>();
  if (!lo) throw new ApiError('NOT_FOUND', '知识点不存在');
  if (lo.status !== 'approved' && !isStaff) throw new ApiError('NOT_FOUND', '知识点不存在');

  const unit = await c.env.DB.prepare('SELECT id, subject_id, title_en, title_zh FROM units WHERE id = ?')
    .bind(lo.unit_id)
    .first<{ id: string; subject_id: string; title_en: string; title_zh: string | null }>();
  const subject = unit ? await findSubject(c.env, unit.subject_id) : null;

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
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const lo = await c.env.DB.prepare('SELECT id, unit_id, code, status FROM learning_outcomes WHERE id = ?')
    .bind(c.req.param('id'))
    .first<{ id: string; unit_id: string; code: string; status: string }>();
  if (!lo) throw new ApiError('NOT_FOUND', '知识点不存在');

  const unit = await c.env.DB.prepare('SELECT subject_id FROM units WHERE id = ?')
    .bind(lo.unit_id)
    .first<{ subject_id: string }>();
  if (!unit) throw new ApiError('NOT_FOUND', '知识点所属单元不存在');

  const rows = await c.env.DB.prepare(
    `SELECT q.* FROM questions q
     JOIN question_learning_outcomes ql ON ql.question_id = q.id
     WHERE q.subject_id = ? AND ql.lo_id = ? ${isStaff ? '' : "AND q.status = 'approved'"} ORDER BY q.id`,
  )
    .bind(unit.subject_id, lo.id)
    .all<QuestionRow>();

  return ok({
    lo_id: lo.id,
    lo_code: lo.code,
    questions: (rows.results ?? []).map((row) => mapQuestion(row, { includeAnswer: isStaff })),
  });
});
