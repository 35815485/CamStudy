/**
 * 等级预估分数线端口（阶段 4 · P4-D）。
 * 按「科目 + 考季 + 组件」存分数阈值，SQL 全部收敛在 D1 适配器内。
 * 不预置任何分数线：没有匹配数据时不评级，由调用方降级展示得分率。
 */

export interface GradeBoundaryRow {
  id: string;
  subject_id: string;
  qualification: string;
  exam_series: string;
  component: string;
  grade: string;
  min_marks: number | null;
  max_marks: number | null;
  min_percent: number | null;
  source: string;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface GradeBoundaryBandInput {
  id: string;
  grade: string;
  min_marks: number | null;
  min_percent: number | null;
}

export interface GradeBoundarySetInput {
  subjectId: string;
  qualification: string;
  examSeries: string;
  component: string;
  maxMarks: number | null;
  source: string;
  note: string | null;
  bands: GradeBoundaryBandInput[];
}

export interface GradeBoundaryRepository {
  list(filter: {
    subjectId?: string;
    examSeries?: string;
    component?: string;
  }): Promise<GradeBoundaryRow[]>;
  /** 整体替换某个「科目 + 考季 + 组件」下的全部档位（幂等，重复提交不会累积） */
  replaceSet(input: GradeBoundarySetInput): Promise<number>;
  /** 删除某个「科目 + 考季 + 组件」的全套档位，返回删除行数 */
  removeSet(input: { subjectId: string; examSeries: string; component: string }): Promise<number>;
}
