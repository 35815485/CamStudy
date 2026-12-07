-- 修复：import_jobs.source_type 的 CHECK 未包含 'text'
-- SPEC 2.7 原值为 ('url','file','ocr','paper')，但阶段 1 需要支持直接粘贴文本导入，
-- 因此扩展为 ('url','file','ocr','paper','text')。SQLite 不支持修改 CHECK，需重建表。

CREATE TABLE IF NOT EXISTS import_jobs_new (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL CHECK (source_type IN ('url', 'file', 'ocr', 'paper', 'text')),
  submitted_by TEXT,
  status TEXT NOT NULL DEFAULT 'created',
  raw_r2_key TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO import_jobs_new (id, source_type, submitted_by, status, raw_r2_key, error, created_at, updated_at)
SELECT id, source_type, submitted_by, status, raw_r2_key, error, created_at, updated_at FROM import_jobs;

DROP TABLE IF EXISTS import_jobs;
ALTER TABLE import_jobs_new RENAME TO import_jobs;
