import { Hono } from 'hono';
import { loginSchema, registerSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { DuplicateUsernameError } from '../ports';
import { ApiError, ok, parseJson } from '../lib/http';
import { pbkdf2Hash, randomHex } from '../lib/crypto';
import { firstRow } from '../adapters/d1/common';
import {
  buildClearCookie,
  buildSessionCookie,
  createSession,
  destroySession,
  getUserById,
  requireUser,
} from '../lib/auth';

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/register', async (c) => {
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, registerSchema);
  const salt = randomHex(16);
  const hash = await pbkdf2Hash(input.password, salt, ports.config.pbkdf2Iterations);
  const id = `usr_${randomHex(8)}`;
  // email 可选：前端标签写"邮箱（可选）"，DB 有 NOT NULL + UNIQUE
  // 用户跳过邮箱时生成唯一占位符，避免 NOT NULL 和 UNIQUE 冲突
  const rawEmail = input.email?.trim().toLowerCase();
  const email = rawEmail && rawEmail.length > 0 ? rawEmail : `none_${input.username}@camstudy.local`;
  try {
    await ports.repositories.auth.createStudent({
      id,
      username: input.username,
      email,
      nameEn: input.name_en ?? null,
      nameZh: input.name_zh ?? null,
      pwdHash: hash,
      pwdSalt: salt,
    });
  } catch (error) {
    if (error instanceof DuplicateUsernameError) throw new ApiError('CONFLICT', '该用户名已注册');
    throw error;
  }
  const user = await getUserById(ports.repositories.auth, id);
  const session = await createSession(ports, id);
  return ok({ user }, 201, { 'Set-Cookie': buildSessionCookie(ports.config, session) });
});

authRoutes.post('/login', async (c) => {
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, loginSchema);
  // 兼容：用户可能输 email 也可能输 username，统一按 login 字段查
  const row = await ports.repositories.auth.findAuthByLogin(input.username);
  if (!row) throw new ApiError('UNAUTHORIZED', '用户名或密码错误');
  const hash = await pbkdf2Hash(input.password, row.pwd_salt, ports.config.pbkdf2Iterations);
  if (hash !== row.pwd_hash) throw new ApiError('UNAUTHORIZED', '用户名或密码错误');
  if (row.status !== 'active') throw new ApiError('FORBIDDEN', '账号已被停用');

  const session = await createSession(ports, row.id);
  const user = await getUserById(ports.repositories.auth, row.id);
  return ok({ user }, 200, { 'Set-Cookie': buildSessionCookie(ports.config, session) });
});

authRoutes.post('/logout', async (c) => {
  await destroySession(c);
  return ok({}, 200, { 'Set-Cookie': buildClearCookie() });
});

authRoutes.get('/me', async (c) => {
  const user = await requireUser(c);
  return ok({ user });
});

/** 极简单 D1 test — 彻底排查 */
authRoutes.get('/ping-db', async (c) => {
  const db = c.env.DB;
  const info: Record<string, unknown> = {};

  // 1. raw .first()
  info.first = db.prepare('SELECT COUNT(*) as cnt FROM users').first();

  // 2. raw .all()
  info.all = db.prepare('SELECT COUNT(*) as cnt FROM users').all();

  // 3. .run() SELECT 1 (会报错，run 不支持 SELECT)
  try { info.run = db.prepare('SELECT 1').run(); } catch (e) { info.runFAIL = String(e); }

  // 4. .exec()
  try { info.exec = db.exec('SELECT COUNT(*) as cnt FROM users'); } catch (e) { info.execFAIL = String(e); }

  // 5. D1Database 本身的方法
  info.dbProto = Object.getOwnPropertyNames(Object.getPrototypeOf(db));

  return ok(info);
});
