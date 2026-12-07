import { Hono } from 'hono';
import { examCreateSchema, examValidateSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { getSessionUser, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { assertValidCombo, loadRuleContext, validateExamPapers } from '../services/examRules';

export const examRoutes = new Hono<AppEnv>();

function normalizedPapers(papers: string[]): string[] {
  return papers.map((paper) => paper.trim().toUpperCase()).filter(Boolean);
}

examRoutes.post('/exams/validate', async (c) => {
  const input = await parseJson(c.req.raw, examValidateSchema);
  if (!input.code && !input.subject_id) throw new ApiError('VALIDATION_FAIL', '必须提供 code 或 subject_id');
  const result = await validateExamPapers(c.env, {
    code: input.code,
    subjectId: input.subject_id,
    qualification: input.qualification,
    tier: input.tier ?? null,
    papers: normalizedPapers(input.papers),
    sections: input.sections,
  });
  return ok({
    valid: result.ok,
    issues: result.issues,
    matched_combo: result.matchedCombo ?? null,
    subject_id: result.subjectId,
    legal_combos: result.legalCombos.map((combo) => ({ qualification: combo.qualification, papers: combo.papers })),
  });
});

examRoutes.post('/exams', async (c) => {
  const user = await requireUser(c);
  const input = await parseJson(c.req.raw, examCreateSchema);
  const key = input.code ?? input.subject_id;
  if (!key) throw new ApiError('VALIDATION_FAIL', '必须提供 code 或 subject_id');

  const context = await loadRuleContext(c.env, { code: input.code, id: input.subject_id });
  let papers = normalizedPapers(input.papers);
  // 未指定 exam_type 视为模考：A8 只给 qualification 时需自动套用合法卷组；
  // topic/custom 且未指定卷组时不做卷组校验（A11/B4），避免专项练习被卷组规则卡住。
  const wantsPaperCombo = papers.length > 0 || (input.exam_type ?? 'paper_sim') === 'paper_sim';
  // 模考未显式给卷组时（如 A8 只给 qualification），按该资格的第一组合法卷组建卷
  if (papers.length === 0 && wantsPaperCombo) {
    const first = context.combos.find((combo) => combo.qualification === input.qualification);
    if (first) papers = normalizedPapers(first.papers);
  }

  const validation = await validateExamPapers(c.env, {
    code: input.code,
    subjectId: input.subject_id,
    qualification: input.qualification,
    tier: input.tier ?? null,
    papers,
    sections: input.sections,
    allowEmptyPapers: !wantsPaperCombo,
  });
  assertValidCombo(validation);

  const questionIds = [...new Set(input.question_ids)];
  let totalMarks = 0;
  if (questionIds.length > 0) {
    const placeholders = questionIds.map(() => '?').join(',');
    const rows = await c.env.DB.prepare(`SELECT id, subject_id, status, marks_max FROM questions WHERE id IN (${placeholders})`)
      .bind(...questionIds)
      .all<{ id: string; subject_id: string; status: string; marks_max: number }>();
    const found = rows.results ?? [];
    if (found.length !== questionIds.length) {
      const foundIds = new Set(found.map((row) => row.id));
      throw new ApiError('VALIDATION_FAIL', `题目不存在：${questionIds.filter((id) => !foundIds.has(id)).join(', ')}`);
    }
    const wrongSubject = found.filter((row) => row.subject_id !== context.subject.id);
    if (wrongSubject.length > 0) throw new ApiError('VALIDATION_FAIL', '所选题目不属于该科目');
    if (user.role === 'student' && found.some((row) => row.status !== 'approved')) {
      throw new ApiError('VALIDATION_FAIL', '所选题目未审核，不能用于练习');
    }
    totalMarks = found.reduce((sum, row) => sum + Number(row.marks_max), 0);
  }

  const examType = input.exam_type ?? (papers.length > 0 ? 'paper_sim' : 'topic');
  // 计时模考：未显式给时长时，按所选试卷的 duration_min 求和（分层科目只取本层或不分层的卷）
  let durationMin = input.duration_min ?? null;
  if (!durationMin && examType === 'paper_sim' && papers.length > 0) {
    const placeholders = papers.map(() => '?').join(',');
    const durationRows = await c.env.DB.prepare(
      `SELECT duration_min FROM subject_papers
       WHERE subject_id = ? AND paper_type IN (${placeholders}) AND (tier IS NULL OR tier = ?)`,
    )
      .bind(context.subject.id, ...papers, input.tier ?? null)
      .all<{ duration_min: number | null }>();
    const total = (durationRows.results ?? []).reduce((sum, row) => sum + Number(row.duration_min ?? 0), 0);
    if (total > 0) durationMin = total;
  }

  const id = `exam_${randomHex(8)}`;
  const titleEn = input.title_en ?? `${context.subject.code} ${input.qualification} ${papers.join('+') || 'Topic practice'}`;
  const titleZh = input.title_zh ?? `${context.subject.code} ${input.qualification} ${papers.join('+') || '专项练习'}`;

  await c.env.DB.prepare(
    `INSERT INTO exams (id, title_en, title_zh, exam_type, subject_id, qualification, tier, paper_combo_json,
      duration_min, total_marks, question_ids_json, status, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?, 'ready', ?)`,
  )
    .bind(
      id,
      titleEn,
      titleZh,
      examType,
      context.subject.id,
      input.qualification,
      input.tier ?? null,
      papers.length ? JSON.stringify(papers) : null,
      durationMin,
      totalMarks,
      JSON.stringify(questionIds),
      user.id,
    )
    .run();

  return ok(
    {
      exam: {
        id,
        title_en: titleEn,
        title_zh: titleZh,
        exam_type: examType,
        subject_id: context.subject.id,
        qualification: input.qualification,
        tier: input.tier ?? null,
        papers,
        total_marks: totalMarks,
        duration_min: durationMin,
        question_ids: questionIds,
        status: 'ready',
      },
    },
    201,
  );
});

examRoutes.get('/exams/:id', async (c) => {
  const user = await getSessionUser(c);
  const exam = await c.env.DB.prepare('SELECT * FROM exams WHERE id = ?').bind(c.req.param('id')).first<{
    id: string;
    title_en: string;
    title_zh: string;
    exam_type: string;
    subject_id: string;
    qualification: string;
    tier: string | null;
    paper_combo_json: string | null;
    duration_min: number | null;
    total_marks: number;
    question_ids_json: string;
    status: string;
  }>();
  if (!exam) throw new ApiError('NOT_FOUND', '考试不存在');
  return ok({
    exam: {
      id: exam.id,
      title_en: exam.title_en,
      title_zh: exam.title_zh,
      exam_type: exam.exam_type,
      subject_id: exam.subject_id,
      qualification: exam.qualification,
      tier: exam.tier,
      papers: exam.paper_combo_json ? (JSON.parse(exam.paper_combo_json) as string[]) : [],
      duration_min: exam.duration_min ?? null,
      total_marks: exam.total_marks,
      question_ids: JSON.parse(exam.question_ids_json) as string[],
      status: exam.status,
    },
    viewer: user ? { id: user.id, role: user.role } : null,
  });
});
