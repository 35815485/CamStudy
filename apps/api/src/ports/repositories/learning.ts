/** 作答 / 错题 / 词汇 仓储端口 */

export interface AttemptRecord {
  id: string;
  exam_id: string;
  student_id: string;
  started_at: string;
  submitted_at: string | null;
  deadline_at: string | null;
  is_overtime: number;
  time_used_sec: number | null;
  score: number | null;
  max_score: number | null;
  review_status: string | null;
}

export interface CreateAttemptInput {
  id: string;
  examId: string;
  studentId: string;
  deadlineAt: string | null;
  maxScore: number;
}

export interface AttemptAnswerRecord {
  id: string;
  attempt_id: string;
  question_id: string;
  answer_json: string | null;
  marks_gained: number | null;
  marks_max: number | null;
  feedback_en?: string | null;
  feedback_zh?: string | null;
}

export interface AttemptTotals {
  score: number;
  /** 已作答/未作答题目的满分合计 */
  marks_max: number;
  total: number;
  pending: number;
}

export interface LearningOutcomeReportRow {
  lo_id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  marks_gained: number;
  marks_max: number;
  question_count: number;
  pending_review: number;
}

/** 学情诊断：按 LO 聚合学生在所有作答里的得分，含 LO 所属科目、内容阶段与前置 LO */
export interface DiagnosisLoRow {
  lo_id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  content_stage: string | null;
  subject_id: string;
  marks_gained: number;
  marks_max: number;
  attempt_count: number;
  prerequisite_ids_json: string;
}

/** 学情诊断的 LO 名称查询（用于回溯 AS 缺口的 LO 标题） */
export interface DiagnosisLoBrief {
  lo_id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  content_stage: string | null;
  subject_id: string;
}

export interface ScoreDraftRow {
  id: string;
  attempt_id: string;
  answer_id: string;
  question_id: string;
  student_id: string;
  provider_id: string | null;
  draft_marks: number;
  draft_feedback_en: string | null;
  draft_feedback_zh: string | null;
  status: string;
  final_marks: number | null;
  created_at: string;
}

export interface AttemptRepository {
  findById(id: string): Promise<AttemptRecord | null>;
  create(input: CreateAttemptInput): Promise<void>;
  markSubmitted(input: {
    attemptId: string;
    timeUsedSec: number | null;
    isOvertime: boolean;
    score: number;
    maxScore: number;
    reviewStatus: string;
  }): Promise<void>;
  findAnswer(id: string): Promise<AttemptAnswerRecord | null>;
  listAnswers(attemptId: string): Promise<AttemptAnswerRecord[]>;
  upsertAnswer(input: {
    id: string;
    attemptId: string;
    questionId: string;
    answerJson: string | null;
    marksGained: number | null;
    marksMax: number;
  }): Promise<void>;
  updateAnswerMarks(input: {
    answerId: string;
    marks: number;
    feedbackEn: string | null;
    feedbackZh: string | null;
  }): Promise<void>;
  updateTotals(attemptId: string, score: number, reviewStatus: string): Promise<void>;
  totals(attemptId: string): Promise<AttemptTotals | null>;
  reportByLearningOutcome(attemptId: string): Promise<LearningOutcomeReportRow[]>;
  /** 学情诊断（C 项）：按 LO 聚合学生所有已提交作答的得分，用于找薄弱 LO */
  diagnoseByStudent(studentId: string): Promise<DiagnosisLoRow[]>;
  createScoreDraft(input: {
    id: string;
    attemptId: string;
    answerId: string;
    questionId: string;
    studentId: string;
    providerId: string | null;
    draftMarks: number;
    feedbackEn: string | null;
    feedbackZh: string | null;
  }): Promise<void>;
  listScoreDrafts(filter: { attemptId?: string; status?: string; limit: number }): Promise<ScoreDraftRow[]>;
  findScoreDraft(id: string): Promise<ScoreDraftRow | null>;
  rejectScoreDraft(id: string, reviewerId: string): Promise<void>;
  acceptScoreDraft(input: { id: string; reviewerId: string; finalMarks: number }): Promise<void>;
}

export interface ErrorRecordRow {
  id: string;
  student_id: string;
  question_id: string;
  first_wrong_at: string;
  error_tags_json: string | null;
  lo_ids_json: string | null;
  vocab_ids_json: string | null;
  fsrs_stability: number | null;
  fsrs_difficulty: number | null;
  fsrs_reps: number;
  fsrs_lapses: number;
  due_at: string | null;
  is_mastered: number;
}

