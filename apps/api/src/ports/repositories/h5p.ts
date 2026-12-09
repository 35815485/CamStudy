/**
 * H5P 互动课堂端口（阶段 4 · P4-E）。
 * 设计要点（2026-12-08 确认）：
 *   - content_json 存 **R2**（大体积 JSON 不走 D1，对齐 SPEC §1.2）；
 *   - D1 只存元数据 + h5p_r2_key（Worker 代理取流，不暴露桶直链）；
 *   - xapi_json 是单条事件级小体积，直接存 D1。
 */

export interface H5pContentRow {
  id: string;
  subject_id: string;
  lo_id: string | null;
  title_en: string;
  title_zh: string;
  description_en: string | null;
  description_zh: string | null;
  library: string;
  h5p_r2_key: string | null;
  h5p_archive_r2_key: string | null;
  tags_json: string;
  difficulty: string;
  vocab_ids_json: string;
  content_size: number | null;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface H5pContentFilter {
  subject_id?: string;
  lo_id?: string;
  library?: string;
  status?: 'draft' | 'pending' | 'approved' | 'rejected';
  difficulty?: string;
  limit?: number;
}

export interface H5pContentInput {
  id?: string;
  subjectId: string;
  loId?: string | null;
  titleEn: string;
  titleZh: string;
  descriptionEn?: string | null;
  descriptionZh?: string | null;
  library: string;
  /** content.json 已存 R2 后的 key（路由层负责写 R2，端口层只拿 key） */
  h5pR2Key?: string | null;
  h5pArchiveR2Key?: string | null;
  tags: string[];
  difficulty: string;
  vocabIds: string[];
  contentSize?: number | null;
  status?: 'draft' | 'pending' | 'approved' | 'rejected';
  createdBy?: string;
}

export interface H5pResultRow {
  id: string;
  h5p_content_id: string;
  student_id: string;
  xapi_json: string;
  score: number | null;
  max_score: number | null;
  interaction_type: string | null;
  completed: number;
  session_id: string | null;
  created_at: string;
}

export interface H5pResultFilter {
  h5pContentId?: string;
  studentId?: string;
  limit?: number;
}

export interface H5pResultInput {
  id?: string;
  h5pContentId: string;
  studentId: string;
  xapiJson: string;
  score?: number | null;
  maxScore?: number | null;
  interactionType?: string | null;
  completed?: boolean;
  sessionId?: string | null;
}

export interface H5pContentRepository {
  list(filter: H5pContentFilter): Promise<H5pContentRow[]>;
  findById(id: string): Promise<H5pContentRow | null>;
  create(input: H5pContentInput): Promise<H5pContentRow>;
  update(id: string, input: Partial<H5pContentInput>): Promise<H5pContentRow | null>;
  remove(id: string): Promise<number>;
  bulkUpdateStatus(ids: string[], status: 'draft' | 'pending' | 'approved' | 'rejected'): Promise<number>;
}

export interface H5pResultRepository {
  submit(input: H5pResultInput): Promise<H5pResultRow>;
  list(filter: H5pResultFilter): Promise<H5pResultRow[]>;
  getStats(h5pContentId: string): Promise<{
    totalAttempts: number;
    completedCount: number;
    avgScore: number | null;
    bestScore: number | null;
  }>;
}
