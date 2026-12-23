import type {
  ExamInsertRecord,
  ExamRecord,
  ExamRepository,
  ExistingSubjectCodeRecord,
  LearningOutcomeRecord,
  PaperComboRecord,
  QuestionBrief,
  QuestionFilter,
  QuestionInsertRecord,
  QuestionRepository,
  QuestionRow,
  RulePaperRecord,
  RuleSectionRecord,
  SubjectCodeIndexRecord,
  SubjectPaperRecord,
  SubjectPaperSectionRecord,
  SubjectPrerequisiteRecord,
  SubjectRecord,
  SubjectRepository,
  SubjectRuleRecord,
  SyllabusRepository,
  SyllabusVersionRecord,
  UnitRecord,
  UpsertSubjectCodeInput,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';

const SUBJECT_SELECT = `SELECT s.id, s.code, s.name_en, s.name_zh, s.qualification_set_json, s.has_tier,
  s.grading_scale, s.status, sc.site_section, sc.canonical_url
  FROM subjects s LEFT JOIN subject_codes sc ON sc.code = s.code`;

export class D1SubjectRepository implements SubjectRepository {
  constructor(private readonly db: D1Database) {}

  async list(filter?: { q?: string; qualification?: string }): Promise<SubjectRecord[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter?.q) {
      conditions.push('(s.code LIKE ? OR s.name_en LIKE ? OR s.name_zh LIKE ?)');
      const like = `%${filter.q}%`;
      bindings.push(like, like, like);
    }
    if (filter?.qualification) {
      conditions.push('s.qualification_set_json LIKE ?');
      bindings.push(`%"${filter.qualification}"%`);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    return allRows<SubjectRecord>(this.db, `${SUBJECT_SELECT}${where} ORDER BY s.code`, bindings);
  }

  findWithIndex(key: { code?: string; id?: string }): Promise<SubjectRecord | null> {
    return firstRow<SubjectRecord>(
      this.db,
      key.code ? `${SUBJECT_SELECT} WHERE s.code = ?` : `${SUBJECT_SELECT} WHERE s.id = ?`,
      [key.code ?? key.id],
    );
  }

  findDetailByIdOrCode(value: string): Promise<SubjectRecord | null> {
    return firstRow<SubjectRecord>(this.db, `${SUBJECT_SELECT} WHERE s.id = ? OR s.code = ?`, [value, value]);
  }

  findByIdOrCode(value: string): Promise<SubjectRuleRecord | null> {
    return firstRow<SubjectRuleRecord>(
      this.db,
      'SELECT id, code, qualification_set_json, has_tier FROM subjects WHERE code = ? OR id = ?',
      [value, value],
    );
  }

  findRuleById(id: string): Promise<SubjectRuleRecord | null> {
    return firstRow<SubjectRuleRecord>(
      this.db,
      'SELECT id, code, qualification_set_json, has_tier FROM subjects WHERE id = ?',
      [id],
    );
  }

  listPapers(subjectId: string): Promise<SubjectPaperRecord[]> {
    return allRows<SubjectPaperRecord>(
      this.db,
      'SELECT id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode FROM subject_papers WHERE subject_id = ? ORDER BY paper_type',
      [subjectId],
    );
  }

  listRulePapers(subjectId: string): Promise<RulePaperRecord[]> {
    return allRows<RulePaperRecord>(
      this.db,
      'SELECT id, paper_type, tier, grading_mode FROM subject_papers WHERE subject_id = ?',
      [subjectId],
    );
  }

  listPaperSections(subjectId: string): Promise<SubjectPaperSectionRecord[]> {
    return allRows<SubjectPaperSectionRecord>(
      this.db,
      `SELECT ps.section_key, ps.title_en, ps.title_zh, ps.choose_count, ps.question_count, ps.marks_per_q, sp.paper_type, sp.tier
       FROM paper_sections ps JOIN subject_papers sp ON sp.id = ps.subject_paper_id
       WHERE sp.subject_id = ? ORDER BY ps.section_key`,
      [subjectId],
    );
  }

  listRuleSections(subjectId: string): Promise<RuleSectionRecord[]> {
    return allRows<RuleSectionRecord>(
      this.db,
      `SELECT ps.section_key, ps.choose_count, ps.question_count, ps.marks_per_q, ps.subject_paper_id
       FROM paper_sections ps JOIN subject_papers sp ON sp.id = ps.subject_paper_id WHERE sp.subject_id = ?`,
      [subjectId],
    );
  }

  listCombos(subjectId: string): Promise<PaperComboRecord[]> {
    return allRows<PaperComboRecord>(
      this.db,
      'SELECT qualification, papers_json, weights_json FROM paper_combos WHERE subject_id = ? ORDER BY qualification, id',
      [subjectId],
    );
  }

  listRuleCombos(subjectId: string): Promise<PaperComboRecord[]> {
    return allRows<PaperComboRecord>(
      this.db,
      'SELECT qualification, papers_json, weights_json FROM paper_combos WHERE subject_id = ? ORDER BY id',
      [subjectId],
    );
  }

  listVersions(subjectId: string): Promise<SyllabusVersionRecord[]> {
    return allRows<SyllabusVersionRecord>(
      this.db,
      'SELECT id, version, exam_years_json, valid_from, valid_to FROM syllabus_versions WHERE subject_id = ? ORDER BY valid_from',
      [subjectId],
    );
  }

  findLatestVersion(subjectId: string): Promise<SyllabusVersionRecord | null> {
    return firstRow<SyllabusVersionRecord>(
      this.db,
      'SELECT id, version, exam_years_json, valid_from, valid_to FROM syllabus_versions WHERE subject_id = ? ORDER BY valid_from DESC LIMIT 1',
      [subjectId],
    );
  }

  listPrerequisites(subjectId: string): Promise<SubjectPrerequisiteRecord[]> {
    return allRows<SubjectPrerequisiteRecord>(
      this.db,
      `SELECT pre.code, pre.name_en, pre.name_zh, p.kind, p.note_en, p.note_zh
       FROM subject_prerequisites p JOIN subjects pre ON pre.id = p.prerequisite_subject_id
       WHERE p.subject_id = ?`,
      [subjectId],
    );
  }

  async countRubricBands(subjectId: string, rubricKey: string): Promise<number> {
    const row = await firstRow<{ total: number }>(
      this.db,
      'SELECT COUNT(*) AS total FROM rubric_bands WHERE subject_id = ? AND rubric_key = ?',
      [subjectId, rubricKey],
    );
    return Number(row?.total ?? 0);
  }

  findGradingScale(
    scaleKey: string,
  ): Promise<{ scale_key: string; qualification: string; bands_json: string } | null> {
    return firstRow<{ scale_key: string; qualification: string; bands_json: string }>(
      this.db,
      'SELECT key AS scale_key, qualification, bands_json FROM grading_scales WHERE key = ?',
      [scaleKey],
    );
  }

  async sumPaperDuration(subjectId: string, papers: string[], tier: string | null): Promise<number> {
    const placeholders = papers.map(() => '?').join(',');
    const rows = await allRows<{ duration_min: number | null }>(
      this.db,
      `SELECT duration_min FROM subject_papers
       WHERE subject_id = ? AND paper_type IN (${placeholders}) AND (tier IS NULL OR tier = ?)`,
      [subjectId, ...papers, tier],
    );
    return rows.reduce((sum, row) => sum + Number(row.duration_min ?? 0), 0);
  }

  async listPaperTypes(subjectId: string): Promise<string[]> {
    const rows = await allRows<{ paper_type: string }>(
      this.db,
      'SELECT paper_type FROM subject_papers WHERE subject_id = ?',
      [subjectId],
    );
    return rows.map((row) => row.paper_type);
  }

  findCodeIndex(code: string): Promise<ExistingSubjectCodeRecord | null> {
    return firstRow<ExistingSubjectCodeRecord>(
      this.db,
      'SELECT code, site_section, qualifications_json FROM subject_codes WHERE code = ?',
      [code],
    );
  }

  findCodeIndexEntry(code: string): Promise<SubjectCodeIndexRecord | null> {
    return firstRow<SubjectCodeIndexRecord>(
      this.db,
      'SELECT code, title_en, title_zh, site_section, qualifications_json, has_tier, grading_scale, canonical_url, status FROM subject_codes WHERE code = ?',
      [code],
    );
  }

  listCodeIndex(): Promise<SubjectCodeIndexRecord[]> {
    return allRows<SubjectCodeIndexRecord>(
      this.db,
      'SELECT code, title_en, title_zh, site_section, qualifications_json, has_tier, grading_scale, canonical_url, status FROM subject_codes ORDER BY code',
    );
  }

  async insertCodeIndex(input: UpsertSubjectCodeInput): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO subject_codes (code, site_section, title_en, canonical_url, qualifications_json, has_tier, status, confidence, last_synced_at)
       VALUES (?, ?, ?, ?, ?, 0, 'indexed', 0.9, datetime('now'))`,
      [input.code, input.site_section, input.title_en, input.canonical_url, JSON.stringify(input.qualifications)],
    );
  }

  async updateCodeIndexSection(input: UpsertSubjectCodeInput): Promise<void> {
    await runSql(
      this.db,
      `UPDATE subject_codes SET site_section = ?, qualifications_json = ?, canonical_url = ?, last_synced_at = datetime('now'), updated_at = datetime('now')
       WHERE code = ?`,
      [input.site_section, JSON.stringify(input.qualifications), input.canonical_url, input.code],
    );
  }

  async touchCodeIndexCanonicalUrl(code: string, canonicalUrl: string): Promise<void> {
    await runSql(
      this.db,
      'UPDATE subject_codes SET canonical_url = COALESCE(canonical_url, ?), last_synced_at = datetime(\'now\'), updated_at = datetime(\'now\') WHERE code = ?',
      [canonicalUrl, code],
    );
  }

  async markCodeIndexStatus(code: string, status: string, sourceHash?: string): Promise<void> {
    if (sourceHash) {
      await runSql(
        this.db,
        "UPDATE subject_codes SET status = ?, source_hash = ?, last_synced_at = datetime('now'), updated_at = datetime('now') WHERE code = ?",
        [status, sourceHash, code],
      );
      return;
    }
    await runSql(
      this.db,
      "UPDATE subject_codes SET status = ?, updated_at = datetime('now') WHERE code = ?",
      [status, code],
    );
  }
}

export class D1SyllabusRepository implements SyllabusRepository {
  constructor(private readonly db: D1Database) {}

  listUnits(subjectId: string): Promise<UnitRecord[]> {
    return allRows<UnitRecord>(
      this.db,
      'SELECT id, subject_id, syllabus_version_id, parent_id, order_index, title_en, title_zh FROM units WHERE subject_id = ? ORDER BY order_index, id',
      [subjectId],
    );
  }

  findUnit(id: string): Promise<{ id: string; subject_id: string; title_en: string; title_zh: string | null } | null> {
    return firstRow(
      this.db,
      'SELECT id, subject_id, title_en, title_zh FROM units WHERE id = ?',
      [id],
    );
  }

  findUnitSubjectId(unitId: string): Promise<{ subject_id: string } | null> {
    return firstRow<{ subject_id: string }>(this.db, 'SELECT subject_id FROM units WHERE id = ?', [unitId]);
  }

  async listLearningOutcomes(unitId: string, options: { onlyApproved?: boolean } = {}): Promise<LearningOutcomeRecord[]> {
    const rows = await allRows<LearningOutcomeRecord>(
      this.db,
      `SELECT id, unit_id, code, title_en, title_zh, tier_scope, content_stage, content_en, content_zh, status
       FROM learning_outcomes WHERE unit_id = ? ${options.onlyApproved ? "AND status = 'approved'" : ''}`,
      [unitId],
    );
    // SQLite 的 ORDER BY code 按字符比较，会把 C1.10 排在 C1.2 前面；这里按数字自然顺序排。
    return rows.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  }

  findLearningOutcome(id: string): Promise<LearningOutcomeRecord | null> {
    return firstRow<LearningOutcomeRecord>(this.db, 'SELECT * FROM learning_outcomes WHERE id = ?', [id]);
  }

  listLearningOutcomeTexts(
    subjectId: string,
  ): Promise<Array<{ id: string; content_en: string | null; content_zh: string | null }>> {
    return allRows(
      this.db,
      'SELECT lo.id, lo.content_en, lo.content_zh FROM learning_outcomes lo JOIN units u ON u.id = lo.unit_id WHERE u.subject_id = ?',
      [subjectId],
    );
  }

  listQuestionsByLearningOutcome(
    subjectId: string,
    loId: string,
    options: { onlyApproved?: boolean } = {},
  ): Promise<QuestionRow[]> {
    return allRows<QuestionRow>(
      this.db,
      `SELECT q.* FROM questions q
       JOIN question_learning_outcomes ql ON ql.question_id = q.id
       WHERE q.subject_id = ? AND ql.lo_id = ? ${options.onlyApproved ? "AND q.status = 'approved'" : ''} ORDER BY q.id`,
      [subjectId, loId],
    );
  }

  async insertLearningOutcome(input: {
    id: string;
    unitId: string;
    code: string;
    titleEn: string;
    titleZh: string;
    contentEn: string;
    contentZh: string;
  }): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO learning_outcomes (id, unit_id, code, title_en, title_zh, content_en, content_zh, status)
       VALUES (?,?,?,?,?,?,?, 'approved')`,
      [input.id, input.unitId, input.code, input.titleEn, input.titleZh, input.contentEn, input.contentZh],
    );
  }

  async updateLearningOutcomeStatus(id: string, status: string): Promise<boolean> {
    const result = await this.db
      .prepare("UPDATE learning_outcomes SET status = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(status, id)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async updateLearningOutcome(
    id: string,
    patch: {
      code?: string;
      title_en?: string;
      title_zh?: string | null;
      tier_scope?: string | null;
      content_stage?: string | null;
      content_en?: string | null;
      content_zh?: string | null;
    },
  ): Promise<boolean> {
    const columns: Array<keyof typeof patch> = [
      'code',
      'title_en',
      'title_zh',
      'tier_scope',
      'content_stage',
      'content_en',
      'content_zh',
    ];
    const sets: string[] = [];
    const bindings: unknown[] = [];
    for (const column of columns) {
      if (patch[column] !== undefined) {
        sets.push(`${column} = ?`);
        bindings.push(patch[column]);
      }
    }
    if (sets.length === 0) return false;
    sets.push("updated_at = datetime('now')");
    bindings.push(id);
    const result = await this.db
      .prepare(`UPDATE learning_outcomes SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...bindings)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async deleteLearningOutcome(id: string): Promise<boolean> {
    await this.db.prepare('DELETE FROM question_learning_outcomes WHERE lo_id = ?').bind(id).run();
    await this.db
      .prepare('UPDATE h5p_content SET lo_id = NULL WHERE lo_id = ?')
      .bind(id)
      .run()
      .catch(() => undefined);
    const result = await this.db.prepare('DELETE FROM learning_outcomes WHERE id = ?').bind(id).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async deleteUnit(id: string): Promise<boolean> {
    const loRows = await allRows<{ id: string }>(this.db, 'SELECT id FROM learning_outcomes WHERE unit_id = ?', [id]);
    for (const lo of loRows) {
      await this.db.prepare('DELETE FROM question_learning_outcomes WHERE lo_id = ?').bind(lo.id).run();
      await this.db
        .prepare('UPDATE h5p_content SET lo_id = NULL WHERE lo_id = ?')
        .bind(lo.id)
        .run()
        .catch(() => undefined);
    }
    await this.db.prepare('DELETE FROM learning_outcomes WHERE unit_id = ?').bind(id).run();
    const result = await this.db.prepare('DELETE FROM units WHERE id = ?').bind(id).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async approvePendingLearningOutcomes(subjectId: string): Promise<number> {
    const result = await this.db
      .prepare(
        `UPDATE learning_outcomes SET status = 'approved', updated_at = datetime('now')
         WHERE status != 'approved' AND unit_id IN (SELECT id FROM units WHERE subject_id = ?)`,
      )
      .bind(subjectId)
      .run();
    return result.meta?.changes ?? 0;
  }
}

export class D1QuestionRepository implements QuestionRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: string): Promise<QuestionRow | null> {
    return firstRow<QuestionRow>(this.db, 'SELECT * FROM questions WHERE id = ?', [id]);
  }

  async list(filter: QuestionFilter): Promise<QuestionRow[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter.onlyApproved) conditions.push("status = 'approved'");
    else if (filter.status) {
      conditions.push('status = ?');
      bindings.push(filter.status);
    }
    if (filter.subject_id) {
      conditions.push('subject_id = ?');
      bindings.push(filter.subject_id);
    }
    if (filter.qualification) {
      conditions.push('qualification = ?');
      bindings.push(filter.qualification);
    }
    if (filter.paper_type) {
      conditions.push('paper_type = ?');
      bindings.push(filter.paper_type);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filter.limit ?? 200;
    return allRows<QuestionRow>(this.db, `SELECT * FROM questions ${where} ORDER BY created_at DESC LIMIT ${limit}`, bindings);
  }

  listByIds(ids: string[]): Promise<QuestionBrief[]> {
    const placeholders = ids.map(() => '?').join(',');
    return allRows<QuestionBrief>(
      this.db,
      `SELECT id, subject_id, status, marks_max FROM questions WHERE id IN (${placeholders})`,
      ids,
    );
  }

  listBySubject(subjectId: string): Promise<Array<{
    id: string;
    stem_en: string;
    stem_zh: string;
    options_en_json: string | null;
    mark_scheme_en_json: string | null;
    correct_answer: string | null;
    explanation_en: string | null;
  }>> {
    return allRows(
      this.db,
      `SELECT id, stem_en, stem_zh, options_en_json, mark_scheme_en_json,
        correct_answer, explanation_en
       FROM questions WHERE subject_id = ?`,
      [subjectId],
    );
  }

  findLatestImported(): Promise<QuestionRow | null> {
    return firstRow<QuestionRow>(
      this.db,
      'SELECT * FROM questions WHERE source_type = ? ORDER BY created_at DESC LIMIT 1',
      ['import'],
    );
  }

  async insert(record: QuestionInsertRecord): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO questions (
        id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty,
        source_type, source_ref, source_url, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer,
        marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, rubric_key, explanation_en, explanation_zh,
        examiner_note_en, examiner_note_zh, vocab_ids_json, command_word, status, created_by
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        record.id,
        record.subject_id,
        record.qualification,
        record.tier,
        record.syllabus_version_id ?? null,
        record.paper_type,
        record.question_type,
        record.difficulty,
        record.source_type,
        record.source_ref,
        record.source_url ?? null,
        record.stem_en,
        record.stem_zh,
        record.options_en_json,
        record.options_zh_json,
        record.correct_answer,
        record.marks_max,
        record.mark_scheme_en_json,
        record.mark_scheme_zh_json,
        record.grading_mode,
        record.rubric_key,
        record.explanation_en ?? null,
        record.explanation_zh ?? null,
        record.examiner_note_en ?? null,
        record.examiner_note_zh ?? null,
        record.vocab_ids_json ?? null,
        record.command_word ?? null,
        record.status,
        record.created_by,
      ],
    );
  }

  async updateFields(id: string, fields: Record<string, unknown>): Promise<void> {
    const keys = Object.keys(fields);
    if (keys.length === 0) return;
    const assignments = keys.map((field) => `${field} = ?`).join(', ');
    await runSql(
      this.db,
      `UPDATE questions SET ${assignments}, updated_at = datetime('now') WHERE id = ?`,
      [...keys.map((key) => fields[key] ?? null), id],
    );
  }

  async updateStatus(id: string, status: string): Promise<void> {
    await runSql(
      this.db,
      "UPDATE questions SET status = ?, updated_at = datetime('now') WHERE id = ?",
      [status, id],
    );
  }

  async remove(id: string): Promise<boolean> {
    await runSql(this.db, 'DELETE FROM question_learning_outcomes WHERE question_id = ?', [id]);
    await runSql(this.db, 'DELETE FROM question_attachments WHERE question_id = ?', [id]);
    await runSql(this.db, 'DELETE FROM ai_score_drafts WHERE question_id = ?', [id]);
    await runSql(this.db, 'DELETE FROM error_records WHERE question_id = ?', [id]);
    await runSql(this.db, 'DELETE FROM attempt_answers WHERE question_id = ?', [id]);
    const result = await this.db.prepare('DELETE FROM questions WHERE id = ?').bind(id).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async syncLearningOutcomeLink(questionId: string, sourceRef: string | null): Promise<void> {
    await runSql(this.db, 'DELETE FROM question_learning_outcomes WHERE question_id = ?', [questionId]);
    if (!sourceRef) return;
    const lo = await firstRow<{ id: string }>(this.db, 'SELECT id FROM learning_outcomes WHERE code = ?', [sourceRef]);
    if (!lo) return;
    await runSql(
      this.db,
      'INSERT OR IGNORE INTO question_learning_outcomes (question_id, lo_id) VALUES (?, ?)',
      [questionId, lo.id],
    );
  }

  async addLearningOutcomeLink(questionId: string, sourceRef: string): Promise<void> {
    const lo = await firstRow<{ id: string }>(this.db, 'SELECT id FROM learning_outcomes WHERE code = ?', [sourceRef]);
    if (!lo) return;
    await runSql(
      this.db,
      'INSERT OR IGNORE INTO question_learning_outcomes (question_id, lo_id) VALUES (?, ?)',
      [questionId, lo.id],
    );
  }
}

export class D1ExamRepository implements ExamRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: string): Promise<ExamRecord | null> {
    return firstRow<ExamRecord>(this.db, 'SELECT * FROM exams WHERE id = ?', [id]);
  }

  async insert(record: ExamInsertRecord): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO exams (id, title_en, title_zh, exam_type, subject_id, qualification, tier, paper_combo_json,
        duration_min, total_marks, question_ids_json, status, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?, 'ready', ?)`,
      [
        record.id,
        record.title_en,
        record.title_zh,
        record.exam_type,
        record.subject_id,
        record.qualification,
        record.tier,
        record.papers ? JSON.stringify(record.papers) : null,
        record.duration_min,
        record.total_marks,
        JSON.stringify(record.question_ids),
        record.created_by,
      ],
    );
  }
}
