import type { RagChunk, RagRepository } from '../ports';

export type RagMode = 'fts' | 'vector' | 'off';

export interface RagResult {
  chunks: RagChunk[];
  mode: RagMode;
  note?: string;
}

/** RAG 开关：off 时返回空且不静默降级；vector 未验证前按 fts 处理并在返回中说明 */
export async function retrieve(
  repo: RagRepository,
  query: string,
  options: { mode?: RagMode; limit?: number } = {},
): Promise<RagResult> {
  const configured = (options.mode ?? 'fts') as RagMode;
  if (configured === 'off') return { chunks: [], mode: 'off' };
  const limit = options.limit ?? 4;
  const cleaned = query.replace(/["'()*:^]/g, ' ').trim();
  if (!cleaned) return { chunks: [], mode: configured };

  try {
    const chunks = await repo.search(cleaned, limit);
    return {
      chunks,
      mode: configured,
      note: configured === 'vector' ? '阶段 1 未启用向量检索，按 FTS5 结果返回' : undefined,
    };
  } catch {
    return { chunks: [], mode: configured, note: 'FTS 检索失败，已返回空上下文' };
  }
}
