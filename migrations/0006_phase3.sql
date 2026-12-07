-- CamStudy · 阶段 3（P3-02 / P3-03）：AS 独立认证链路
-- 1) qualification_results：AS 成绩单快照（单次 attempt，一次签发后不再随判分变化）
-- 2) carry_forward 表已在 0001 建好，这里只补索引与录入留痕字段
--
-- 等级（a–e）只在 grading_scales.bands_json 配了 min_percent 时才计算；
-- 文档未给分数线时 grade 保持 NULL，成绩单只出百分比（不臆造分数）。

CREATE TABLE IF NOT EXISTS qualification_results (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL UNIQUE,
  student_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  qualification TEXT NOT NULL,
  marks_gained REAL NOT NULL,
  marks_max REAL NOT NULL,
  percentage REAL NOT NULL,
  grade TEXT,
  grading_scale_key TEXT,
  band_configured INTEGER NOT NULL DEFAULT 0,
  review_status TEXT NOT NULL,
  series TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_results_student ON qualification_results (student_id, qualification, created_at);
CREATE INDEX IF NOT EXISTS idx_results_subject ON qualification_results (student_id, subject_id);

-- carry_forward 录入留痕：谁最后改过（学生自填 / 导师修订）
ALTER TABLE carry_forward ADD COLUMN updated_by TEXT;
