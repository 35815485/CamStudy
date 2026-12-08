import { Hono } from 'hono';
import { commandWordKeySchema, commandWordUpdateSchema, questionCommandWordSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { withAccuracy } from '../services/commandWords';

export const commandWordRoutes = new Hono<AppEnv>();

/**
 * GET /command-words
 * 词表（学生只看启用的词条）。question_count 为已审核题目数。
 */
commandWordRoutes.get('/command-words', async (c) => {
  await requireUser(c);
  const ports = c.get('ports');
  const words = await ports.repositories.commandWords.list({ enabledOnly: true });
  return ok({ words }, 200);
});

/**
 * GET /me/command-words/stats
 * 本人按 command word 维度的作答与错题统计（含正确率）。
 */
commandWordRoutes.get('/me/command-words/stats', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const rows = await ports.repositories.commandWords.statsByStudent(user.id);
  return ok({ stats: withAccuracy(rows) }, 200);
});

/**
 * GET /command-words/:key
 * 单词详情 + 该词下的已审核题目（专项练习入口）。
 */
commandWordRoutes.get('/command-words/:key', async (c) => {
  await requireUser(c);
  const ports = c.get('ports');
  const key = c.req.param('key').toLowerCase();
  const word = await ports.repositories.commandWords.findByKey(key);
  if (!word || !word.enabled) throw new ApiError('NOT_FOUND', 'command word 不存在或已停用', 404);

  const limitParam = Number(new URL(c.req.url).searchParams.get('limit') ?? 20);
  const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(limitParam, 100)) : 20;
  const questions = await ports.repositories.commandWords.listQuestions(key, limit);
  return ok({ word, questions }, 200);
});

/**
 * PUT /admin/command-words/:key
 * 后台改写词条（通用释义 → 人工确认后把 source 改为 custom/official）。
 */
commandWordRoutes.put('/admin/command-words/:key', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const key = c.req.param('key').toLowerCase();
  const input = await parseJson(c.req.raw, commandWordUpdateSchema);

  const exists = await ports.repositories.commandWords.findByKey(key);
  if (!exists) throw new ApiError('NOT_FOUND', 'command word 不存在', 404);

  const fields: Record<string, unknown> = {};
  if (input.word_en !== undefined) fields.word_en = input.word_en;
  if (input.word_zh !== undefined) fields.word_zh = input.word_zh;
  if (input.requirement_en !== undefined) fields.requirement_en = input.requirement_en;
  if (input.requirement_zh !== undefined) fields.requirement_zh = input.requirement_zh;
  if (input.marks_hint !== undefined) fields.marks_hint = input.marks_hint;
  if (input.source !== undefined) fields.source = input.source;
  if (input.sort_order !== undefined) fields.sort_order = input.sort_order;
  if (input.enabled !== undefined) fields.enabled = input.enabled ? 1 : 0;

  if (Object.keys(fields).length === 0) return ok({ key, updated: false }, 200);

  const updated = await ports.repositories.commandWords.update(key, fields);
  const word = await ports.repositories.commandWords.findByKey(key);
  return ok({ key, updated, word }, 200);
});

/**
 * PATCH /admin/questions/:id/command-word
 * 人工校正某题的 command word；传 null 清空（不再自动识别）。
 */
commandWordRoutes.patch('/admin/questions/:id/command-word', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const input = await parseJson(c.req.raw, questionCommandWordSchema);

  // 校验 key 合法性（null 表示清空）
  if (input.command_word !== null) commandWordKeySchema.parse(input.command_word);

  if (input.command_word !== null) {
    const exists = await ports.repositories.commandWords.findByKey(input.command_word);
    if (!exists) throw new ApiError('VALIDATION_FAIL', `未登记的 command word：${input.command_word}`, 400);
  }

  const found = await ports.repositories.questions.findById(id);
  if (!found) throw new ApiError('NOT_FOUND', '题目不存在', 404);

  const updated = await ports.repositories.commandWords.setQuestionCommandWord(id, input.command_word);
  return ok({ id, command_word: input.command_word, updated }, 200);
});
