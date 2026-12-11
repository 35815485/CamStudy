import { Hono } from 'hono';
import type { AppEnv } from '../env';
import type { AppConfig } from '../ports';
import { ok } from '../lib/http';

export const healthRoutes = new Hono<AppEnv>();

/** 健康检查：/api/health 与 /api/v1/health 并存（P1-01） */
export function healthHandler(config: AppConfig): Response {
  const secretSet = Boolean(config.sessionSecret) && config.sessionSecret.length >= 8;
  return ok({
    status: 'ok',
    service: 'camstudy-api',
    env: config.appEnv,
    time: new Date().toISOString(),
    // 只返回状态和长度，永不返回 secret 值
    session_secret: {
      set: secretSet,
      length: config.sessionSecret.length,
    },
  });
}

healthRoutes.get('/health', (c) => healthHandler(c.get('ports').config));
