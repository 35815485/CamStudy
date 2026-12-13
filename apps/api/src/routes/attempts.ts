import { Hono } from 'hono';
import { answerScoreSchema, attemptCreateSchema, attemptSubmitSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { AttemptRecord, AttemptRepository, QuestionRow } from '../ports';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { gradeObjective, isObjectiveQuestion, marksFromHitPoints, parseMarkPoints } from '../services/grading';
import { getQuestionRow } from '../services/questions';
import { recordWrongAnswer } from '../services/wrongAnswers';
import { assertALevelEligibility } from '../services/qualificationResults';

export const attemptRoutes = new Hono<AppEnv>();

/** D1 datetime('now') 是 UTC "YYYY-MM-DD HH:MM:SS"；兼容 ISO 字符串 */
function parseDbTime(value: string): number {
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  return new Date(normalized).getTime();
}

/** 空作答归一：前端会把未作答的结构化题发成空字符串/空数组，这里统一看成“没答” */
function isBlankAnswer(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length === 0;
  return false;
}

function answerView(question: QuestionRow) {
  return {
    question_id: question.id,
    question_type: question.question_type,
    grading_mode: question.grading_mode,
    marks_max: question.marks_max,
    stem_en: question.stem_en,
    stem_zh: question.stem_zh,
    options_en: question.options_en_json ? (JSON.parse(question.options_en_json) as string[]) : null,
    options_zh: question.options_zh_json ? (JSON.parse(question.options_zh_json) as string[]) : null,
    correct_answer: question.correct_answer,
    mark_scheme_en: parseMarkPoints(question.mark_scheme_en_json),
    mark_scheme_zh: parseMarkPoints(question.mark_scheme_zh_json),
    explanation_en: question.explanation_en,
    explanation_zh: question.explanation_zh,
    examiner_note_en: question.examiner_note_en,
    examiner_note_zh: question.examiner_note_zh,
  };
}

async function loadAttempt(attempts: AttemptRepository, attemptId: string): Promise<AttemptRecord> {
  const attempt = await attempts.findById(attemptId);
  if (!attempt) throw new ApiError('NOT_FOUND', '作答记录不存在');
  return attempt;
}

attemptRoutes.post('/attempts', async (c) => {
  const ports = c.get('ports');
  const user = await requireUser(c);
  const input = await parseJson(c.req.raw, attemptCreateSchema);
  const exam = await ports.repositories.exams.findById(input.exam_id);
  if (!exam) throw new ApiError('NOT_FOUND', '考试不存在');
  const questionIds = JSON.parse(exam.question_ids_json) as string[];
  if (questionIds.length === 0) throw new ApiError('VALIDATION_FAIL', '该考试没有题目，无法开始作答');

  const rows = await ports.repositories.questions.listByIds(questionIds);
  if (user.role === 'student' && rows.some((row) => row.status !== 'approved')) {
    throw new ApiError('FORBIDDEN', '该考试包含未审核题目');
  }

  // P3-03：A Level 依赖 AS —— 学生开始 A_LEVEL 作答前必须有 AS 成绩单或 carry_forward
  const asDependency =
    exam.qualification === 'A_LEVEL' && user.role === 'student'
      ? await assertALevelEligibility(ports, user.id, exam.subject_id, input.carry_forward_id)
      : null;

  const maxScore = rows.reduce((sum, row) => sum + Number(row.marks_max), 0);
  const id = `att_${randomHex(8)}`;
  // 计时模考：开始作答即锁定截止时间；到点仍接受提交，但会标记超时
  const durationMin = Number(exam.duration_min ?? 0);
  const deadlineAt = durationMin > 0 ? new Date(Date.now() + durationMin * 60_000).toISOString() : null;
  await ports.repositories.attempts.create({
    id,
    examId: exam.id,
    studentId: user.id,
    deadlineAt,
    maxScore,
  });

  return ok(
    {
      attempt: {
        id,
        exam_id: exam.id,
        student_id: user.id,
        started_at: new Date().toISOString(),
        max_score: maxScore,
        duration_min: durationMin > 0 ? durationMin : null,
        deadline_at: deadlineAt,
        as_dependency: asDependency,
      },
      questions: rows.map((row) => ({ id: row.id, marks_max: row.marks_max })),
    },
    201,
  );
});

attemptRoutes.post('/attempts/:id/submit', async (c) => {
  const ports = c.get('ports');
  const user = await requireUser(c);
  const attempt = await loadAttempt(ports.repositories.attempts, c.req.param('id'));
  if (attempt.student_id !== user.id && user.role === 'student') throw new ApiError('FORBIDDEN', '不能提交他人的作答');
  if (attempt.submitted_at) throw new ApiError('CONFLICT', '该作答已提交，不能重复提交');

  const input = await parseJson(c.req.raw, attemptSubmitSchema);
  const exam = await ports.repositories.exams.findById(attempt.exam_id);
  if (!exam) throw new ApiError('NOT_FOUND', '考试不存在');
  const questionIds = JSON.parse(exam.question_ids_json) as string[];
  const answerMap = new Map(input.answers.map((answer) => [answer.question_id, answer.answer_json]));

  let score = 0;
  let maxScore = 0;
  let needsReview = false;

  for (const questionId of questionIds) {
    const question = await getQuestionRow(ports.repositories.questions, questionId);
    if (!question) continue;
    maxScore += question.marks_max;
    const rawAnswer = answerMap.get(questionId);
    const blank = isBlankAnswer(rawAnswer);
    const objective = isObjectiveQuestion(question);

    let marksGained: number | null = null;
    if (objective) {
      const graded = gradeObjective(question, rawAnswer);
      marksGained = graded.marks;
      score += graded.marks;
      if (!graded.correct) {
        await recordWrongAnswer(ports.repositories.errors, user.id, questionId, {
          loCodes: question.source_ref ? [question.source_ref] : [],
        });
      }
    } else {
      needsReview = true;
    }

    await ports.repositories.attempts.upsertAnswer({
      id: `aa_${randomHex(8)}`,
      attemptId: attempt.id,
      questionId,
      answerJson: blank ? null : JSON.stringify(rawAnswer),
      marksGained,
      marksMax: question.marks_max,
    });

    if (!objective && blank) {
      // 未作答的结构化题同样进入错题本，等待人工评分
      await recordWrongAnswer(ports.repositories.errors, user.id, questionId, {
        loCodes: question.source_ref ? [question.source_ref] : [],
      });
    }
  }

  const reviewStatus = needsReview ? 'pending_review' : 'auto_graded';
  // 计时以服务端为准：到点后仍接受提交，只标记超时，不丢弃答案（阶段 2 约定）
  const now = Date.now();
  const startedMs = parseDbTime(attempt.started_at);
  const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, Math.round((now - startedMs) / 1000)) : (input.time_used_sec ?? null);
  const deadlineMs = attempt.deadline_at ? new Date(attempt.deadline_at).getTime() : null;
  const isOvertime = deadlineMs !== null && now > deadlineMs;
  await ports.repositories.attempts.markSubmitted({
    attemptId: attempt.id,
    timeUsedSec: elapsedSec,
    isOvertime,
    score,
    maxScore,
    reviewStatus,
  });

  return ok({
    attempt: {
      id: attempt.id,
      exam_id: attempt.exam_id,
      score,
      max_score: maxScore,
      review_status: reviewStatus,
      time_used_sec: elapsedSec,
      deadline_at: attempt.deadline_at,
      is_overtime: isOvertime,
    },
    answers: await buildAnswerDetails(ports, attempt.id),
  });
});

