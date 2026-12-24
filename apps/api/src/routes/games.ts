import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { ApiError, fail, ok, parseJson } from '../lib/http';
import { requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';

export const gamesRoutes = new Hono<AppEnv>();

const MAX_HTML_BYTES = 500_000;

const generateSchema = z.object({
  subject_code: z.string().trim().max(40).nullish(),
  title: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(5).max(4000),
});

const patchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
});

const importSchema = z.object({
  subject_code: z.string().trim().max(40).nullish(),
  title: z.string().trim().min(1).max(120),
  prompt: z.string().trim().max(4000).default('手动导入的 HTML 游戏'),
  html: z.string().min(50, 'HTML 内容过短').max(500_000, 'HTML 不能超过 500KB'),
});

function buildSystemPrompt(title: string, subjectCode: string | null): string {
  const subject = subjectCode ? `Subject code: ${subjectCode}.` : 'General study subject.';
  return [
    'You are an expert front-end developer who builds small interactive learning games for students.',
    'Return ONE complete, self-contained HTML document that runs directly in a browser.',
    `Game title: ${title}. ${subject}`,
    'Strict rules:',
    '1. Output ONLY the HTML document. No markdown fences, no explanations, no extra text.',
    '2. Put all CSS in <style> and all JS in <script> inside the HTML. No external URLs, fonts, images or libraries. Use inline SVG, emoji or canvas drawing instead.',
    '3. The page runs inside a sandboxed iframe with an opaque origin: do NOT use localStorage, sessionStorage, cookies, fetch, XMLHttpRequest, alert, prompt or window.top.',
    '4. Keep all state in JavaScript variables. Make the layout responsive and usable on mobile and desktop.',
    '5. The game must be playable immediately, with clear instructions, a visible goal, scoring and a restart button. Do not require any server.',
    '6. Use UTF-8, viewport meta tag, and simple clean visuals.',
  ].join('\n');
}

