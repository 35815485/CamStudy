import type { AppPorts } from './ports';

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  CACHE: KVNamespace;

  APP_ENV: string;
  PAPER_FETCH_ENABLED: string;
  LLM_ALLOW_3P_FALLBACK: string;
  RAG_MODE: string;
  PBKDF2_ITERATIONS: string;
  SESSION_TTL_HOURS: string;
  LLM_COOLDOWN_MINUTES: string;
  PAPER_FETCH_MIN_INTERVAL_SEC: string;

  /** TTS 音频批量生成（阶段 4） */
  TTS_ALLOW_3P_FALLBACK?: string;
  TTS_BATCH_ENABLED?: string;
  TTS_MAX_PER_RUN?: string;
  /** 内置 Edge 在线朗读（edge-tts 同款服务）：默认开启，无需 API Key */
  TTS_EDGE_ENABLED?: string;
  TTS_EDGE_VOICE?: string;
  TTS_EDGE_PRIORITY?: string;

  SESSION_SECRET: string;
  /** 2026-12 已弃用：API Key 改明文存储，不再需要此 secret。保留字段留作将来可能恢复加密时使用。 */
  LLM_KEY_SECRET?: string;

  /** Cloudflare Workers AI binding（可选；未配置时退化为普通第三方 provider 列表） */
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  LLM_CF_ENABLED?: string;
  LLM_CF_MODEL?: string;
  LLM_CF_PRIORITY?: string;

  /** Cloudflare Vectorize 语义检索索引（阶段 5 · P5-VE；未配置时 vector 模式自动降级 FTS） */
  VECTORIZE?: {
    query(vectors: number[], options?: { topK?: number; filter?: Record<string, unknown> }): Promise<{ matches: Array<{ id: string; score: number; metadata?: Record<string, unknown> }> }>;
    upsert(points: Array<{ id: string; vector: number[]; metadata?: Record<string, unknown> }>): Promise<{ count: number }>;
    delete(ids: string[]): Promise<{ count: number }>;
  };
}

export type AppEnv = { Bindings: Env; Variables: { ports: AppPorts } };
