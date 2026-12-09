import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Role } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { AppConfig, AppPorts, AuthRepository, UserProfileRow } from '../ports';
import { ApiError } from './http';
import { hmacHex, randomHex, sha256Hex } from './crypto';

export interface SessionUser {
  id: string;
  role: Role;
  username: string;
  email: string | null;
  name_en: string | null;
  name_zh: string | null;
  prefs: Record<string, unknown>;
}

const COOKIE_NAME = 'sid';

function toSessionUser(row: UserProfileRow): SessionUser {
  let prefs: Record<string, unknown> = {};
  try {
    prefs = row.prefs_json ? (JSON.parse(row.prefs_json) as Record<string, unknown>) : {};
  } catch {
    prefs = {};
  }
  return {
    id: row.id,
    role: row.role as Role,
    username: row.username,
    email: row.email,
    name_en: row.name_en,
    name_zh: row.name_zh,
    prefs,
  };
}

/** 会话 token 只以 sha256 形式入库；Cookie 值额外带 HMAC 签名，防篡改 */
export async function createSession(ports: AppPorts, userId: string): Promise<string> {
  if (!ports.config.sessionSecret) throw new ApiError('INTERNAL', '缺少 SESSION_SECRET 配置');
  const token = randomHex(32);
  const signature = await hmacHex(ports.config.sessionSecret, token);
  const expiresAt = new Date(Date.now() + ports.config.sessionTtlHours * 3600_000).toISOString();
  const tokenHash = await sha256Hex(token);
  await ports.repositories.auth.createSession(tokenHash, userId, expiresAt);
  return `${token}.${signature}`;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 返回 Set-Cookie 头内容；因为路由统一返回自建 Response，这里直接拼串而不依赖 Context 头合并 */
export function buildSessionCookie(config: AppConfig, value: string): string {
  const attrs = [`sid=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${config.sessionTtlHours * 3600}`];
  if (config.appEnv === 'production') attrs.push('Secure');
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
  const { config, repositories } = c.get('ports');
  if (!config.sessionSecret) return null;
  const expected = await hmacHex(config.sessionSecret, token);
  if (!safeEqual(signature, expected)) return null;

  const tokenHash = await sha256Hex(token);
  const row = await repositories.auth.findSessionWithUser(tokenHash);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await repositories.auth.deleteSession(tokenHash);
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
  await c.get('ports').repositories.auth.deleteSession(tokenHash);
}

export async function getUserById(repo: AuthRepository, id: string): Promise<SessionUser | null> {
  const row = await repo.findProfileById(id);
  return row ? toSessionUser(row) : null;
}
