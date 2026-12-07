import type { LlmMessage } from './llmRouter';

export interface TutorContext {
  subjectCode?: string;
  loContentEn?: string | null;
  loContentZh?: string | null;
  questionStemEn?: string | null;
  questionStemZh?: string | null;
  markSchemeEn?: string[];
  markSchemeZh?: string[];
  ragChunks?: string[];
}

const TUTOR_SYSTEM = `你是 CamStudy 的剑桥国际课程（IGCSE / AS / A Level）学习助教。
规则：
1. 先判断题目 command word（如 Describe / Explain / Evaluate / Calculate），并说明它要求什么。
2. 优先用引导式提问和分步提示，不直接给出最终答案；学生明确要求时才给出完整解答。
3. 讲解必须对应评分点（mark scheme），指出学生答案缺了哪一点。
4. 术语保留英文原词，并在括号内给中文解释；中文解释与英文原词必须一致，不得混用不同概念。
5. 不确定的知识点要说明不确定，禁止编造教材页码或真题出处。
6. 不生成、不引用任何剑桥真题原文；只用通用学科知识讲解。`;

export function buildTutorMessages(context: TutorContext, history: LlmMessage[]): LlmMessage[] {
  const facts: string[] = [];
  if (context.subjectCode) facts.push(`科目代码：${context.subjectCode}`);
  if (context.loContentEn) facts.push(`知识点（英文）：${context.loContentEn}`);
  if (context.loContentZh) facts.push(`知识点（中文）：${context.loContentZh}`);
  if (context.questionStemEn) facts.push(`题目（英文）：${context.questionStemEn}`);
  if (context.questionStemZh) facts.push(`题目（中文）：${context.questionStemZh}`);
  if (context.markSchemeEn?.length) facts.push(`评分点（英文）：${context.markSchemeEn.map((point, i) => `${i + 1}. ${point}`).join(' ')}`);
  if (context.markSchemeZh?.length) facts.push(`评分点（中文）：${context.markSchemeZh.map((point, i) => `${i + 1}. ${point}`).join(' ')}`);
  if (context.ragChunks?.length) facts.push(`参考片段（仅作课程背景，不是真题）：\n${context.ragChunks.join('\n---\n')}`);

  return [
    { role: 'system', content: TUTOR_SYSTEM },
    ...(facts.length ? [{ role: 'system' as const, content: `上下文：\n${facts.join('\n')}` }] : []),
    ...history,
  ];
}

const SCORE_SYSTEM = `你是剑桥国际课程的阅卷助手，只按给定 mark scheme 评分。
要求：
1. 逐条判断学生答案是否命中得分点，命中才给分，不臆造得分。
2. 总分不得超过题目满分，也不得低于 0。
3. 只输出 JSON，不要输出任何解释性前后缀，结构为：
{"suggested_marks": number, "hit_points": [{"index": number, "hit": boolean, "evidence": string}], "feedback_en": string, "feedback_zh": string}
4. 学生答案与题目无关时 suggested_marks 为 0，并在 feedback 中说明原因。`;

export function buildScoreMessages(
  context: TutorContext & { studentAnswer: string; marksMax: number },
): LlmMessage[] {
  const points = (context.markSchemeEn ?? []).map((point, index) => ({
    index,
    point_en: point,
    point_zh: context.markSchemeZh?.[index] ?? '',
  }));
  return [
    { role: 'system', content: SCORE_SYSTEM },
    {
      role: 'user',
      content: JSON.stringify({
        question_en: context.questionStemEn ?? '',
        question_zh: context.questionStemZh ?? '',
        marks_max: context.marksMax,
        mark_scheme: points,
        student_answer: context.studentAnswer,
      }),
    },
  ];
}

/** 从模型输出中提取 JSON（容忍 ```json 包裹） */
export function extractJson(content: string): Record<string, unknown> | null {
  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}
