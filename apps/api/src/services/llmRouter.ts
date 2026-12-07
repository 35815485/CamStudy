import type { LlmCapability, LlmPurpose } from '@camstudy/shared';

/**
 * LLM 调度（纯逻辑，fetch 可注入，便于单测）：
 * 1. 按 priority 依次尝试启用的 user_own 自备模型
 * 2. 每个 provider 连续失败 3 次 → 冷却 30 分钟（由调用方写库）
 * 3. 自备全部失败后，只有 LLM_ALLOW_3P_FALLBACK=true 才降级第三方
 * 4. 评分/辅导必须有 capable=strong 的模型，弱模型直接拒绝
 */

export interface LlmProviderConfig {
  id: string;
  name: string;
  type: 'user_own' | 'cf_worker_ai' | 'third_party_free';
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

  const userOwn = eligible.filter((provider) => provider.type === 'user_own');
  const thirdParty = eligible.filter((provider) => provider.type !== 'user_own');
  return { eligible: options.allow3p ? [...userOwn, ...thirdParty] : userOwn, skipped };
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
        if (isRetryableStatus(response.status)) continue;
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
