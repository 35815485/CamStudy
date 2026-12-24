-- CamStudy · 阶段 1 初始化（SPEC 第 2 章全量表结构）
-- 约定：id 使用 TEXT（uuid）；双语字段成对；所有表含 created_at / updated_at；分值用 INTEGER。
-- 幂等：全部 IF NOT EXISTS，迁移可重复执行。

-- ========== 2.1 用户与权限 ==========
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('student', 'tutor', 'admin')),
  email TEXT NOT NULL UNIQUE,
  username TEXT,
  name_en TEXT,
  name_zh TEXT,
  pwd_hash TEXT NOT NULL,
  pwd_salt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  prefs_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_links (
  student_id TEXT NOT NULL,
  tutor_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (student_id, tutor_id)
);

-- token 列存 sha256(token) 十六进制，不存明文会话 token
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

-- ========== 2.2 科目代码与资格 ==========
CREATE TABLE IF NOT EXISTS subject_codes (
  code TEXT PRIMARY KEY,
  variant TEXT,
  site_section TEXT NOT NULL,
  title_en TEXT NOT NULL,
  title_zh TEXT,
  canonical_url TEXT,
  qualifications_json TEXT NOT NULL,
  has_tier INTEGER NOT NULL DEFAULT 0,
  grading_scale TEXT,
  syllabus_versions_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'indexed',
  confidence REAL,
  source_hash TEXT,
  last_synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  code_family TEXT,
  name_en TEXT NOT NULL,
  name_zh TEXT,
  qualification_set_json TEXT NOT NULL,
  has_tier INTEGER NOT NULL DEFAULT 0,
  grading_scale TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subject_prerequisites (
  subject_id TEXT NOT NULL,
  prerequisite_subject_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('required', 'assumed')),
  note_en TEXT,
  note_zh TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (subject_id, prerequisite_subject_id, kind)
);

CREATE TABLE IF NOT EXISTS syllabus_versions (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  version TEXT NOT NULL,
  exam_years_json TEXT NOT NULL DEFAULT '[]',
  valid_from TEXT,
  valid_to TEXT,
  r2_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (subject_id, version)
);

