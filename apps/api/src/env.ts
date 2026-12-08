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

  SESSION_SECRET: string;
  LLM_KEY_SECRET: string;

  /** Cloudflare Workers AI binding（可选；未配置时退化为普通第三方 provider 列表） */
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  LLM_CF_ENABLED?: string;
  LLM_CF_MODEL?: string;
  LLM_CF_PRIORITY?: string;
}

export type AppEnv = { Bindings: Env; Variables: { ports: AppPorts } };
