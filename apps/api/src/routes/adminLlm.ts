import { Hono } from 'hono';
import { llmProviderCreateSchema, llmProviderUpdateSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole } from '../lib/auth';
import { aesGcmDecrypt, maskKey, randomHex } from '../lib/crypto';
import { encryptApiKey, listProviderRows, testProvider } from '../services/llmProviders';

export const adminLlmRoutes = new Hono<AppEnv>();

async function maskedList(env: AppEnv['Bindings']) {
  const rows = await listProviderRows(env);
  const items = [];
  for (const row of rows) {
    let masked = '***';
    try {
      masked = maskKey(await aesGcmDecrypt(env.LLM_KEY_SECRET, row.api_key_enc));
    } catch {
      masked = '***（解密失败）';
    }
    items.push({
      id: row.id,
      name: row.name,
      type: row.type,
      base_url: row.base_url,
      model_name: row.model_name,
      api_key_masked: masked,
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
    });
  }
  return items;
}

adminLlmRoutes.get('/admin/llm/providers', async (c) => {
  await requireRole(c, ['admin']);
  return ok({ providers: await maskedList(c.env) });
});

adminLlmRoutes.post('/admin/llm/providers', async (c) => {
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, llmProviderCreateSchema);
  const id = `llm_${randomHex(8)}`;
  const encrypted = await encryptApiKey(c.env, input.api_key);
  await c.env.DB.prepare(
    `INSERT INTO llm_providers (id, name, type, base_url, model_name, api_key_enc, priority, enabled, timeout_ms,
      allowed_use_json, capability, status) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'ok')`,
  )
    .bind(
      id,
      input.name,
      input.type,
      input.base_url,
      input.model_name,
      encrypted,
      input.priority,
      input.enabled ? 1 : 0,
      input.timeout_ms,
      JSON.stringify(input.allowed_use_json),
      input.capability,
    )
    .run();
  const providers = await maskedList(c.env);
  return ok({ provider: providers.find((item) => item.id === id) }, 201);
});

adminLlmRoutes.patch('/admin/llm/providers/:id', async (c) => {
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, llmProviderUpdateSchema);
  const row = await c.env.DB.prepare('SELECT id FROM llm_providers WHERE id = ?').bind(c.req.param('id')).first<{ id: string }>();
  if (!row) throw new ApiError('NOT_FOUND', 'provider 不存在');

  const fields: string[] = [];
  const bindings: unknown[] = [];
  const mapping: Array<[keyof typeof input, string, (value: unknown) => unknown]> = [
    ['name', 'name', (v) => v],
    ['type', 'type', (v) => v],
    ['base_url', 'base_url', (v) => v],
    ['model_name', 'model_name', (v) => v],
    ['priority', 'priority', (v) => v],
    ['enabled', 'enabled', (v) => (v ? 1 : 0)],
    ['timeout_ms', 'timeout_ms', (v) => v],
    ['allowed_use_json', 'allowed_use_json', (v) => JSON.stringify(v)],
    ['capability', 'capability', (v) => v],
  ];
  for (const [key, column, transform] of mapping) {
    if (input[key] !== undefined) {
      fields.push(`${column} = ?`);
      bindings.push(transform(input[key]));
    }
  }
  if (input.api_key) {
    fields.push('api_key_enc = ?');
    bindings.push(await encryptApiKey(c.env, input.api_key));
  }
  if (fields.length === 0) return ok({ provider: (await maskedList(c.env)).find((item) => item.id === row.id) });

  await c.env.DB.prepare(`UPDATE llm_providers SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`)
    .bind(...bindings, row.id)
    .run();
  return ok({ provider: (await maskedList(c.env)).find((item) => item.id === row.id) });
});

adminLlmRoutes.delete('/admin/llm/providers/:id', async (c) => {
  await requireRole(c, ['admin']);
  const result = await c.env.DB.prepare('DELETE FROM llm_providers WHERE id = ?').bind(c.req.param('id')).run();
  if (!result.meta.changes) throw new ApiError('NOT_FOUND', 'provider 不存在');
  return ok({ deleted: true });
});

adminLlmRoutes.post('/admin/llm/providers/:id/test', async (c) => {
  await requireRole(c, ['admin']);
  const id = c.req.param('id');
  try {
    const result = await testProvider(c.env, id);
    return ok(result);
  } catch (error) {
    throw new ApiError('NOT_FOUND', error instanceof Error ? error.message : 'provider 不存在');
  }
});

adminLlmRoutes.get('/admin/llm/logs', async (c) => {
  await requireRole(c, ['admin']);
  const rows = await c.env.DB.prepare(
    'SELECT id, provider_id, model_name, purpose, latency_ms, status, error_code, created_at FROM llm_call_logs ORDER BY created_at DESC LIMIT 100',
  ).all<Record<string, unknown>>();
  return ok({ logs: rows.results ?? [] });
});

adminLlmRoutes.get('/admin/llm/health', async (c) => {
  await requireRole(c, ['admin']);
  const rows = await c.env.DB.prepare(
    'SELECT provider_id, ok, latency_ms, checked_at FROM llm_health_logs ORDER BY checked_at DESC LIMIT 100',
  ).all<Record<string, unknown>>();
  return ok({ health: rows.results ?? [] });
});
