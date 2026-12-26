import type {
  AttemptAnswerRecord,
  AttemptRecord,
  AttemptRepository,
  AttemptTotals,
  CreateAttemptInput,
  DiagnosisLoRow,
  ErrorRecordFsrsSnapshot,
  ErrorRecordRow,
  ErrorRecordViewRow,
  ErrorRepository,
  FsrsSnapshot,
  LearningOutcomeReportRow,
  ScoreDraftRow,
  VocabDueReviewRow,
  VocabInsertRecord,
  VocabRepository,
  VocabReviewRow,
  VocabRow,
  VocabSourceRow,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';

export class D1AttemptRepository implements AttemptRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: string): Promise<AttemptRecord | null> {
    return firstRow<AttemptRecord>(this.db, 'SELECT * FROM attempts WHERE id = ?', [id]);
  }

  async create(input: CreateAttemptInput): Promise<void> {
    await runSql(
      this.db,
      "INSERT INTO attempts (id, exam_id, student_id, started_at, deadline_at, max_score, review_status) VALUES (?,?,?, datetime('now'), ?, ?, 'in_progress')",
      [input.id, input.examId, input.studentId, input.deadlineAt, input.maxScore],
    );
  }

  async markSubmitted(input: {
    attemptId: string;
    timeUsedSec: number | null;
    isOvertime: boolean;
    score: number;
    maxScore: number;
    reviewStatus: string;
  }): Promise<void> {
    await runSql(
      this.db,
      `UPDATE attempts SET submitted_at = datetime('now'), time_used_sec = ?, is_overtime = ?, score = ?, max_score = ?,
        review_status = ?, updated_at = datetime('now') WHERE id = ?`,
      [
        input.timeUsedSec,
        input.isOvertime ? 1 : 0,
        input.score,
        input.maxScore,
        input.reviewStatus,
        input.attemptId,
      ],
    );
  }

  findAnswer(id: string): Promise<AttemptAnswerRecord | null> {
    return firstRow<AttemptAnswerRecord>(this.db, 'SELECT * FROM attempt_answers WHERE id = ?', [id]);
  }

  listAnswers(attemptId: string): Promise<AttemptAnswerRecord[]> {
    return allRows<AttemptAnswerRecord>(
      this.db,
      'SELECT * FROM attempt_answers WHERE attempt_id = ? ORDER BY created_at',
      [attemptId],
    );
  }

  async upsertAnswer(input: {
    id: string;
    attemptId: string;
    questionId: string;
    answerJson: string | null;
    marksGained: number | null;
    marksMax: number;
  }): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO attempt_answers (id, attempt_id, question_id, answer_json, marks_gained, marks_max)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(attempt_id, question_id) DO UPDATE SET answer_json = excluded.answer_json,
        marks_gained = excluded.marks_gained, marks_max = excluded.marks_max, updated_at = datetime('now')`,
      [input.id, input.attemptId, input.questionId, input.answerJson, input.marksGained, input.marksMax],
    );
  }

  async updateAnswerMarks(input: {
    answerId: string;
    marks: number;
    feedbackEn: string | null;
    feedbackZh: string | null;
  }): Promise<void> {
    await runSql(
      this.db,
      `UPDATE attempt_answers SET marks_gained = ?, feedback_en = ?, feedback_zh = ?, updated_at = datetime('now') WHERE id = ?`,
      [input.marks, input.feedbackEn, input.feedbackZh, input.answerId],
    );
  }

  async updateTotals(attemptId: string, score: number, reviewStatus: string): Promise<void> {
    await runSql(
      this.db,
      "UPDATE attempts SET score = ?, review_status = ?, updated_at = datetime('now') WHERE id = ?",
      [score, reviewStatus, attemptId],
    );
  }

  totals(attemptId: string): Promise<AttemptTotals | null> {
    return firstRow<AttemptTotals>(
      this.db,
      'SELECT COALESCE(SUM(COALESCE(marks_gained, 0)), 0) AS score, COALESCE(SUM(marks_max), 0) AS marks_max, COUNT(*) AS total, SUM(CASE WHEN marks_gained IS NULL THEN 1 ELSE 0 END) AS pending FROM attempt_answers WHERE attempt_id = ?',
      [attemptId],
    );
  }

  reportByLearningOutcome(attemptId: string): Promise<LearningOutcomeReportRow[]> {
    return allRows<LearningOutcomeReportRow>(
      this.db,
      `SELECT lo.id AS lo_id, lo.code, lo.title_en, lo.title_zh,
         COALESCE(SUM(COALESCE(aa.marks_gained, 0)), 0) AS marks_gained,
         COALESCE(SUM(aa.marks_max), 0) AS marks_max,
         COUNT(*) AS question_count,
         SUM(CASE WHEN aa.marks_gained IS NULL THEN 1 ELSE 0 END) AS pending_review
       FROM attempt_answers aa
       JOIN question_learning_outcomes ql ON ql.question_id = aa.question_id
       JOIN learning_outcomes lo ON lo.id = ql.lo_id
       WHERE aa.attempt_id = ?
       GROUP BY lo.id
       ORDER BY lo.code`,
      [attemptId],
    );
  }

  diagnoseByStudent(studentId: string): Promise<DiagnosisLoRow[]> {
    return allRows<DiagnosisLoRow>(
      this.db,
      `SELECT lo.id AS lo_id, lo.code, lo.title_en, lo.title_zh, lo.content_stage,
         u.subject_id,
         COALESCE(SUM(COALESCE(aa.marks_gained, 0)), 0) AS marks_gained,
         COALESCE(SUM(aa.marks_max), 0) AS marks_max,
         COUNT(DISTINCT aa.attempt_id) AS attempt_count,
         lo.prerequisite_ids_json
       FROM attempt_answers aa
       JOIN attempts a ON a.id = aa.attempt_id
       JOIN question_learning_outcomes ql ON ql.question_id = aa.question_id
       JOIN learning_outcomes lo ON lo.id = ql.lo_id
       JOIN units u ON u.id = lo.unit_id
       WHERE a.student_id = ? AND a.submitted_at IS NOT NULL
       GROUP BY lo.id
       ORDER BY lo.code`,
      [studentId],
    );
  }

  async createScoreDraft(input: {
    id: string;
    attemptId: string;
    answerId: string;
    questionId: string;
    studentId: string;
    providerId: string | null;
    draftMarks: number;
    feedbackEn: string | null;
    feedbackZh: string | null;
  }): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO ai_score_drafts (id, attempt_id, answer_id, question_id, student_id, provider_id,
        draft_marks, draft_feedback_en, draft_feedback_zh, status) VALUES (?,?,?,?,?,?,?,?,?, 'pending')`,
      [
        input.id,
        input.attemptId,
        input.answerId,
        input.questionId,
        input.studentId,
        input.providerId,
        input.draftMarks,
        input.feedbackEn,
        input.feedbackZh,
      ],
    );
  }

  listScoreDrafts(filter: { attemptId?: string; status?: string; limit: number }): Promise<ScoreDraftRow[]> {
    const conditions: string[] = [];
    const bindings: string[] = [];
    if (filter.attemptId) {
      conditions.push('attempt_id = ?');
      bindings.push(filter.attemptId);
    }
    if (filter.status) {
      conditions.push('status = ?');
      bindings.push(filter.status);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return allRows<ScoreDraftRow>(
      this.db,
      `SELECT * FROM ai_score_drafts ${where} ORDER BY created_at DESC LIMIT ${filter.limit}`,
      bindings,
    );
  }

  findScoreDraft(id: string): Promise<ScoreDraftRow | null> {
    return firstRow<ScoreDraftRow>(this.db, 'SELECT * FROM ai_score_drafts WHERE id = ?', [id]);
  }

  async rejectScoreDraft(id: string, reviewerId: string): Promise<void> {
    await runSql(
      this.db,
      "UPDATE ai_score_drafts SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      [reviewerId, id],
    );
  }

  async acceptScoreDraft(input: { id: string; reviewerId: string; finalMarks: number }): Promise<void> {
    await runSql(
      this.db,
      `UPDATE ai_score_drafts SET status = 'accepted', reviewed_by = ?, reviewed_at = datetime('now'),
        final_marks = ?, updated_at = datetime('now') WHERE id = ?`,
      [input.reviewerId, input.finalMarks, input.id],
    );
  }
}

