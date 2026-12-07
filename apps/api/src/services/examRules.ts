import { validatePaperCombo, type ComboDef, type PaperDef, type SectionPlan, type ValidationResult } from '@camstudy/shared';
import type { Env } from '../env';
import { ApiError } from '../lib/http';

export interface SubjectForRule {
  id: string;
  code: string;
  qualifications: string[];
  has_tier: boolean;
}

export function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export async function loadRuleContext(env: Env, key: { code?: string; id?: string }) {
  const subject = await env.DB.prepare(
    'SELECT id, code, qualification_set_json, has_tier FROM subjects WHERE code = ? OR id = ?',
  )
    .bind(key.code ?? key.id, key.code ?? key.id)
    .first<{ id: string; code: string; qualification_set_json: string; has_tier: number }>();
  if (!subject) throw new ApiError('NOT_FOUND', `科目 ${key.code ?? key.id} 不存在`);

  const paperRows = await env.DB.prepare(
    'SELECT id, paper_type, tier, grading_mode FROM subject_papers WHERE subject_id = ?',
  )
    .bind(subject.id)
    .all<{ id: string; paper_type: string; tier: string | null; grading_mode: 'mark_points' | 'rubric' }>();

  const sectionRows = await env.DB.prepare(
    `SELECT ps.section_key, ps.choose_count, ps.question_count, ps.marks_per_q, ps.subject_paper_id
     FROM paper_sections ps JOIN subject_papers sp ON sp.id = ps.subject_paper_id WHERE sp.subject_id = ?`,
  )
    .bind(subject.id)
    .all<{
      section_key: string;
      choose_count: number | null;
      question_count: number | null;
      marks_per_q: number | null;
      subject_paper_id: string;
    }>();

  const comboRows = await env.DB.prepare(
    'SELECT qualification, papers_json, weights_json FROM paper_combos WHERE subject_id = ? ORDER BY id',
  )
    .bind(subject.id)
    .all<{ qualification: string; papers_json: string; weights_json: string | null }>();

  const paperDefs: PaperDef[] = (paperRows.results ?? []).map((paper) => ({
    paper_type: paper.paper_type,
    tier: paper.tier,
    grading_mode: paper.grading_mode,
    sections: (sectionRows.results ?? [])
      .filter((section) => section.subject_paper_id === paper.id)
      .map((section) => ({
        section_key: section.section_key,
        choose_count: section.choose_count,
        question_count: section.question_count,
        marks_per_q: section.marks_per_q,
      })),
  }));

  const combos: ComboDef[] = (comboRows.results ?? []).map((combo) => ({
    qualification: combo.qualification,
    papers: parseJson<string[]>(combo.papers_json, []),
    weights: combo.weights_json ? parseJson<Record<string, number> | null>(combo.weights_json, null) : null,
  }));

  return {
    subject: {
      id: subject.id,
      code: subject.code,
      qualifications: parseJson<string[]>(subject.qualification_set_json, []),
      has_tier: Boolean(subject.has_tier),
    } satisfies SubjectForRule,
    paperDefs,
    combos,
  };
}

export interface ExamPapersInput {
  subjectId?: string;
  code?: string;
  qualification: string;
  tier?: string | null;
  papers: string[];
  sections?: SectionPlan[];
  allowEmptyPapers?: boolean;
}

export async function validateExamPapers(env: Env, input: ExamPapersInput): Promise<ValidationResult & { subjectId: string; legalCombos: ComboDef[] }> {
  const context = await loadRuleContext(env, { code: input.code, id: input.subjectId });
  const result = validatePaperCombo({
    subject: { code: context.subject.code, has_tier: context.subject.has_tier, qualifications: context.subject.qualifications },
    qualification: input.qualification,
    tier: input.tier ?? null,
    papers: input.papers,
    paperDefs: context.paperDefs,
    combos: context.combos,
    sectionPlan: input.sections,
    allowEmptyPapers: input.allowEmptyPapers,
  });
  return { ...result, subjectId: context.subject.id, legalCombos: context.combos };
}

/** 建卷前必须通过 validatePaperCombo，非法组合一律 400，禁止静默成功（SPEC 6.3） */
export function assertValidCombo(result: ValidationResult): void {
  if (!result.ok) {
    const message = result.issues.map((issue) => issue.message).join('；');
    throw new ApiError('VALIDATION_FAIL', message);
  }
}
