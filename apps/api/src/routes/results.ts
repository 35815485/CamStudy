import { Hono } from 'hono';
import { carryForwardCreateSchema, carryForwardUpdateSchema, resultQuerySchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { CarryForwardRow, QualificationResultRow } from '../ports';
import { ApiError, ok, parseJson, parseQuery } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { issueAsResult } from '../services/qualificationResults';
import { diagnoseStudent } from '../services/diagnosis';

export const resultRoutes = new Hono<AppEnv>();

function resultView(row: QualificationResultRow) {
  return {
    id: row.id,
    attempt_id: row.attempt_id,
    student_id: row.student_id,
    subject_id: row.subject_id,
    exam_id: row.exam_id,
    qualification: row.qualification,
    marks_gained: row.marks_gained,
    marks_max: row.marks_max,
    percentage: row.percentage,
    grade: row.grade,
    grading_scale_key: row.grading_scale_key,
    band_configured: Boolean(row.band_configured),
    review_status: row.review_status,
    series: row.series,
    created_at: row.created_at,
  };
}

function carryForwardView(row: CarryForwardRow) {
  let papers: string[] = [];
  try {
    papers = row.papers_json ? (JSON.parse(row.papers_json) as string[]) : [];
  } catch {
    papers = [];
  }
  return {
    id: row.id,
    student_id: row.student_id,
    subject_id: row.subject_id,
    as_series: row.as_series,
    papers,
    marks: row.marks,
    expires_at: row.expires_at,
    updated_by: row.updated_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** D1 datetime() 可解析的 UTC 时间；非法输入直接拒绝，不猜 */
function normalizeExpiry(value: string | undefined): string | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) throw new ApiError('CARRY_FORWARD_INVALID', 'expires_at 不是合法日期');
  return new Date(ms).toISOString().replace('T', ' ').replace('Z', '');
}

/** P3-02：为一次已提交的 AS 作答签发成绩单（重复调用返回已有快照） */
resultRoutes.post('/attempts/:id/result', async (c) => {
  const user = await requireUser(c);
  const row = await issueAsResult(c.get('ports'), user, c.req.param('id'));
  return ok({ result: resultView(row) }, 201);
});

resultRoutes.get('/attempts/:id/result', async (c) => {
  const ports = c.get('ports');
  const user = await requireUser(c);
  const attempt = await ports.repositories.attempts.findById(c.req.param('id'));
  if (!attempt) throw new ApiError('NOT_FOUND', '作答记录不存在');
  if (user.role === 'student' && attempt.student_id !== user.id) {
    throw new ApiError('FORBIDDEN', '不能查看他人的成绩单');
  }
  const row = await ports.repositories.results.findByAttempt(attempt.id);
  if (!row) throw new ApiError('NOT_FOUND', '该作答还没有成绩单');
  return ok({ result: resultView(row) });
});

/** 我的成绩单列表（默认全部资格） */
resultRoutes.get('/me/results', async (c) => {
  const user = await requireUser(c);
  const params = Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const query = parseQuery(params, resultQuerySchema);
  const rows = await c.get('ports').repositories.results.listByStudent(user.id, {
    qualification: query.qualification,
    subjectId: query.subject_id,
  });
  return ok({ results: rows.map(resultView) });
});

/** carry_forward：学生自填（P3-03 依赖凭证） */
resultRoutes.post('/me/carry-forward', async (c) => {
  const ports = c.get('ports');
  const user = await requireUser(c);
  const input = await parseJson(c.req.raw, carryForwardCreateSchema);
  const subject = await ports.repositories.subjects.findByIdOrCode(input.subject_id);
  if (!subject) throw new ApiError('NOT_FOUND', `科目 ${input.subject_id} 不存在`);

  const id = `cf_${randomHex(8)}`;
  await ports.repositories.carryForward.insert({
    id,
    studentId: user.id,
    subjectId: subject.id,
    asSeries: input.as_series ?? null,
    papersJson: JSON.stringify(input.papers ?? []),
    marks: input.marks,
    expiresAt: normalizeExpiry(input.expires_at),
    updatedBy: user.id,
  });
  const row = await ports.repositories.carryForward.findById(id);
  return ok({ carry_forward: carryForwardView(row!) }, 201);
});

resultRoutes.get('/me/carry-forward', async (c) => {
  const user = await requireUser(c);
  const rows = await c.get('ports').repositories.carryForward.listByStudent(user.id);
  return ok({ carry_forward: rows.map(carryForwardView) });
});

resultRoutes.get('/admin/students/:studentId/carry-forward', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const rows = await c.get('ports').repositories.carryForward.listByStudent(c.req.param('studentId'));
  return ok({ student_id: c.req.param('studentId'), carry_forward: rows.map(carryForwardView) });
});

/** 导师/管理员修订（成绩凭证的更正入口） */
resultRoutes.patch('/admin/carry-forward/:id', async (c) => {
  const ports = c.get('ports');
  const staff = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, carryForwardUpdateSchema);
  const existing = await ports.repositories.carryForward.findById(c.req.param('id'));
  if (!existing) throw new ApiError('NOT_FOUND', 'carry_forward 不存在');

  await ports.repositories.carryForward.update(
    existing.id,
    {
      asSeries: input.as_series,
      papersJson: input.papers ? JSON.stringify(input.papers) : undefined,
      marks: input.marks,
      expiresAt: input.expires_at === undefined ? undefined : normalizeExpiry(input.expires_at),
    },
    staff.id,
  );
  const row = await ports.repositories.carryForward.findById(existing.id);
  return ok({ carry_forward: carryForwardView(row!) });
});

/** P3-05 C：我的学情诊断（薄弱 LO + AS 缺口回溯） */
resultRoutes.get('/me/diagnose', async (c) => {
  const user = await requireUser(c);
  const diagnosis = await diagnoseStudent(c.get('ports'), user);
  return ok({ diagnosis });
});
