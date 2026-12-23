import type { LlmCapability, LlmPurpose, ProviderCategory, TtsAudioFormat } from '@camstudy/shared';
import { EDGE_DEFAULT_VOICE, synthesizeEdge } from './edgeTts';

/**
 * Provider 调度（纯逻辑，fetch 可注入，便于单测）：
 * 1. 按 priority 依次尝试启用的 provider（LLM 与 TTS 共用同一套调度/冷却/熔断框架）
 * 2. 每个 provider 连续失败 3 次 → 冷却 30 分钟（由调用方写库）
 * 3. 自备全部失败后，只有 ALLOW_3P_FALLBACK=true 才降级第三方
 * 4. 评分/辅导必须有 capable=strong 的模型，弱模型直接拒绝
 *
 * LLM 与 TTS 共用 selectProviders（过滤维度 enabled→cooldown→allowed_use→capability 对两者同构），
 * 但 endpoint/请求体/响应解析各自独立：callLlm 走 /chat/completions，callTts 走 /audio/speech 或自定义模板。
 */

export interface LlmProviderConfig {
  id: string;
  name: string;
  type: 'user_own' | 'cf_worker_ai' | 'third_party_free' | 'tts_openai' | 'tts_custom' | 'tts_edge';
  category: ProviderCategory; // 'llm' | 'tts'：决定走 callLlm 还是 callTts
  base_url: string;
  model_name: string;
  api_key: string;
  priority: number;
  enabled: boolean;
  timeout_ms: number;
  allowed_use: LlmPurpose[];
  capability: LlmCapability;
  fail_count: number;
  cooldown_until: string | null;
  // TTS 专用
  endpoint_path?: string;
  voice?: string;
  audio_format?: TtsAudioFormat;
  request_template_json?: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmAttemptLog {
  provider_id: string;
  provider_name: string;
  status: 'ok' | 'failed' | 'skipped';
  error_code?: string;
  latency_ms?: number;
}

export type LlmFailureCode = 'AI_UNAVAILABLE' | 'AI_SCORE_UNAVAILABLE';

export interface CallLlmOptions {
  purpose: LlmPurpose;
  providers: LlmProviderConfig[];
  allow3p: boolean;
  messages: LlmMessage[];
  stream?: boolean;
  temperature?: number;
  maxTokens?: number;
  fetchImpl?: typeof fetch;
  now?: Date;
  requireCapability?: LlmCapability;
  /** Cloudflare Workers AI binding；cf_worker_ai 类型 provider 走它而不是 fetch */
  aiBinding?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
}

export interface CallLlmSuccess {
  ok: true;
  provider: LlmProviderConfig;
  response: Response;
  logs: LlmAttemptLog[];
}

export interface CallLlmFailure {
  ok: false;
  code: LlmFailureCode;
  message: string;
  logs: LlmAttemptLog[];
}

function inCooldown(provider: LlmProviderConfig, now: Date): boolean {
  if (!provider.cooldown_until) return false;
  const until = Date.parse(provider.cooldown_until);
  return Number.isFinite(until) && until > now.getTime();
}

export function isRetryableStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 429 || status >= 500;
}

export function selectProviders(
  providers: LlmProviderConfig[],
  options: { purpose: LlmPurpose; allow3p: boolean; now: Date; requireCapability?: LlmCapability },
): { eligible: LlmProviderConfig[]; skipped: LlmAttemptLog[] } {
  const skipped: LlmAttemptLog[] = [];
  const eligible: LlmProviderConfig[] = [];

  const sorted = [...providers].sort((a, b) => a.priority - b.priority);
  for (const provider of sorted) {
    if (!provider.enabled) {
      skipped.push({ provider_id: provider.id, provider_name: provider.name, status: 'skipped', error_code: 'DISABLED' });
      continue;
    }
    if (inCooldown(provider, options.now)) {
      skipped.push({ provider_id: provider.id, provider_name: provider.name, status: 'skipped', error_code: 'COOLDOWN' });
      continue;
    }
    if (!provider.allowed_use.includes(options.purpose)) {
      skipped.push({ provider_id: provider.id, provider_name: provider.name, status: 'skipped', error_code: 'PURPOSE_NOT_ALLOWED' });
      continue;
    }
    if (options.requireCapability && provider.capability !== options.requireCapability) {
      skipped.push({ provider_id: provider.id, provider_name: provider.name, status: 'skipped', error_code: 'CAPABILITY_TOO_WEAK' });
      continue;
    }
    eligible.push(provider);
  }

  const own = eligible.filter((provider) => !isThirdPartyProvider(provider));
  const thirdParty = eligible.filter((provider) => isThirdPartyProvider(provider));
  return { eligible: options.allow3p ? [...own, ...thirdParty] : own, skipped };
}

/** 判断是否第三方 provider（受 allow3p 开关控制）：
 * - LLM：cf_worker_ai / third_party_free 算第三方，user_own 算自备
 * - TTS：所有 tts_* 都由用户自备 API key，算自备
 */
