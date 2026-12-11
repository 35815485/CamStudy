import { Hono } from 'hono';
import { loginSchema, registerSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { DuplicateUsernameError } from '../ports';
import { ApiError, ok, parseJson } from '../lib/http';
import { pbkdf2Hash, randomHex } from '../lib/crypto';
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

/** 极度临时诊断：直接看 D1 .first() 在 users 表返回什么 */
authRoutes.get('/d1-debug', async (c) => {
  const secret = new URL(c.req.url).searchParams.get('secret');
  if (secret !== 'camstudy-debug-2026') throw new ApiError('FORBIDDEN', 'bad secret');
  const db = c.env.DB;
  const info: Record<string, unknown> = {};

  // 直接 .first() 查 seedadmin007
  const stmt1 = db.prepare("SELECT id, role, username FROM users WHERE username='seedadmin007'");
  const raw1 = stmt1.first();
  info.seedDirectFirst = raw1;
  info.seedDirectFirstType = typeof raw1;
  if (raw1 && typeof raw1 === 'object') {
    info.seedDirectFirstKeys = Object.keys(raw1 as object);
  } else {
    info.seedDirectFirstKeys = 'not object';
  }
  info.seedDirectFirstBool = !!raw1;
  info.seedDirectFirstJsonLen = JSON.stringify(raw1).length;

  // .all() 查
  const rawAll = db.prepare("SELECT id FROM users LIMIT 1").all();
  info.userDirectAll = rawAll;
  info.userDirectAllType = typeof rawAll;
  if (rawAll && typeof rawAll === 'object') {
    info.userDirectAllKeys = Object.keys(rawAll as object);
  }

  // 用 firstRow helper 查
  const ports = c.get('ports');
  const user = await ports.repositories.auth.findAuthByLogin('seedadmin007');
  info.helperResult = user;
  info.helperResultType = typeof user;
  info.helperResultBool = !!user;

  return ok(info);
});
