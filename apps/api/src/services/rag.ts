import type { RagChunk, RagRepository } from '../ports';
import type { VectorizePort } from '../ports/vectorize';

export type RagMode = 'fts' | 'vector' | 'off';

export interface RagResult {
  chunks: RagChunk[];
  mode: RagMode;
  note?: string;
}

/**
 * RAG 检索统一入口（SPEC §1.8 · 三模式）。
 * 业务层只调这个函数，不感知底层用的 FTS / Vectorize / off。
 *
 * 关键设计（与用户 2026-12-08 确认）：
 *  - vector 模式任何环节异常 → 自动降级 FTS + note 说明原因，不阻塞 AI 辅导
 *  - 本地 vectorizePort 为 null → 直接走 FTS（预部署状态）
 *  - off 模式返回空 chunks，静默跳过
 */
export async function retrieve(
  repo: RagRepository,
  query: string,
  options: { mode?: RagMode; limit?: number; vectorize?: VectorizePort | null } = {},
): Promise<RagResult> {
  const configured = (options.mode ?? 'fts') as RagMode;
  const limit = options.limit ?? 4;
  const cleaned = query.replace(/["'()*:^]/g, ' ').trim();

  if (configured === 'off') return { chunks: [], mode: 'off' };
  if (!cleaned) return { chunks: [], mode: configured };

  // ---- vector 模式 ----
  if (configured === 'vector') {
    if (!options.vectorize) {
      return {
        chunks: await repo.search(cleaned, limit),
        mode: 'fts',
        note: 'Vectorize 未启用，自动降级 FTS',
      };
    }
    try {
      const embedding = await options.vectorize.generateEmbedding(cleaned);
      const matches = await options.vectorize.query(embedding, limit);
      if (matches.length === 0) {
        return { chunks: [], mode: 'vector', note: 'Vectorize 无匹配' };
      }
      const ids = matches.map((m) => Number(m.id)).filter((n) => Number.isFinite(n));
      const chunks = await repo.findChunksByIds(ids);
      if (chunks.length === 0) {
        return {
          chunks: await repo.search(cleaned, limit),
          mode: 'fts',
          note: 'Vectorize 命中但反查失败，降级 FTS',
        };
      }
      return { chunks, mode: 'vector' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'vector 模式异常';
      return {
        chunks: await repo.search(cleaned, limit),
        mode: 'fts',
        note: `Vectorize 异常（${msg}），自动降级 FTS`,
      };
    }
  }

  // ---- fts 模式（默认）----
  try {
    const chunks = await repo.search(cleaned, limit);
    return { chunks, mode: 'fts' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'FTS 检索失败';
    return { chunks: [], mode: configured, note: `FTS 检索失败（${msg}）` };
  }
}
