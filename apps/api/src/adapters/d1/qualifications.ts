import type {
  CarryForwardRepository,
  CarryForwardRow,
  QualificationResultInsert,
  QualificationResultRepository,
  QualificationResultRow,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';

export class D1QualificationResultRepository implements QualificationResultRepository {
  constructor(private readonly db: D1Database) {}

  findByAttempt(attemptId: string): Promise<QualificationResultRow | null> {
    return firstRow<QualificationResultRow>(
      this.db,
      'SELECT * FROM qualification_results WHERE attempt_id = ?',
      [attemptId],
    );
  }

  async insert(record: QualificationResultInsert): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO qualification_results (id, attempt_id, student_id, subject_id, exam_id, qualification,
        marks_gained, marks_max, percentage, grade, grading_scale_key, band_configured, review_status, series)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        record.id,
        record.attemptId,
        record.studentId,
        record.subjectId,
        record.examId,
        record.qualification,
        record.marksGained,
        record.marksMax,
        record.percentage,
        record.grade,
        record.gradingScaleKey,
        record.bandConfigured ? 1 : 0,
        record.reviewStatus,
        record.series,
      ],
    );
  }

  listByStudent(
    studentId: string,
    filter: { qualification?: string; subjectId?: string },
  ): Promise<QualificationResultRow[]> {
    const conditions = ['student_id = ?'];
    const bindings: unknown[] = [studentId];
    if (filter.qualification) {
      conditions.push('qualification = ?');
      bindings.push(filter.qualification);
    }
    if (filter.subjectId) {
      conditions.push('subject_id = ?');
      bindings.push(filter.subjectId);
    }
    return allRows<QualificationResultRow>(
      this.db,
      `SELECT * FROM qualification_results WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC`,
      bindings,
    );
  }

  async countByStudentSubject(studentId: string, subjectId: string, qualification: string): Promise<number> {
    const row = await firstRow<{ total: number }>(
      this.db,
      'SELECT COUNT(*) AS total FROM qualification_results WHERE student_id = ? AND subject_id = ? AND qualification = ?',
      [studentId, subjectId, qualification],
    );
    return Number(row?.total ?? 0);
  }
}

export class D1CarryForwardRepository implements CarryForwardRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: string): Promise<CarryForwardRow | null> {
    return firstRow<CarryForwardRow>(this.db, 'SELECT * FROM carry_forward WHERE id = ?', [id]);
  }

  listByStudent(studentId: string): Promise<CarryForwardRow[]> {
    return allRows<CarryForwardRow>(
      this.db,
      'SELECT * FROM carry_forward WHERE student_id = ? ORDER BY created_at DESC',
      [studentId],
    );
  }

  async insert(input: {
    id: string;
    studentId: string;
    subjectId: string;
    asSeries: string | null;
    papersJson: string;
    marks: number;
    expiresAt: string | null;
    updatedBy: string;
  }): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO carry_forward (id, student_id, subject_id, as_series, papers_json, marks, expires_at, updated_by)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        input.id,
        input.studentId,
        input.subjectId,
        input.asSeries,
        input.papersJson,
        input.marks,
        input.expiresAt,
        input.updatedBy,
      ],
    );
  }

  async update(
    id: string,
    patch: { asSeries?: string | null; papersJson?: string; marks?: number; expiresAt?: string | null },
    updatedBy: string,
  ): Promise<void> {
    const fields: string[] = [];
    const bindings: unknown[] = [];
    if (patch.asSeries !== undefined) {
      fields.push('as_series = ?');
      bindings.push(patch.asSeries);
    }
    if (patch.papersJson !== undefined) {
      fields.push('papers_json = ?');
      bindings.push(patch.papersJson);
    }
    if (patch.marks !== undefined) {
      fields.push('marks = ?');
      bindings.push(patch.marks);
    }
    if (patch.expiresAt !== undefined) {
      fields.push('expires_at = ?');
      bindings.push(patch.expiresAt);
    }
    if (fields.length === 0) return;
    await runSql(
      this.db,
      `UPDATE carry_forward SET ${fields.join(', ')}, updated_by = ?, updated_at = datetime('now') WHERE id = ?`,
      [...bindings, updatedBy, id],
    );
  }

  findValid(studentId: string, subjectId: string, nowIso: string): Promise<CarryForwardRow | null> {
    return firstRow<CarryForwardRow>(
      this.db,
      `SELECT * FROM carry_forward
       WHERE student_id = ? AND subject_id = ?
         AND (expires_at IS NULL OR expires_at = '' OR datetime(expires_at) > datetime(?))
       ORDER BY created_at DESC LIMIT 1`,
      [studentId, subjectId, nowIso],
    );
  }
}
