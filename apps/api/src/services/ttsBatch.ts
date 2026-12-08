/**
 * TTS 批量生成 service：
 * - 先预检 provider 可用性，没有可用 provider 时不 claim、不改词汇状态（避免污染）
 * - claimPendingAudioVocabs 原子挑 audio_status='none' 置 'generating'
 * - 逐条 synthesize → blob.put → updateAudioReady；真正调用失败才 updateAudioFailed
 * - provider 中途不可用 → releaseAudioClaim 退回 none，留给下次重试
 * - 单批 ≤ ttsMaxPerRun（默认 10）
 */
import type { AppPorts } from '../ports';

export interface TtsBatchResult {
  queued: number;
  generated: number;
  failed: number;
  /** 因 provider 不可用而未生成、被退回待生成的条数 */
  released: number;
  /** true 表示本次没有产出且原因是 provider 不可用，路由据此返回 503 */
  unavailable: boolean;
  error?: string;
}

export async function runVocabTtsBatch(
  ports: AppPorts,
  opts: { limit?: number; subjectCode?: string } = {},
): Promise<TtsBatchResult> {
  // 0. 预检：无可用 provider 直接返回，不触碰 vocabulary 状态
  if (!(await ports.tts.hasAvailableProvider())) {
    return { queued: 0, generated: 0, failed: 0, released: 0, unavailable: true };
  }

  const maxPerRun = Math.min(ports.config.ttsMaxPerRun || 10, 50);
  const limit = Math.min(opts.limit ?? maxPerRun, maxPerRun);

  // 1. 原子领取待生成词汇（audio_status='none' → 'generating'）
  const rows = await ports.repositories.vocab.claimPendingAudioVocabs(limit, opts.subjectCode);
  if (rows.length === 0) {
    return { queued: 0, generated: 0, failed: 0, released: 0, unavailable: false };
  }

  let generated = 0;
  let failed = 0;
  let released = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const result = await ports.tts.synthesize({ text: row.term_en, lang: 'en-GB' }, row.id);

    if (!result.ok) {
      if (result.reason === 'no_provider') {
        // provider 不可用（未配置/已冷却）：当前及剩余词全部退回待生成，不标 failed
        for (const rest of rows.slice(i)) {
          await ports.repositories.vocab.releaseAudioClaim(rest.id);
          released += 1;
        }
        return {
          queued: rows.length,
          generated,
          failed,
          released,
          unavailable: generated === 0,
          error: result.message,
        };
      }

      // 真正调用失败：标 failed 并记录错误供后台排查
      await ports.repositories.vocab.updateAudioFailed(row.id, result.message);
      failed += 1;
      continue;
    }

    const key = `audio/vocab/${row.id}.mp3`;
    await ports.blob.put(key, result.audio, { contentType: result.contentType });
    await ports.repositories.vocab.updateAudioReady(row.id, key);
    generated += 1;
  }

  return { queued: rows.length, generated, failed, released, unavailable: false };
}
