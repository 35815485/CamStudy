import type { LlmMessage } from './llmRouter';

export interface VariantQuestionJson {
  stem_en: string;
  stem_zh: string;
  question_type: string;
  marks_max: number;
  correct_answer: string;
  options_en_json: string[];
  options_zh_json: string[];
  mark_scheme_en_json: { point_en: string; point_zh: string; marks: number }[];
  mark_scheme_zh_json: { point_en: string; point_zh: string; marks: number }[];
}

const VARIANT_SYSTEM = `你是 Cambridge 国际课程的出题助手，基于给定的原题生成同类变式题。
规则：
1. 变式题必须考核与原题相同的 LO，保持相同的题型（single_choice / multi_select / structured）和相同的难度梯度。
2. 题干英文为主，中文翻译一致；不得混用不同概念。
3. 选项英文为主，中文翻译一致；单选题必须给 4 个选项，其余 1 个为正确。
4. 得分点数量与原题保持一致，结构化题至少 1 条。
5. 只输出 JSON，不输出任何前后缀，结构为：
{
  "stem_en": string, "stem_zh": string,
  "question_type": "single_choice" | "multi_select" | "structured",
  "marks_max": number,
  "correct_answer": string,
  "options_en_json": string[], "options_zh_json": string[],
  "mark_scheme_en_json": [{"point_en": string, "point_zh": string, "marks": number}],
  "mark_scheme_zh_json": [{"point_en": string, "point_zh": string, "marks": number}]
}`;

/** 构造变式题生成 prompt：把原题（题干/题型/满分/得分点）交给模型，并要求输出指定数量的 JSON 数组 */
export function buildVariantMessages(input: {
  subjectCode?: string;
  stemEn: string;
  stemZh: string | null;
  questionType: string;
  marksMax: number;
  markSchemeEn: { point_en: string; marks: number }[];
  count: number;
}): LlmMessage[] {
  const facts = [
    input.subjectCode ? `科目代码：${input.subjectCode}` : '',
    `原题（英文）：${input.stemEn}`,
    input.stemZh ? `原题（中文）：${input.stemZh}` : '',
    `题型：${input.questionType}`,
    `满分：${input.marksMax}`,
    input.markSchemeEn.length
      ? `原题得分点：${input.markSchemeEn.map((p, i) => `${i + 1}. ${p.point_en} (${p.marks}分)`).join(' ')}`
      : '',
    `请生成 ${input.count} 道同类变式题，只输出 JSON 数组。`,
  ].filter(Boolean);

  return [
    { role: 'system', content: VARIANT_SYSTEM },
    { role: 'user', content: `上下文：\n${facts.join('\n')}` },
  ];
}

/** 校验模型输出的变式题 JSON：题型、满分、得分点必须满足入库约束 */
export function validateVariantQuestion(value: unknown): VariantQuestionJson | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const stemEn = typeof v.stem_en === 'string' && v.stem_en.trim() ? v.stem_en.trim() : null;
  const questionType = typeof v.question_type === 'string' ? v.question_type : null;
  const marksMax = Number(v.marks_max);
  if (!stemEn || !questionType || !Number.isFinite(marksMax) || marksMax <= 0) return null;

  const gradingMode = questionType === 'structured' ? 'mark_points' : questionType === 'rubric' ? 'rubric' : 'mark_points';
  if (gradingMode === 'mark_points') {
    const ms = v.mark_scheme_en_json;
    if (!Array.isArray(ms) || ms.length === 0) return null;
  }

  return {
    stem_en: stemEn,
    stem_zh: typeof v.stem_zh === 'string' ? v.stem_zh : '',
    question_type: questionType,
    marks_max: Math.round(marksMax),
    correct_answer: typeof v.correct_answer === 'string' ? v.correct_answer : '',
    options_en_json: Array.isArray(v.options_en_json) ? v.options_en_json.filter((x): x is string => typeof x === 'string') : [],
    options_zh_json: Array.isArray(v.options_zh_json) ? v.options_zh_json.filter((x): x is string => typeof x === 'string') : [],
    mark_scheme_en_json: Array.isArray(v.mark_scheme_en_json)
      ? v.mark_scheme_en_json.map((p) => p as VariantQuestionJson['mark_scheme_en_json'][number])
      : [],
    mark_scheme_zh_json: Array.isArray(v.mark_scheme_zh_json)
      ? v.mark_scheme_zh_json.map((p) => p as VariantQuestionJson['mark_scheme_zh_json'][number])
      : [],
  };
}
