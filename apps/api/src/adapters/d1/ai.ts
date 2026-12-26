import type {
  CallLogRecord,
  LlmRepository,
  ProviderInsertRecord,
  ProviderRow,
  RagChunk,
  RagCounts,
  RagRepository,
  TtsCallLog,
  TtsRepository,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';
import { randomHex } from '../../lib/crypto';

export class D1LlmRepository implements LlmRepository {
  constructor(private readonly db: D1Database) {}

  listProviders(): Promise<ProviderRow[]> {
    return allRows<ProviderRow>(this.db, 'SELECT * FROM llm_providers ORDER BY priority ASC, created_at ASC');
  }

  findProvider(id: string): Promise<ProviderRow | null> {
    return firstRow<ProviderRow>(this.db, 'SELECT * FROM llm_providers WHERE id = ?', [id]);
  }

  async insertProvider(record: ProviderInsertRecord): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO llm_providers (id, name, type, category, base_url, endpoint_path, model_name, voice, audio_format,
        request_template_json, api_key_enc, priority, enabled, timeout_ms, allowed_use_json, capability, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ok')`,
      [
        record.id,
        record.name,
        record.type,
        record.category ?? 'llm',
        record.baseUrl,
        record.endpointPath ?? null,
        record.modelName,
        record.voice ?? null,
        record.audioFormat ?? 'mp3',
        record.requestTemplateJson ?? null,
        record.apiKeyEnc,
        record.priority,
        record.enabled ? 1 : 0,
        record.timeoutMs,
        record.allowedUseJson,
        record.capability,
      ],
    );
  }

  async updateProviderFields(id: string, fields: Record<string, unknown>): Promise<void> {
    const keys = Object.keys(fields);
    if (keys.length === 0) return;
    const assignments = keys.map((key) => `${key} = ?`).join(', ');
    await runSql(
      this.db,
      `UPDATE llm_providers SET ${assignments}, updated_at = datetime('now') WHERE id = ?`,
      [...keys.map((key) => fields[key] ?? null), id],
    );
  }

  async deleteProvider(id: string): Promise<boolean> {
    const result = await runSql(this.db, 'DELETE FROM llm_providers WHERE id = ?', [id]);
    return Boolean(result.meta.changes);
  }

  async findFailCount(id: string): Promise<number> {
    const row = await firstRow<{ fail_count: number }>(this.db, 'SELECT fail_count FROM llm_providers WHERE id = ?', [id]);
    return Number(row?.fail_count ?? 0);
  }

  async markCooling(input: { id: string; failCount: number; cooldownUntil: string; errorCode: string }): Promise<void> {
    await runSql(
      this.db,
      "UPDATE llm_providers SET fail_count = ?, status = 'cooling', cooldown_until = ?, last_error = ?, updated_at = datetime('now') WHERE id = ?",
      [input.failCount, input.cooldownUntil, input.errorCode, input.id],
    );
  }

  async markError(input: { id: string; failCount: number; errorCode: string }): Promise<void> {
    await runSql(
      this.db,
      "UPDATE llm_providers SET fail_count = ?, status = 'error', last_error = ?, updated_at = datetime('now') WHERE id = ?",
      [input.failCount, input.errorCode, input.id],
    );
  }

  async markOk(id: string): Promise<void> {
    await runSql(
      this.db,
      `UPDATE llm_providers SET fail_count = 0, status = 'ok', cooldown_until = NULL, last_ok_at = datetime('now'),
        last_error = NULL, updated_at = datetime('now') WHERE id = ?`,
      [id],
    );
  }

  async insertCallLog(record: CallLogRecord): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO llm_call_logs (id, provider_id, model_name, purpose, latency_ms, status, error_code)
       VALUES (?,?,?,?,?,?,?)`,
      [record.id, record.providerId, null, record.purpose, record.latencyMs, record.status, record.errorCode],
    );
  }

  listCallLogs(limit: number): Promise<Array<Record<string, unknown>>> {
    return allRows<Record<string, unknown>>(
      this.db,
      `SELECT id, provider_id, model_name, purpose, latency_ms, status, error_code, created_at FROM llm_call_logs ORDER BY created_at DESC LIMIT ${limit}`,
    );
  }

  async insertHealthLog(record: { id: string; providerId: string; ok: boolean; latencyMs: number | null }): Promise<void> {
    await runSql(this.db, 'INSERT INTO llm_health_logs (id, provider_id, ok, latency_ms) VALUES (?,?,?,?)', [
      record.id,
      record.providerId,
      record.ok ? 1 : 0,
      record.latencyMs,
    ]);
  }

  listHealthLogs(limit: number): Promise<Array<Record<string, unknown>>> {
    return allRows<Record<string, unknown>>(
      this.db,
      `SELECT provider_id, ok, latency_ms, checked_at FROM llm_health_logs ORDER BY checked_at DESC LIMIT ${limit}`,
    );
  }

  async getSetting(key: string): Promise<string | null> {
    const row = await firstRow<{ value: string }>(this.db, 'SELECT value FROM app_settings WHERE key = ?', [key]);
    return row?.value ?? null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
      [key, value],
    );
  }
}

export class D1RagRepository implements RagRepository {
  constructor(private readonly db: D1Database) {}

  search(query: string, limit: number): Promise<RagChunk[]> {
    return allRows<RagChunk>(this.db, 'SELECT chunk_id, content FROM rag_chunks_fts WHERE rag_chunks_fts MATCH ? LIMIT ?', [
      query,
      limit,
    ]);
  }

  async counts(): Promise<RagCounts> {
    const chunks = await firstRow<{ n: number }>(this.db, 'SELECT COUNT(*) AS n FROM rag_chunks');
    const fts = await firstRow<{ n: number }>(this.db, 'SELECT COUNT(*) AS n FROM rag_chunks_fts');
    return { chunks: Number(chunks?.n ?? 0), fts: Number(fts?.n ?? 0) };
  }

  async rebuild(): Promise<void> {
    await runSql(this.db, "INSERT INTO rag_chunks_fts(rag_chunks_fts) VALUES('rebuild')");
  }

  async findChunksByIds(ids: number[]): Promise<RagChunk[]> {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    return allRows<RagChunk>(this.db, `SELECT chunk_id, content FROM rag_chunks WHERE chunk_id IN (${placeholders}) ORDER BY chunk_id`, ids);
  }

  async findAllChunks(limit?: number): Promise<RagChunk[]> {
    if (limit && limit > 0) {
      return allRows<RagChunk>(this.db, 'SELECT chunk_id, content FROM rag_chunks ORDER BY chunk_id LIMIT ?', [limit]);
    }
    return allRows<RagChunk>(this.db, 'SELECT chunk_id, content FROM rag_chunks ORDER BY chunk_id', []);
  }
}

export class D1TtsRepository implements TtsRepository {
  constructor(private readonly db: D1Database) {}

  async insertCallLog(record: TtsCallLog): Promise<void> {
    await runSql(
      this.db,
      'INSERT INTO tts_call_logs (id, provider_id, model_name, vocab_id, latency_ms, status, error_code) VALUES (?,?,?,?,?,?,?)',
      [
        record.id,
        record.providerId,
        record.modelName,
        record.vocabId,
        record.latencyMs,
        record.status,
        record.errorCode,
      ],
    );
  }

  listCallLogs(limit: number): Promise<Array<Record<string, unknown>>> {
    return allRows<Record<string, unknown>>(
      this.db,
      `SELECT id, provider_id, model_name, vocab_id, latency_ms, status, error_code, created_at
       FROM tts_call_logs ORDER BY created_at DESC LIMIT ${Math.min(limit, 200)}`,
    );
  }

  async getSetting(key: string): Promise<string | null> {
    const row = await firstRow<{ value: string }>(this.db, 'SELECT value FROM app_settings WHERE key = ?', [key]);
    return row?.value ?? null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    await runSql(
      this.db,
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
      [key, value],
    );
  }
}
