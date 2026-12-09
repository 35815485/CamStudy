-- 0010：H5P 互动课堂（阶段 4 · P4-E）
--
-- 设计要点（需求方 2026-12-08 确认 v2）：
-- 1) 互动内容作为"知识点补充教学环节"，可选挂 learning_outcomes；
-- 2) H5P content.json **存入 R2**（key 存 h5p_r2_key），D1 只保留元数据——
--    大体积 JSON 不走 D1，对齐 SPEC §1.2 "D1 只存结构化小字段"；
-- 3) h5p_results 的 xapi_json 属单条事件级小体积（通常 < 5KB），仍存 D1；
-- 4) xAPI 结果独立存表，可追溯每次作答；
-- 5) 审核规则同题库：默认 pending，approved 对学生可见。

CREATE TABLE IF NOT EXISTS h5p_content (
  id TEXT PRIMARY KEY,
  -- 关联科目与可选 LO
  subject_id TEXT NOT NULL,
  lo_id TEXT,
  title_en TEXT NOT NULL,
  title_zh TEXT NOT NULL,
  description_en TEXT,
  description_zh TEXT,
  -- H5P library 类型，如 'H5P.ImageHotspotQuestion'
  library TEXT NOT NULL,
  -- H5P content.json 存入 R2；此字段存 R2 对象 key，Worker 代理取流不暴露桶直链
  h5p_r2_key TEXT,
  -- H5P 包本体（.h5p zip）可选存 R2；纯 JSON 配置组件可以没有物理包
  h5p_archive_r2_key TEXT,
  -- 标签：image-hotspot / drag-text / chart 等
  tags_json TEXT,
  -- 难度：beginner / intermediate / advanced
  difficulty TEXT NOT NULL DEFAULT 'intermediate',
  -- 关联词汇（划词用）
  vocab_ids_json TEXT,
  -- 内容体积（仅管理侧展示；单位字节）
  content_size INTEGER,
  -- 状态：draft / pending / approved / rejected
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('draft', 'pending', 'approved', 'rejected')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_h5p_content_subject
  ON h5p_content (subject_id, status);

CREATE INDEX IF NOT EXISTS idx_h5p_content_lo
  ON h5p_content (lo_id) WHERE lo_id IS NOT NULL;

-- xAPI 作答结果（单条事件级，体积可控，直接存 D1）
CREATE TABLE IF NOT EXISTS h5p_results (
  id TEXT PRIMARY KEY,
  h5p_content_id TEXT NOT NULL REFERENCES h5p_content(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL,
  -- xAPI statement 完整 JSON（单条事件 < 5KB，D1 承载无压力）
  xapi_json TEXT NOT NULL,
  -- 抽取的关键指标（方便统计）
  score REAL,
  max_score REAL,
  interaction_type TEXT,
  completed INTEGER NOT NULL DEFAULT 0,
  session_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_h5p_results_student
  ON h5p_results (student_id, h5p_content_id);

CREATE INDEX IF NOT EXISTS idx_h5p_results_content
  ON h5p_results (h5p_content_id, created_at);
