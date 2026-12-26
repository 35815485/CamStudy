/**
 * TTS 端口（可移植性规范 3）：
 * 业务层只调用 synthesize（文本转语音），不感知具体 TTS 厂商；
 * provider 配置复用 llm_providers 表（category='tts'），走同一套调度/冷却/熔断框架。
 */

import type { TtsAudioFormat } from '@camstudy/shared';

export interface TtsSynthInput {
  text: string;
  lang?: string; // 如 'en-GB'
  voice?: string; // 不传则用 provider 默认
  format?: TtsAudioFormat;
}

export interface TtsAudioResult {
  ok: true;
  providerId: string;
  audio: ArrayBuffer;
  contentType: string;
}

export interface TtsFailure {
  ok: false;
  code: 'TTS_UNAVAILABLE';
  /**
   * no_provider：未配置或全部冷却，属于「暂时没有能力」，
   *   业务层应把词汇退回待生成，不能标记 failed；
   * call_failed：确实发出请求但全部失败，可标记 failed 并记录错误。
   */
  reason: 'no_provider' | 'call_failed';
  message: string;
}

export interface TtsProviderCreateInput {
  name: string;
  type: string;
  base_url: string;
  model_name: string;
  api_key: string;
  priority: number;
  enabled: boolean;
  timeout_ms: number;
  allowed_use_json: string[];
  capability: string;
  endpoint_path?: string;
  voice?: string;
  audio_format?: TtsAudioFormat;
  request_template_json?: string;
}

export interface TtsProviderPatchInput {
  name?: string;
  type?: string;
  base_url?: string;
  model_name?: string;
  api_key?: string;
  priority?: number;
  enabled?: boolean;
  timeout_ms?: number;
  allowed_use_json?: string[];
  capability?: string;
  endpoint_path?: string;
  voice?: string;
  audio_format?: TtsAudioFormat;
  request_template_json?: string;
}

export interface TtsCallLog {
  id: string;
  providerId: string | null;
  modelName: string | null;
  vocabId: string | null;
  latencyMs: number | null;
  status: string;
  errorCode: string | null;
}

export interface TtsRepository {
  insertCallLog(record: TtsCallLog): Promise<void>;
  listCallLogs(limit: number): Promise<Array<Record<string, unknown>>>;
  /** 后台配置项（app_settings 表） */
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
}

export interface TtsClient {
  /** 文本转语音：返回音频二进制；无可用 provider 或全部失败返回 TTS_UNAVAILABLE */
  synthesize(input: TtsSynthInput, vocabId?: string): Promise<TtsAudioResult | TtsFailure>;
  /**
   * 是否存在当前可用的 TTS provider（enabled + 未冷却）。
   * 批量任务先预检，避免没有 provider 时把词汇 claim 成 generating 又标 failed。
   */
  hasAvailableProvider(): Promise<boolean>;
  /** Cron：按词频批量生成词汇音频（复用批量任务逻辑） */
  listCallLogs(limit: number): Promise<Array<Record<string, unknown>>>;
}
