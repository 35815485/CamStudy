import { Hono } from 'hono';
import type { Env } from '../env';
import type { AppPorts } from '../ports';
import { requireRole } from '../lib/auth';
import { ok } from '../lib/http';

const ragRoutes = new Hono<{ Bindings: Env; Variables: { ports: AppPorts } }>();

/**
 * GET /admin/rag/status
 * 查看 rag_chunks 总行数、fts 行数、vectorize 是否启用
 */
ragRoutes.get('/admin/rag/status', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const counts = await ports.repositories.rag.counts();
  const vectorizeEnabled = ports.vectorize !== null;
  return ok({
    counts,
    vectorize_enabled: vectorizeEnabled,
    rag_mode: ports.config.ragMode,
  });
});

/**
 * POST /admin/rag/reindex
 * 重建 FTS5 索引（纯 D1，无代价，触发器漏建或导入后校准用）。
 */
ragRoutes.post('/admin/rag/reindex', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  await ports.repositories.rag.rebuild();
  return ok({ rebuilt: true });
});

/**
 * POST /admin/rag/vectorize-index
 * 批量给 rag_chunks 生成 embedding 并 upsert 到 Vectorize 索引。
 *
 * 幂等：同 chunk_id 重跑就是覆盖向量。
 * 分批：默认每批 20 条（Workers AI embedding 0.5K tokens/request limit）。
 * 失败处理：单批失败累计跳过，整体返回 success 但附带 failures 明细。
 *
 * 本地未启用 VECTORIZE binding → 400 业务错误，提示用户。
 *
 * 请求体（可选）：
 *   { limit?: number, batchSize?: number }
 */
ragRoutes.post('/admin/rag/vectorize-index', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');

  let body: Record<string, unknown> = {};
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const limit = typeof body.limit === 'number' && body.limit > 0 ? Math.min(body.limit, 500) : undefined;
  const batchSize = typeof body.batchSize === 'number' && body.batchSize > 0 ? Math.min(body.batchSize, 50) : 20;

  if (!ports.vectorize) {
    return c.json(
      { ok: false, error: { code: 'VECTORIZE_NOT_CONFIGURED', message: 'Vectorize 未启用，检查 wrangler.toml 的 [ai] / [[vectorize]] binding' } },
      400,
    );
  }

  const rows = await ports.repositories.rag.findAllChunks(limit);

  // 逐行生成 embedding（Workers AI 免费层 0.5K tokens/request，串行保守）
  const points: Array<{ id: string; vector: number[]; metadata?: Record<string, unknown> }> = [];
  const skipped: string[] = [];

  for (const row of rows) {
    if (!row.content?.trim()) { skipped.push(`empty:${row.chunk_id}`); continue; }
    try {
      const vec = await ports.vectorize.generateEmbedding(row.content);
      points.push({ id: String(row.chunk_id), vector: vec, metadata: { chunk_id: row.chunk_id } });
    } catch (err) {
      skipped.push(`${row.chunk_id}:${err instanceof Error ? err.message.slice(0, 40) : 'unknown'}`);
    }
  }

  // 分批 upsert
  let upserted = 0;
  const upsertFailures: string[] = [];
  for (let i = 0; i < points.length; i += batchSize) {
    const batch = points.slice(i, i + batchSize);
    try {
      const n = await ports.vectorize.upsert(batch);
      upserted += n;
    } catch (err) {
      upsertFailures.push(`batch ${i}-${i + batchSize - 1}: ${err instanceof Error ? err.message.slice(0, 60) : 'unknown'}`);
    }
  }

  return ok({
    total_rows: rows.length,
    generated: points.length,
    upserted,
    skipped,
    upsert_failures: upsertFailures,
  });
});

export { ragRoutes };
