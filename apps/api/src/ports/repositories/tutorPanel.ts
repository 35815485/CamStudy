// P5-MM 导师多学生面板端口（repositories）
// 现有基础：users(role=tutor) + user_links(student_id,tutor_id) 多对多
// 零 DDL 迁移（表 0001_init.sql 已存在）

export interface StudentOverview {
  student_id: string;
  name_en?: string | null;
  name_zh?: string | null;
  email: string;
  total_attempts: number;
  submitted_attempts: number;
  avg_score_percent?: number | null;
  recent_attempt_at?: string | null;
  total_errors: number;
  active_errors: number; // fsrs_stability 低于阈值（遗忘风险高）的
  last_activity_at?: string | null;
}

export interface TutorPanelRepository {
  /** tutor 名下所有学生概览；admin 传可选 tutor_id 过滤 */
  listStudents(tutorId: string, params?: { limit?: number }): Promise<StudentOverview[]>;
  /** 单学生详情（attempts + errors + results 聚合） */
  getStudentDetail(studentId: string): Promise<{
    overview: StudentOverview;
    recentAttempts: Array<{ id: string; exam_id: string; started_at: string; submitted_at?: string | null; score?: number | null; max_score?: number | null }>;
    topErrors: Array<{ id: string; question_id: string; lo_ids: string[]; error_tags: string[]; last_seen_at: string; reps: number }>;
  } | null>;
}

export interface UserLinkRepository {
  listTutorsForStudent(studentId: string): Promise<Array<{ tutor_id: string; tutor_name: string; tutor_email: string }>>;
  listStudentsForTutor(tutorId: string): Promise<Array<{ student_id: string; student_name: string; student_email: string }>>;
  bind(tutorId: string, studentId: string): Promise<void>;
  unbind(tutorId: string, studentId: string): Promise<void>;
}
