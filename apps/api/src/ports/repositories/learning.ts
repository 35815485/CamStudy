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
    filter: { is_mastered?: string; subject_id?: string; due?: string; error_tag?: string },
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
  /** 词条原始导入/添加顺序（import_seq，缺省回退 rowid），仅列表查询返回；用于待审核词条「按单词顺序」排序 */
  seq?: number;
  /** 自定义分类（管理后台导入词汇时创建，可空） */
  category?: string | null;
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
  /** 自定义分类，可空 */
  category?: string | null;
}

export interface VocabReviewRow {
  id: string;
  student_id: string;
  vocab_id: string;
  fsrs_stability: number | null;
  fsrs_difficulty: number | null;
  fsrs_reps: number;
  fsrs_lapses: number;
  due_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface VocabDueReviewRow extends VocabReviewRow {
  term_en: string;
  term_zh: string | null;
  ipa: string | null;
  definition_zh: string | null;
  definition_en: string | null;
  subject_code: string | null;
  category?: string | null;
  audio_r2_key: string | null;
  audio_status: string;
}

export interface VocabRepository {
  list(filter: {
    onlyApproved: boolean;
    status?: string;
    subjectCode?: string;
    category?: string;
    q?: string;
    limit: number;
    offset?: number;
  }): Promise<VocabRow[]>;
  findById(id: string): Promise<VocabRow | null>;
  listSources(vocabId: string): Promise<VocabSourceRow[]>;
  /** 批量取多条词条的出处/例句，按 vocab_id 分组（避免逐条查询触发 Worker 请求上限） */
  listSourcesByVocabIds(vocabIds: string[]): Promise<Map<string, VocabSourceRow[]>>;
  /** 已有自定义分类列表（去重）；onlyApproved=true 时只统计已通过词条 */
  listCategories(onlyApproved?: boolean): Promise<string[]>;
  findAudioMeta(id: string): Promise<{ status: string; audio_r2_key: string | null } | null>;
  findApprovedId(id: string): Promise<{ id: string } | null>;
  createBookmark(id: string, studentId: string, vocabId: string): Promise<void>;
  /** 学生生词本全部词条（vocab_reviews 全部，不只看今日到期） */
  listBookmarks(studentId: string, limit: number): Promise<VocabDueReviewRow[]>;
  /** 从生词本移除（同时移出复习队列） */
  deleteBookmark(studentId: string, vocabId: string): Promise<void>;
  updateStatus(id: string, status: string, translationStatus: string | null): Promise<void>;
  /** 管理后台编辑词条字段（只更新传入的字段） */
  updateFields(id: string, patch: {
    termEn?: string;
    termZh?: string | null;
    ipa?: string | null;
    pos?: string | null;
    definitionEn?: string | null;
    definitionZh?: string | null;
    subjectCode?: string | null;
    category?: string | null;
    status?: string;
  }): Promise<void>;
  findExistingTerm(termEn: string): Promise<{ id: string } | null>;
  insert(record: VocabInsertRecord): Promise<void>;
  /** 导入用批量写入：同名词（忽略大小写）存在则覆盖（空字段不覆盖已有值），不存在则插入 */
  upsertMany(records: VocabInsertRecord[]): Promise<{ created: number; updated: number }>;
  insertSource(record: { id: string; vocabId: string; sourceType: string; sourceId: string; excerptEn: string }): Promise<void>;

  // ========== FSRS 词汇复习（阶段 5）==========

  /** 查询或创建一条 vocab_reviews 记录（首次复习时自动建） */
  findOrCreateReview(studentId: string, vocabId: string): Promise<VocabReviewRow>;
  /** 更新 vocab_reviews 的 FSRS 参数 + due_at */
  updateReview(id: string, snapshot: {
    stability: number | null;
    difficulty: number | null;
    reps: number;
    lapses: number;
    due_at: string;
  }): Promise<void>;
  /** 今日到期词汇（vocab_reviews.due_at <= 今天） */
  listDueReviews(studentId: string, limit: number): Promise<VocabDueReviewRow[]>;
  /** 统计：该学生有多少词汇正在复习中（vocab_reviews 总数） */
  countReviews(studentId: string): Promise<number>;

  // ========== 划词 lookup ==========

  /** 批量查词：返回每个词匹配到的 vocabulary + 是否已 bookmark */
  lookupWords(words: string[], studentId?: string): Promise<Array<{
    word: string;
    vocab_id: string | null;
    term_zh: string | null;
    definition_zh: string | null;
    definition_en: string | null;
    subject_code: string | null;
    audio_r2_key: string | null;
    audio_status: string;
    is_bookmarked: boolean;
  }>>;

  // ========== TTS 音频批量生成（阶段 4）==========

  /**
   * 原子领取待生成音频的词汇：挑 audio_status='none' 置 'generating'，
   * 按 freq DESC, created_at ASC 排序（词频优先），支持按科目筛选。
   * D1 不支持 UPDATE...LIMIT，用 WHERE id IN (SELECT ... LIMIT ?)。
   */
  claimPendingAudioVocabs(limit: number, subjectCode?: string): Promise<Array<{ id: string; term_en: string }>>;
  /** 标记音频就绪，带 WHERE audio_status='generating' 防并发覆盖 */
  updateAudioReady(id: string, r2Key: string): Promise<void>;
  /** 标记音频失败并记录错误 */
  updateAudioFailed(id: string, error: string): Promise<void>;
  /** 释放领取：generating → none（provider 不可用时不标记 failed，留给下次重试） */
  releaseAudioClaim(id: string): Promise<void>;
  /** admin 重试：failed → none，清空 audio_error */
  resetAudioForRetry(id: string): Promise<void>;
  /** 换音色后把已有音频全部退回待生成（返回受影响条数） */
  resetAllAudioForRegenerate(): Promise<number>;
  /** 按科目统计各音频状态的词汇数（后台排查） */
  audioStats(subjectCode?: string): Promise<Array<{ audio_status: string; count: number }>>;
}
