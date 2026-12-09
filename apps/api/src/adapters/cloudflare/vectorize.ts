import type { VectorPoint, VectorizePort, VectorQueryResult } from '../../ports/vectorize';
import { VectorizeUnavailableError } from '../../ports/vectorize';

/**
 * Cloudflare Vectorize + Workers AI embedding 适配器。
 *
 * ⚠️ 类型策略：
 * workers-types 4.x 的 VectorizeIndex / Ai 签名在不同小版本间变动较大，
 * 本类只在 Cloudflare 远程运行（本地 wrangler dev 没有 binding，构造函数直接抛错）。
 * 因此构造参数用 unknown，内部 cast 到对象类型；业务层只依赖 VectorizePort 端口签名。
 */
type VectorizeQueryResultRaw = { id: string; score: number; metadata?: Record<string, unknown> };
type VectorizeIndexLike = {
  query: (vectors: number[], options?: { topK?: number; filter?: Record<string, unknown> }) => Promise<{ matches: VectorizeQueryResultRaw[] }>;
  upsert: (points: Array<{ id: string; vector: number[]; metadata?: Record<string, unknown> }>) => Promise<{ count: number }>;
  delete?: (ids: string[]) => Promise<{ count: number }>;
};
type AiLike = {
  run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
};

export class CloudflareVectorizeAdapter implements VectorizePort {
  private readonly ai: AiLike | undefined;
  private readonly index: VectorizeIndexLike | undefined;

  constructor(ai: unknown, index: unknown) {
    this.ai = ai as AiLike | undefined;
    this.index = index as VectorizeIndexLike | undefined;
    if (!this.ai || !this.index) {
      throw new VectorizeUnavailableError('Vectorize binding 未配置（检查 wrangler.toml 的 [ai] / [[vectorize]]）');
    }
  }

  async generateEmbedding(text: string): Promise<number[]> {
    if (!this.ai) throw new VectorizeUnavailableError('AI binding 缺失');
    const trimmed = text.trim();
    if (!trimmed) throw new VectorizeUnavailableError('空文本无法生成 embedding');
    const result = await this.ai.run('@cf/ai/text-embedding-v3', { text: trimmed });
    // workers-types 不同版本返回形态：{ data: number[] } 或 { embedding: number[] }
    const anyResult = result as { data?: number[]; embedding?: number[] };
    const raw = anyResult.data ?? anyResult.embedding;
    if (!Array.isArray(raw)) {
      throw new VectorizeUnavailableError('Workers AI embedding 返回格式异常');
    }
    return raw;
  }

  async upsert(points: VectorPoint[]): Promise<number> {
    if (!this.index) throw new VectorizeUnavailableError('Vectorize binding 缺失');
    if (points.length === 0) return 0;
    const payload = points.map((p) => ({ id: p.id, vector: p.vector, metadata: p.metadata }));
    const result = await this.index.upsert(payload);
    return result.count ?? points.length;
  }

  async query(embedding: number[], limit: number): Promise<VectorQueryResult[]> {
    if (!this.index) throw new VectorizeUnavailableError('Vectorize binding 缺失');
    if (!embedding.length) return [];
    const topK = Math.max(1, Math.min(limit, 50));
    const result = await this.index.query(embedding, { topK });
    return (result.matches ?? []).map((m) => ({
      id: String(m.id),
      score: Number(m.score ?? 0),
      metadata: m.metadata,
    }));
  }

  async delete(ids: string[]): Promise<number> {
    if (!this.index) throw new VectorizeUnavailableError('Vectorize binding 缺失');
    if (ids.length === 0) return 0;
    // workers-types 4.20260401 起 VectorizeIndex 可能没有 delete 方法——做防御性降级
    if (!this.index.delete) {
      throw new VectorizeUnavailableError('当前 Vectorize binding 不支持 delete 方法');
    }
    const result = await this.index.delete(ids);
    return result.count ?? ids.length;
  }
}
