import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Role } from '@camstudy/shared';
import type { AppEnv, Env } from '../env';
import { ApiError } from './http';
import { hmacHex, randomHex, sha256Hex } from './crypto';

export interface SessionUser {
  id: string;
  role: Role;
  email: string;
  name_en: string | null;
  name_zh: string | null;
  prefs: Record<string, unknown>;
}

const COOKIE_NAME = 'sid';

interface UserRow {
  id: string;
  role: Role;
  email: string;
  name_en: string | null;
  name_zh: string | null;
  status: string;
  prefs_json: string | null;
}

function toSessionUser(row: UserRow): SessionUser {
  let prefs: Record<string, unknown> = {};
  try {
    prefs = row.prefs_json ? (JSON.parse(row.prefs_json) as Record<string, unknown>) : {};
  } catch {
    prefs = {};
  }
  return { id: row.id, role: row.role, email: row.email, name_en: row.name_en, name_zh: row.name_zh, prefs };
}

/** 会话 token 只以 sha256 形式入库；Cookie 值额外带 HMAC 签名，防篡改 */
export async function createSession(env: Env, userId: string): Promise<string> {
  if (!env.SESSION_SECRET) throw new ApiError('INTERNAL', '缺少 SESSION_SECRET 配置');
  const token = randomHex(32);
  const signature = await hmacHex(env.SESSION_SECRET, token);
  const ttlHours = Number(env.SESSION_TTL_HOURS ?? '168');
  const expiresAt = new Date(Date.now() + ttlHours * 3600_000).toISOString();
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(tokenHash, userId, expiresAt)
    .run();
  return `${token}.${signature}`;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 返回 Set-Cookie 头内容；因为路由统一返回自建 Response，这里直接拼串而不依赖 Context 头合并 */
export function buildSessionCookie(c: Context<AppEnv>, value: string): string {
  const ttlHours = Number(c.env.SESSION_TTL_HOURS ?? '168');
  const attrs = [`sid=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${ttlHours * 3600}`];
  if (c.env.APP_ENV === 'production') attrs.push('Secure');
  return attrs.join('; ');
}

export function buildClearCookie(): string {
  return 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
}

export async function getSessionUser(c: Context<AppEnv>): Promise<SessionUser | null> {
  const raw = getCookie(c, COOKIE_NAME);
  if (!raw) return null;
  const [token, signature] = raw.split('.');
  if (!token || !signature) return null;
  if (!c.env.SESSION_SECRET) return null;
  const expected = await hmacHex(c.env.SESSION_SECRET, token);
  if (!safeEqual(signature, expected)) return null;

  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.role, u.email, u.name_en, u.name_zh, u.status, u.prefs_json, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
  )
    .bind(tokenHash)
    .first<UserRow & { expires_at: string }>();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(tokenHash).run();
    return null;
  }
  if (row.status !== 'active') return null;
  return toSessionUser(row);
}

export async function requireUser(c: Context<AppEnv>): Promise<SessionUser> {
  const user = await getSessionUser(c);
  if (!user) throw new ApiError('UNAUTHORIZED', '请先登录');
  return user;
}

/** 权限三分：admin / tutor / student，role 只从会话查表，不信任前端 */
export async function requireRole(c: Context<AppEnv>, roles: Role[]): Promise<SessionUser> {
  const user = await requireUser(c);
  if (!roles.includes(user.role)) throw new ApiError('FORBIDDEN', '没有权限执行该操作');
  return user;
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const raw = getCookie(c, COOKIE_NAME);
  if (!raw) return;
  const [token] = raw.split('.');
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  await c.env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(tokenHash).run();
}

export async function getUserById(env: Env, id: string): Promise<SessionUser | null> {
  const row = await env.DB.prepare(
    'SELECT id, role, email, name_en, name_zh, status, prefs_json FROM users WHERE id = ?',
  )
    .bind(id)
    .first<UserRow>();
  return row ? toSessionUser(row) : null;
}
