import type {
  H5pContentRepository,
  H5pContentRow,
  H5pContentFilter,
  H5pContentInput,
  H5pResultRepository,
  H5pResultRow,
  H5pResultFilter,
  H5pResultInput,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';

/** H5P 互动内容（阶段 4 · P4-E）—— content.json 存 R2，D1 只存元数据 + key */
export class D1H5pContentRepository implements H5pContentRepository {
  constructor(private readonly db: D1Database) {}

  list(filter: H5pContentFilter): Promise<H5pContentRow[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter.subject_id) {
      conditions.push('subject_id = ?');
      bindings.push(filter.subject_id);
    }
    if (filter.lo_id) {
      conditions.push('lo_id = ?');
      bindings.push(filter.lo_id);
    }
    if (filter.library) {
      conditions.push('library = ?');
      bindings.push(filter.library);
    }
    if (filter.status) {
      conditions.push('status = ?');
      bindings.push(filter.status);
    }
    if (filter.difficulty) {
      conditions.push('difficulty = ?');
      bindings.push(filter.difficulty);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filter.limit ? `LIMIT ${Math.min(filter.limit, 100)}` : '';
    return allRows<H5pContentRow>(
      this.db,
      `SELECT * FROM h5p_content ${where}
       ORDER BY created_at DESC ${limit}`,
      bindings,
    );
  }

  findById(id: string): Promise<H5pContentRow | null> {
    return firstRow<H5pContentRow>(this.db, 'SELECT * FROM h5p_content WHERE id = ?', [id]);
  }

  async create(input: H5pContentInput): Promise<H5pContentRow> {
    const id = input.id ?? `h5p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    await runSql(
      this.db,
      `INSERT INTO h5p_content
        (id, subject_id, lo_id, title_en, title_zh, description_en, description_zh,
         library, h5p_r2_key, h5p_archive_r2_key, tags_json, difficulty, vocab_ids_json,
         content_size, status, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        input.subjectId,
        input.loId ?? null,
        input.titleEn,
        input.titleZh,
        input.descriptionEn ?? null,
        input.descriptionZh ?? null,
        input.library,
        input.h5pR2Key ?? null,
        input.h5pArchiveR2Key ?? null,
        JSON.stringify(input.tags),
        input.difficulty,
        JSON.stringify(input.vocabIds),
        input.contentSize ?? null,
        input.status ?? 'pending',
        input.createdBy ?? 'system',
      ],
    );
    const row = await this.findById(id);
    if (!row) throw new Error('Failed to create H5P content');
    return row;
  }

  async update(id: string, input: Partial<H5pContentInput>): Promise<H5pContentRow | null> {
    const fields: string[] = [];
    const bindings: unknown[] = [];
    const mapping: Record<string, keyof H5pContentInput> = {
      subject_id: 'subjectId',
      lo_id: 'loId',
      title_en: 'titleEn',
      title_zh: 'titleZh',
      description_en: 'descriptionEn',
      description_zh: 'descriptionZh',
      library: 'library',
      h5p_r2_key: 'h5pR2Key',
      h5p_archive_r2_key: 'h5pArchiveR2Key',
      difficulty: 'difficulty',
      content_size: 'contentSize',
      status: 'status',
    };
    for (const [col, key] of Object.entries(mapping)) {
      const val = (input as Record<string, unknown>)[key as string];
      if (val !== undefined) {
        fields.push(`${col} = ?`);
        bindings.push(val);
      }
    }
    if (input.tags !== undefined) {
      fields.push('tags_json = ?');
      bindings.push(JSON.stringify(input.tags));
    }
    if (input.vocabIds !== undefined) {
      fields.push('vocab_ids_json = ?');
      bindings.push(JSON.stringify(input.vocabIds));
    }
    if (!fields.length) return this.findById(id);
    fields.push('updated_at = datetime(\'now\')');
    bindings.push(id);
    await runSql(this.db, `UPDATE h5p_content SET ${fields.join(', ')} WHERE id = ?`, bindings);
    return this.findById(id);
  }

  async remove(id: string): Promise<number> {
    const result = await runSql(this.db, 'DELETE FROM h5p_content WHERE id = ?', [id]);
    return result.meta?.changes ?? 0;
  }

  async bulkUpdateStatus(
    ids: string[],
    status: 'draft' | 'pending' | 'approved' | 'rejected',
  ): Promise<number> {
    if (!ids.length) return 0;
    const placeholders = ids.map(() => '?').join(',');
    const result = await runSql(
      this.db,
      `UPDATE h5p_content SET status = ?, updated_at = datetime('now') WHERE id IN (${placeholders})`,
      [status, ...ids],
    );
    return result.meta?.changes ?? 0;
  }
}

/** H5P xAPI 作答结果（单条事件级，体积小，直接存 D1） */
export class D1H5pResultRepository implements H5pResultRepository {
  constructor(private readonly db: D1Database) {}

  async submit(input: H5pResultInput): Promise<H5pResultRow> {
    const id = input.id ?? `h5pr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    await runSql(
      this.db,
      `INSERT INTO h5p_results
        (id, h5p_content_id, student_id, xapi_json, score, max_score,
         interaction_type, completed, session_id)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        id,
        input.h5pContentId,
        input.studentId,
        input.xapiJson,
        input.score ?? null,
        input.maxScore ?? null,
        input.interactionType ?? null,
        input.completed ? 1 : 0,
        input.sessionId ?? null,
      ],
    );
    const row = await firstRow<H5pResultRow>(
      this.db,
      'SELECT * FROM h5p_results WHERE id = ?',
      [id],
    );
    if (!row) throw new Error('Failed to submit H5P result');
    return row;
  }

  async list(filter: H5pResultFilter): Promise<H5pResultRow[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter.h5pContentId) {
      conditions.push('h5p_content_id = ?');
      bindings.push(filter.h5pContentId);
    }
    if (filter.studentId) {
      conditions.push('student_id = ?');
      bindings.push(filter.studentId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filter.limit ? `LIMIT ${Math.min(filter.limit, 50)}` : '';
    return allRows<H5pResultRow>(
      this.db,
      `SELECT * FROM h5p_results ${where}
       ORDER BY created_at DESC ${limit}`,
      bindings,
    );
  }

  async getStats(h5pContentId: string): Promise<{
    totalAttempts: number;
    completedCount: number;
    avgScore: number | null;
    bestScore: number | null;
  }> {
    // D1 原生聚合，Worker 只做 I/O（合规：SPEC §1.2 "Worker 不做计算"指 CPU 重计算）
    const row = await firstRow<{
      total: number;
      completed: number;
      avg_score: number | null;
      best_score: number | null;
    }>(
      this.db,
      `SELECT
         COUNT(*) as total,
         SUM(completed) as completed,
         AVG(CASE WHEN score IS NOT NULL AND max_score > 0 THEN score * 100.0 / max_score END) as avg_score,
         MAX(score) as best_score
       FROM h5p_results
       WHERE h5p_content_id = ?`,
      [h5pContentId],
    );
    if (!row || row.total === 0) {
      return { totalAttempts: 0, completedCount: 0, avgScore: null, bestScore: null };
    }
    return {
      totalAttempts: row.total,
      completedCount: row.completed ?? 0,
      avgScore: row.avg_score !== null && row.avg_score !== undefined ? Number(row.avg_score) : null,
      bestScore: row.best_score !== null && row.best_score !== undefined ? Number(row.best_score) : null,
    };
  }
}
