import type {
  GradeBoundaryRepository,
  GradeBoundaryRow,
  GradeBoundarySetInput,
} from '../../ports';
import { allRows, runSql } from './common';

/** 等级预估分数线（阶段 4 · P4-D），SQL 全部收敛在这里 */
export class D1GradeBoundaryRepository implements GradeBoundaryRepository {
  constructor(private readonly db: D1Database) {}

  list(filter: { subjectId?: string; examSeries?: string; component?: string }): Promise<GradeBoundaryRow[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter.subjectId) {
      conditions.push('subject_id = ?');
      bindings.push(filter.subjectId);
    }
    if (filter.examSeries) {
      conditions.push('exam_series = ?');
      bindings.push(filter.examSeries);
    }
    if (filter.component) {
      conditions.push('component = ?');
      bindings.push(filter.component);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return allRows<GradeBoundaryRow>(
      this.db,
      `SELECT * FROM grade_boundaries ${where}
       ORDER BY subject_id, exam_series, component, COALESCE(min_marks, min_percent) DESC`,
      bindings,
    );
  }

  async replaceSet(input: GradeBoundarySetInput): Promise<number> {
    // 先删后插：同一组合重复提交只保留最后一次，避免档位累积
    const statements = [
      this.db
        .prepare('DELETE FROM grade_boundaries WHERE subject_id = ? AND exam_series = ? AND component = ?')
        .bind(input.subjectId, input.examSeries, input.component),
      ...input.bands.map((band) =>
        this.db
          .prepare(
            `INSERT INTO grade_boundaries
              (id, subject_id, qualification, exam_series, component, grade, min_marks, max_marks, min_percent, source, note)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            band.id,
            input.subjectId,
            input.qualification,
            input.examSeries,
            input.component,
            band.grade,
            band.min_marks,
            input.maxMarks,
            band.min_percent,
            input.source,
            input.note,
          ),
      ),
    ];
    await this.db.batch(statements);
    return input.bands.length;
  }

  async removeSet(input: { subjectId: string; examSeries: string; component: string }): Promise<number> {
    const result = await runSql(
      this.db,
      'DELETE FROM grade_boundaries WHERE subject_id = ? AND exam_series = ? AND component = ?',
      [input.subjectId, input.examSeries, input.component],
    );
    return result.meta?.changes ?? 0;
  }
}
