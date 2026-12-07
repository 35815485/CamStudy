-- CamStudy · 阶段 2 表结构与补充字段
-- 1) subject_build_jobs：M13 建档流水线任务（抓主页 → syllabus PDF → 浏览器解析 → 预览 → 发布）
-- 2) question_learning_outcomes：题目 ↔ LO 多对多关联，按 LO 报告依赖它聚合
-- 3) ai_score_drafts：AI 建议分草稿，人工确认后才写 attempt_answers.marks_gained
-- 4) attempts.deadline_at / is_overtime：计时模考到点接受提交但标记超时

CREATE TABLE IF NOT EXISTS subject_build_jobs (
  id TEXT PRIMARY KEY,
  subject_code TEXT NOT NULL,
  subject_id TEXT,
  homepage_url TEXT,
  syllabus_url TEXT,
  syllabus_r2_key TEXT,
  syllabus_hash TEXT,
  syllabus_version TEXT,
  status TEXT NOT NULL DEFAULT 'fetched'
    CHECK (status IN ('fetched', 'parsed', 'previewed', 'published', 'failed')),
  draft_json TEXT,
  confirmed_json TEXT,
  error TEXT,
  created_by TEXT NOT NULL,
  confirmed_by TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_subject_build_jobs_code ON subject_build_jobs (subject_code, created_at);

-- 题目 ↔ LO：支持一题多 LO；阶段 1 的 questions.source_ref 仅作回填来源
CREATE TABLE IF NOT EXISTS question_learning_outcomes (
  question_id TEXT NOT NULL,
  lo_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (question_id, lo_id)
);
CREATE INDEX IF NOT EXISTS idx_question_lo_lo ON question_learning_outcomes (lo_id);

INSERT OR IGNORE INTO question_learning_outcomes (question_id, lo_id)
SELECT q.id, lo.id FROM questions q JOIN learning_outcomes lo ON lo.code = q.source_ref;

CREATE TABLE IF NOT EXISTS ai_score_drafts (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  answer_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  provider_id TEXT,
  draft_marks INTEGER NOT NULL,
  draft_feedback_en TEXT,
  draft_feedback_zh TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  final_marks INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_score_drafts_attempt ON ai_score_drafts (attempt_id, status);
CREATE INDEX IF NOT EXISTS idx_ai_score_drafts_answer ON ai_score_drafts (answer_id);

-- 计时模考：deadline_at 在开始作答时写入；到点后仍接受提交，但 is_overtime=1
ALTER TABLE attempts ADD COLUMN deadline_at TEXT;
ALTER TABLE attempts ADD COLUMN is_overtime INTEGER NOT NULL DEFAULT 0;

-- 真题抓取留痕补充：文件元信息（D2/D5 排查用）
ALTER TABLE paper_fetch_jobs ADD COLUMN content_type TEXT;
ALTER TABLE paper_fetch_jobs ADD COLUMN size_bytes INTEGER;
ALTER TABLE paper_fetch_jobs ADD COLUMN file_name TEXT;
