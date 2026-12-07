/** AS 独立认证（P3-02）与 A Level 依赖（P3-03）仓储端口 */

export interface QualificationResultRow {
  id: string;
  attempt_id: string;
  student_id: string;
  subject_id: string;
  exam_id: string;
  qualification: string;
  marks_gained: number;
  marks_max: number;
  percentage: number;
  grade: string | null;
  grading_scale_key: string | null;
  band_configured: number;
  review_status: string;
  series: string | null;
  created_at: string;
}

export interface QualificationResultInsert {
  id: string;
  attemptId: string;
  studentId: string;
  subjectId: string;
  examId: string;
  qualification: string;
  marksGained: number;
  marksMax: number;
  percentage: number;
  grade: string | null;
  gradingScaleKey: string | null;
  bandConfigured: boolean;
  reviewStatus: string;
  series: string | null;
}

export interface QualificationResultRepository {
  findByAttempt(attemptId: string): Promise<QualificationResultRow | null>;
  insert(record: QualificationResultInsert): Promise<void>;
  listByStudent(
    studentId: string,
    filter: { qualification?: string; subjectId?: string },
  ): Promise<QualificationResultRow[]>;
  countByStudentSubject(studentId: string, subjectId: string, qualification: string): Promise<number>;
}

export interface CarryForwardRow {
  id: string;
  student_id: string;
  subject_id: string;
  as_series: string | null;
  papers_json: string | null;
  marks: number | null;
  expires_at: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CarryForwardRepository {
  findById(id: string): Promise<CarryForwardRow | null>;
  listByStudent(studentId: string): Promise<CarryForwardRow[]>;
  insert(input: {
    id: string;
    studentId: string;
    subjectId: string;
    asSeries: string | null;
    papersJson: string;
    marks: number;
    expiresAt: string | null;
    updatedBy: string;
  }): Promise<void>;
  update(
    id: string,
    patch: { asSeries?: string | null; papersJson?: string; marks?: number; expiresAt?: string | null },
    updatedBy: string,
  ): Promise<void>;
  /** 取未过期的一条（expires_at 为空视为长期有效） */
  findValid(studentId: string, subjectId: string, nowIso: string): Promise<CarryForwardRow | null>;
}
