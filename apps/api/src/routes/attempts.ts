import { Hono } from 'hono';
import { answerScoreSchema, attemptCreateSchema, attemptSubmitSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { gradeObjective, isObjectiveQuestion, marksFromHitPoints, parseMarkPoints } from '../services/grading';
import { getQuestionRow, type QuestionRow } from '../services/questions';
import { recordWrongAnswer } from '../services/wrongAnswers';

export const attemptRoutes = new Hono<AppEnv>();

interface ExamRow {
  id: string;
  subject_id: string;
  qualification: string;
  paper_combo_json: string | null;
  duration_min: number | null;
  total_marks: number;
  question_ids_json: string;
  status: string;
}

interface AttemptRow {
  id: string;
  exam_id: string;
  student_id: string;
  started_at: string;
  submitted_at: string | null;
  deadline_at: string | null;
  is_overtime: number;
  time_used_sec: number | null;
  score: number | null;
  max_score: number | null;
  review_status: string | null;
}

/** D1 datetime('now') 是 UTC "YYYY-MM-DD HH:MM:SS"；兼容 ISO 字符串 */
function parseDbTime(value: string): number {
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  return new Date(normalized).getTime();
}

async function loadExam(env: AppEnv['Bindings'], examId: string): Promise<ExamRow> {
  const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?').bind(examId).first<ExamRow>();
  if (!exam) throw new ApiError('NOT_FOUND', '考试不存在');
  return exam;
}

async function loadAttempt(env: AppEnv['Bindings'], attemptId: string): Promise<AttemptRow> {
  const attempt = await env.DB.prepare('SELECT * FROM attempts WHERE id = ?').bind(attemptId).first<AttemptRow>();
  if (!attempt) throw new ApiError('NOT_FOUND', '作答记录不存在');
  return attempt;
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

attemptRoutes.post('/attempts', async (c) => {
  const user = await requireUser(c);
  const input = await parseJson(c.req.raw, attemptCreateSchema);
  const exam = await loadExam(c.env, input.exam_id);
  const questionIds = JSON.parse(exam.question_ids_json) as string[];
  if (questionIds.length === 0) throw new ApiError('VALIDATION_FAIL', '该考试没有题目，无法开始作答');

  const placeholders = questionIds.map(() => '?').join(',');
  const rows = await c.env.DB.prepare(`SELECT id, marks_max, status FROM questions WHERE id IN (${placeholders})`)
    .bind(...questionIds)
    .all<{ id: string; marks_max: number; status: string }>();
  if (user.role === 'student' && (rows.results ?? []).some((row) => row.status !== 'approved')) {
    throw new ApiError('FORBIDDEN', '该考试包含未审核题目');
  }

  const maxScore = (rows.results ?? []).reduce((sum, row) => sum + Number(row.marks_max), 0);
  const id = `att_${randomHex(8)}`;
  // 计时模考：开始作答即锁定截止时间；到点仍接受提交，但会标记超时
  const durationMin = Number(exam.duration_min ?? 0);
  const deadlineAt = durationMin > 0 ? new Date(Date.now() + durationMin * 60_000).toISOString() : null;
  await c.env.DB.prepare(
    "INSERT INTO attempts (id, exam_id, student_id, started_at, deadline_at, max_score, review_status) VALUES (?,?,?, datetime('now'), ?, ?, 'in_progress')",
  )
    .bind(id, exam.id, user.id, deadlineAt, maxScore)
    .run();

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
      },
      questions: (rows.results ?? []).map((row) => ({ id: row.id, marks_max: row.marks_max })),
    },
    201,
  );
});

