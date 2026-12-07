import { convertWithScale, gradingScaleForQualification, type GradeBand } from '@camstudy/shared';
import type { AppPorts, QualificationResultRow } from '../ports';
import { ApiError } from '../lib/http';
import { randomHex } from '../lib/crypto';

/** D1 datetime() 更稳的格式：'YYYY-MM-DD HH:MM:SS'（UTC） */
function sqliteTime(iso: string): string {
  return iso.replace('T', ' ').replace('Z', '').replace(/\.\d+$/, '');
}

interface Actor {
  id: string;
  role: string;
}

/**
 * P3-02 AS 独立认证：单次已提交的 AS 作答 → 成绩单快照。
 * - 一次签发后不随判分变化（重复调用返回已有快照）
 * - 等级只在 grading_scales 配了 min_percent 时计算，否则 grade=null，只出百分比
 * - 含未复核主观题时允许出单，review_status 标 pending_review
 */
export async function issueAsResult(ports: AppPorts, actor: Actor, attemptId: string): Promise<QualificationResultRow> {
  const attempt = await ports.repositories.attempts.findById(attemptId);
  if (!attempt) throw new ApiError('NOT_FOUND', '作答记录不存在');
  if (actor.role === 'student' && attempt.student_id !== actor.id) {
    throw new ApiError('FORBIDDEN', '不能为他人生成成绩单');
  }

  const existing = await ports.repositories.results.findByAttempt(attemptId);
  if (existing) return existing;

  const exam = await ports.repositories.exams.findById(attempt.exam_id);
  if (!exam) throw new ApiError('NOT_FOUND', '考试不存在');
  if (exam.qualification !== 'AS') {
    throw new ApiError('VALIDATION_FAIL', '只有 AS 考试可以出独立成绩单；A Level 请走 A_LEVEL 汇总');
  }

  if (!attempt.submitted_at) throw new ApiError('CONFLICT', '请先提交作答再生成成绩单');

  const totals = await ports.repositories.attempts.totals(attempt.id);
  const marksMax = Number(totals?.marks_max ?? 0) || Number(attempt.max_score ?? 0);
  if (!(marksMax > 0)) throw new ApiError('VALIDATION_FAIL', '该作答没有可计分的题目，无法生成成绩单');
  const marksGained = Number(totals?.score ?? 0);
  const percentage = Math.round((marksGained / marksMax) * 10000) / 100;

  const scaleKey = gradingScaleForQualification('AS');
  const scale = scaleKey ? await ports.repositories.subjects.findGradingScale(scaleKey) : null;
  let grade: string | null = null;
  let bandConfigured = false;
  if (scale) {
    try {
      const bands = JSON.parse(scale.bands_json) as GradeBand[];
      bandConfigured = bands.some((band) => typeof band.min_percent === 'number');
      // 没有官方分数线时不臆造等级（SPEC 6.19 / 阶段 4 才做等级预估）
      if (bandConfigured) grade = convertWithScale(bands, percentage);
    } catch {
      bandConfigured = false;
    }
  }

  const reviewStatus =
    Number(totals?.pending ?? 0) > 0 ? 'pending_review' : (attempt.review_status ?? 'auto_graded');

  await ports.repositories.results.insert({
    id: `res_${randomHex(8)}`,
    attemptId: attempt.id,
    studentId: attempt.student_id,
    subjectId: exam.subject_id,
    examId: exam.id,
    qualification: exam.qualification,
    marksGained,
    marksMax,
    percentage,
    grade,
    gradingScaleKey: scaleKey ?? null,
    bandConfigured,
    reviewStatus,
    series: null,
  });

  const saved = await ports.repositories.results.findByAttempt(attempt.id);
  if (!saved) throw new ApiError('INTERNAL', '成绩单写入失败');
  return saved;
}

/**
 * P3-03 A Level 依赖：学生开始 A_LEVEL 作答前，必须能关联 AS 成绩。
 * 优先用显式 carry_forward_id，其次用该学生同科目未过期的 carry_forward，最后看已签发的 AS 成绩单。
 */
export async function assertALevelEligibility(
  ports: AppPorts,
  studentId: string,
  subjectId: string,
  carryForwardId?: string,
): Promise<{ source: 'carry_forward' | 'as_result'; carry_forward_id: string | null }> {
  if (carryForwardId) {
    const record = await ports.repositories.carryForward.findById(carryForwardId);
    if (!record || record.student_id !== studentId) {
      throw new ApiError('CARRY_FORWARD_INVALID', 'carry_forward 不存在或不属于当前学生');
    }
    if (record.subject_id !== subjectId) {
      throw new ApiError('CARRY_FORWARD_INVALID', 'carry_forward 的科目与本次考试不一致');
    }
    if (record.expires_at && new Date(record.expires_at).getTime() <= Date.now()) {
      throw new ApiError('CARRY_FORWARD_INVALID', 'carry_forward 已过期，请更新考季或成绩');
    }
    return { source: 'carry_forward', carry_forward_id: record.id };
  }

  const valid = await ports.repositories.carryForward.findValid(
    studentId,
    subjectId,
    sqliteTime(new Date().toISOString()),
  );
  if (valid) return { source: 'carry_forward', carry_forward_id: valid.id };

  const asCount = await ports.repositories.results.countByStudentSubject(studentId, subjectId, 'AS');
  if (asCount === 0) {
    throw new ApiError(
      'AS_RESULT_REQUIRED',
      'A Level 作答前需先有 AS 成绩单或已登记的 carry_forward（AS 可独立认证）',
    );
  }
  return { source: 'as_result', carry_forward_id: null };
}
