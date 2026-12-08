/**
 * AI 端口（可移植性规范 3）：
 * 业务层只调用「辅导对话 / 评分建议」这类统一方法；
 * Workers AI、OpenAI 兼容地址、未来其他 provider 都只是该接口的实现细节。
 */

import type { LlmCapability, LlmPurpose } from '@camstudy/shared';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmRequest {
  purpose: LlmPurpose;
  messages: LlmMessage[];
  stream?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export interface LlmStreamResult {
  ok: true;
  providerId: string;
  body: ReadableStream | null;
}

export interface LlmTextResult {
  ok: true;
  providerId: string;
  content: string;
}

export interface LlmFailure {
  ok: false;
  code: string;
  message: string;
}

export interface LlmProviderSummary {
  id: string;
  name: string;
  type: string;
  category: string;
  base_url: string;
  endpoint_path: string | null;
  model_name: string;
  voice: string | null;
  audio_format: string;
  api_key_masked: string;
  priority: number;
  enabled: boolean;
  timeout_ms: number;
  allowed_use: string[];
  capability: string;
  status: string;
  fail_count: number;
  cooldown_until: string | null;
  last_ok_at: string | null;
  last_error: string | null;
}

export interface LlmProviderCreateInput {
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
  audio_format?: string;
  request_template_json?: string;
}

export interface LlmProviderPatchInput {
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
  audio_format?: string;
  request_template_json?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  latency_ms: number;
  status: number;
  error?: string;
}

export interface LlmClient {
  /** 流式辅导对话：返回上游 SSE 流，由路由直接透传 */
  streamTutor(request: LlmRequest): Promise<LlmStreamResult | LlmFailure>;
  /** 评分建议：返回模型原始文本，JSON 解析属于业务逻辑 */
  completeScore(request: LlmRequest): Promise<LlmTextResult | LlmFailure>;
  listProviders(): Promise<LlmProviderSummary[]>;
  createProvider(input: LlmProviderCreateInput): Promise<LlmProviderSummary | undefined>;
  updateProvider(id: string, patch: LlmProviderPatchInput): Promise<LlmProviderSummary | null>;
  deleteProvider(id: string): Promise<boolean>;
  testProvider(id: string): Promise<ProviderTestResult>;
  listCallLogs(limit: number): Promise<Array<Record<string, unknown>>>;
  listHealthLogs(limit: number): Promise<Array<Record<string, unknown>>>;
  /** Cron / 定时任务：探测所有启用中的 provider 并写健康日志 */
  probeProviders(): Promise<void>;
}