async function buildAnswerDetails(ports: AppEnv['Variables']['ports'], attemptId: string) {
  const rows = await ports.repositories.attempts.listAnswers(attemptId);

  const details = [];
  for (const row of rows) {
    const question = await getQuestionRow(ports.repositories.questions, row.question_id);
    if (!question) continue;
    details.push({
      answer_id: row.id,
      answer: row.answer_json ? (JSON.parse(row.answer_json) as unknown) : null,
      marks_gained: row.marks_gained,
      needs_review: row.marks_gained === null,
      ...answerView(question),
      marks_max: row.marks_max ?? question.marks_max,
    });
  }
  return details;
}

attemptRoutes.get('/attempts/:id/report', async (c) => {
  const ports = c.get('ports');
  const user = await requireUser(c);
  const attempt = await loadAttempt(ports.repositories.attempts, c.req.param('id'));
  if (attempt.student_id !== user.id && user.role === 'student') throw new ApiError('FORBIDDEN', '不能查看他人的报告');

  const details = await buildAnswerDetails(ports, attempt.id);
  const objectiveTotal = details.reduce((sum, item) => sum + (item.marks_gained ?? 0), 0);
  const pending = details.filter((item) => item.marks_gained === null).length;
  const exam = await ports.repositories.exams.findById(attempt.exam_id);

  // 按 LO 聚合（SPEC F3）：得分 / 满分 / 失分率；一题多 LO 时该题分数会计入每个关联 LO
  const loRows = await ports.repositories.attempts.reportByLearningOutcome(attempt.id);

  const byLearningOutcome = loRows.map((row) => ({
    lo_id: row.lo_id,
    code: row.code,
    title_en: row.title_en,
    title_zh: row.title_zh,
    marks_gained: Number(row.marks_gained),
    marks_max: Number(row.marks_max),
    loss_rate: Number(row.marks_max) > 0 ? (Number(row.marks_max) - Number(row.marks_gained)) / Number(row.marks_max) : null,
    question_count: Number(row.question_count),
    pending_review: Number(row.pending_review),
  }));

  return ok({
    attempt: {
      id: attempt.id,
      exam_id: attempt.exam_id,
      student_id: attempt.student_id,
      started_at: attempt.started_at,
      submitted_at: attempt.submitted_at,
      deadline_at: attempt.deadline_at,
      is_overtime: Boolean(attempt.is_overtime),
      time_used_sec: attempt.time_used_sec,
      score: attempt.score ?? objectiveTotal,
      max_score: attempt.max_score,
      review_status: attempt.review_status,
      qualification: exam?.qualification ?? null,
    },
    summary: { pending_review: pending, total_questions: details.length },
    by_learning_outcome: byLearningOutcome,
    answers: details,
  });
});

