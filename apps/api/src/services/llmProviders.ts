import type { Env } from '../env';
import { aesGcmDecrypt, aesGcmEncrypt, maskKey } from '../lib/crypto';
import type { LlmAttemptLog, LlmProviderConfig } from './llmRouter';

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

function cooldownIso(env: Env, from: Date = new Date()): string {
  const minutes = Number(env.LLM_COOLDOWN_MINUTES ?? '30');
  return new Date(from.getTime() + (Number.isFinite(minutes) ? minutes : 30) * 60_000).toISOString();
}

export async function listProviderRows(env: Env): Promise<ProviderRow[]> {
  const result = await env.DB.prepare('SELECT * FROM llm_providers ORDER BY priority ASC, created_at ASC').all<ProviderRow>();
  return result.results ?? [];
}

/** 解密失败（密钥轮换/未配置）时跳过该 provider，并把错误记在库里 */
export async function loadProviderConfigs(env: Env): Promise<LlmProviderConfig[]> {
  const rows = await listProviderRows(env);
  const configs: LlmProviderConfig[] = [];
  for (const row of rows) {
    try {
      const apiKey = await aesGcmDecrypt(env.LLM_KEY_SECRET, row.api_key_enc);
      configs.push({
        id: row.id,
        name: row.name,
        type: row.type,
        base_url: row.base_url,
        model_name: row.model_name,
        api_key: apiKey,
        priority: row.priority,
        enabled: Boolean(row.enabled),
        timeout_ms: row.timeout_ms,
        allowed_use: JSON.parse(row.allowed_use_json) as LlmProviderConfig['allowed_use'],
        capability: row.capability,
        fail_count: row.fail_count,
        cooldown_until: row.cooldown_until,
      });
    } catch (error) {
      await env.DB.prepare("UPDATE llm_providers SET status = 'error', last_error = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(`API Key 解密失败：${error instanceof Error ? error.message : 'unknown'}`, row.id)
        .run();
    }
  }

  // Cloudflare Workers AI：有 binding 且开关打开时，作为降级链里的第三方 provider（不落库、不需要 Key）
  if (env.LLM_CF_ENABLED === 'true' && env.AI && !configs.some((config) => config.id === 'cf_worker_ai')) {
    configs.push({
      id: 'cf_worker_ai',
      name: 'Cloudflare Workers AI',
      type: 'cf_worker_ai',
      base_url: '',
      model_name: env.LLM_CF_MODEL ?? '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      api_key: '',
      priority: Number(env.LLM_CF_PRIORITY ?? '900'),
      enabled: true,
      timeout_ms: 30_000,
      allowed_use: ['tutor', 'score'],
      capability: 'strong',
      fail_count: 0,
      cooldown_until: null,
    });
  }
  return configs;
}

export async function encryptApiKey(env: Env, apiKey: string): Promise<string> {
  return aesGcmEncrypt(env.LLM_KEY_SECRET, apiKey);
}

export function maskedProvider(row: ProviderRow) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    base_url: row.base_url,
    model_name: row.model_name,
    api_key_masked: '***',
    priority: row.priority,
    enabled: Boolean(row.enabled),
    timeout_ms: row.timeout_ms,
    allowed_use: JSON.parse(row.allowed_use_json) as string[],
    capability: row.capability,
    status: row.status,
    fail_count: row.fail_count,
    cooldown_until: row.cooldown_until,
    last_ok_at: row.last_ok_at,
    last_error: row.last_error,
  };
}

/** 连续失败 3 次 → 冷却 30 分钟（AGENT_NOTES 3.4） */
export async function recordProviderFailure(env: Env, providerId: string, errorCode: string): Promise<void> {
  const row = await env.DB.prepare('SELECT fail_count FROM llm_providers WHERE id = ?')
    .bind(providerId)
    .first<{ fail_count: number }>();
  const failCount = Number(row?.fail_count ?? 0) + 1;
  if (failCount >= 3) {
    await env.DB.prepare(
      "UPDATE llm_providers SET fail_count = ?, status = 'cooling', cooldown_until = ?, last_error = ?, updated_at = datetime('now') WHERE id = ?",
    )
      .bind(failCount, cooldownIso(env), errorCode, providerId)
      .run();
    return;
  }
  await env.DB.prepare(
    "UPDATE llm_providers SET fail_count = ?, status = 'error', last_error = ?, updated_at = datetime('now') WHERE id = ?",
  )
    .bind(failCount, errorCode, providerId)
    .run();
}

export async function recordProviderSuccess(env: Env, providerId: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE llm_providers SET fail_count = 0, status = 'ok', cooldown_until = NULL, last_ok_at = datetime('now'),
      last_error = NULL, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(providerId)
    .run();
}

export async function writeCallLogs(env: Env, purpose: string, logs: LlmAttemptLog[]): Promise<void> {
  for (const log of logs) {
    if (log.status === 'skipped') continue;
    await env.DB.prepare(
      `INSERT INTO llm_call_logs (id, provider_id, model_name, purpose, latency_ms, status, error_code)
       VALUES (?,?,?,?,?,?,?)`,
    )
      .bind(
        `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        log.provider_id,
        null,
        purpose,
        log.latency_ms ?? null,
        log.status,
        log.error_code ?? null,
      )
      .run();
    if (log.status === 'failed') await recordProviderFailure(env, log.provider_id, log.error_code ?? 'UNKNOWN');
    else await recordProviderSuccess(env, log.provider_id);
  }
}

export async function testProvider(env: Env, providerId: string): Promise<{ ok: boolean; latency_ms: number; status: number; error?: string }> {
  const rows = await listProviderRows(env);
  const row = rows.find((item) => item.id === providerId);
  if (!row) throw new Error('provider 不存在');
  const apiKey = await aesGcmDecrypt(env.LLM_KEY_SECRET, row.api_key_enc);
  const base = row.base_url.replace(/\/+$/, '');
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), row.timeout_ms || 15_000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: row.model_name,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        stream: false,
      }),
      signal: controller.signal,
    });
    const latency = Date.now() - startedAt;
    if (response.ok) await recordProviderSuccess(env, providerId);
    else await recordProviderFailure(env, providerId, `HTTP_${response.status}`);
    return { ok: response.ok, latency_ms: latency, status: response.status };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'network error';
    await recordProviderFailure(env, providerId, message);
    return { ok: false, latency_ms: Date.now() - startedAt, status: 0, error: message };
  } finally {
    clearTimeout(timeout);
  }
}

export { maskKey };
