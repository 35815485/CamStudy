/**
 * command word 端口（阶段 4 · P4-B）：
 * 词表、单题 command word 校正、按 command word 的错题统计。
 * SQL 全部收敛在 D1 适配器内，业务层只认这些方法。
 */

export interface CommandWordRow {
  key: string;
  word_en: string;
  word_zh: string;
  requirement_en: string;
  requirement_zh: string;
  marks_hint: string | null;
  source: string;
  sort_order: number;
  enabled: number;
  created_at: string;
  updated_at: string;
}

export interface CommandWordWithCount extends CommandWordRow {
  /** 已审核题目数量 */
  question_count: number;
}

export interface CommandWordStatRow {
  command_word: string;
  attempted: number;
  wrong: number;
}

export interface CommandWordQuestionRow {
  id: string;
  stem_en: string;
  stem_zh: string;
  subject_id: string;
  question_type: string;
  marks_max: number;
}

export interface CommandWordRepository {
  /** 词表；enabledOnly 只返回启用的词条（学生端） */
  list(options?: { enabledOnly?: boolean }): Promise<CommandWordWithCount[]>;
  findByKey(key: string): Promise<CommandWordRow | null>;
  /** 后台更新词条；返回是否命中 */
  update(key: string, fields: Record<string, unknown>): Promise<boolean>;
  /** 某个 command word 下的已审核题目 */
  listQuestions(key: string, limit: number): Promise<CommandWordQuestionRow[]>;
  /** 单个学生的 command word 维度错题统计 */
  statsByStudent(studentId: string): Promise<CommandWordStatRow[]>;
  /** 设置某题的 command word（null 表示清空） */
  setQuestionCommandWord(questionId: string, commandWord: string | null): Promise<boolean>;
}
