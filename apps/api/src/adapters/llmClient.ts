import type {
  AppConfig,
  LlmClient,
  LlmFailure,
  LlmProviderCreateInput,
  LlmProviderPatchInput,
  LlmProviderSummary,
  LlmRepository,
  LlmRequest,
  LlmStreamResult,
  LlmTextResult,
  ProviderTestResult,
} from '../ports';
import { aesGcmDecrypt, aesGcmEncrypt, maskKey, randomHex } from '../lib/crypto';
import { callLlm, type LlmAttemptLog, type LlmProviderConfig } from '../services/llmRouter';

/** Workers AI binding 的最小形状；其他平台换成自己的实现即可 */
export interface AiTextBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

const MASKED_FAILED = '***（解密失败）';

/**
 * LLM 端口的适配器：
 * provider 配置读取、Key 加解密、失败冷却与调用日志都在这里；
 * 业务层只看到 streamTutor / completeScore。
 */
export class LlmClientAdapter implements LlmClient {
  constructor(
    private readonly repo: LlmRepository,
    private readonly config: AppConfig,
    private readonly aiBinding?: AiTextBinding,
  ) {}

  private cooldownIso(from: Date = new Date()): string {
    const minutes = Number.isFinite(this.config.llmCooldownMinutes) ? this.config.llmCooldownMinutes : 30;
    return new Date(from.getTime() + minutes * 60_000).toISOString();
  }

  private async loadProviderConfigs(): Promise<LlmProviderConfig[]> {
    const rows = await this.repo.listProviders();
    const configs: LlmProviderConfig[] = [];
    for (const row of rows) {
      try {
        const apiKey = await aesGcmDecrypt(this.config.llmKeySecret, row.api_key_enc);
        configs.push({
          id: row.id,
          name: row.name,
          type: row.type,
          category: row.category,
          base_url: row.base_url,
          model_name: row.model_name,
          api_key: apiKey,
          priority: row.priority,
          enabled: Boolean(row.enabled),
          timeout_ms: row.timeout_ms,
          allowed_use: JSON.parse(row.allowed_use_json) as LlmProviderConfig['allowed_use'],
          capability: row.capability,
          fail_count: row.fail_count,
          cooldown_until: row.cooldown_until,
          endpoint_path: row.endpoint_path ?? undefined,
          voice: row.voice ?? undefined,
          audio_format: row.audio_format,
          request_template_json: row.request_template_json ?? undefined,
        });
      } catch (error) {
        await this.repo.updateProviderFields(row.id, {
          status: 'error',
          last_error: `API Key 解密失败：${error instanceof Error ? error.message : 'unknown'}`,
        });
      }
    }

    // Cloudflare Workers AI：有 binding 且开关打开时，作为降级链里的第三方 provider（不落库、不需要 Key）
    if (this.config.cfAi.enabled && this.aiBinding && !configs.some((config) => config.id === 'cf_worker_ai')) {
      configs.push({
        id: 'cf_worker_ai',
        name: 'Cloudflare Workers AI',
        type: 'cf_worker_ai',
        category: 'llm',
        base_url: '',
        model_name: this.config.cfAi.model,
        api_key: '',
        priority: this.config.cfAi.priority,
        enabled: true,
        timeout_ms: 30_000,
        allowed_use: ['tutor', 'score'],
        capability: 'strong',
        fail_count: 0,
        cooldown_until: null,
      });
    }
    return configs;
  }

  private async writeCallLogs(purpose: string, logs: LlmAttemptLog[]): Promise<void> {
    for (const log of logs) {
      if (log.status === 'skipped') continue;
      await this.repo.insertCallLog({
        id: `log_${randomHex(8)}`,
        providerId: log.provider_id,
        purpose,
        latencyMs: log.latency_ms ?? null,
        status: log.status,
        errorCode: log.error_code ?? null,
      });
      if (log.status === 'failed') await this.recordFailure(log.provider_id, log.error_code ?? 'UNKNOWN');
      else await this.repo.markOk(log.provider_id);
    }
  }

  /** 连续失败 3 次 → 冷却（AGENT_NOTES 3.4） */
  private async recordFailure(providerId: string, errorCode: string): Promise<void> {
    const failCount = (await this.repo.findFailCount(providerId)) + 1;
    if (failCount >= 3) {
      await this.repo.markCooling({ id: providerId, failCount, cooldownUntil: this.cooldownIso(), errorCode });
      return;
    }
    await this.repo.markError({ id: providerId, failCount, errorCode });
  }

  private async call(request: LlmRequest, stream: boolean) {
    const providers = await this.loadProviderConfigs();
    const result = await callLlm({
      purpose: request.purpose,
      providers,
      allow3p: this.config.llmAllow3pFallback,
      aiBinding: this.aiBinding,
      messages: request.messages,
      stream,
      temperature: request.temperature,
      maxTokens: request.maxTokens,
    });
    await this.writeCallLogs(request.purpose, result.logs);
    return result;
  }

  async streamTutor(request: LlmRequest): Promise<LlmStreamResult | LlmFailure> {
    const result = await this.call(request, true);
    if (!result.ok) return { ok: false, code: result.code, message: result.message };
    return { ok: true, providerId: result.provider.id, body: result.response.body };
  }

  async completeScore(request: LlmRequest): Promise<LlmTextResult | LlmFailure> {
    const result = await this.call(request, false);
    if (!result.ok) return { ok: false, code: result.code, message: result.message };
    const payload = await result.response.json() as { choices?: Array<{ message?: { content?: string } }> };
    return {
      ok: true,
      providerId: result.provider.id,
      content: payload.choices?.[0]?.message?.content ?? '',
    };
  }

