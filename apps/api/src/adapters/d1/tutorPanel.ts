import type { StudentOverview, TutorPanelRepository, UserLinkRepository } from '../../ports';
import { allRows, firstRow, runSql } from './common';

export class D1TutorPanelRepository implements TutorPanelRepository {
  constructor(private readonly db: D1Database) {}

  async listStudents(tutorId: string, params?: { limit?: number }): Promise<StudentOverview[]> {
    const limit = params?.limit ?? 50;
    // 用 user_links 关联 users，再 LEFT JOIN 聚合 attempts / error_records
    const sql = `
      SELECT
        u.id AS student_id,
        u.name_en, u.name_zh, u.email,
        COUNT(DISTINCT a.id) AS total_attempts,
        COUNT(DISTINCT CASE WHEN a.submitted_at IS NOT NULL THEN a.id END) AS submitted_attempts,
        CASE
          WHEN SUM(CASE WHEN a.submitted_at IS NOT NULL AND a.max_score > 0 THEN 1 ELSE 0 END) > 0
          THEN ROUND(
            100.0 * SUM(CASE WHEN a.submitted_at IS NOT NULL THEN a.score ELSE 0 END)
            / NULLIF(SUM(CASE WHEN a.submitted_at IS NOT NULL THEN a.max_score ELSE 0 END), 0),
            1
          )
          ELSE NULL
        END AS avg_score_percent,
        MAX(a.submitted_at) AS recent_attempt_at,
        COUNT(DISTINCT err.id) AS total_errors,
        COUNT(DISTINCT CASE WHEN err.fsrs_stability IS NULL OR err.fsrs_stability < 10 THEN err.id END) AS active_errors
      FROM user_links ul
      JOIN users u ON u.id = ul.student_id
      LEFT JOIN attempts a ON a.student_id = u.id
      LEFT JOIN error_records err ON err.student_id = u.id
      WHERE ul.tutor_id = ? AND u.role = 'student' AND u.status = 'active'
      GROUP BY u.id, u.name_en, u.name_zh, u.email
      ORDER BY MAX(COALESCE(a.submitted_at, a.started_at, u.updated_at)) DESC
      LIMIT ${limit}
    `;
    const rows = await allRows<Record<string, unknown>>(this.db, sql, [tutorId]);
    return rows.map((r) => ({
      student_id: String(r.student_id),
      name_en: r.name_en ? String(r.name_en) : null,
      name_zh: r.name_zh ? String(r.name_zh) : null,
      email: String(r.email),
      total_attempts: Number(r.total_attempts ?? 0),
      submitted_attempts: Number(r.submitted_attempts ?? 0),
      avg_score_percent: r.avg_score_percent !== null && r.avg_score_percent !== undefined ? Number(r.avg_score_percent) : null,
      recent_attempt_at: r.recent_attempt_at ? String(r.recent_attempt_at) : null,
      total_errors: Number(r.total_errors ?? 0),
      active_errors: Number(r.active_errors ?? 0),
      last_activity_at: r.recent_attempt_at ? String(r.recent_attempt_at) : null,
    }));
  }

