-- 词汇申请（学生划词遇到不在表里的词 → 一键申请 → admin 审核通过后自动进 vocabulary）
CREATE TABLE IF NOT EXISTS vocab_proposals (
  id TEXT PRIMARY KEY,
  word TEXT NOT NULL,                        -- 申请的词（小写去空格）
  suggested_zh TEXT,                        -- 学生可选填的中文释义
  context TEXT,                             -- 划词时的原文片段（帮助 admin 判断是否学科术语）
  subject_code TEXT,                        -- 来自哪个科目页面（如 0625）
  proposer_id TEXT NOT NULL,
  proposer_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','merged')),
  target_vocab_id TEXT,                     -- approved/merged 后关联到 vocabulary 表的 id
  note TEXT,                                -- admin 审核备注
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_vp_status ON vocab_proposals(status);
CREATE INDEX IF NOT EXISTS idx_vp_word ON vocab_proposals(word);
CREATE INDEX IF NOT EXISTS idx_vp_subject ON vocab_proposals(subject_code);
