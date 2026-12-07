import { Hono } from 'hono';
import type { AppEnv } from './env';
import { fail, toResponse } from './lib/http';
import { healthHandler, healthRoutes } from './routes/health';
import { authRoutes } from './routes/auth';

const app = new Hono<AppEnv>();

app.get('/api/health', (c) => healthHandler(c.env));
app.route('/api/v1', healthRoutes);
app.route('/api/v1/auth', authRoutes);

app.notFound((c) => {
  const path = new URL(c.req.url).pathname;
  return fail('NOT_FOUND', `未找到接口 ${c.req.method} ${path}`);
});

app.onError((error) => toResponse(error));

export default {
  fetch: app.fetch,
};