/** 结构化题人工/复核判分（B4）；按命中得分点求和 */
attemptRoutes.patch('/attempt-answers/:id/score', async (c) => {
  const ports = c.get('ports');
  const staff = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, answerScoreSchema);
  const answerId = c.req.param('id');
  const answer = await ports.repositories.attempts.findAnswer(answerId);
  if (!answer) throw new ApiError('NOT_FOUND', '作答记录不存在');

  const question = await getQuestionRow(ports.repositories.questions, answer.question_id);
  if (!question) throw new ApiError('NOT_FOUND', '题目不存在');
  if (question.grading_mode === 'rubric') {
    throw new ApiError('VALIDATION_FAIL', 'rubric 题必须按评分维度打分，不能按得分点求和');
  }

  const markPoints = parseMarkPoints(question.mark_scheme_en_json);
  const marks = marksFromHitPoints(markPoints, input.hit_mark_point_indexes, question.marks_max);

  await ports.repositories.attempts.updateAnswerMarks({
    answerId,
    marks,
    feedbackEn: input.feedback_en ?? null,
    feedbackZh: input.feedback_zh ?? null,
  });

  const attempt = await loadAttempt(ports.repositories.attempts, answer.attempt_id);
  const totals = await ports.repositories.attempts.totals(attempt.id);

  await ports.repositories.attempts.updateTotals(
    attempt.id,
    totals?.score ?? 0,
    (totals?.pending ?? 0) > 0 ? 'pending_review' : 'reviewed',
  );

  if (marks < question.marks_max) {
    await recordWrongAnswer(ports.repositories.errors, attempt.student_id, question.id, {
      loCodes: question.source_ref ? [question.source_ref] : [],
    });
  }

  return ok({
    answer_id: answerId,
    marks_gained: marks,
    marks_max: question.marks_max,
    reviewed_by: staff.id,
    attempt_score: totals?.score ?? 0,
    pending_review: totals?.pending ?? 0,
  });
});
