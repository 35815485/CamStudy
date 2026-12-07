import type { Env } from '../env';
import { listProviderRows, testProvider } from '../services/llmProviders';

/** 每 15 分钟探测一次启用中的 LLM provider，写入 llm_health_logs（不外发学生内容） */
export async function runProviderHealthProbes(env: Env): Promise<void> {
  const rows = await listProviderRows(env);
  for (const row of rows) {
    if (!row.enabled) continue;
    const result = await testProvider(env, row.id);
    await env.DB.prepare(
      'INSERT INTO llm_health_logs (id, provider_id, ok, latency_ms) VALUES (?,?,?,?)',
    )
      .bind(`hlth_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, row.id, result.ok ? 1 : 0, result.latency_ms)
      .run();
  }
}
