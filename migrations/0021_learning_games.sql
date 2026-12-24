-- 0021：互动学习小游戏（由管理员填写内容，调用已配置的 LLM 生成单文件 HTML）
-- 只新增表，不改现有表。HTML 存 R2，D1 只存元数据与对象 key。

CREATE TABLE IF NOT EXISTS learning_games (
  id TEXT PRIMARY KEY,
  subject_id TEXT,
  subject_code TEXT,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  html_r2_key TEXT,
  html_size INTEGER NOT NULL DEFAULT 0,
  model_name TEXT,
  -- pending 待校对 / approved 学生可见 / rejected 已驳回
  status TEXT NOT NULL DEFAULT 'approved'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_learning_games_subject
  ON learning_games (subject_code);

CREATE INDEX IF NOT EXISTS idx_learning_games_status
  ON learning_games (status);