function extractHtml(content: string): string {
  let text = content.trim();
  // 去掉可能的 markdown 代码围栏
  text = text.replace(/^```(?:html)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  const start = text.search(/<!doctype\s+html|<html[\s>]/i);
  if (start < 0) return '';
  const endMatch = /<\/html>/i.exec(text.slice(start));
  if (endMatch) {
    return text.slice(start, start + endMatch.index + endMatch[0].length).trim();
  }
  return text.slice(start).trim();
}

/** GET /games —— 学生只看 approved，管理员可看全部 */
gamesRoutes.get('/games', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const params = new URL(c.req.url).searchParams;
  const isAdmin = user.role === 'admin';
  const statusParam = params.get('status');
  const status = isAdmin
    ? statusParam === 'pending' || statusParam === 'approved' || statusParam === 'rejected'
      ? statusParam
      : undefined
    : 'approved';
  const limitRaw = params.get('limit');
  const limit = limitRaw ? Math.min(Math.max(parseInt(limitRaw, 10) || 100, 1), 500) : undefined;
  const games = await ports.repositories.games.list({
    subjectCode: params.get('subject_code') ?? undefined,
    status,
    limit,
  });
  return ok({ games, total: games.length });
});

/** GET /games/:id/raw —— 返回单文件 HTML（R2 代理），响应头带 CSP sandbox */
gamesRoutes.get('/games/:id/raw', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const game = await ports.repositories.games.findById(c.req.param('id'));
  if (!game) throw new ApiError('NOT_FOUND', '游戏不存在', 404);
  if (game.status !== 'approved' && user.role !== 'admin') {
    throw new ApiError('NOT_FOUND', '游戏不存在', 404);
  }
  if (!game.html_r2_key) throw new ApiError('NOT_FOUND', '游戏文件不存在', 404);
  const object = await ports.blob.get(game.html_r2_key);
  if (!object) throw new ApiError('NOT_FOUND', '游戏文件不存在', 404);
  const headers = new Headers();
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'no-store');
  headers.set(
    'content-security-policy',
    "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:",
  );
  return new Response(object.body, { status: 200, headers });
});

/** GET /games/:id —— 元数据 */
gamesRoutes.get('/games/:id', async (c) => {
  const user = await requireUser(c);
  const ports = c.get('ports');
  const game = await ports.repositories.games.findById(c.req.param('id'));
  if (!game) throw new ApiError('NOT_FOUND', '游戏不存在', 404);
  if (game.status !== 'approved' && user.role !== 'admin') {
    throw new ApiError('NOT_FOUND', '游戏不存在', 404);
  }
  return ok({ game });
});

/** POST /admin/games/generate —— 管理员填写内容，调用已配置的 LLM 生成单文件 HTML 游戏 */
gamesRoutes.post('/admin/games/generate', async (c) => {
  const user = await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, generateSchema);

  let subjectId: string | null = null;
  if (input.subject_code) {
    const subject = await ports.repositories.subjects.findByIdOrCode(input.subject_code);
    if (!subject) throw new ApiError('NOT_FOUND', `科目不存在：${input.subject_code}`, 404);
    subjectId = subject.id;
  }

  const result = await ports.llm.completeScore({
    purpose: 'score',
    stream: false,
    temperature: 0.6,
    maxTokens: 8000,
    messages: [
      { role: 'system', content: buildSystemPrompt(input.title, input.subject_code ?? null) },
      { role: 'user', content: input.prompt },
    ],
  });
  if (!result.ok) return fail(result.code, result.message, 503);

  const html = extractHtml(result.content ?? '');
  if (!html) {
    throw new ApiError(
      'VALIDATION_FAIL',
      '模型没有返回完整的 HTML 文档，请重试或换一个更具体的需求描述',
      502,
    );
  }
  const bytes = new TextEncoder().encode(html);
  if (bytes.byteLength > MAX_HTML_BYTES) {
    throw new ApiError('VALIDATION_FAIL', '生成的 HTML 过大（超过 500KB），请简化需求后重试', 422);
  }

  const id = `game_${randomHex(8)}`;
  const r2Key = `games/${input.subject_code || 'general'}/${id}.html`;
  await ports.blob.put(r2Key, bytes.buffer as ArrayBuffer, { contentType: 'text/html; charset=utf-8' });
  const game = await ports.repositories.games.create({
    id,
    subjectId,
    subjectCode: input.subject_code ?? null,
    title: input.title,
    prompt: input.prompt,
    htmlR2Key: r2Key,
    htmlSize: bytes.byteLength,
    modelName: result.providerId ? `provider:${result.providerId}` : null,
    status: 'approved',
    createdBy: user.id,
  });

  return ok({ game, url: `/api/v1/games/${id}/raw` }, 201);
});

/** POST /admin/games —— 直接导入已有的单文件 HTML（例如 Game-Anything 生成的结果） */
gamesRoutes.post('/admin/games', async (c) => {
  const user = await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, importSchema);

  const html = extractHtml(input.html);
  if (!html) {
    throw new ApiError('VALIDATION_FAIL', 'HTML 里没有找到完整的文档（需要 <!DOCTYPE html> 或 <html> 开头，</html> 结尾）', 422);
  }
  let subjectId: string | null = null;
  if (input.subject_code) {
    const subject = await ports.repositories.subjects.findByIdOrCode(input.subject_code);
    if (!subject) throw new ApiError('NOT_FOUND', `科目不存在：${input.subject_code}`, 404);
    subjectId = subject.id;
  }
  const bytes = new TextEncoder().encode(html);
  if (bytes.byteLength > MAX_HTML_BYTES) {
    throw new ApiError('VALIDATION_FAIL', 'HTML 过大（超过 500KB）', 422);
  }
  const id = `game_${randomHex(8)}`;
  const r2Key = `games/${input.subject_code || 'general'}/${id}.html`;
  await ports.blob.put(r2Key, bytes.buffer as ArrayBuffer, { contentType: 'text/html; charset=utf-8' });
  const game = await ports.repositories.games.create({
    id,
    subjectId,
    subjectCode: input.subject_code ?? null,
    title: input.title,
    prompt: input.prompt || '手动导入的 HTML 游戏',
    htmlR2Key: r2Key,
    htmlSize: bytes.byteLength,
    modelName: 'manual_html',
    status: 'approved',
    createdBy: user.id,
  });
  return ok({ game, url: `/api/v1/games/${id}/raw` }, 201);
});

/** PATCH /admin/games/:id —— 改标题 / 状态 */
gamesRoutes.patch('/admin/games/:id', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const existing = await ports.repositories.games.findById(id);
  if (!existing) throw new ApiError('NOT_FOUND', '游戏不存在', 404);
  const input = await parseJson(c.req.raw, patchSchema);
  const game = await ports.repositories.games.update(id, input);
  return ok({ game });
});

/** DELETE /admin/games/:id —— 删除记录并清理 R2 文件 */
gamesRoutes.delete('/admin/games/:id', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const id = c.req.param('id');
  const existing = await ports.repositories.games.findById(id);
  if (!existing) throw new ApiError('NOT_FOUND', '游戏不存在', 404);
  await ports.repositories.games.remove(id);
  if (existing.html_r2_key) {
    try {
      await ports.blob.delete(existing.html_r2_key);
    } catch {
      // R2 删除失败不阻塞
    }
  }
  return ok({ id, removed: true });
});
