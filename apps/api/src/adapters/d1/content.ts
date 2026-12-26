import type {
  BuildJobInsertRecord,
  BuildJobRow,
  BuildRepository,
  ImportDraftRow,
  ImportDraftStatusCount,
  ImportJobRow,
  ImportRepository,
  PaperJobInsertRecord,
  PaperJobRow,
  PaperRepository,
  PublishBundle,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';

export class D1ImportRepository implements ImportRepository {
  constructor(private readonly db: D1Database) {}

  async createJob(input: {
    id: string;
    sourceType: string;
    submittedBy: string;
    rawR2Key?: string | null;
  }): Promise<void> {
    if (input.rawR2Key) {
      await runSql(
        this.db,
        `INSERT INTO import_jobs (id, source_type, submitted_by, status, raw_r2_key) VALUES (?, ?, ?, 'uploaded', ?)`,
        [input.id, input.sourceType, input.submittedBy, input.rawR2Key],
      );
      return;
    }
    await runSql(
      this.db,
      `INSERT INTO import_jobs (id, source_type, submitted_by, status, error) VALUES (?,?,?, 'parsed', NULL)`,
      [input.id, input.sourceType, input.submittedBy],
    );
  }

  async updateJobStatus(id: string, status: string): Promise<void> {
    await runSql(this.db, "UPDATE import_jobs SET status = ?, updated_at = datetime('now') WHERE id = ?", [status, id]);
  }

  listJobs(limit: number): Promise<ImportJobRow[]> {
    return allRows<ImportJobRow>(
      this.db,
      `SELECT id, source_type, submitted_by, status, raw_r2_key, error, created_at FROM import_jobs ORDER BY created_at DESC LIMIT ${limit}`,
    );
  }

  countDraftsByStatus(): Promise<ImportDraftStatusCount[]> {
    return allRows<ImportDraftStatusCount>(
      this.db,
      'SELECT job_id, status, COUNT(*) AS total FROM import_drafts GROUP BY job_id, status',
    );
  }

  listDrafts(filter: { status?: string; limit: number }): Promise<ImportDraftRow[]> {
    const where = filter.status ? 'WHERE status = ?' : '';
    return allRows<ImportDraftRow>(
      this.db,
      `SELECT id, job_id, draft_type, payload_json, source_url, status, review_note, created_at FROM import_drafts
       ${where} ORDER BY created_at DESC LIMIT ${filter.limit}`,
      filter.status ? [filter.status] : [],
    );
  }

  async createDraft(input: {
    id: string;
    jobId: string;
    draftType: string;
    payloadJson: string;
    sourceUrl: string | null;
  }): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO import_drafts (id, job_id, draft_type, payload_json, source_url, status) VALUES (?,?,?,?,?, 'pending')`,
      [input.id, input.jobId, input.draftType, input.payloadJson, input.sourceUrl],
    );
  }

  findDraft(id: string): Promise<ImportDraftRow | null> {
    return firstRow<ImportDraftRow>(this.db, 'SELECT * FROM import_drafts WHERE id = ?', [id]);
  }

  async rejectDraft(id: string, reviewerId: string, note: string | null): Promise<void> {
    await runSql(
      this.db,
      `UPDATE import_drafts SET status = 'rejected', reviewed_by = ?, review_note = ?, updated_at = datetime('now') WHERE id = ?`,
      [reviewerId, note, id],
    );
  }

  async rejectDrafts(ids: string[], reviewerId: string, note: string | null): Promise<number> {
    let done = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const placeholders = chunk.map(() => '?').join(',');
      const res = await this.db
        .prepare(
          `UPDATE import_drafts SET status = 'rejected', reviewed_by = ?, review_note = ?, updated_at = datetime('now')
           WHERE id IN (${placeholders}) AND status = 'pending'`,
        )
        .bind(reviewerId, note, ...chunk)
        .run();
      done += res.meta.changes ?? 0;
    }
    return done;
  }

  async approveDraft(id: string, reviewerId: string, note: string | null, createdId: string | null = null): Promise<void> {
    await runSql(
      this.db,
      `UPDATE import_drafts SET status = 'approved', reviewed_by = ?, review_note = ?, created_id = ?, updated_at = datetime('now') WHERE id = ?`,
      [reviewerId, note, createdId, id],
    );
  }

  findUnit(id: string): Promise<{ id: string } | null> {
    return firstRow<{ id: string }>(this.db, 'SELECT id FROM units WHERE id = ?', [id]);
  }

  async insertApprovedVocab(input: {
    id: string;
    termEn: string;
    termZh: string | null;
    definitionEn: string | null;
    definitionZh: string | null;
    subjectCode: string | null;
  }): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO vocabulary (id, term_en, term_zh, definition_en, definition_zh, subject_code, source_type,
        translation_status, status, audio_status)
       VALUES (?,?,?,?,?,?, 'import', 'machine', 'approved', 'none')
       ON CONFLICT DO NOTHING`,
      [input.id, input.termEn, input.termZh, input.definitionEn, input.definitionZh, input.subjectCode],
    );
  }

  async countDraftsBySourceUrl(sourceUrl: string): Promise<number> {
    const row = await firstRow<{ total: number }>(
      this.db,
      'SELECT COUNT(*) AS total FROM import_drafts WHERE source_url = ?',
      [sourceUrl],
    );
    return Number(row?.total ?? 0);
  }

  async deleteDraftsBySourceUrl(sourceUrl: string): Promise<void> {
    await runSql(this.db, 'DELETE FROM import_drafts WHERE source_url = ?', [sourceUrl]);
  }
}

