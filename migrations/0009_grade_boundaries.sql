-- 0009：等级预估分数线（阶段 4 · P4-D）
--
-- 设计要点（需求方 2026-12-08 确认）：
-- 1) 按「科目 + 考季 + 组件」配置分数线，与现有 grading_scales（只定义"有哪几档"）分离；
-- 2) 阈值两种口径都支持：min_marks（原始分）与 min_percent（得分率）；
--    录入时至少填一个；换算时优先用原始分（需要同时知道该组件满分）；
-- 3) 初始不写任何分数线——无匹配数据时不评级，前端只展示得分率。

CREATE TABLE IF NOT EXISTS grade_boundaries (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  qualification TEXT NOT NULL,
  -- 考季，如 '2026-06'；'all' 表示不区分考季的通用阈值
  exam_series TEXT NOT NULL,
  -- 组件，如 'P1' / 'P2'；'whole' 表示整科合计
  component TEXT NOT NULL,
  grade TEXT NOT NULL,
  -- 原始分阈值与该组件满分（换算百分比用，可为空）
  min_marks REAL,
  max_marks REAL,
  -- 得分率阈值（0-100）
  min_percent REAL,
  -- manual: 人工录入；official: 官方公布
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'official')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (min_marks IS NOT NULL OR min_percent IS NOT NULL),
  UNIQUE (subject_id, exam_series, component, grade)
);

CREATE INDEX IF NOT EXISTS idx_grade_boundaries_lookup
  ON grade_boundaries (subject_id, exam_series, component);
