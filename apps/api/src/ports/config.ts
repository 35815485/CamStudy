/**
 * 统一配置模块（可移植性规范 6）：
 * 业务层只读取 AppConfig，不直接触碰平台绑定上的原始字符串。
 * 新增配置项一律在这里解析，禁止散落在业务函数内部。
 */

/** 平台无关的配置来源：Worker 的 Env、Node 的 process.env 都能满足 */
export interface ConfigSource {
  APP_ENV?: string;
  PAPER_FETCH_ENABLED?: string;
  LLM_ALLOW_3P_FALLBACK?: string;
  TTS_ALLOW_3P_FALLBACK?: string;
  TTS_BATCH_ENABLED?: string;
  TTS_MAX_PER_RUN?: string;
  TTS_EDGE_ENABLED?: string;
  TTS_EDGE_VOICE?: string;
  TTS_EDGE_PRIORITY?: string;
  RAG_MODE?: string;
  PBKDF2_ITERATIONS?: string;
  SESSION_TTL_HOURS?: string;
  LLM_COOLDOWN_MINUTES?: string;
  PAPER_FETCH_MIN_INTERVAL_SEC?: string;
  SESSION_SECRET?: string;
  LLM_KEY_SECRET?: string;
  LLM_CF_ENABLED?: string;
  LLM_CF_MODEL?: string;
  LLM_CF_PRIORITY?: string;
}

export interface AppConfig {
  appEnv: string;
  paperFetchEnabled: boolean;
  llmAllow3pFallback: boolean;
  ttsAllow3pFallback: boolean;
  ttsBatchEnabled: boolean;
  ttsMaxPerRun: number;
  /** 内置 Edge 在线朗读 provider（默认开启，女声 en-GB-SoniaNeural） */
  ttsEdgeEnabled: boolean;
  ttsEdgeVoice: string;
  ttsEdgePriority: number;
  ragMode: string;
  pbkdf2Iterations: number;
  sessionTtlHours: number;
  llmCooldownMinutes: number;
  paperFetchMinIntervalSec: number;
  sessionSecret: string;
  llmKeySecret: string;
  cfAi: {
    enabled: boolean;
    model: string;
    priority: number;
  };
}

function flag(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  return value === 'true';
}

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(source: ConfigSource): AppConfig {
  return {
    appEnv: source.APP_ENV ?? 'unknown',
    paperFetchEnabled: flag(source.PAPER_FETCH_ENABLED),
    llmAllow3pFallback: flag(source.LLM_ALLOW_3P_FALLBACK),
    ttsAllow3pFallback: flag(source.TTS_ALLOW_3P_FALLBACK),
    ttsBatchEnabled: flag(source.TTS_BATCH_ENABLED),
    ttsMaxPerRun: positiveInt(source.TTS_MAX_PER_RUN, 10),
    ttsEdgeEnabled: flag(source.TTS_EDGE_ENABLED, true),
    ttsEdgeVoice: source.TTS_EDGE_VOICE?.trim() || 'en-GB-SoniaNeural',
    ttsEdgePriority: positiveInt(source.TTS_EDGE_PRIORITY, 10),
    ragMode: source.RAG_MODE ?? 'fts',
    pbkdf2Iterations: positiveInt(source.PBKDF2_ITERATIONS, 100_000),
    sessionTtlHours: positiveInt(source.SESSION_TTL_HOURS, 168),
    llmCooldownMinutes: num(source.LLM_COOLDOWN_MINUTES, 30),
    paperFetchMinIntervalSec: num(source.PAPER_FETCH_MIN_INTERVAL_SEC, 30),
    sessionSecret: source.SESSION_SECRET ?? '',
    llmKeySecret: source.LLM_KEY_SECRET ?? '',
    cfAi: {
      enabled: flag(source.LLM_CF_ENABLED),
      model: source.LLM_CF_MODEL ?? '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      priority: num(source.LLM_CF_PRIORITY, 900),
    },
  };
}
