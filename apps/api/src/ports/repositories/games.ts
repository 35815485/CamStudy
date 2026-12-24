/** 互动学习小游戏端口（0021）：D1 存元数据，HTML 本体存 R2 */

export type LearningGameStatus = 'pending' | 'approved' | 'rejected';

export interface LearningGameRow {
  id: string;
  subject_id: string | null;
  subject_code: string | null;
  title: string;
  prompt: string;
  html_r2_key: string | null;
  html_size: number;
  model_name: string | null;
  status: LearningGameStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface LearningGameFilter {
  subjectCode?: string;
  status?: LearningGameStatus;
  limit?: number;
}

export interface LearningGameCreateInput {
  id: string;
  subjectId?: string | null;
  subjectCode?: string | null;
  title: string;
  prompt: string;
  htmlR2Key: string;
  htmlSize: number;
  modelName?: string | null;
  status?: LearningGameStatus;
  createdBy?: string | null;
}

export interface LearningGameRepository {
  list(filter: LearningGameFilter): Promise<LearningGameRow[]>;
  findById(id: string): Promise<LearningGameRow | null>;
  create(input: LearningGameCreateInput): Promise<LearningGameRow | null>;
  update(id: string, patch: { title?: string; status?: LearningGameStatus }): Promise<LearningGameRow | null>;
  remove(id: string): Promise<number>;
}