export function isThirdPartyProvider(provider: LlmProviderConfig): boolean {
  if (provider.category === 'tts') return false;
  return provider.type !== 'user_own';
}

function endpointOf(provider: LlmProviderConfig): string {
  const base = provider.base_url.replace(/\/+$/, '');
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

function normalizeCfAiText(result: unknown): string | null {
  if (typeof result === 'string') return result;
  if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>;
    if (typeof record.response === 'string') return record.response;
    if (Array.isArray(record.choices)) {
      const first = record.choices[0] as { message?: { content?: string } } | undefined;
      if (first?.message?.content) return first.message.content;
    }
  }
  return null;
}

export async function callLlm(options: CallLlmOptions): Promise<CallLlmSuccess | CallLlmFailure> {
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;
  const requireCapability = options.requireCapability ?? 'strong';
  const { eligible, skipped } = selectProviders(options.providers, {
    purpose: options.purpose,
    allow3p: options.allow3p,
    now,
    requireCapability,
  });
  const logs: LlmAttemptLog[] = [...skipped];

  if (eligible.length === 0) {
    const failureCode: LlmFailureCode = options.purpose === 'score' ? 'AI_SCORE_UNAVAILABLE' : 'AI_UNAVAILABLE';
    const weakOnly = options.providers.some(
      (provider) => provider.enabled && provider.capability !== requireCapability && provider.allowed_use.includes(options.purpose),
    );
    return {
      ok: false,
      code: failureCode,
      message: weakOnly
        ? '当前只有弱模型可用，按规则不得用于辅导或评分，请管理员配置强模型'
        : options.allow3p
          ? '没有可用的大模型 provider'
          : '自备模型全部不可用，且未允许降级第三方（LLM_ALLOW_3P_FALLBACK=false）',
      logs,
    };
  }

  for (const provider of eligible) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), provider.timeout_ms || 15_000);
    try {
      // Cloudflare Workers AI：binding 直达，不拼 base_url / 不发送 API Key
      if (provider.type === 'cf_worker_ai') {
        if (!options.aiBinding) {
          logs.push({
            provider_id: provider.id,
            provider_name: provider.name,
            status: 'failed',
            error_code: 'BINDING_UNAVAILABLE',
            latency_ms: Date.now() - startedAt,
          });
          continue;
        }
        const result = await options.aiBinding.run(provider.model_name, {
          messages: options.messages,
          temperature: options.temperature ?? 0.3,
          max_tokens: options.maxTokens ?? 1024,
        });
        const text = normalizeCfAiText(result);
        if (!text) {
          logs.push({
            provider_id: provider.id,
            provider_name: provider.name,
            status: 'failed',
            error_code: 'EMPTY_RESPONSE',
            latency_ms: Date.now() - startedAt,
          });
          continue;
        }
        logs.push({
          provider_id: provider.id,
          provider_name: provider.name,
          status: 'ok',
          latency_ms: Date.now() - startedAt,
        });
        return {
          ok: true,
          provider,
          response: new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
          logs,
        };
      }

      const response = await fetchImpl(endpointOf(provider), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${provider.api_key}`,
        },
        body: JSON.stringify({
          model: provider.model_name,
          messages: options.messages,
          temperature: options.temperature ?? 0.3,
          max_tokens: options.maxTokens ?? 1024,
          stream: Boolean(options.stream),
        }),
        signal: controller.signal,
      });
      const latency = Date.now() - startedAt;
      if (!response.ok) {
        logs.push({
          provider_id: provider.id,
          provider_name: provider.name,
          status: 'failed',
          error_code: `HTTP_${response.status}`,
          latency_ms: latency,
        });
        // 无论状态码是否可重试，都换下一个 provider；4xx 通常是单个 key/模型的问题
        continue;
      }
      logs.push({ provider_id: provider.id, provider_name: provider.name, status: 'ok', latency_ms: latency });
      return { ok: true, provider, response, logs };
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      logs.push({
        provider_id: provider.id,
        provider_name: provider.name,
        status: 'failed',
        error_code: aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
        latency_ms: Date.now() - startedAt,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  const failureCode: LlmFailureCode = options.purpose === 'score' ? 'AI_SCORE_UNAVAILABLE' : 'AI_UNAVAILABLE';
  return { ok: false, code: failureCode, message: '所有可用模型均调用失败，请稍后再试或检查 API Key', logs };
}

// ========== TTS 调度 ==========

export interface CallTtsOptions {
  text: string;
  lang?: string;
  voice?: string;
  format?: TtsAudioFormat;
  providers: LlmProviderConfig[];
  allow3p: boolean;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export interface CallTtsSuccess {
  ok: true;
  provider: LlmProviderConfig;
  audio: ArrayBuffer;
  contentType: string;
  logs: LlmAttemptLog[];
}

export interface CallTtsFailure {
  ok: false;
  code: 'TTS_UNAVAILABLE';
  /** no_provider：没有任何可用 provider（未配置/全冷却），不该把词汇标成 failed */
  reason: 'no_provider' | 'call_failed';
  message: string;
  logs: LlmAttemptLog[];
}

/** 构造 TTS 请求 URL（OpenAI 兼容 /audio/speech 或自定义 endpoint_path） */
function ttsEndpointOf(provider: LlmProviderConfig): string {
  const base = provider.base_url.replace(/\/+$/, '');
  const path = provider.endpoint_path || '/audio/speech';
  if (path.startsWith('/')) return `${base}${path}`;
  return path; // 完整 URL
}

/** 按类型构造请求体 */
function buildTtsBody(provider: LlmProviderConfig, text: string, voice?: string, format?: TtsAudioFormat): string {
  const actualVoice = voice ?? provider.voice ?? 'alloy';
  const respFormat = format ?? provider.audio_format ?? 'mp3';

  if (provider.type === 'tts_openai') {
    return JSON.stringify({ model: provider.model_name, input: text, voice: actualVoice, response_format: respFormat });
  }

  // tts_custom：解析 request_template_json，替换占位符
  if (provider.request_template_json) {
    try {
      const tpl = JSON.parse(provider.request_template_json) as Record<string, unknown>;
      const body = JSON.stringify(tpl.body ?? {})
        .replace(/\{\{text\}\}/g, text)
        .replace(/\{\{voice\}\}/g, actualVoice)
        .replace(/\{\{model\}\}/g, provider.model_name)
        .replace(/\{\{format\}\}/g, respFormat);
      return body;
    } catch {
      // 模板解析失败，退化到 OpenAI 格式
    }
  }
  return JSON.stringify({ model: provider.model_name, input: text, voice: actualVoice, response_format: respFormat });
}

export async function callTts(options: CallTtsOptions): Promise<CallTtsSuccess | CallTtsFailure> {
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;
  const { eligible, skipped } = selectProviders(options.providers, {
    purpose: 'tts',
    allow3p: options.allow3p,
    now,
  });
  const logs: LlmAttemptLog[] = [...skipped];

  if (eligible.length === 0) {
    return {
      ok: false,
      code: 'TTS_UNAVAILABLE',
      reason: 'no_provider',
      message: options.allow3p
        ? '没有可用的 TTS provider'
        : 'TTS provider 全部不可用或已冷却',
      logs,
    };
  }

  for (const provider of eligible) {
    const startedAt = Date.now();
    // Edge 在线朗读（edge-tts 同款服务，无需 API Key）：走 WebSocket 合成
    if (provider.type === 'tts_edge') {
      try {
        const voice = options.voice ?? provider.voice ?? EDGE_DEFAULT_VOICE;
        const audio = await synthesizeEdge(options.text, voice, provider.timeout_ms || 30_000);
        const latency = Date.now() - startedAt;
        if (audio.byteLength === 0) {
          logs.push({
            provider_id: provider.id,
            provider_name: provider.name,
            status: 'failed',
            error_code: 'EMPTY_AUDIO',
            latency_ms: latency,
          });
          continue;
        }
        logs.push({ provider_id: provider.id, provider_name: provider.name, status: 'ok', latency_ms: latency });
        return { ok: true, provider, audio, contentType: 'audio/mpeg', logs };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logs.push({
          provider_id: provider.id,
          provider_name: provider.name,
          status: 'failed',
          error_code: message.includes('timeout') ? 'TIMEOUT' : 'EDGE_TTS_FAILED',
          latency_ms: Date.now() - startedAt,
        });
        continue;
      }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), provider.timeout_ms || 30_000);
    try {
      const url = ttsEndpointOf(provider);
      const body = buildTtsBody(provider, options.text, options.voice, options.format);
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${provider.api_key}`,
        },
        body,
        signal: controller.signal,
      });
      const latency = Date.now() - startedAt;
      if (!response.ok) {
        logs.push({
          provider_id: provider.id,
          provider_name: provider.name,
          status: 'failed',
          error_code: `HTTP_${response.status}`,
          latency_ms: latency,
        });
        // 无论状态码是否可重试，都换下一个 provider；4xx 通常是单个 key/模型的问题
        continue;
      }
      const audio = await response.arrayBuffer();
      if (audio.byteLength === 0) {
        logs.push({
          provider_id: provider.id,
          provider_name: provider.name,
          status: 'failed',
          error_code: 'EMPTY_AUDIO',
          latency_ms: latency,
        });
        continue;
      }
      logs.push({ provider_id: provider.id, provider_name: provider.name, status: 'ok', latency_ms: latency });
      return {
        ok: true,
        provider,
        audio,
        contentType: provider.audio_format === 'wav' ? 'audio/wav' : provider.audio_format === 'opus' ? 'audio/opus' : 'audio/mpeg',
        logs,
      };
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      logs.push({
        provider_id: provider.id,
        provider_name: provider.name,
        status: 'failed',
        error_code: aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
        latency_ms: Date.now() - startedAt,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  return { ok: false, code: 'TTS_UNAVAILABLE', reason: 'call_failed', message: '所有 TTS provider 调用失败', logs };
}
