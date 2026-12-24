import type {
  LearningGameCreateInput,
  LearningGameFilter,
  LearningGameRepository,
  LearningGameRow,
  LearningGameStatus,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';

/** 互动学习小游戏（0021）：只操作 learning_games 表 */
export class D1LearningGameRepository implements LearningGameRepository {
  constructor(private readonly db: D1Database) {}

  list(filter: LearningGameFilter): Promise<LearningGameRow[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter.subjectCode) {
      conditions.push('subject_code = ?');
      bindings.push(filter.subjectCode);
    }
    if (filter.status) {
      conditions.push('status = ?');
      bindings.push(filter.status);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filter.limit ?? 200, 1), 500);
    return allRows<LearningGameRow>(
      this.db,
      `SELECT * FROM learning_games ${where} ORDER BY created_at DESC LIMIT ${limit}`,
      bindings,
    );
  }

  findById(id: string): Promise<LearningGameRow | null> {
    return firstRow<LearningGameRow>(this.db, 'SELECT * FROM learning_games WHERE id = ?', [id]);
  }

  async create(input: LearningGameCreateInput): Promise<LearningGameRow | null> {
    await runSql(
      this.db,
      `INSERT INTO learning_games
         (id, subject_id, subject_code, title, prompt, html_r2_key, html_size, model_name, status, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        input.id,
        input.subjectId ?? null,
        input.subjectCode ?? null,
        input.title,
        input.prompt,
        input.htmlR2Key,
        input.htmlSize,
        input.modelName ?? null,
        input.status ?? 'approved',
        input.createdBy ?? null,
      ],
    );
    return this.findById(input.id);
  }

  async update(
    id: string,
    patch: { title?: string; status?: LearningGameStatus },
  ): Promise<LearningGameRow | null> {
    const sets: string[] = [];
    const bindings: unknown[] = [];
    if (patch.title !== undefined) {
      sets.push('title = ?');
      bindings.push(patch.title);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      bindings.push(patch.status);
    }
    if (!sets.length) return this.findById(id);
    sets.push("updated_at = datetime('now')");
    bindings.push(id);
    await runSql(this.db, `UPDATE learning_games SET ${sets.join(', ')} WHERE id = ?`, bindings);
    return this.findById(id);
  }

  async remove(id: string): Promise<number> {
    const result = await runSql(this.db, 'DELETE FROM learning_games WHERE id = ?', [id]);
    return result.meta?.changes ?? 0;
  }
}
