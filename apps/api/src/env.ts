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

  SESSION_SECRET: string;
  LLM_KEY_SECRET: string;
}

export type AppEnv = { Bindings: Env };
