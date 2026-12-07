import { OBJECTIVE_QUESTION_TYPES } from '@camstudy/shared';

export interface GradableQuestion {
  id: string;
  question_type: string;
  grading_mode: string;
  correct_answer: string | null;
  marks_max: number;
  mark_scheme_en_json: string | null;
  mark_scheme_zh_json: string | null;
}

/** 归一化答案：选择题只取选项字母，多选排序，判断题统一小写 */
export function normalizeAnswer(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (Array.isArray(raw)) {
    return raw
      .map((item) => normalizeAnswer(item))
      .filter(Boolean)
      .sort()
      .join(',');
  }
  if (typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    const candidate = record.choice ?? record.answer ?? record.value;
    return normalizeAnswer(candidate);
  }
  const text = String(raw).trim();
  const letter = text.match(/^([A-Ha-h])(?:[.\s、,，)]|$)/);
  if (letter) return letter[1].toUpperCase();
  return text.toLowerCase();
}

export function isObjectiveQuestion(question: Pick<GradableQuestion, 'question_type' | 'grading_mode'>): boolean {
  return (
    question.grading_mode === 'mark_points' &&
    OBJECTIVE_QUESTION_TYPES.includes(question.question_type as never)
  );
}

/** 客观题判分：全对给满分，否则 0 分；结构化题不在此处判分 */
export function gradeObjective(question: GradableQuestion, answer: unknown): { correct: boolean; marks: number } {
  const expected = normalizeAnswer(question.correct_answer);
  const actual = normalizeAnswer(answer);
  const correct = expected !== '' && actual !== '' && expected === actual;
  return { correct, marks: correct ? question.marks_max : 0 };
}

export interface MarkPoint {
  point_en?: string;
  point_zh?: string;
  marks?: number;
}

export function parseMarkPoints(value: string | null): MarkPoint[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as MarkPoint[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 人工/复核判分：按命中的得分点求和，不能超过满分 */
export function marksFromHitPoints(markPoints: MarkPoint[], hitIndexes: number[], marksMax: number): number {
  const total = hitIndexes.reduce((sum, index) => {
    const point = markPoints[index];
    if (!point) return sum;
    return sum + (typeof point.marks === 'number' ? point.marks : 1);
  }, 0);
  return Math.max(0, Math.min(total, marksMax));
}
