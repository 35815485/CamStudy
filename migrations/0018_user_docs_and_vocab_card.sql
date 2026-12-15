CREATE TABLE IF NOT EXISTS user_docs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_user_docs_user ON user_docs (user_id, updated_at);

ALTER TABLE vocabulary ADD COLUMN card_json TEXT;
