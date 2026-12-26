/**
 * TTS 端口适配器：复用 llm_providers 配置（category='tts'）与 recordFailure 冷却逻辑，
 * 业务层只看到 synthesize（文本→音频二进制）。
 */
import type {
  AppConfig,
  LlmRepository,
  TtsAudioResult,
  TtsClient,
  TtsFailure,
  TtsRepository,
  TtsSynthInput,
} from '../ports';
import type { TtsAudioFormat } from '@camstudy/shared';
import { maskKey, randomHex } from '../lib/crypto';
import { callTts, selectProviders, type LlmProviderConfig } from '../services/llmRouter';

const MASKED_FAILED = '***（空）';

export class TtsClientAdapter implements TtsClient {
  constructor(
    private readonly llmRepo: LlmRepository,
    private readonly ttsRepo: TtsRepository,
    private readonly config: AppConfig,
  ) {}

  /** 从 llm_providers 加载 category='tts' 的 provider（⚠️ 明文 API Key） */
  private async loadTtsProviderConfigs(): Promise<LlmProviderConfig[]> {
    const rows = await this.llmRepo.listProviders();
    const configs: LlmProviderConfig[] = [];
    for (const row of rows) {
      if (row.category !== 'tts') continue;
      try {
        const apiKey = row.api_key_enc ?? ''; // ⚠️ 明文
        configs.push({
          id: row.id,
          name: row.name,
          type: row.type,
          category: 'tts',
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
          audio_format: row.audio_format as TtsAudioFormat | undefined,
          request_template_json: row.request_template_json ?? undefined,
        });
      } catch (error) {
        await this.llmRepo.updateProviderFields(row.id, {
          status: 'error',
          last_error: `API Key 解密失败：${error instanceof Error ? error.message : 'unknown'}`,
        });
      }
    }
    // 内置 Edge 在线朗读（edge-tts 同款服务）：不需要 API Key，默认女声 en-GB-SoniaNeural
    if (this.config.ttsEdgeEnabled !== false) {
      // 后台设置的音色优先（app_settings.tts_edge_voice），没有再用环境变量
      let savedVoice: string | null = null;
      try {
        savedVoice = await this.llmRepo.getSetting('tts_edge_voice');
      } catch {
        savedVoice = null;
      }
      const voice = savedVoice || this.config.ttsEdgeVoice || 'en-GB-SoniaNeural';
      configs.push({
        id: 'tts_edge_builtin',
        name: `Edge TTS（${voice}）`,
        type: 'tts_edge',
        category: 'tts',
        base_url: 'https://speech.platform.bing.com',
        model_name: 'edge-tts',
        api_key: '',
        priority: this.config.ttsEdgePriority || 10,
        enabled: true,
        timeout_ms: 30_000,
        allowed_use: ['tts'],
        capability: 'strong',
        fail_count: 0,
        cooldown_until: null,
        voice,
        audio_format: 'mp3',
      });
    }
    return configs;
  }

  /** 复用 llmClient 的冷却递增逻辑（fail_count+1，≥3 触发 markCooling 30 分钟） */
  private async recordFailure(providerId: string, errorCode: string): Promise<void> {
    if (providerId === 'tts_edge_builtin') return; // 内置 provider 不在 llm_providers 表，无冷却记录
    const failCount = (await this.llmRepo.findFailCount(providerId)) + 1;
    if (failCount >= 3) {
      await this.llmRepo.markCooling({
        id: providerId,
        failCount,
        cooldownUntil: this.cooldownIso(),
        errorCode,
      });
      return;
    }
    await this.llmRepo.markError({ id: providerId, failCount, errorCode });
  }

  private cooldownIso(from: Date = new Date()): string {
    const minutes = Number.isFinite(this.config.llmCooldownMinutes) ? this.config.llmCooldownMinutes : 30;
    return new Date(from.getTime() + minutes * 60_000).toISOString();
  }

  /** 预检：是否存在 enabled 且未冷却的 TTS provider（复用 selectProviders 统一过滤） */
  async hasAvailableProvider(): Promise<boolean> {
    const providers = await this.loadTtsProviderConfigs();
    const { eligible } = selectProviders(providers, {
      purpose: 'tts',
      allow3p: this.config.ttsAllow3pFallback ?? false,
      now: new Date(),
    });
    return eligible.length > 0;
  }

  async synthesize(input: TtsSynthInput, vocabId?: string): Promise<TtsAudioResult | TtsFailure> {
    const providers = await this.loadTtsProviderConfigs();
    const allow3p = this.config.ttsAllow3pFallback ?? false;

    const result = await callTts({
      text: input.text,
      lang: input.lang,
      voice: input.voice,
      format: input.format,
      providers,
      allow3p,
    });

    // 写调用日志（成功 + 每个 provider 尝试）
    for (const log of result.logs) {
      await this.ttsRepo.insertCallLog({
        id: `tts_${randomHex(8)}`,
        providerId: log.provider_id,
        modelName: null,
        vocabId: vocabId ?? null,
        latencyMs: log.latency_ms ?? null,
        status: log.status,
        errorCode: log.error_code ?? null,
      });
    }

    if (!result.ok) {
      // 只有真正发出请求且失败才递增冷却；未配置/全冷却不惩罚 provider
      if (result.reason === 'call_failed') {
        for (const log of result.logs) {
          if (log.status === 'failed' && log.provider_id) {
            await this.recordFailure(log.provider_id, log.error_code ?? 'TTS_FAILED');
          }
        }
      }
      return { ok: false, code: 'TTS_UNAVAILABLE', reason: result.reason, message: result.message };
    }

    // 成功：markOk 重置 fail_count
    if (result.provider.id !== 'tts_edge_builtin') {
      await this.llmRepo.markOk(result.provider.id);
    }
    return {
      ok: true,
      providerId: result.provider.id,
      audio: result.audio,
      contentType: result.contentType,
    };
  }

  listCallLogs(limit: number): Promise<Array<Record<string, unknown>>> {
    return this.ttsRepo.listCallLogs(limit);
  }
}
