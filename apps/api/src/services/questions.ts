import type { QuestionCreateInput } from '@camstudy/shared';
import { OBJECTIVE_QUESTION_TYPES, TIER_FORBIDDEN_QUALIFICATIONS } from '@camstudy/shared';
import type { Env } from '../env';
import { ApiError } from '../lib/http';

export interface QuestionRow {
  id: string;
  subject_id: string;
  qualification: string;
  tier: string | null;
  syllabus_version_id: string | null;
  paper_type: string | null;
  question_type: string;
  difficulty: number | null;
  source_type: string | null;
  source_ref: string | null;
  source_url: string | null;
  stem_en: string;
  stem_zh: string;
  options_en_json: string | null;
  options_zh_json: string | null;
  correct_answer: string | null;
  marks_max: number;
  mark_scheme_en_json: string | null;
  mark_scheme_zh_json: string | null;
  grading_mode: 'mark_points' | 'rubric';
  rubric_key: string | null;
  explanation_en: string | null;
  explanation_zh: string | null;
  examiner_note_en: string | null;
  examiner_note_zh: string | null;
  vocab_ids_json: string | null;
  status: string;
  created_at?: string;
  updated_at?: string;
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** 学生端不返回得分点与正确答案，避免直接看到答案 */
export function mapQuestion(row: QuestionRow, options: { includeAnswer?: boolean } = {}): Record<string, unknown> {
  const includeAnswer = Boolean(options.includeAnswer);
  const base = {
    id: row.id,
    subject_id: row.subject_id,
    qualification: row.qualification,
    tier: row.tier,
    paper_type: row.paper_type,
    question_type: row.question_type,
    difficulty: row.difficulty,
    stem_en: row.stem_en,
    stem_zh: row.stem_zh,
    options_en: parseJson<string[] | null>(row.options_en_json, null),
    options_zh: parseJson<string[] | null>(row.options_zh_json, null),
    marks_max: row.marks_max,
    grading_mode: row.grading_mode,
    rubric_key: row.rubric_key,
    status: row.status,
  };
  if (!includeAnswer) return base;
  return {
    ...base,
    correct_answer: row.correct_answer,
    mark_scheme_en: parseJson<unknown[] | null>(row.mark_scheme_en_json, null),
    mark_scheme_zh: parseJson<unknown[] | null>(row.mark_scheme_zh_json, null),
    explanation_en: row.explanation_en,
    explanation_zh: row.explanation_zh,
    examiner_note_en: row.examiner_note_en,
    examiner_note_zh: row.examiner_note_zh,
    source_type: row.source_type,
    source_ref: row.source_ref,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function getQuestionRow(env: Env, id: string): Promise<QuestionRow | null> {
  return env.DB.prepare('SELECT * FROM questions WHERE id = ?').bind(id).first<QuestionRow>();
}

export interface QuestionFilter {
  subject_id?: string;
  qualification?: string;
  status?: string;
  paper_type?: string;
  limit?: number;
  onlyApproved?: boolean;
}

export async function listQuestionRows(env: Env, filter: QuestionFilter): Promise<QuestionRow[]> {
  const conditions: string[] = [];
  const bindings: unknown[] = [];
  if (filter.onlyApproved) conditions.push("status = 'approved'");
  else if (filter.status) {
    conditions.push('status = ?');
    bindings.push(filter.status);
  }
  if (filter.subject_id) {
    conditions.push('subject_id = ?');
    bindings.push(filter.subject_id);
  }
  if (filter.qualification) {
    conditions.push('qualification = ?');
    bindings.push(filter.qualification);
  }
  if (filter.paper_type) {
    conditions.push('paper_type = ?');
    bindings.push(filter.paper_type);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = filter.limit ?? 200;
  const statement = env.DB.prepare(`SELECT * FROM questions ${where} ORDER BY created_at DESC LIMIT ${limit}`);
  const result = bindings.length
    ? await statement.bind(...bindings).all<QuestionRow>()
    : await statement.all<QuestionRow>();
  return result.results ?? [];
}

interface SubjectRuleRow {
  id: string;
  code: string;
  qualification_set_json: string;
  has_tier: number;
}

/**
 * 题库入库校验（SPEC 2.3 / 6.4 / 6.2）：
 * - 结构化题必须有至少 1 条得分点，否则 422
 * - rubric 题必须有 rubric_key，不要求 mark_scheme
 * - AS/A2/A_LEVEL 与无分层科目禁止 tier；分层科目必须给 tier
 */
export async function validateQuestionPayload(
  env: Env,
  payload: Pick<
    QuestionCreateInput,
    | 'subject_id'
    | 'qualification'
    | 'tier'
    | 'grading_mode'
    | 'rubric_key'
    | 'mark_scheme_en_json'
    | 'mark_scheme_zh_json'
    | 'question_type'
    | 'options_en_json'
  >,
): Promise<SubjectRuleRow> {
  const subject = await env.DB.prepare(
    'SELECT id, code, qualification_set_json, has_tier FROM subjects WHERE id = ?',
  )
    .bind(payload.subject_id)
    .first<SubjectRuleRow>();
  if (!subject) throw new ApiError('VALIDATION_FAIL', `科目 ${payload.subject_id} 不存在`);

  const qualifications = parseJson<string[]>(subject.qualification_set_json, []);
  if (!qualifications.includes(payload.qualification)) {
    throw new ApiError(
      'VALIDATION_FAIL',
      `科目 ${subject.code} 未开设 ${payload.qualification}（可选：${qualifications.join(' / ')}）`,
    );
  }

  const tier = payload.tier ?? null;
  const tierForbidden =
    TIER_FORBIDDEN_QUALIFICATIONS.includes(payload.qualification as never) || !subject.has_tier;

  // 先校验内容完整性（得分点/rubric），再校验 tier：缺得分点必须返回 422
  if (payload.grading_mode === 'mark_points') {
    const en = payload.mark_scheme_en_json ?? [];
    const zh = payload.mark_scheme_zh_json ?? [];
    if (en.length === 0 || zh.length === 0) {
      throw new ApiError('MARK_SCHEME_REQUIRED', '结构化题必须至少提供 1 条中英得分点，不允许只给最终答案', 422);
    }
  } else {
    if (!payload.rubric_key) {
      throw new ApiError('RUBRIC_KEY_REQUIRED', 'rubric 题必须提供 rubric_key', 422);
    }
    const bands = await env.DB.prepare('SELECT COUNT(*) AS total FROM rubric_bands WHERE subject_id = ? AND rubric_key = ?')
      .bind(subject.id, payload.rubric_key)
      .first<{ total: number }>();
    if (!bands || Number(bands.total) === 0) {
      throw new ApiError('RUBRIC_KEY_REQUIRED', `rubric_key ${payload.rubric_key} 在科目 ${subject.code} 下不存在`, 422);
    }
  }

  if (tierForbidden && tier !== null) {
    throw new ApiError('VALIDATION_FAIL', `${subject.code}（${payload.qualification}）不允许设置 tier`);
  }
  if (!tierForbidden && tier === null) {
    throw new ApiError('VALIDATION_FAIL', `${subject.code} 为分层科目，题目必须指定 tier`);
  }

  if (
    ['single_choice', 'multiple_choice'].includes(payload.question_type) &&
    (payload.options_en_json?.length ?? 0) < 2
  ) {
    throw new ApiError('VALIDATION_FAIL', '选择题至少需要 2 个选项');
  }

  return subject;
}

export function isObjective(questionType: string, gradingMode: string): boolean {
  return gradingMode === 'mark_points' && OBJECTIVE_QUESTION_TYPES.includes(questionType as never);
}

/**
 * 维护 question_learning_outcomes（一题可多 LO）。
 * 阶段 1 只有 source_ref 单值，这里在写入时把它同步成关联行；按 LO 报告全部依赖该表。
 */
export async function syncQuestionLoLink(env: Env, questionId: string, sourceRef: string | null): Promise<void> {
  await env.DB.prepare('DELETE FROM question_learning_outcomes WHERE question_id = ?').bind(questionId).run();
  if (!sourceRef) return;
  const lo = await env.DB.prepare('SELECT id FROM learning_outcomes WHERE code = ?')
    .bind(sourceRef)
    .first<{ id: string }>();
  if (!lo) return;
  await env.DB.prepare('INSERT OR IGNORE INTO question_learning_outcomes (question_id, lo_id) VALUES (?, ?)')
    .bind(questionId, lo.id)
    .run();
}
