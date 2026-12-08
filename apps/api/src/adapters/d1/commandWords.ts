import type {
  CommandWordQuestionRow,
  CommandWordRepository,
  CommandWordRow,
  CommandWordStatRow,
  CommandWordWithCount,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';

/** command word 词表与统计（阶段 4 · P4-B），SQL 全部收敛在这里 */
export class D1CommandWordRepository implements CommandWordRepository {
  constructor(private readonly db: D1Database) {}

  list(options: { enabledOnly?: boolean } = {}): Promise<CommandWordWithCount[]> {
    const where = options.enabledOnly ? 'WHERE cw.enabled = 1' : '';
    return allRows<CommandWordWithCount>(
      this.db,
      `SELECT cw.*,
              (SELECT COUNT(*) FROM questions q
                WHERE q.command_word = cw.key AND q.status = 'approved') AS question_count
       FROM command_words cw ${where}
       ORDER BY cw.sort_order ASC, cw.key ASC`,
    );
  }

  findByKey(key: string): Promise<CommandWordRow | null> {
    return firstRow<CommandWordRow>(this.db, 'SELECT * FROM command_words WHERE key = ?', [key]);
  }

  async update(key: string, fields: Record<string, unknown>): Promise<boolean> {
    // 白名单列，避免把外部字段直接拼进 SQL
    const allowed = ['word_en', 'word_zh', 'requirement_en', 'requirement_zh', 'marks_hint', 'source', 'sort_order', 'enabled'];
    const keys = Object.keys(fields).filter((field) => allowed.includes(field));
    if (keys.length === 0) return false;
    const assignments = keys.map((field) => `${field} = ?`).join(', ');
    const result = await runSql(
      this.db,
      `UPDATE command_words SET ${assignments}, updated_at = datetime('now') WHERE key = ?`,
      [...keys.map((key2) => fields[key2] ?? null), key],
    );
    return (result.meta?.changes ?? 0) > 0;
  }

  listQuestions(key: string, limit: number): Promise<CommandWordQuestionRow[]> {
    const cap = Math.max(1, Math.min(limit, 100));
    return allRows<CommandWordQuestionRow>(
      this.db,
      `SELECT id, stem_en, stem_zh, subject_id, question_type, marks_max
       FROM questions WHERE command_word = ? AND status = 'approved'
       ORDER BY created_at DESC LIMIT ${cap}`,
      [key],
    );
  }

  async statsByStudent(studentId: string): Promise<CommandWordStatRow[]> {
    const rows = await allRows<{ command_word: string; attempted: number; wrong: number }>(
      this.db,
      `SELECT q.command_word AS command_word,
              COUNT(*) AS attempted,
              SUM(CASE WHEN aa.marks_gained IS NOT NULL
                        AND aa.marks_max IS NOT NULL
                        AND aa.marks_gained < aa.marks_max THEN 1 ELSE 0 END) AS wrong
       FROM attempt_answers aa
       JOIN attempts a ON a.id = aa.attempt_id
       JOIN questions q ON q.id = aa.question_id
       WHERE a.student_id = ? AND q.command_word IS NOT NULL AND aa.marks_gained IS NOT NULL
       GROUP BY q.command_word
       ORDER BY attempted DESC`,
      [studentId],
    );
    return rows.map((row) => ({
      command_word: row.command_word,
      attempted: Number(row.attempted),
      wrong: Number(row.wrong),
    }));
  }

  async setQuestionCommandWord(questionId: string, commandWord: string | null): Promise<boolean> {
    const result = await runSql(
      this.db,
      "UPDATE questions SET command_word = ?, updated_at = datetime('now') WHERE id = ?",
      [commandWord, questionId],
    );
    return (result.meta?.changes ?? 0) > 0;
  }
}
