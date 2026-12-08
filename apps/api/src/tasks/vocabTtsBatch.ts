import type { AppPorts } from '../ports';
import { runVocabTtsBatch, type TtsBatchResult } from '../services/ttsBatch';

/**
 * Cron 增量生成：每次 cron 触发跑一小批（ttsMaxPerRun，默认 10 条），
 * 15 分钟一次 × 10 条 = 每小时最多 40 条，对 TTS API 限速友好。
 */
export async function runVocabTtsBatchTask(ports: AppPorts): Promise<TtsBatchResult> {
  return runVocabTtsBatch(ports, {});
}
