// P5-EX 实验技能专项端口（repositories）
// 业务层只调这些接口，D1 / 自建 MySQL 均可实现

export interface Experiment {
  id: string;
  subject_id: string;
  paper_id?: string | null;
  title_en: string;
  title_zh: string;
  description_en?: string | null;
  description_zh?: string | null;
  steps: unknown[]; // JSON Array
  rubric: unknown[]; // JSON Array
  total_marks: number;
  duration_min?: number | null;
  learning_objective?: string | null;
  status: 'draft' | 'published';
  created_at: string;
  updated_at: string;
}

export interface ExperimentScore {
  id: string;
  experiment_id: string;
  student_id: string;
  grade_json: unknown[];
  total_marks: number;
  max_marks: number;
  notes?: string | null;
  graded_by?: string | null;
  graded_at: string;
  created_at: string;
}

export interface ExperimentRepository {
  list(query: { subject_id?: string; status?: 'draft' | 'published'; limit?: number }): Promise<Experiment[]>;
  getById(id: string): Promise<Experiment | null>;
  create(input: Omit<Experiment, 'id' | 'created_at' | 'updated_at'>): Promise<Experiment>;
  update(id: string, patch: Partial<Experiment>): Promise<Experiment | null>;
  delete(id: string): Promise<boolean>;
}

export interface ExperimentScoreRepository {
  list(query: { experiment_id?: string; student_id?: string; limit?: number }): Promise<ExperimentScore[]>;
  getById(id: string): Promise<ExperimentScore | null>;
  submit(input: {
    experiment_id: string;
    student_id: string;
    grade_json: unknown[];
    total_marks: number;
    max_marks: number;
    notes?: string;
    graded_by: string;
  }): Promise<ExperimentScore>;
  delete(id: string): Promise<boolean>;
}