  private async maskedList(): Promise<LlmProviderSummary[]> {
    const rows = await this.repo.listProviders();
    const items: LlmProviderSummary[] = [];
    for (const row of rows) {
      let masked = '***';
      try {
        masked = maskKey(await aesGcmDecrypt(this.config.llmKeySecret, row.api_key_enc));
      } catch {
        masked = MASKED_FAILED;
      }
      items.push({
        id: row.id,
        name: row.name,
        type: row.type,
        category: row.category,
        base_url: row.base_url,
        endpoint_path: row.endpoint_path,
        model_name: row.model_name,
        voice: row.voice,
        audio_format: row.audio_format,
        api_key_masked: masked,
        priority: row.priority,
        enabled: Boolean(row.enabled),
        timeout_ms: row.timeout_ms,
        allowed_use: JSON.parse(row.allowed_use_json) as string[],
        capability: row.capability,
        status: row.status,
        fail_count: row.fail_count,
        cooldown_until: row.cooldown_until,
        last_ok_at: row.last_ok_at,
        last_error: row.last_error,
      });
    }
    return items;
  }

  listProviders(): Promise<LlmProviderSummary[]> {
    return this.maskedList();
  }

  async createProvider(input: LlmProviderCreateInput): Promise<LlmProviderSummary | undefined> {
    const category = input.type.startsWith('tts_') ? 'tts' : 'llm';
    const id = `llm_${randomHex(8)}`;
    await this.repo.insertProvider({
      id,
      name: input.name,
      type: input.type,
      category,
      baseUrl: input.base_url,
      modelName: input.model_name,
      apiKeyEnc: await aesGcmEncrypt(this.config.llmKeySecret, input.api_key),
      priority: input.priority,
      enabled: input.enabled,
      timeoutMs: input.timeout_ms,
      allowedUseJson: JSON.stringify(input.allowed_use_json),
      capability: input.capability,
      endpointPath: input.endpoint_path,
      voice: input.voice,
      audioFormat: input.audio_format,
      requestTemplateJson: input.request_template_json,
    });
    return (await this.maskedList()).find((item) => item.id === id);
  }

  async updateProvider(id: string, patch: LlmProviderPatchInput): Promise<LlmProviderSummary | null> {
    const fields: Record<string, unknown> = {};
    const mapping: Array<[keyof LlmProviderPatchInput, string, (value: unknown) => unknown]> = [
      ['name', 'name', (v) => v],
      ['type', 'type', (v) => v],
      ['base_url', 'base_url', (v) => v],
      ['model_name', 'model_name', (v) => v],
      ['priority', 'priority', (v) => v],
      ['enabled', 'enabled', (v) => (v ? 1 : 0)],
      ['timeout_ms', 'timeout_ms', (v) => v],
      ['allowed_use_json', 'allowed_use_json', (v) => JSON.stringify(v)],
      ['capability', 'capability', (v) => v],
      ['endpoint_path', 'endpoint_path', (v) => v],
      ['voice', 'voice', (v) => v],
      ['audio_format', 'audio_format', (v) => v],
      ['request_template_json', 'request_template_json', (v) => v],
    ];
    for (const [key, column, transform] of mapping) {
      if (patch[key] !== undefined) fields[column] = transform(patch[key]);
    }
    if (patch.api_key) fields.api_key_enc = await aesGcmEncrypt(this.config.llmKeySecret, patch.api_key);

    const exists = await this.repo.findProvider(id);
    if (!exists) return null;
    if (Object.keys(fields).length > 0) await this.repo.updateProviderFields(id, fields);
    return (await this.maskedList()).find((item) => item.id === id) ?? null;
  }

  deleteProvider(id: string): Promise<boolean> {
    return this.repo.deleteProvider(id);
  }

  async testProvider(id: string): Promise<ProviderTestResult> {
    const row = await this.repo.findProvider(id);
    if (!row) throw new Error('provider 不存在');
    const apiKey = await aesGcmDecrypt(this.config.llmKeySecret, row.api_key_enc);
    const base = row.base_url.replace(/\/+$/, '');
    const isTts = row.category === 'tts';
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), row.timeout_ms || 15_000);
    try {
      let url: string;
      let body: string;
      if (isTts) {
        const path = row.endpoint_path || '/audio/speech';
        url = path.startsWith('/') ? `${base}${path}` : path;
        const voice = row.voice || 'alloy';
        const respFormat = row.audio_format || 'mp3';
        body = JSON.stringify({ model: row.model_name, input: 'ping', voice, response_format: respFormat });
      } else {
        url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
        body = JSON.stringify({
          model: row.model_name,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
          stream: false,
        });
      }
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body,
        signal: controller.signal,
      });
      const latency = Date.now() - startedAt;
      if (response.ok) await this.repo.markOk(id);
      else await this.recordFailure(id, `HTTP_${response.status}`);
      return { ok: response.ok, latency_ms: latency, status: response.status };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'network error';
      await this.recordFailure(id, message);
      return { ok: false, latency_ms: Date.now() - startedAt, status: 0, error: message };
    } finally {
      clearTimeout(timeout);
    }
  }

  listCallLogs(limit: number): Promise<Array<Record<string, unknown>>> {
    return this.repo.listCallLogs(limit);
  }

  listHealthLogs(limit: number): Promise<Array<Record<string, unknown>>> {
    return this.repo.listHealthLogs(limit);
  }

  async probeProviders(): Promise<void> {
    const rows = await this.repo.listProviders();
    for (const row of rows) {
      if (!row.enabled) continue;
      const result = await this.testProvider(row.id);
      await this.repo.insertHealthLog({
        id: `hlth_${randomHex(8)}`,
        providerId: row.id,
        ok: result.ok,
        latencyMs: result.latency_ms,
      });
    }
  }
}
