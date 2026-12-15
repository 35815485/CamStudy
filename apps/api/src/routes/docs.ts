import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { ApiError, ok } from '../lib/http';
import { requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { allRows, firstRow, runSql } from '../adapters/d1/common';

export const docRoutes = new Hono<AppEnv>();

docRoutes.get('/docs', async (c) => {
  const user = await requireUser(c);
  const docs = await allRows<{
    id: string;
    title: string;
    char_count: number;
    created_at: string;
    updated_at: string;
  }>(
    c.env.DB,
    `SELECT id, title, length(content) AS char_count, created_at, updated_at
     FROM user_docs WHERE user_id = ? ORDER BY updated_at DESC`,
    [user.id],
  );
  return ok({ docs });
});

docRoutes.post('/docs', async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ title?: string; content?: string }>();
  const content = (body.content ?? '').replace(/\r\n/g, '\n').trim();
  if (content.length < 1) throw new ApiError('VALIDATION_FAIL', '内容不能为空');
  if (content.length > 100000) throw new ApiError('VALIDATION_FAIL', '内容不能超过 10 万字符，请拆成多个文档');
  const title = (body.title ?? '').trim().slice(0, 120) || '未命名文档';
  const id = `doc_${randomHex(10)}`;
  await runSql(
    c.env.DB,
    'INSERT INTO user_docs (id, user_id, title, content) VALUES (?, ?, ?, ?)',
    [id, user.id, title, content],
  );
  const doc = await firstRow<{ id: string; title: string; content: string; created_at: string; updated_at: string }>(
    c.env.DB,
    'SELECT id, title, content, created_at, updated_at FROM user_docs WHERE id = ?',
    [id],
  );
  return ok({ doc }, 201);
});

docRoutes.get('/docs/:id', async (c) => {
  const user = await requireUser(c);
  const doc = await firstRow<{ id: string; title: string; content: string; created_at: string; updated_at: string }>(
    c.env.DB,
    'SELECT id, title, content, created_at, updated_at FROM user_docs WHERE id = ? AND user_id = ?',
    [c.req.param('id'), user.id],
  );
  if (!doc) throw new ApiError('NOT_FOUND', '文档不存在');
  return ok({ doc });
});

docRoutes.delete('/docs/:id', async (c) => {
  const user = await requireUser(c);
  const existing = await firstRow<{ id: string }>(
    c.env.DB,
    'SELECT id FROM user_docs WHERE id = ? AND user_id = ?',
    [c.req.param('id'), user.id],
  );
  if (!existing) throw new ApiError('NOT_FOUND', '文档不存在');
  await runSql(c.env.DB, 'DELETE FROM user_docs WHERE id = ? AND user_id = ?', [existing.id, user.id]);
  return ok({ deleted: true });
});