export interface ErrorRecordViewRow extends Record<string, unknown> {
  id: string;
  question_id: string;
  first_wrong_at: string;
  due_at: string | null;
  is_mastered: number;
  fsrs_stability: number | null;
  fsrs_difficulty: number | null;
  fsrs_reps: number;
  fsrs_lapses: number;
  error_tags_json: string | null;
  lo_ids_json: string | null;
  stem_en: string | null;
  stem_zh: string | null;
  subject_id: string | null;
  question_type: string | null;
  marks_max: number | null;
}

export interface FsrsSnapshot {
  stability: number | null;
  difficulty: number | null;
  reps: number;
  lapses: number;
  due_at: string;
}

export interface ErrorRecordFsrsSnapshot {
  id: string;
  fsrs_stability: number | null;
  fsrs_difficulty: number | null;
  fsrs_reps: number;
  fsrs_lapses: number;
  due_at: string | null;
  is_mastered: number;
}

export interface ErrorRepository {
  find(studentId: string, questionId: string): Promise<Pick<
    ErrorRecordRow,
    'fsrs_stability' | 'fsrs_difficulty' | 'fsrs_reps' | 'fsrs_lapses' | 'due_at'
  > | null>;
  findById(id: string, studentId: string): Promise<ErrorRecordFsrsSnapshot | null>;
  updateReviewState(studentId: string, questionId: string, snapshot: FsrsSnapshot): Promise<void>;
  updateReviewStateById(id: string, snapshot: FsrsSnapshot, isMastered?: boolean): Promise<void>;
  insert(input: {
    id: string;
    studentId: string;
    questionId: string;
    firstWrongAt: string;
    errorTagsJson: string;
    loIdsJson: string;
    vocabIdsJson: string;
    snapshot: FsrsSnapshot;
  }): Promise<void>;
  list(
    studentId: string,
    filter: { is_mastered?: string; subject_id?: string; due?: string },
  ): Promise<ErrorRecordViewRow[]>;
  findOwned(id: string, studentId: string): Promise<{ id: string } | null>;
  patch(id: string, patch: { is_mastered?: boolean; error_tags_json?: string[] }): Promise<void>;
  /** 把所有 date(due_at)<today AND is_mastered=0 的记录的 due_at 统一改为当天（幂等），返回改动行数 */
  normalizeOverdueToToday(): Promise<number>;
}

export interface VocabRow {
  id: string;
  term_en: string;
  term_zh: string | null;
  ipa: string | null;
  pos: string | null;
  definition_en: string | null;
  definition_zh: string | null;
  subject_code: string | null;
  qualification: string | null;
  source_type: string | null;
  translation_status: string;
  status: string;
  audio_r2_key: string | null;
  audio_status: string;
}

export interface VocabSourceRow {
  source_type: string;
  source_id: string | null;
  excerpt_en: string | null;
  excerpt_zh: string | null;
}

export interface VocabInsertRecord {
  id: string;
  termEn: string;
  termZh: string | null;
  ipa: string | null;
  pos: string | null;
  definitionEn: string | null;
  definitionZh: string | null;
  subjectCode: string | null;
  qualification: string | null;
  sourceType: string;
  translationStatus: string;
  status: string;
  audioStatus: string;
}

export interface VocabRepository {
  list(filter: {
    onlyApproved: boolean;
    status?: string;
    subjectCode?: string;
    q?: string;
    limit: number;
  }): Promise<VocabRow[]>;
  findById(id: string): Promise<VocabRow | null>;
  listSources(vocabId: string): Promise<VocabSourceRow[]>;
  findAudioMeta(id: string): Promise<{ status: string; audio_r2_key: string | null } | null>;
  findApprovedId(id: string): Promise<{ id: string } | null>;
  createBookmark(id: string, studentId: string, vocabId: string): Promise<void>;
  updateStatus(id: string, status: string, translationStatus: string | null): Promise<void>;
  findExistingTerm(termEn: string): Promise<{ id: string } | null>;
  insert(record: VocabInsertRecord): Promise<void>;
  insertSource(record: { id: string; vocabId: string; sourceType: string; sourceId: string; excerptEn: string }): Promise<void>;
}
