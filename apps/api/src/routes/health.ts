import { Hono } from 'hono';
import type { AppEnv } from '../env';
import type { AppConfig } from '../ports';
import { ok } from '../lib/http';

export const healthRoutes = new Hono<AppEnv>();

/** 健康检查：/api/health 与 /api/v1/health 并存（P1-01） */
export function healthHandler(config: AppConfig): Response {
  return ok({
    status: 'ok',
    service: 'camstudy-api',
    env: config.appEnv,
    time: new Date().toISOString(),
  });
}

healthRoutes.get('/health', (c) => healthHandler(c.get('ports').config));