export class D1ErrorRepository implements ErrorRepository {
  constructor(private readonly db: D1Database) {}

  find(
    studentId: string,
    questionId: string,
  ): Promise<Pick<ErrorRecordRow, 'fsrs_stability' | 'fsrs_difficulty' | 'fsrs_reps' | 'fsrs_lapses' | 'due_at'> | null> {
    return firstRow<Pick<ErrorRecordRow, 'fsrs_stability' | 'fsrs_difficulty' | 'fsrs_reps' | 'fsrs_lapses' | 'due_at'>>(
      this.db,
      'SELECT fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, due_at FROM error_records WHERE student_id = ? AND question_id = ?',
      [studentId, questionId],
    );
  }

  async updateReviewState(studentId: string, questionId: string, snapshot: FsrsSnapshot): Promise<void> {
    await runSql(
      this.db,
      `UPDATE error_records SET fsrs_stability = ?, fsrs_difficulty = ?, fsrs_reps = ?, fsrs_lapses = ?,
        due_at = ?, is_mastered = 0, updated_at = datetime('now') WHERE student_id = ? AND question_id = ?`,
      [snapshot.stability, snapshot.difficulty, snapshot.reps, snapshot.lapses, snapshot.due_at, studentId, questionId],
    );
  }

  async insert(input: {
    id: string;
    studentId: string;
    questionId: string;
    firstWrongAt: string;
    errorTagsJson: string;
    loIdsJson: string;
    vocabIdsJson: string;
    snapshot: FsrsSnapshot;
  }): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO error_records (id, student_id, question_id, first_wrong_at, error_tags_json, lo_ids_json, vocab_ids_json,
        fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, due_at, is_mastered)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)
       ON CONFLICT(student_id, question_id) DO UPDATE SET
        fsrs_stability = excluded.fsrs_stability, fsrs_difficulty = excluded.fsrs_difficulty,
        fsrs_reps = excluded.fsrs_reps, fsrs_lapses = excluded.fsrs_lapses, due_at = excluded.due_at,
        is_mastered = 0, updated_at = datetime('now')`,
      [
        input.id,
        input.studentId,
        input.questionId,
        input.firstWrongAt,
        input.errorTagsJson,
        input.loIdsJson,
        input.vocabIdsJson,
        input.snapshot.stability,
        input.snapshot.difficulty,
        input.snapshot.reps,
        input.snapshot.lapses,
        input.snapshot.due_at,
      ],
    );
  }

  async list(
    studentId: string,
    filter: { is_mastered?: string; subject_id?: string; due?: string; error_tag?: string },
  ): Promise<ErrorRecordViewRow[]> {
    const conditions = ['e.student_id = ?'];
    const bindings: unknown[] = [studentId];
    if (filter.is_mastered === '0' || filter.is_mastered === '1') {
      conditions.push('e.is_mastered = ?');
      bindings.push(Number(filter.is_mastered));
    }
    if (filter.subject_id) {
      conditions.push('q.subject_id = ?');
      bindings.push(filter.subject_id);
    }
    if (filter.due === 'today') {
      conditions.push("e.due_at IS NOT NULL AND date(e.due_at) <= date('now')");
    }
    if (filter.error_tag) {
      // error_tags_json 是 JSON 数组字符串，按 "tag" 片段匹配
      conditions.push('e.error_tags_json LIKE ?');
      bindings.push(`%"${filter.error_tag}"%`);
    }
    return allRows<ErrorRecordViewRow>(
      this.db,
      `SELECT e.*, q.stem_en, q.stem_zh, q.subject_id, q.question_type, q.marks_max
       FROM error_records e LEFT JOIN questions q ON q.id = e.question_id
       WHERE ${conditions.join(' AND ')} ORDER BY e.due_at IS NULL, e.due_at`,
      bindings,
    );
  }

  findById(id: string, studentId: string): Promise<ErrorRecordFsrsSnapshot | null> {
    return firstRow<ErrorRecordFsrsSnapshot>(
      this.db,
      'SELECT id, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, due_at, is_mastered FROM error_records WHERE id = ? AND student_id = ?',
      [id, studentId],
    );
  }

  async updateReviewStateById(id: string, snapshot: FsrsSnapshot, isMastered?: boolean): Promise<void> {
    const masteredClause = isMastered !== undefined ? ', is_mastered = ?' : '';
    const bindings: unknown[] = [
      snapshot.stability, snapshot.difficulty, snapshot.reps, snapshot.lapses, snapshot.due_at,
      ...(isMastered !== undefined ? [isMastered ? 1 : 0] : []),
      id,
    ];
    await runSql(
      this.db,
      `UPDATE error_records SET fsrs_stability = ?, fsrs_difficulty = ?, fsrs_reps = ?, fsrs_lapses = ?,
        due_at = ?${masteredClause}, updated_at = datetime('now') WHERE id = ?`,
      bindings,
    );
  }

  findOwned(id: string, studentId: string): Promise<{ id: string } | null> {
    return firstRow<{ id: string }>(this.db, 'SELECT id FROM error_records WHERE id = ? AND student_id = ?', [id, studentId]);
  }

  async patch(id: string, patch: { is_mastered?: boolean; error_tags_json?: string[] }): Promise<void> {
    const fields: string[] = [];
    const bindings: unknown[] = [];
    if (patch.is_mastered !== undefined) {
      fields.push('is_mastered = ?');
      bindings.push(patch.is_mastered ? 1 : 0);
    }
    if (patch.error_tags_json !== undefined) {
      fields.push('error_tags_json = ?');
      bindings.push(JSON.stringify(patch.error_tags_json));
    }
    if (fields.length === 0) return;
    await runSql(
      this.db,
      `UPDATE error_records SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`,
      [...bindings, id],
    );
  }

  async normalizeOverdueToToday(): Promise<number> {
    const result = await runSql(
      this.db,
      "UPDATE error_records SET due_at = datetime('now') WHERE date(due_at) < date('now') AND is_mastered = 0",
    );
    return result.meta.changes ?? 0;
  }
}

export class D1VocabRepository implements VocabRepository {
  constructor(private readonly db: D1Database) {}

  async list(filter: {
    onlyApproved: boolean;
    status?: string;
    subjectCode?: string;
    category?: string;
    q?: string;
    limit: number;
    offset?: number;
  }): Promise<VocabRow[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter.onlyApproved) conditions.push("status = 'approved'");
    else if (filter.status) {
      conditions.push('status = ?');
      bindings.push(filter.status);
    }
    if (filter.subjectCode) {
      conditions.push('subject_code = ?');
      bindings.push(filter.subjectCode);
    }
    if (filter.category) {
      if (filter.category === '未分类') {
        // 「未分类」= 既没有科目代号也没有自定义分类的词条
        conditions.push("(category IS NULL OR category = '') AND (subject_code IS NULL OR subject_code = '')");
      } else {
        conditions.push('category = ?');
        bindings.push(filter.category);
      }
    }
    if (filter.q) {
      conditions.push('(lower(term_en) LIKE ? OR term_zh LIKE ?)');
      bindings.push(`%${filter.q.toLowerCase()}%`, `%${filter.q}%`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    // 默认按词条原始导入/添加顺序（import_seq，缺省回退 rowid）返回；审核页再按所选顺序在前端排序
    return allRows<VocabRow>(
      this.db,
      `SELECT COALESCE(import_seq, rowid) AS seq, * FROM vocabulary ${where}
       ORDER BY COALESCE(import_seq, rowid), rowid LIMIT ? OFFSET ?`,
      [...bindings, filter.limit, filter.offset ?? 0],
    );
  }

  findById(id: string): Promise<VocabRow | null> {
    return firstRow<VocabRow>(this.db, 'SELECT * FROM vocabulary WHERE id = ?', [id]);
  }

  listSources(vocabId: string): Promise<VocabSourceRow[]> {
    return allRows<VocabSourceRow>(
      this.db,
      'SELECT source_type, source_id, excerpt_en, excerpt_zh FROM vocab_sources WHERE vocab_id = ?',
      [vocabId],
    );
  }

  async listSourcesByVocabIds(vocabIds: string[]): Promise<Map<string, VocabSourceRow[]>> {
    const map = new Map<string, VocabSourceRow[]>();
    if (vocabIds.length === 0) return map;
    // 每批 80 个 id，控制单条 SQL 的绑定参数数量，也控制 Worker 内的查询次数
    const CHUNK = 80;
    for (let i = 0; i < vocabIds.length; i += CHUNK) {
      const chunk = vocabIds.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = await allRows<VocabSourceRow & { vocab_id: string }>(
        this.db,
        `SELECT vocab_id, source_type, source_id, excerpt_en, excerpt_zh FROM vocab_sources WHERE vocab_id IN (${placeholders})`,
        chunk,
      );
      for (const row of rows) {
        const { vocab_id, ...source } = row;
        const list = map.get(vocab_id) ?? [];
        list.push(source);
        map.set(vocab_id, list);
      }
    }
    return map;
  }

  async listCategories(onlyApproved = false): Promise<string[]> {
    const rows = await allRows<{ category: string }>(
      this.db,
      `SELECT DISTINCT category FROM vocabulary WHERE category IS NOT NULL AND category <> ''${onlyApproved ? " AND status = 'approved'" : ''} ORDER BY category LIMIT 200`,
    );
    return rows.map((row) => row.category);
  }

  findAudioMeta(id: string): Promise<{ status: string; audio_r2_key: string | null } | null> {
    return firstRow<{ status: string; audio_r2_key: string | null }>(
      this.db,
      'SELECT status, audio_r2_key FROM vocabulary WHERE id = ?',
      [id],
    );
  }

  findApprovedId(id: string): Promise<{ id: string } | null> {
    return firstRow<{ id: string }>(this.db, "SELECT id FROM vocabulary WHERE id = ? AND status = 'approved'", [id]);
  }

  async createBookmark(id: string, studentId: string, vocabId: string): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO vocab_reviews (id, student_id, vocab_id, fsrs_reps, fsrs_lapses) VALUES (?,?,?,0,0)
       ON CONFLICT(student_id, vocab_id) DO NOTHING`,
      [id, studentId, vocabId],
    );
  }

  async listBookmarks(studentId: string, limit: number): Promise<VocabDueReviewRow[]> {
    return allRows<VocabDueReviewRow>(
      this.db,
      `SELECT vr.*, v.term_en, v.term_zh, v.ipa, v.definition_zh, v.definition_en,
        v.subject_code, v.category, v.audio_r2_key, v.audio_status
       FROM vocab_reviews vr
       JOIN vocabulary v ON v.id = vr.vocab_id
       WHERE vr.student_id = ? AND v.status = 'approved'
       ORDER BY vr.created_at DESC
       LIMIT ${Math.max(1, Math.min(limit, 1000))}`,
      [studentId],
    );
  }

  async deleteBookmark(studentId: string, vocabId: string): Promise<void> {
    await runSql(
      this.db,
      'DELETE FROM vocab_reviews WHERE student_id = ? AND vocab_id = ?',
      [studentId, vocabId],
    );
  }

  async updateStatus(id: string, status: string, translationStatus: string | null): Promise<void> {
    await runSql(
      this.db,
      `UPDATE vocabulary SET status = ?, translation_status = COALESCE(?, translation_status), updated_at = datetime('now') WHERE id = ?`,
      [status, translationStatus, id],
    );
  }

  async updateFields(id: string, patch: {
    termEn?: string;
    termZh?: string | null;
    ipa?: string | null;
    pos?: string | null;
    definitionEn?: string | null;
    definitionZh?: string | null;
    subjectCode?: string | null;
    category?: string | null;
    status?: string;
  }): Promise<void> {
    const fields: string[] = [];
    const bindings: unknown[] = [];
    if (patch.termEn !== undefined) { fields.push('term_en = ?'); bindings.push(patch.termEn); }
    if (patch.termZh !== undefined) { fields.push('term_zh = ?'); bindings.push(patch.termZh); }
    if (patch.ipa !== undefined) { fields.push('ipa = ?'); bindings.push(patch.ipa); }
    if (patch.pos !== undefined) { fields.push('pos = ?'); bindings.push(patch.pos); }
    if (patch.definitionEn !== undefined) { fields.push('definition_en = ?'); bindings.push(patch.definitionEn); }
    if (patch.definitionZh !== undefined) { fields.push('definition_zh = ?'); bindings.push(patch.definitionZh); }
    if (patch.subjectCode !== undefined) { fields.push('subject_code = ?'); bindings.push(patch.subjectCode); }
    if (patch.category !== undefined) { fields.push('category = ?'); bindings.push(patch.category); }
    if (patch.status !== undefined) { fields.push('status = ?'); bindings.push(patch.status); }
    if (fields.length === 0) return;
    await runSql(
      this.db,
      `UPDATE vocabulary SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`,
      [...bindings, id],
    );
  }

  findExistingTerm(termEn: string): Promise<{ id: string } | null> {
    return firstRow<{ id: string }>(this.db, 'SELECT id FROM vocabulary WHERE lower(term_en) = lower(?)', [termEn]);
  }

  async insert(record: VocabInsertRecord): Promise<void> {
    const baseValues = [
      record.id,
      record.termEn,
      record.termZh,
      record.ipa,
      record.pos,
      record.definitionEn,
      record.definitionZh,
      record.subjectCode,
      record.qualification,
      record.sourceType,
      record.translationStatus,
      record.status,
      record.audioStatus,
    ];
    const baseSql = `INSERT INTO vocabulary (id, term_en, term_zh, ipa, pos, definition_en, definition_zh, subject_code, qualification,
        source_type, translation_status, status, audio_status)
       VALUES (?,?,?,?,?,?,?,?,?, ?, ?, ?, ?)`;
    try {
      await runSql(
        this.db,
        `INSERT INTO vocabulary (id, term_en, term_zh, ipa, pos, definition_en, definition_zh, subject_code, qualification,
          source_type, translation_status, status, audio_status, category, import_seq)
         VALUES (?,?,?,?,?,?,?,?,?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(import_seq), 0) + 1 FROM vocabulary))`,
        [...baseValues, record.category ?? null],
      );
    } catch (error) {
      // 未执行 0019 迁移（缺 category 列）时退回旧字段插入，避免阻断提取/导入
      if (/no such column/i.test(error instanceof Error ? error.message : String(error))) {
        await runSql(this.db, baseSql, baseValues);
        return;
      }
      throw error;
    }
  }

  /** 导入批量 upsert：用 db.batch 一次提交多条语句（只算 1 次查询），避免逐条调用耗尽 Worker 调用额度 */
  async upsertMany(records: VocabInsertRecord[]): Promise<{ created: number; updated: number }> {
    if (records.length === 0) return { created: 0, updated: 0 };
    const keys = [...new Set(records.map((r) => r.termEn.toLowerCase()))];
    const existing = await allRows<{ t: string }>(
      this.db,
      'SELECT lower(term_en) AS t FROM vocabulary WHERE lower(term_en) IN (SELECT value FROM json_each(?))',
      [JSON.stringify(keys)],
    );
    const existingSet = new Set(existing.map((r) => r.t));

    // 本次导入按传入顺序（即原始文件顺序）重写 import_seq；更新已有词条时也更新，保证审核顺序与最新导入顺序一致
    let seqBase = 0;
    try {
      const maxRow = await firstRow<{ m: number | null }>(
        this.db,
        'SELECT MAX(import_seq) AS m FROM vocabulary',
      );
      seqBase = Number(maxRow?.m ?? 0) || 0;
    } catch {
      // 尚未执行 0022 迁移（缺 import_seq 列）时忽略，回退旧行为
    }
    const buildStatements = (withCategory: boolean) =>
      records.map((record, index) => {
        const cols = [
          'id', 'term_en', 'term_zh', 'ipa', 'pos', 'definition_en', 'definition_zh', 'subject_code',
          'qualification', 'source_type', 'translation_status', 'status', 'audio_status',
          ...(withCategory ? ['category', 'import_seq'] : []),
        ];
        const values = [
          record.id, record.termEn, record.termZh, record.ipa, record.pos, record.definitionEn,
          record.definitionZh, record.subjectCode, record.qualification, record.sourceType,
          record.translationStatus, record.status, record.audioStatus,
          ...(withCategory ? [record.category ?? null, seqBase + index + 1] : []),
        ];
        const updates = [
          'term_en = excluded.term_en',
          'term_zh = COALESCE(excluded.term_zh, vocabulary.term_zh)',
          'ipa = COALESCE(excluded.ipa, vocabulary.ipa)',
          'pos = COALESCE(excluded.pos, vocabulary.pos)',
          'definition_en = COALESCE(excluded.definition_en, vocabulary.definition_en)',
          'definition_zh = COALESCE(excluded.definition_zh, vocabulary.definition_zh)',
          'subject_code = COALESCE(excluded.subject_code, vocabulary.subject_code)',
          ...(withCategory ? ['category = excluded.category', 'import_seq = excluded.import_seq'] : []),
          'source_type = excluded.source_type',
          'translation_status = excluded.translation_status',
          'status = excluded.status',
          "updated_at = datetime('now')",
        ];
        return this.db
          .prepare(
            `INSERT INTO vocabulary (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})\n` +
              `ON CONFLICT DO UPDATE SET ${updates.join(', ')}`,
          )
          .bind(...values);
      });

    const runChunks = async (withCategory: boolean) => {
      const statements = buildStatements(withCategory);
      for (let i = 0; i < statements.length; i += 50) {
        await this.db.batch(statements.slice(i, i + 50));
      }
    };
    try {
      await runChunks(true);
    } catch (error) {
      // 未执行 0019 迁移（缺 category 列）时退回旧字段，避免阻断导入
      if (/no such column/i.test(error instanceof Error ? error.message : String(error))) {
        await runChunks(false);
      } else {
        throw error;
      }
    }

    let updated = 0;
    for (const key of keys) if (existingSet.has(key)) updated += 1;
    return { created: keys.length - updated, updated };
  }

  async insertSource(record: {
    id: string;
    vocabId: string;
    sourceType: string;
    sourceId: string;
    excerptEn: string;
  }): Promise<void> {
    await runSql(
      this.db,
      'INSERT INTO vocab_sources (id, vocab_id, source_type, source_id, excerpt_en) VALUES (?,?,?,?,?)',
      [record.id, record.vocabId, record.sourceType, record.sourceId, record.excerptEn],
    );
  }

  // ========== FSRS 词汇复习（阶段 5）==========

  async findOrCreateReview(studentId: string, vocabId: string): Promise<VocabReviewRow> {
    const existing = await firstRow<VocabReviewRow>(
      this.db,
      'SELECT * FROM vocab_reviews WHERE student_id = ? AND vocab_id = ?',
      [studentId, vocabId],
    );
    if (existing) return existing;
    const id = `vr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await runSql(
      this.db,
      `INSERT INTO vocab_reviews (id, student_id, vocab_id, fsrs_reps, fsrs_lapses)
       VALUES (?,?,?,0,0)`,
      [id, studentId, vocabId],
    );
    const row = await firstRow<VocabReviewRow>(
      this.db,
      'SELECT * FROM vocab_reviews WHERE id = ?',
      [id],
    );
    if (!row) throw new Error('VOCAB_REVIEW_CREATE_FAILED');
    return row;
  }

  async updateReview(
    id: string,
    snapshot: { stability: number | null; difficulty: number | null; reps: number; lapses: number; due_at: string },
  ): Promise<void> {
    await runSql(
      this.db,
      `UPDATE vocab_reviews SET fsrs_stability = ?, fsrs_difficulty = ?, fsrs_reps = ?, fsrs_lapses = ?,
        due_at = ?, updated_at = datetime('now') WHERE id = ?`,
      [snapshot.stability, snapshot.difficulty, snapshot.reps, snapshot.lapses, snapshot.due_at, id],
    );
  }

  async listDueReviews(studentId: string, limit: number): Promise<VocabDueReviewRow[]> {
    return allRows<VocabDueReviewRow>(
      this.db,
      `SELECT vr.*, v.term_en, v.term_zh, v.ipa, v.definition_zh, v.definition_en,
        v.subject_code, v.category, v.audio_r2_key, v.audio_status
       FROM vocab_reviews vr
       JOIN vocabulary v ON v.id = vr.vocab_id
       WHERE vr.student_id = ? AND v.status = 'approved'
         AND (vr.due_at IS NULL OR date(vr.due_at) <= date('now'))
       ORDER BY vr.due_at IS NULL, vr.due_at
       LIMIT ${Math.max(1, Math.min(limit, 100))}`,
      [studentId],
    );
  }

  async countReviews(studentId: string): Promise<number> {
    const row = await firstRow<{ count: number }>(
      this.db,
      'SELECT COUNT(*) AS count FROM vocab_reviews WHERE student_id = ?',
      [studentId],
    );
    return Number(row?.count ?? 0);
  }

  // ========== 划词 lookup ==========

  async lookupWords(words: string[], studentId?: string): Promise<Array<{
    word: string;
    vocab_id: string | null;
    term_zh: string | null;
    definition_zh: string | null;
    definition_en: string | null;
    subject_code: string | null;
    audio_r2_key: string | null;
    audio_status: string;
    is_bookmarked: boolean;
  }>> {
    const trimmed = words.map((w) => w.trim().toLowerCase()).filter(Boolean);
    if (trimmed.length === 0) return [];

    // 构建 (?, ?, ...) 占位符，IN 批量查询
    const placeholders = trimmed.map(() => '?').join(',');
    const sql = `
      SELECT v.id, v.term_en, v.term_zh, v.definition_zh, v.definition_en, v.subject_code,
             v.audio_r2_key, v.audio_status
      FROM vocabulary v
      WHERE v.status = 'approved'
        AND lower(v.term_en) IN (${placeholders})
    `;
    const rows = await allRows<{
      id: string; term_en: string; term_zh: string | null;
      definition_zh: string | null; definition_en: string | null;
      subject_code: string | null;
      audio_r2_key: string | null; audio_status: string;
    }>(this.db, sql, trimmed);

    // 如果没传 studentId，跳过 bookmark 查询
    let bookmarkSet = new Set<string>();
    if (studentId) {
      const ids = rows.map((r) => r.id);
      if (ids.length > 0) {
        const bSql = `SELECT vocab_id FROM vocab_bookmarks WHERE student_id = ? AND vocab_id IN (${ids.map(() => '?').join(',')})`;
        const bRows = await allRows<{ vocab_id: string }>(this.db, bSql, [studentId, ...ids]);
        bookmarkSet = new Set(bRows.map((r) => r.vocab_id));
      }
    }

    // 按输入顺序返回，未匹配的 word 也包含（vocab_id=null）
    const result: Array<{
      word: string; vocab_id: string | null; term_zh: string | null;
      definition_zh: string | null; definition_en: string | null;
      subject_code: string | null;
      audio_r2_key: string | null; audio_status: string; is_bookmarked: boolean;
    }> = [];
    const matched = new Set<string>();
    for (const row of rows) {
      matched.add(row.term_en.toLowerCase());
      result.push({
        word: row.term_en.toLowerCase(),
        vocab_id: row.id,
        term_zh: row.term_zh,
        definition_zh: row.definition_zh,
        definition_en: row.definition_en,
        subject_code: row.subject_code,
        audio_r2_key: row.audio_r2_key,
        audio_status: row.audio_status,
        is_bookmarked: bookmarkSet.has(row.id),
      });
    }
    // 未匹配的词追加（vocab_id = null）
    for (const w of trimmed) {
      if (!matched.has(w)) {
        result.push({
          word: w,
          vocab_id: null,
          term_zh: null,
          definition_zh: null,
          definition_en: null,
          subject_code: null,
          audio_r2_key: null,
          audio_status: 'none',
          is_bookmarked: false,
        });
      }
    }
    return result;
  }

  // ========== TTS 音频批量生成（阶段 4）==========

  async claimPendingAudioVocabs(limit: number, subjectCode?: string): Promise<Array<{ id: string; term_en: string }>> {
    const cap = Math.max(1, Math.min(limit, 200));
    const subjectFilter = subjectCode ? 'AND subject_code = ?' : '';
    const params = subjectCode ? [subjectCode, cap] : [cap];
    // 原子领取：UPDATE ... WHERE id IN (SELECT ... LIMIT ?)，返回领取的行
    const rows = await allRows<{ id: string; term_en: string }>(
      this.db,
      `UPDATE vocabulary
       SET audio_status = 'generating', updated_at = datetime('now')
       WHERE id IN (
         SELECT id FROM vocabulary WHERE audio_status = 'none' ${subjectFilter}
         ORDER BY freq DESC, created_at ASC LIMIT ?
       )
       RETURNING id, term_en`,
      params,
    );
    return rows;
  }

  async updateAudioReady(id: string, r2Key: string): Promise<void> {
    await runSql(
      this.db,
      `UPDATE vocabulary SET audio_status = 'ready', audio_r2_key = ?, audio_error = NULL, updated_at = datetime('now')
       WHERE id = ? AND audio_status = 'generating'`,
      [r2Key, id],
    );
  }

  async updateAudioFailed(id: string, error: string): Promise<void> {
    await runSql(
      this.db,
      `UPDATE vocabulary SET audio_status = 'failed', audio_error = ?, updated_at = datetime('now')
       WHERE id = ?`,
      [error.slice(0, 500), id],
    );
  }

  async releaseAudioClaim(id: string): Promise<void> {
    await runSql(
      this.db,
      `UPDATE vocabulary SET audio_status = 'none', audio_error = NULL, updated_at = datetime('now')
       WHERE id = ? AND audio_status = 'generating'`,
      [id],
    );
  }

  async resetAudioForRetry(id: string): Promise<void> {
    await runSql(
      this.db,
      `UPDATE vocabulary SET audio_status = 'none', audio_error = NULL, updated_at = datetime('now')
       WHERE id = ? AND audio_status = 'failed'`,
      [id],
    );
  }

  async resetAllAudioForRegenerate(): Promise<number> {
    const result = await runSql(
      this.db,
      `UPDATE vocabulary SET audio_status = 'none', audio_r2_key = NULL, audio_error = NULL, updated_at = datetime('now')
       WHERE audio_status IN ('ready', 'failed')`,
    );
    return Number(result.meta.changes ?? 0);
  }

  async audioStats(subjectCode?: string): Promise<Array<{ audio_status: string; count: number }>> {
    const subjectFilter = subjectCode ? 'WHERE subject_code = ?' : '';
    const params = subjectCode ? [subjectCode] : [];
    const rows = await allRows<{ audio_status: string; count: number }>(
      this.db,
      `SELECT audio_status, COUNT(*) AS count FROM vocabulary ${subjectFilter} GROUP BY audio_status`,
      params,
    );
    return rows.map((row) => ({ audio_status: row.audio_status, count: Number(row.count) }));
  }
}
