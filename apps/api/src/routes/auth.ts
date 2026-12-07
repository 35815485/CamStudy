import { Hono } from 'hono';
import { loginSchema, registerSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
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

interface UserAuthRow {
  id: string;
  role: string;
  email: string;
  status: string;
  pwd_hash: string;
  pwd_salt: string;
}

function iterations(env: AppEnv['Bindings']): number {
  const parsed = Number(env.PBKDF2_ITERATIONS ?? '100000');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 100_000;
}

authRoutes.post('/register', async (c) => {
  const input = await parseJson(c.req.raw, registerSchema);
  const salt = randomHex(16);
  const hash = await pbkdf2Hash(input.password, salt, iterations(c.env));
  const id = `usr_${randomHex(8)}`;
  try {
    await c.env.DB.prepare(
      `INSERT INTO users (id, role, email, name_en, name_zh, pwd_hash, pwd_salt)
       VALUES (?, 'student', ?, ?, ?, ?, ?)`,
    )
      .bind(id, input.email, input.name_en ?? null, input.name_zh ?? null, hash, salt)
      .run();
  } catch (error) {
    if (String(error).toUpperCase().includes('UNIQUE')) throw new ApiError('CONFLICT', '该邮箱已注册');
    throw error;
  }
  const user = await getUserById(c.env, id);
  const session = await createSession(c.env, id);
  return ok({ user }, 201, { 'Set-Cookie': buildSessionCookie(c, session) });
});

authRoutes.post('/login', async (c) => {
  const input = await parseJson(c.req.raw, loginSchema);
  const row = await c.env.DB.prepare(
    'SELECT id, role, email, status, pwd_hash, pwd_salt FROM users WHERE email = ?',
  )
    .bind(input.email)
    .first<UserAuthRow>();
  if (!row) throw new ApiError('UNAUTHORIZED', '邮箱或密码错误');
  const hash = await pbkdf2Hash(input.password, row.pwd_salt, iterations(c.env));
  if (hash !== row.pwd_hash) throw new ApiError('UNAUTHORIZED', '邮箱或密码错误');
  if (row.status !== 'active') throw new ApiError('FORBIDDEN', '账号已被停用');

  const session = await createSession(c.env, row.id);
  const user = await getUserById(c.env, row.id);
  return ok({ user }, 200, { 'Set-Cookie': buildSessionCookie(c, session) });
});

authRoutes.post('/logout', async (c) => {
  await destroySession(c);
  return ok({}, 200, { 'Set-Cookie': buildClearCookie() });
});

authRoutes.get('/me', async (c) => {
  const user = await requireUser(c);
  return ok({ user });
});
