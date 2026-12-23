/** 导入 / 真题抓取 / 科目建档 仓储端口 */

export interface ImportJobRow {
  id: string;
  source_type: string;
  submitted_by: string;
  status: string;
  raw_r2_key: string | null;
  error: string | null;
  created_at: string;
}

export interface ImportDraftRow {
  id: string;
  job_id: string;
  draft_type: 'lo' | 'question' | 'vocab';
  payload_json: string;
  source_url: string | null;
  status: string;
  review_note: string | null;
  /** 审核通过时真正写入库的 id（题/LO/词条），供审核界面回查 */
  created_id?: string | null;
  created_at: string;
}

export interface ImportDraftStatusCount {
  job_id: string;
  status: string;
  total: number;
}

export interface ImportRepository {
  createJob(input: { id: string; sourceType: string; submittedBy: string; rawR2Key?: string | null }): Promise<void>;
  updateJobStatus(id: string, status: string): Promise<void>;
  listJobs(limit: number): Promise<ImportJobRow[]>;
  countDraftsByStatus(): Promise<ImportDraftStatusCount[]>;
  listDrafts(filter: { status?: string; limit: number }): Promise<ImportDraftRow[]>;
  createDraft(input: {
    id: string;
    jobId: string;
    draftType: string;
    payloadJson: string;
    sourceUrl: string | null;
  }): Promise<void>;
  findDraft(id: string): Promise<ImportDraftRow | null>;
  rejectDraft(id: string, reviewerId: string, note: string | null): Promise<void>;
  /** 批量驳回待审核草稿，返回实际驳回条数 */
  rejectDrafts(ids: string[], reviewerId: string, note: string | null): Promise<number>;
  approveDraft(id: string, reviewerId: string, note: string | null, createdId?: string | null): Promise<void>;
  findUnit(id: string): Promise<{ id: string } | null>;
  insertApprovedVocab(input: {
    id: string;
    termEn: string;
    termZh: string | null;
    definitionEn: string | null;
    definitionZh: string | null;
    subjectCode: string | null;
  }): Promise<void>;
  countDraftsBySourceUrl(sourceUrl: string): Promise<number>;
  deleteDraftsBySourceUrl(sourceUrl: string): Promise<void>;
}

export interface PaperJobRow {
  id: string;
  admin_id: string;
  subject_code: string;
  exam_year: number | null;
  series: string | null;
  paper: string | null;
  variant: string | null;
  source_url: string;
  r2_key: string | null;
  hash: string | null;
  declaration_accepted: number;
  status: string;
  content_type: string | null;
  size_bytes: number | null;
  file_name: string | null;
  created_at: string;
}

export interface PaperJobInsertRecord {
  id: string;
  adminId: string;
  subjectCode: string;
  examYear: number | null;
  series: string | null;
  paper: string | null;
  variant: string | null;
  sourceUrl: string;
  r2Key: string | null;
  hash: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  fileName: string | null;
}

export interface PaperRepository {
  list(filter: { subjectCode?: string; limit: number }): Promise<PaperJobRow[]>;
  findById(id: string): Promise<PaperJobRow | null>;
  findLastByAdmin(adminId: string): Promise<{ created_at: string } | null>;
  insert(record: PaperJobInsertRecord): Promise<void>;
  deleteById(id: string): Promise<void>;
}

export interface BuildJobRow {
  id: string;
  subject_code: string;
  subject_id: string | null;
  homepage_url: string | null;
  syllabus_url: string | null;
  syllabus_r2_key: string | null;
  syllabus_hash: string | null;
  syllabus_version: string | null;
  status: string;
  draft_json: string | null;
  confirmed_json: string | null;
  error: string | null;
  created_by: string;
  confirmed_by: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BuildJobInsertRecord {
  id: string;
  subjectCode: string;
  subjectId: string | null;
  homepageUrl: string | null;
  syllabusUrl: string;
  syllabusR2Key: string;
  syllabusHash: string;
  syllabusVersion: string | null;
  createdBy: string;
}

export interface PublishBundle {
  jobId: string;
  subjectId: string;
  subjectCode: string;
  staffId: string;
  subject: {
    id: string;
    codeFamily: string;
    nameEn: string;
    nameZh: string | null;
    qualificationSetJson: string;
    hasTier: number;
    gradingScale: string | null;
  } | null;
  version: {
    id: string;
    version: string;
    examYearsJson: string;
    validFrom: string | null;
    validTo: string | null;
    r2Key: string | null;
  };
  papers: Array<{
    id: string;
    paperType: string;
    tier: string | null;
    durationMin: number | null;
    marks: number | null;
    weight: number | null;
    qtype: string | null;
    isPractical: boolean;
    gradingMode: 'mark_points' | 'rubric';
  }>;
  units: Array<{
    id: string;
    orderIndex: number;
    titleEn: string;
    titleZh: string | null;
    los: Array<{
      id: string;
      code: string;
      titleEn: string;
      titleZh: string | null;
      tierScope: string | null;
      contentStage: string | null;
      contentEn: string | null;
    }>;
  }>;
  combos: Array<{ id: string; qualification: string; papersJson: string; weightsJson: string | null }>;
  comboQualificationsToReplace: string[];
}

export interface BuildRepository {
  list(filter: { code?: string; limit: number }): Promise<BuildJobRow[]>;
  findById(id: string): Promise<BuildJobRow | null>;
  insert(record: BuildJobInsertRecord): Promise<void>;
  saveDraft(input: { jobId: string; draftJson: string; version: string | null }): Promise<void>;
  saveConfirmed(input: { jobId: string; confirmedJson: string; version: string | null }): Promise<void>;
  publish(bundle: PublishBundle): Promise<void>;
}
