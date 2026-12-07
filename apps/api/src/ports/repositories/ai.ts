/** LLM provider 配置 / 调用日志 / RAG 检索 仓储端口 */

export interface ProviderRow {
  id: string;
  name: string;
  type: 'user_own' | 'cf_worker_ai' | 'third_party_free';
  base_url: string;
  model_name: string;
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
  baseUrl: string;
  modelName: string;
  apiKeyEnc: string;
  priority: number;
  enabled: boolean;
  timeoutMs: number;
  allowedUseJson: string;
  capability: string;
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
}

export interface RagChunk {
  chunk_id: number;
  content: string;
}

export interface RagRepository {
  search(query: string, limit: number): Promise<RagChunk[]>;
}