CREATE TABLE IF NOT EXISTS subject_papers (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  paper_type TEXT NOT NULL,
  tier TEXT,
  duration_min INTEGER,
  marks INTEGER,
  weight REAL,
  qtype TEXT,
  is_practical INTEGER NOT NULL DEFAULT 0,
  grading_mode TEXT NOT NULL DEFAULT 'mark_points' CHECK (grading_mode IN ('mark_points', 'rubric')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (subject_id, paper_type, tier)
);
CREATE INDEX IF NOT EXISTS idx_subject_papers_subject ON subject_papers (subject_id);

CREATE TABLE IF NOT EXISTS paper_sections (
  id TEXT PRIMARY KEY,
  subject_paper_id TEXT NOT NULL,
  section_key TEXT NOT NULL,
  title_en TEXT,
  title_zh TEXT,
  choose_count INTEGER,
  question_count INTEGER,
  marks_per_q INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (subject_paper_id, section_key)
);

CREATE TABLE IF NOT EXISTS rubric_bands (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  rubric_key TEXT NOT NULL,
  dimension_en TEXT NOT NULL,
  dimension_zh TEXT NOT NULL,
  band INTEGER NOT NULL,
  score_min INTEGER NOT NULL,
  score_max INTEGER NOT NULL,
  descriptor_en TEXT,
  descriptor_zh TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rubric_bands_key ON rubric_bands (subject_id, rubric_key);

-- weights_json：同一科目 AS / A Level 各卷权重不同，单列 weight 装不下（SPEC 3.2）
CREATE TABLE IF NOT EXISTS paper_combos (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  qualification TEXT NOT NULL,
  papers_json TEXT NOT NULL,
  weights_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_paper_combos_subject ON paper_combos (subject_id, qualification);

CREATE TABLE IF NOT EXISTS grading_scales (
  key TEXT PRIMARY KEY,
  qualification TEXT NOT NULL,
  bands_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  syllabus_version_id TEXT,
  parent_id TEXT,
  order_index INTEGER NOT NULL DEFAULT 0,
  title_en TEXT NOT NULL,
  title_zh TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_units_subject ON units (subject_id, order_index);

CREATE TABLE IF NOT EXISTS learning_outcomes (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  code TEXT NOT NULL,
  title_en TEXT NOT NULL,
  title_zh TEXT,
  tier_scope TEXT,
  content_stage TEXT,
  prerequisite_ids_json TEXT NOT NULL DEFAULT '[]',
  content_en TEXT,
  content_zh TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (unit_id, code)
);
CREATE INDEX IF NOT EXISTS idx_lo_unit ON learning_outcomes (unit_id);

-- ========== 2.3 题库 ==========
CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  qualification TEXT NOT NULL,
  tier TEXT,
  syllabus_version_id TEXT,
  paper_type TEXT,
  question_type TEXT NOT NULL,
  difficulty INTEGER,
  source_type TEXT,
  source_ref TEXT,
  source_url TEXT,
  stem_en TEXT NOT NULL,
  stem_zh TEXT NOT NULL,
  options_en_json TEXT,
  options_zh_json TEXT,
  correct_answer TEXT,
  marks_max INTEGER NOT NULL,
  mark_scheme_en_json TEXT,
  mark_scheme_zh_json TEXT,
  grading_mode TEXT NOT NULL DEFAULT 'mark_points' CHECK (grading_mode IN ('mark_points', 'rubric')),
  rubric_key TEXT,
  explanation_en TEXT,
  explanation_zh TEXT,
  examiner_note_en TEXT,
  examiner_note_zh TEXT,
  vocab_ids_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_questions_subject_status ON questions (subject_id, status);
CREATE INDEX IF NOT EXISTS idx_questions_qualification ON questions (subject_id, qualification);

CREATE TABLE IF NOT EXISTS question_attachments (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ========== 2.4 练习与模考 ==========
-- tier：0580 等分层科目建卷需要记录分层（SPEC 3.2）
CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  title_en TEXT NOT NULL,
  title_zh TEXT NOT NULL,
  exam_type TEXT NOT NULL CHECK (exam_type IN ('topic', 'custom', 'paper_sim')),
  subject_id TEXT NOT NULL,
  qualification TEXT NOT NULL,
  tier TEXT,
  paper_combo_json TEXT,
  duration_min INTEGER,
  total_marks INTEGER NOT NULL DEFAULT 0,
  question_ids_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft',
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_exams_subject ON exams (subject_id, exam_type);

CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  submitted_at TEXT,
  time_used_sec INTEGER,
  score INTEGER,
  max_score INTEGER,
  ai_feedback_en TEXT,
  ai_feedback_zh TEXT,
  review_status TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_attempts_student ON attempts (student_id, created_at);

CREATE TABLE IF NOT EXISTS attempt_answers (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  answer_json TEXT,
  marks_gained INTEGER,
  marks_max INTEGER,
  feedback_en TEXT,
  feedback_zh TEXT,
  error_tags_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (attempt_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_attempt_answers_attempt ON attempt_answers (attempt_id);

-- ========== 2.5 错题与进度（FSRS） ==========
CREATE TABLE IF NOT EXISTS error_records (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  first_wrong_at TEXT NOT NULL DEFAULT (datetime('now')),
  error_tags_json TEXT NOT NULL DEFAULT '[]',
  lo_ids_json TEXT NOT NULL DEFAULT '[]',
  vocab_ids_json TEXT NOT NULL DEFAULT '[]',
  fsrs_stability REAL,
  fsrs_difficulty REAL,
  fsrs_reps INTEGER NOT NULL DEFAULT 0,
  fsrs_lapses INTEGER NOT NULL DEFAULT 0,
  due_at TEXT,
  is_mastered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_error_records_due ON error_records (student_id, due_at);

CREATE TABLE IF NOT EXISTS learning_progress (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  lo_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started',
  mastery_score REAL,
  last_practiced_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, lo_id)
);

CREATE TABLE IF NOT EXISTS learning_logs (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  duration_sec INTEGER,
  meta_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ========== 2.6 词汇 ==========
-- audio_status：1.9 要求 none/generating/ready/failed（SPEC 3.2）
CREATE TABLE IF NOT EXISTS vocabulary (
  id TEXT PRIMARY KEY,
  term_en TEXT NOT NULL,
  term_zh TEXT,
  ipa TEXT,
  pos TEXT,
  definition_en TEXT,
  definition_zh TEXT,
  subject_code TEXT,
  qualification TEXT,
  category TEXT,
  source_type TEXT,
  translation_status TEXT NOT NULL DEFAULT 'machine' CHECK (translation_status IN ('machine', 'human')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  audio_r2_key TEXT,
  audio_status TEXT NOT NULL DEFAULT 'none' CHECK (audio_status IN ('none', 'generating', 'ready', 'failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 大小写归一去重（speed 与 velocity 属于不同词条，不做近义合并）
CREATE UNIQUE INDEX IF NOT EXISTS idx_vocabulary_term_norm ON vocabulary (lower(term_en));
CREATE INDEX IF NOT EXISTS idx_vocabulary_subject ON vocabulary (subject_code, status);

CREATE TABLE IF NOT EXISTS vocab_sources (
  id TEXT PRIMARY KEY,
  vocab_id TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT,
  excerpt_en TEXT,
  excerpt_zh TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vocab_sources_vocab ON vocab_sources (vocab_id);

CREATE TABLE IF NOT EXISTS vocab_reviews (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  vocab_id TEXT NOT NULL,
  fsrs_stability REAL,
  fsrs_difficulty REAL,
  fsrs_reps INTEGER NOT NULL DEFAULT 0,
  fsrs_lapses INTEGER NOT NULL DEFAULT 0,
  due_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, vocab_id)
);

-- ========== 2.7 导入与真题抓取 ==========
CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL CHECK (source_type IN ('url', 'file', 'ocr', 'paper')),
  submitted_by TEXT,
  status TEXT NOT NULL DEFAULT 'created',
  raw_r2_key TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS import_drafts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  draft_type TEXT NOT NULL CHECK (draft_type IN ('lo', 'question', 'vocab')),
  payload_json TEXT NOT NULL,
  source_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by TEXT,
  review_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_import_drafts_status ON import_drafts (status, draft_type);

CREATE TABLE IF NOT EXISTS paper_fetch_jobs (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  subject_code TEXT NOT NULL,
  exam_year INTEGER,
  series TEXT,
  paper TEXT,
  variant TEXT,
  source_url TEXT NOT NULL,
  r2_key TEXT,
  hash TEXT,
  declaration_accepted INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ========== 2.8 AI 与检索 ==========
CREATE TABLE IF NOT EXISTS llm_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('user_own', 'cf_worker_ai', 'third_party_free')),
  base_url TEXT NOT NULL,
  model_name TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1,
  timeout_ms INTEGER NOT NULL DEFAULT 15000,
  allowed_use_json TEXT NOT NULL DEFAULT '[]',
  capability TEXT NOT NULL DEFAULT 'strong' CHECK (capability IN ('strong', 'weak')),
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'cooling', 'error')),
  fail_count INTEGER NOT NULL DEFAULT 0,
  cooldown_until TEXT,
  last_ok_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_llm_providers_priority ON llm_providers (enabled, priority);

CREATE TABLE IF NOT EXISTS llm_call_logs (
  id TEXT PRIMARY KEY,
  provider_id TEXT,
  model_name TEXT,
  purpose TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  latency_ms INTEGER,
  status TEXT NOT NULL,
  error_code TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_llm_call_logs_created ON llm_call_logs (created_at);

CREATE TABLE IF NOT EXISTS llm_health_logs (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  ok INTEGER NOT NULL,
  latency_ms INTEGER,
  checked_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_llm_health_logs_provider ON llm_health_logs (provider_id, checked_at);

CREATE TABLE IF NOT EXISTS ai_sessions (
  id TEXT PRIMARY KEY,
  student_id TEXT,
  attempt_id TEXT,
  messages_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rag_docs (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  ref TEXT,
  r2_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- id 为 INTEGER：FTS5 虚表 rowid 需要整数主键
CREATE TABLE IF NOT EXISTS rag_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  meta_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_doc ON rag_chunks (doc_id);

CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunks_fts USING fts5(
  content,
  chunk_id UNINDEXED,
  tokenize = 'unicode61'
);

CREATE TRIGGER IF NOT EXISTS rag_chunks_ai AFTER INSERT ON rag_chunks BEGIN
  INSERT INTO rag_chunks_fts (rowid, content, chunk_id) VALUES (new.id, new.content, new.id);
END;

CREATE TRIGGER IF NOT EXISTS rag_chunks_ad AFTER DELETE ON rag_chunks BEGIN
  DELETE FROM rag_chunks_fts WHERE rowid = old.id;
END;

CREATE TRIGGER IF NOT EXISTS rag_chunks_au AFTER UPDATE ON rag_chunks BEGIN
  DELETE FROM rag_chunks_fts WHERE rowid = old.id;
  INSERT INTO rag_chunks_fts (rowid, content, chunk_id) VALUES (new.id, new.content, new.id);
END;

CREATE TABLE IF NOT EXISTS carry_forward (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  as_series TEXT,
  papers_json TEXT,
  marks INTEGER,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_carry_forward_student ON carry_forward (student_id, subject_id);