  async getStudentDetail(studentId: string): Promise<{
    overview: StudentOverview;
    recentAttempts: Array<{ id: string; exam_id: string; started_at: string; submitted_at?: string | null; score?: number | null; max_score?: number | null }>;
    topErrors: Array<{ id: string; question_id: string; lo_ids: string[]; error_tags: string[]; last_seen_at: string; reps: number }>;
  } | null> {
    const overview = (await this.listStudents(studentId, { limit: 1 }))[0];
    // listStudents 是按 tutor 过滤的，这里直接查单学生
    const detailRow = await firstRow<Record<string, unknown>>(
      this.db,
      `SELECT u.id AS student_id, u.name_en, u.name_zh, u.email,
              COUNT(a.id) AS total_attempts,
              COUNT(CASE WHEN a.submitted_at IS NOT NULL THEN a.id END) AS submitted_attempts,
              ROUND(
                100.0 * SUM(CASE WHEN a.submitted_at IS NOT NULL THEN a.score ELSE 0 END)
                / NULLIF(SUM(CASE WHEN a.submitted_at IS NOT NULL THEN a.max_score ELSE 0 END), 0),
                1
              ) AS avg_score_percent,
              MAX(a.submitted_at) AS recent_attempt_at,
              COUNT(err.id) AS total_errors,
              COUNT(CASE WHEN err.fsrs_stability IS NULL OR err.fsrs_stability < 10 THEN err.id END) AS active_errors
       FROM users u
       LEFT JOIN attempts a ON a.student_id = u.id
       LEFT JOIN error_records err ON err.student_id = u.id
       WHERE u.id = ? AND u.role = 'student'
       GROUP BY u.id, u.name_en, u.name_zh, u.email`,
      [studentId],
    );
    if (!detailRow) return null;
    const ov: StudentOverview = {
      student_id: String(detailRow.student_id),
      name_en: detailRow.name_en ? String(detailRow.name_en) : null,
      name_zh: detailRow.name_zh ? String(detailRow.name_zh) : null,
      email: String(detailRow.email),
      total_attempts: Number(detailRow.total_attempts ?? 0),
      submitted_attempts: Number(detailRow.submitted_attempts ?? 0),
      avg_score_percent: detailRow.avg_score_percent !== null && detailRow.avg_score_percent !== undefined ? Number(detailRow.avg_score_percent) : null,
      recent_attempt_at: detailRow.recent_attempt_at ? String(detailRow.recent_attempt_at) : null,
      total_errors: Number(detailRow.total_errors ?? 0),
      active_errors: Number(detailRow.active_errors ?? 0),
      last_activity_at: detailRow.recent_attempt_at ? String(detailRow.recent_attempt_at) : null,
    };

    const attempts = await allRows<Record<string, unknown>>(
      this.db,
      `SELECT id, exam_id, started_at, submitted_at, score, max_score
       FROM attempts WHERE student_id = ? ORDER BY COALESCE(submitted_at, started_at) DESC LIMIT 10`,
      [studentId],
    );
    const errors = await allRows<Record<string, unknown>>(
      this.db,
      `SELECT id, question_id, lo_ids_json, error_tags_json, first_wrong_at, fsrs_reps
       FROM error_records WHERE student_id = ? ORDER BY fsrs_reps DESC LIMIT 10`,
      [studentId],
    );
    return {
      overview: ov,
      recentAttempts: attempts.map((a) => ({
        id: String(a.id),
        exam_id: String(a.exam_id),
        started_at: String(a.started_at),
        submitted_at: a.submitted_at ? String(a.submitted_at) : null,
        score: a.score !== null && a.score !== undefined ? Number(a.score) : null,
        max_score: a.max_score !== null && a.max_score !== undefined ? Number(a.max_score) : null,
      })),
      topErrors: errors.map((e) => ({
        id: String(e.id),
        question_id: String(e.question_id),
        lo_ids: JSON.parse(String(e.lo_ids_json ?? '[]')),
        error_tags: JSON.parse(String(e.error_tags_json ?? '[]')),
        last_seen_at: String(e.first_wrong_at),
        reps: Number(e.fsrs_reps ?? 0),
      })),
    };
  }
}

export class D1UserLinkRepository implements UserLinkRepository {
  constructor(private readonly db: D1Database) {}

  async listTutorsForStudent(studentId: string): Promise<Array<{ tutor_id: string; tutor_name: string; tutor_email: string }>> {
    const rows = await allRows<Record<string, unknown>>(
      this.db,
      `SELECT u.id AS tutor_id, u.name_en, u.name_zh, u.email
       FROM user_links ul JOIN users u ON u.id = ul.tutor_id
       WHERE ul.student_id = ? AND u.role = 'tutor'
       ORDER BY ul.created_at DESC`,
      [studentId],
    );
    return rows.map((r) => ({
      tutor_id: String(r.tutor_id),
      tutor_name: String(r.name_zh ?? r.name_en ?? r.email),
      tutor_email: String(r.email),
    }));
  }

  async listStudentsForTutor(tutorId: string): Promise<Array<{ student_id: string; student_name: string; student_email: string }>> {
    const rows = await allRows<Record<string, unknown>>(
      this.db,
      `SELECT u.id AS student_id, u.name_en, u.name_zh, u.email
       FROM user_links ul JOIN users u ON u.id = ul.student_id
       WHERE ul.tutor_id = ? AND u.role = 'student'
       ORDER BY ul.created_at DESC`,
      [tutorId],
    );
    return rows.map((r) => ({
      student_id: String(r.student_id),
      student_name: String(r.name_zh ?? r.name_en ?? r.email),
      student_email: String(r.email),
    }));
  }

  async bind(tutorId: string, studentId: string): Promise<void> {
    await runSql(
      this.db,
      `INSERT OR IGNORE INTO user_links (student_id, tutor_id, created_at, updated_at)
       VALUES (?, ?, datetime('now'), datetime('now'))`,
      [studentId, tutorId],
    );
  }

  async unbind(tutorId: string, studentId: string): Promise<void> {
    await runSql(
      this.db,
      `DELETE FROM user_links WHERE tutor_id = ? AND student_id = ?`,
      [tutorId, studentId],
    );
  }
}
