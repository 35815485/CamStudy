/**
 * Vectorize 语义检索端口（阶段 5 · P5-VE）。
 * Cloudflare Vectorize + Workers AI embedding 实现；
 * 本地未启用时 adapter 抛异常，services/rag.ts 自动降级 FTS。
 *
 * 可移植性：Port 接口只暴露业务语义，CloudflareVectorizeAdapter 是唯一绑定平台 API 的地方。
 * 未来换成自建 PGVector / Milvus，只需新增适配器实现。
 */

export interface VectorPoint {
  id: string;
  vector: number[];
  /** 元数据会随相似度结果一起返回，rag.ts 用 chunk_id 去 D1 反查 content */
  metadata?: Record<string, unknown>;
}

export interface VectorQueryResult {
  id: string;
  score: number;
  metadata?: Record<string, unknown>;
}

export interface VectorizePort {
  /** 用 Workers AI @cf/ai/text-embedding-v3 生成 embedding（1024 维） */
  generateEmbedding(text: string): Promise<number[]>;

  /** 批量 upsert 到 Vectorize 索引（幂等：同 id 重写向量） */
  upsert(points: VectorPoint[]): Promise<number>;

  /** 相似度查询；返回按 score 降序的 topK id */
  query(embedding: number[], limit: number): Promise<VectorQueryResult[]>;

  /** 删除索引中的点（按 id）；rebuild 或清理时用 */
  delete(ids: string[]): Promise<number>;
}

/** 云端未启用或适配器不可用：让 services/rag.ts 自动降级 FTS */
export class VectorizeUnavailableError extends Error {
  constructor(message = 'Vectorize 未启用或不可用') {
    super(message);
    this.name = 'VectorizeUnavailableError';
  }
}