attemptRoutes.post('/attempts/:id/submit', async (c) => {
  const user = await requireUser(c);
  const attempt = await loadAttempt(c.env, c.req.param('id'));
  if (attempt.student_id !== user.id && user.role === 'student') throw new ApiError('FORBIDDEN', '不能提交他人的作答');
  if (attempt.submitted_at) throw new ApiError('CONFLICT', '该作答已提交，不能重复提交');

  const input = await parseJson(c.req.raw, attemptSubmitSchema);
  const exam = await loadExam(c.env, attempt.exam_id);
  const questionIds = JSON.parse(exam.question_ids_json) as string[];
  const answerMap = new Map(input.answers.map((answer) => [answer.question_id, answer.answer_json]));

  let score = 0;
  let maxScore = 0;
  let needsReview = false;

  for (const questionId of questionIds) {
    const question = await getQuestionRow(c.env, questionId);
    if (!question) continue;
    maxScore += question.marks_max;
    const rawAnswer = answerMap.get(questionId);
    const objective = isObjectiveQuestion(question);

    let marksGained: number | null = null;
    if (objective) {
      const graded = gradeObjective(question, rawAnswer);
      marksGained = graded.marks;
      score += graded.marks;
      if (!graded.correct) {
        await recordWrongAnswer(c.env, user.id, questionId, { loCodes: question.source_ref ? [question.source_ref] : [] });
      }
    } else {
      needsReview = true;
    }

    await c.env.DB.prepare(
      `INSERT INTO attempt_answers (id, attempt_id, question_id, answer_json, marks_gained, marks_max)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(attempt_id, question_id) DO UPDATE SET answer_json = excluded.answer_json,
        marks_gained = excluded.marks_gained, marks_max = excluded.marks_max, updated_at = datetime('now')`,
    )
      .bind(
        `aa_${randomHex(8)}`,
        attempt.id,
        questionId,
        rawAnswer === undefined ? null : JSON.stringify(rawAnswer),
        marksGained,
        question.marks_max,
      )
      .run();

    if (!objective && rawAnswer === undefined) {
      // 未作答的结构化题同样进入错题本，等待人工评分
      await recordWrongAnswer(c.env, user.id, questionId, { loCodes: question.source_ref ? [question.source_ref] : [] });
    }
  }

  const reviewStatus = needsReview ? 'pending_review' : 'auto_graded';
  // 计时以服务端为准：到点后仍接受提交，只标记超时，不丢弃答案（阶段 2 约定）
  const now = Date.now();
  const startedMs = parseDbTime(attempt.started_at);
  const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, Math.round((now - startedMs) / 1000)) : (input.time_used_sec ?? null);
  const deadlineMs = attempt.deadline_at ? new Date(attempt.deadline_at).getTime() : null;
  const isOvertime = deadlineMs !== null && now > deadlineMs;
  await c.env.DB.prepare(
    `UPDATE attempts SET submitted_at = datetime('now'), time_used_sec = ?, is_overtime = ?, score = ?, max_score = ?,
      review_status = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(elapsedSec, isOvertime ? 1 : 0, score, maxScore, reviewStatus, attempt.id)
    .run();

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
    answers: await buildAnswerDetails(c.env, attempt.id),
  });
});

async function buildAnswerDetails(env: AppEnv['Bindings'], attemptId: string) {
  const rows = await env.DB.prepare('SELECT * FROM attempt_answers WHERE attempt_id = ? ORDER BY created_at')
    .bind(attemptId)
    .all<{ id: string; question_id: string; answer_json: string | null; marks_gained: number | null; marks_max: number | null }>();

  const details = [];
  for (const row of rows.results ?? []) {
    const question = await getQuestionRow(env, row.question_id);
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
  const user = await requireUser(c);
  const attempt = await loadAttempt(c.env, c.req.param('id'));
  if (attempt.student_id !== user.id && user.role === 'student') throw new ApiError('FORBIDDEN', '不能查看他人的报告');

  const details = await buildAnswerDetails(c.env, attempt.id);
  const objectiveTotal = details.reduce((sum, item) => sum + (item.marks_gained ?? 0), 0);
  const pending = details.filter((item) => item.marks_gained === null).length;

  // 按 LO 聚合（SPEC F3）：得分 / 满分 / 失分率；一题多 LO 时该题分数会计入每个关联 LO
  const loRows = await c.env.DB.prepare(
    `SELECT lo.id AS lo_id, lo.code, lo.title_en, lo.title_zh,
       COALESCE(SUM(COALESCE(aa.marks_gained, 0)), 0) AS marks_gained,
       COALESCE(SUM(aa.marks_max), 0) AS marks_max,
       COUNT(*) AS question_count,
       SUM(CASE WHEN aa.marks_gained IS NULL THEN 1 ELSE 0 END) AS pending_review
     FROM attempt_answers aa
     JOIN question_learning_outcomes ql ON ql.question_id = aa.question_id
     JOIN learning_outcomes lo ON lo.id = ql.lo_id
     WHERE aa.attempt_id = ?
     GROUP BY lo.id
     ORDER BY lo.code`,
  )
    .bind(attempt.id)
    .all<{
      lo_id: string;
      code: string;
      title_en: string;
      title_zh: string | null;
      marks_gained: number;
      marks_max: number;
      question_count: number;
      pending_review: number;
    }>();

  const byLearningOutcome = (loRows.results ?? []).map((row) => ({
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
    },
    summary: { pending_review: pending, total_questions: details.length },
    by_learning_outcome: byLearningOutcome,
    answers: details,
  });
});

/** 结构化题人工/复核判分（B4）；按命中得分点求和 */
attemptRoutes.patch('/attempt-answers/:id/score', async (c) => {
  const staff = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, answerScoreSchema);
  const answerId = c.req.param('id');
  const answer = await c.env.DB.prepare('SELECT * FROM attempt_answers WHERE id = ?').bind(answerId).first<{
    id: string;
    attempt_id: string;
    question_id: string;
    marks_max: number;
  }>();
  if (!answer) throw new ApiError('NOT_FOUND', '作答记录不存在');

  const question = await getQuestionRow(c.env, answer.question_id);
  if (!question) throw new ApiError('NOT_FOUND', '题目不存在');
  if (question.grading_mode === 'rubric') {
    throw new ApiError('VALIDATION_FAIL', 'rubric 题必须按评分维度打分，不能按得分点求和');
  }

  const markPoints = parseMarkPoints(question.mark_scheme_en_json);
  const marks = marksFromHitPoints(markPoints, input.hit_mark_point_indexes, question.marks_max);

  await c.env.DB.prepare(
    `UPDATE attempt_answers SET marks_gained = ?, feedback_en = ?, feedback_zh = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(marks, input.feedback_en ?? null, input.feedback_zh ?? null, answerId)
    .run();

  const attempt = await loadAttempt(c.env, answer.attempt_id);
  const totals = await c.env.DB.prepare(
    'SELECT COALESCE(SUM(COALESCE(marks_gained, 0)), 0) AS score, COUNT(*) AS total, SUM(CASE WHEN marks_gained IS NULL THEN 1 ELSE 0 END) AS pending FROM attempt_answers WHERE attempt_id = ?',
  )
    .bind(attempt.id)
    .first<{ score: number; total: number; pending: number }>();

  await c.env.DB.prepare(
    `UPDATE attempts SET score = ?, review_status = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(totals?.score ?? 0, (totals?.pending ?? 0) > 0 ? 'pending_review' : 'reviewed', attempt.id)
    .run();

  if (marks < question.marks_max) {
    await recordWrongAnswer(c.env, attempt.student_id, question.id, {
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