export class D1PaperRepository implements PaperRepository {
  constructor(private readonly db: D1Database) {}

  list(filter: { subjectCode?: string; limit: number }): Promise<PaperJobRow[]> {
    const where = filter.subjectCode ? 'WHERE subject_code = ?' : '';
    return allRows<PaperJobRow>(
      this.db,
      `SELECT * FROM paper_fetch_jobs ${where} ORDER BY created_at DESC LIMIT ${filter.limit}`,
      filter.subjectCode ? [filter.subjectCode] : [],
    );
  }

  findById(id: string): Promise<PaperJobRow | null> {
    return firstRow<PaperJobRow>(this.db, 'SELECT * FROM paper_fetch_jobs WHERE id = ?', [id]);
  }

  findLastByAdmin(adminId: string): Promise<{ created_at: string } | null> {
    return firstRow<{ created_at: string }>(
      this.db,
      'SELECT created_at FROM paper_fetch_jobs WHERE admin_id = ? ORDER BY created_at DESC LIMIT 1',
      [adminId],
    );
  }

  async insert(record: PaperJobInsertRecord): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO paper_fetch_jobs (id, admin_id, subject_code, exam_year, series, paper, variant, source_url,
        r2_key, hash, declaration_accepted, status, content_type, size_bytes, file_name)
       VALUES (?,?,?,?,?,?,?,?,?,?,1, 'fetched', ?,?,?)`,
      [
        record.id,
        record.adminId,
        record.subjectCode,
        record.examYear,
        record.series,
        record.paper,
        record.variant,
        record.sourceUrl,
        record.r2Key,
        record.hash,
        record.contentType,
        record.sizeBytes,
        record.fileName,
      ],
    );
  }

  async deleteById(id: string): Promise<void> {
    await runSql(this.db, 'DELETE FROM paper_fetch_jobs WHERE id = ?', [id]);
  }
}

export class D1BuildRepository implements BuildRepository {
  constructor(private readonly db: D1Database) {}

  list(filter: { code?: string; limit: number }): Promise<BuildJobRow[]> {
    const where = filter.code ? 'WHERE subject_code = ?' : '';
    return allRows<BuildJobRow>(
      this.db,
      `SELECT * FROM subject_build_jobs ${where} ORDER BY created_at DESC LIMIT ${filter.limit}`,
      filter.code ? [filter.code] : [],
    );
  }

  findById(id: string): Promise<BuildJobRow | null> {
    return firstRow<BuildJobRow>(this.db, 'SELECT * FROM subject_build_jobs WHERE id = ?', [id]);
  }

  async insert(record: BuildJobInsertRecord): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO subject_build_jobs (id, subject_code, subject_id, homepage_url, syllabus_url, syllabus_r2_key,
        syllabus_hash, syllabus_version, status, created_by) VALUES (?,?,?,?,?,?,?,?, 'fetched', ?)`,
      [
        record.id,
        record.subjectCode,
        record.subjectId,
        record.homepageUrl,
        record.syllabusUrl,
        record.syllabusR2Key,
        record.syllabusHash,
        record.syllabusVersion,
        record.createdBy,
      ],
    );
  }

  async saveDraft(input: { jobId: string; draftJson: string; version: string | null }): Promise<void> {
    await runSql(
      this.db,
      `UPDATE subject_build_jobs SET draft_json = ?, syllabus_version = COALESCE(?, syllabus_version), status = 'parsed',
        error = NULL, updated_at = datetime('now') WHERE id = ?`,
      [input.draftJson, input.version, input.jobId],
    );
  }

  async saveConfirmed(input: { jobId: string; confirmedJson: string; version: string | null }): Promise<void> {
    await runSql(
      this.db,
      `UPDATE subject_build_jobs SET confirmed_json = ?, status = 'previewed',
        syllabus_version = COALESCE(?, syllabus_version), updated_at = datetime('now') WHERE id = ?`,
      [input.confirmedJson, input.version, input.jobId],
    );
  }

  async publish(bundle: PublishBundle): Promise<void> {
    const statements: D1PreparedStatement[] = [];

    if (bundle.subject) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO subjects (id, code, code_family, name_en, name_zh, qualification_set_json, has_tier, grading_scale, status)
             VALUES (?,?,?,?,?,?,?,?, 'active')`,
          )
          .bind(
            bundle.subject.id,
            bundle.subjectCode,
            bundle.subject.codeFamily,
            bundle.subject.nameEn,
            bundle.subject.nameZh,
            bundle.subject.qualificationSetJson,
            bundle.subject.hasTier,
            bundle.subject.gradingScale,
          ),
      );
    }

    statements.push(
      this.db
        .prepare(
          `INSERT INTO syllabus_versions (id, subject_id, version, exam_years_json, valid_from, valid_to, r2_key)
           VALUES (?,?,?,?,?,?,?)
           ON CONFLICT(subject_id, version) DO UPDATE SET exam_years_json = excluded.exam_years_json,
             valid_from = excluded.valid_from, valid_to = excluded.valid_to, r2_key = excluded.r2_key,
             updated_at = datetime('now')`,
        )
        .bind(
          bundle.version.id,
          bundle.subjectId,
          bundle.version.version,
          bundle.version.examYearsJson,
          bundle.version.validFrom,
          bundle.version.validTo,
          bundle.version.r2Key,
        ),
    );

    for (const paper of bundle.papers) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode)
             VALUES (?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(subject_id, paper_type, tier) DO UPDATE SET duration_min = excluded.duration_min,
               marks = excluded.marks, weight = excluded.weight, qtype = excluded.qtype,
               is_practical = excluded.is_practical, grading_mode = excluded.grading_mode, updated_at = datetime('now')`,
          )
          .bind(
            paper.id,
            bundle.subjectId,
            paper.paperType,
            paper.tier,
            paper.durationMin,
            paper.marks,
            paper.weight,
            paper.qtype,
            paper.isPractical ? 1 : 0,
            paper.gradingMode,
          ),
      );
    }

    // 复用已存在的单元与知识点 id，避免骨架单元（如 u_0580_01）被重复写入成两个 Unit 1
    const existingUnits = await allRows<{ id: string; order_index: number }>(
      this.db,
      'SELECT id, order_index FROM units WHERE subject_id = ? ORDER BY order_index, id',
      [bundle.subjectId],
    );
    const unitIdByOrder = new Map<number, string>();
    for (const row of existingUnits) {
      if (!unitIdByOrder.has(row.order_index)) unitIdByOrder.set(row.order_index, row.id);
    }
    const existingLos = await allRows<{ id: string; code: string }>(
      this.db,
      `SELECT lo.id, lo.code FROM learning_outcomes lo JOIN units u ON u.id = lo.unit_id
       WHERE u.subject_id = ? ORDER BY lo.id`,
      [bundle.subjectId],
    );
    const loIdByCode = new Map<string, string>();
    for (const row of existingLos) {
      if (!loIdByCode.has(row.code)) loIdByCode.set(row.code, row.id);
    }

    for (const unit of bundle.units) {
      const unitId = unitIdByOrder.get(unit.orderIndex) ?? unit.id;
      statements.push(
        this.db
          .prepare(
            `INSERT INTO units (id, subject_id, syllabus_version_id, parent_id, order_index, title_en, title_zh)
             VALUES (?,?,?,NULL,?,?,?)
             ON CONFLICT(id) DO UPDATE SET syllabus_version_id = excluded.syllabus_version_id,
               order_index = excluded.order_index, title_en = excluded.title_en,
               title_zh = COALESCE(excluded.title_zh, units.title_zh),
               updated_at = datetime('now')`,
          )
          .bind(unitId, bundle.subjectId, bundle.version.id, unit.orderIndex, unit.titleEn, unit.titleZh),
      );

      for (const lo of unit.los) {
        const loId = loIdByCode.get(lo.code) ?? lo.id;
        statements.push(
          this.db
            .prepare(
              `INSERT INTO learning_outcomes (id, unit_id, code, title_en, title_zh, tier_scope, content_stage, content_en, status)
               VALUES (?,?,?,?,?,?,?,?, 'approved')
               ON CONFLICT(id) DO UPDATE SET unit_id = excluded.unit_id, title_en = excluded.title_en,
                 title_zh = COALESCE(excluded.title_zh, learning_outcomes.title_zh),
                 tier_scope = COALESCE(excluded.tier_scope, learning_outcomes.tier_scope),
                 content_stage = COALESCE(excluded.content_stage, learning_outcomes.content_stage),
                 content_en = COALESCE(excluded.content_en, learning_outcomes.content_en),
                 updated_at = datetime('now')`,
            )
            .bind(loId, unitId, lo.code, lo.titleEn, lo.titleZh, lo.tierScope, lo.contentStage, lo.contentEn),
        );
      }
    }

    for (const qualification of bundle.comboQualificationsToReplace) {
      statements.push(
        this.db.prepare('DELETE FROM paper_combos WHERE subject_id = ? AND qualification = ?').bind(
          bundle.subjectId,
          qualification,
        ),
      );
    }

    for (const combo of bundle.combos) {
      statements.push(
        this.db
          .prepare('INSERT INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES (?,?,?,?,?)')
          .bind(combo.id, bundle.subjectId, combo.qualification, combo.papersJson, combo.weightsJson),
      );
    }

    statements.push(
      this.db
        .prepare("UPDATE subject_codes SET status = 'built', updated_at = datetime('now') WHERE code = ?")
        .bind(bundle.subjectCode),
      this.db
        .prepare(
          `UPDATE subject_build_jobs SET status = 'published', confirmed_by = ?, published_at = datetime('now'),
            subject_id = ?, updated_at = datetime('now') WHERE id = ?`,
        )
        .bind(bundle.staffId, bundle.subjectId, bundle.jobId),
    );

    await this.db.batch(statements);
  }
}
