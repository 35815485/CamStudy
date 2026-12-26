/** LLM/TTS provider 配置 / 调用日志 / RAG 检索 仓储端口 */

export interface ProviderRow {
  id: string;
  name: string;
  type: 'user_own' | 'cf_worker_ai' | 'third_party_free' | 'tts_openai' | 'tts_custom';
  category: 'llm' | 'tts';
  base_url: string;
  endpoint_path: string | null;
  model_name: string;
  voice: string | null;
  audio_format: 'mp3' | 'opus' | 'wav';
  request_template_json: string | null;
  api_key_enc: string;
  priority: number;
  enabled: number;
  timeout_ms: number;
  allowed_use_json: string;
  capability: 'strong' | 'weak';
  status: string;
  fail_count: number;
  cooldown_until: string | null;
  last_ok_at: string | null;
  last_error: string | null;
}

export interface ProviderInsertRecord {
  id: string;
  name: string;
  type: string;
  category: string;
  baseUrl: string;
  modelName: string;
  apiKeyEnc: string;
  priority: number;
  enabled: boolean;
  timeoutMs: number;
  allowedUseJson: string;
  capability: string;
  endpointPath?: string;
  voice?: string;
  audioFormat?: string;
  requestTemplateJson?: string;
}

export interface CallLogRecord {
  id: string;
  providerId: string;
  purpose: string;
  latencyMs: number | null;
  status: string;
  errorCode: string | null;
}

export interface LlmRepository {
  listProviders(): Promise<ProviderRow[]>;
  findProvider(id: string): Promise<ProviderRow | null>;
  insertProvider(record: ProviderInsertRecord): Promise<void>;
  updateProviderFields(id: string, fields: Record<string, unknown>): Promise<void>;
  deleteProvider(id: string): Promise<boolean>;
  findFailCount(id: string): Promise<number>;
  markCooling(input: { id: string; failCount: number; cooldownUntil: string; errorCode: string }): Promise<void>;
  markError(input: { id: string; failCount: number; errorCode: string }): Promise<void>;
  markOk(id: string): Promise<void>;
  insertCallLog(record: CallLogRecord): Promise<void>;
  listCallLogs(limit: number): Promise<Array<Record<string, unknown>>>;
  insertHealthLog(record: { id: string; providerId: string; ok: boolean; latencyMs: number | null }): Promise<void>;
  listHealthLogs(limit: number): Promise<Array<Record<string, unknown>>>;
  /** 后台配置项（app_settings 表） */
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
}

export interface RagChunk {
  chunk_id: number;
  content: string;
}

export interface RagCounts {
  chunks: number;
  fts: number;
}

export interface RagRepository {
  search(query: string, limit: number): Promise<RagChunk[]>;
  /** 索引/原文行数对照，用于重建后校验一致性 */
  counts(): Promise<RagCounts>;
  /** 从原文重建全文索引（触发器漏建、批量导入后校准） */
  rebuild(): Promise<void>;
  /** 按 chunk_id 列表反查 content（Vectorize 命中向量 → 回 D1 取原文） */
  findChunksByIds(ids: number[]): Promise<RagChunk[]>;
  /** 批量取所有 chunks（无过滤）——Vectorize embedding 重建时用 */
  findAllChunks(limit?: number): Promise<RagChunk[]>;
}
