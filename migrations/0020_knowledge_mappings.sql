-- 0020：知识点映射表（剑桥知识点 ↔ 国内知识点来源）
--
-- 设计要点：
-- 1) 只新增表，不改现有词汇 / 题库 / 单词记忆 / 单词考核 / TTS 的表；
-- 2) knowledge_nodes 以剑桥知识点（learning_outcomes）为主干，lo_id 可回溯原知识点；
-- 3) knowledge_sources 登记来源（教材 / 平台 / 课标分类等）；
-- 4) knowledge_mappings 存映射关系，LLM 或人工录入均为 pending，人工校对后 approved；
-- 5) knowledge_enrichment 存可选深化讲解（每节点一条）；
-- 6) 只引用来源链接与标题，不整篇复制版权内容。

CREATE TABLE IF NOT EXISTS knowledge_nodes (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  -- 对应 learning_outcomes.id（可空：也可手工新增非大纲节点）
  lo_id TEXT,
  code TEXT NOT NULL,
  title_en TEXT NOT NULL,
  title_zh TEXT,
  stage TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_knowledge_nodes_subject_code
  ON knowledge_nodes (subject_id, code);

CREATE INDEX IF NOT EXISTS idx_knowledge_nodes_lo
  ON knowledge_nodes (lo_id) WHERE lo_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS knowledge_sources (
  id TEXT PRIMARY KEY,
  -- 可空：为空表示通用来源
  subject_id TEXT,
  name TEXT NOT NULL,
  -- textbook / platform / taxonomy / other
  source_type TEXT NOT NULL DEFAULT 'other',
  base_url TEXT,
  license_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS knowledge_mappings (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL REFERENCES knowledge_nodes(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  -- 来源内的位置，如 "第3章 第2节" 或 "数与代数 > 方程"
  source_locator TEXT NOT NULL DEFAULT '',
  source_title TEXT,
  source_url TEXT,
  -- exact 等同 / partial 部分对应 / extension 拓展
  match_type TEXT NOT NULL DEFAULT 'partial'
    CHECK (match_type IN ('exact', 'partial', 'extension')),
  confidence INTEGER NOT NULL DEFAULT 0 CHECK (confidence BETWEEN 0 AND 100),
  -- pending 待校对 / approved 已通过 / rejected 已驳回
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  note TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_knowledge_mappings_unique
  ON knowledge_mappings (node_id, source_id, source_locator);

CREATE INDEX IF NOT EXISTS idx_knowledge_mappings_status
  ON knowledge_mappings (status);

CREATE INDEX IF NOT EXISTS idx_knowledge_mappings_node
  ON knowledge_mappings (node_id);

CREATE TABLE IF NOT EXISTS knowledge_enrichment (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL UNIQUE REFERENCES knowledge_nodes(id) ON DELETE CASCADE,
  content_en TEXT,
  content_zh TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
