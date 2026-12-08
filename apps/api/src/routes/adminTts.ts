import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole } from '../lib/auth';
import { ttsBatchSchema } from '@camstudy/shared';
import { runVocabTtsBatch } from '../services/ttsBatch';

export const adminTtsRoutes = new Hono<AppEnv>();

/**
 * POST /admin/tts/vocab/batch
 * 手动触发批量生成（按词频优先、幂等跳过、单批 ≤ ttsMaxPerRun）。
 * 全部 provider 冷却时返回 503 TTS_UNAVAILABLE（与 AI 变式题一致）。
 */
adminTtsRoutes.post('/admin/tts/vocab/batch', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, ttsBatchSchema);

  const result = await runVocabTtsBatch(ports, {
    limit: input.limit,
    subjectCode: input.subject_code,
  });

  if (result.unavailable) {
    throw new ApiError('TTS_UNAVAILABLE', result.error ?? '所有 TTS provider 均不可用或已冷却', 503);
  }

  return ok(result, 200);
});

/**
 * POST /admin/tts/vocab/:id/retry
 * 失败重试：audio_status='failed' → 'none'，清空 audio_error。
 */
adminTtsRoutes.post('/admin/tts/vocab/:id/retry', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');

  const meta = await ports.repositories.vocab.findAudioMeta(id);
  if (!meta) throw new ApiError('NOT_FOUND', '词汇不存在', 404);
  if (meta.status !== 'failed') {
    throw new ApiError('INVALID_STATUS', `当前状态 ${meta.status}，仅 failed 可重试`, 400);
  }

  await ports.repositories.vocab.resetAudioForRetry(id);
  return ok({ id, audio_status: 'none' }, 200);
});

/**
 * GET /admin/tts/stats?subject_code=xxx
 * 查各音频状态词汇数（后台排查）。
 */
adminTtsRoutes.get('/admin/tts/stats', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const url = new URL(c.req.url);
  const subjectCode = url.searchParams.get('subject_code') ?? undefined;

  const stats = await ports.repositories.vocab.audioStats(subjectCode);
  return ok({ stats }, 200);
});
