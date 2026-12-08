-- CamStudy · 阶段 4：TTS 音频批量生成（R2 音频缓存）
-- 1) llm_providers：扩展 type 支持 TTS，新增 category/endpoint_path/voice/audio_format/request_template_json
--    SQLite 不能 ALTER CHECK，需重建表（rename → create → copy → drop → rename）
-- 2) vocabulary：加 freq（词频排序）+ audio_error（失败原因留痕）
-- 3) tts_call_logs：TTS 调用日志独立成表（prompt/completion_tokens 对 TTS 无意义）
-- 4) 回填词频：从 questions.vocab_ids_json 统计（seed 阶段多为空，结构先就位）

-- ========== 1. llm_providers 扩展 TTS ==========
CREATE TABLE llm_providers_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('user_own', 'cf_worker_ai', 'third_party_free', 'tts_openai', 'tts_custom')),
  category TEXT NOT NULL DEFAULT 'llm' CHECK (category IN ('llm', 'tts')),
  base_url TEXT NOT NULL,
  endpoint_path TEXT,
  model_name TEXT NOT NULL,
  voice TEXT,
  audio_format TEXT NOT NULL DEFAULT 'mp3' CHECK (audio_format IN ('mp3', 'opus', 'wav')),
  request_template_json TEXT,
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

INSERT INTO llm_providers_new
  (id, name, type, category, base_url, endpoint_path, model_name, voice, audio_format, request_template_json,
   api_key_enc, priority, enabled, timeout_ms, allowed_use_json, capability, status,
   fail_count, cooldown_until, last_ok_at, last_error, created_at, updated_at)
SELECT
  id, name, type, 'llm', base_url, NULL, model_name, NULL, 'mp3', NULL,
  api_key_enc, priority, enabled, timeout_ms, allowed_use_json, capability, status,
  fail_count, cooldown_until, last_ok_at, last_error, created_at, updated_at
FROM llm_providers;

DROP TABLE llm_providers;
ALTER TABLE llm_providers_new RENAME TO llm_providers;

CREATE INDEX IF NOT EXISTS idx_llm_providers_priority ON llm_providers (enabled, priority);
CREATE INDEX IF NOT EXISTS idx_llm_providers_category ON llm_providers (category, enabled, priority);

-- ========== 2. vocabulary 加词频与音频错误列 ==========
ALTER TABLE vocabulary ADD COLUMN freq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vocabulary ADD COLUMN audio_error TEXT;
CREATE INDEX IF NOT EXISTS idx_vocabulary_audio_queue
  ON vocabulary (audio_status, freq DESC, created_at ASC);

-- ========== 3. TTS 调用日志 ==========
CREATE TABLE IF NOT EXISTS tts_call_logs (
  id TEXT PRIMARY KEY,
  provider_id TEXT,
  model_name TEXT,
  vocab_id TEXT,
  latency_ms INTEGER,
  status TEXT NOT NULL,
  error_code TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tts_call_logs_created ON tts_call_logs (created_at);

-- ========== 4. 回填词频（按题目引用次数；seed 全空但结构先就位） ==========
UPDATE vocabulary SET freq = (
  SELECT COUNT(*) FROM questions q
  WHERE q.vocab_ids_json LIKE '%"' || vocabulary.id || '"%'
);
