import type { LlmClient } from '../ports';

/** 后台任务本体：与平台无关，Node 端可用 cron / Bull 直接调用 */
export async function runProviderHealthProbes(llm: LlmClient): Promise<void> {
  await llm.probeProviders();
}
