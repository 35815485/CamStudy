import { Hono } from 'hono';
import { llmProviderCreateSchema, llmProviderUpdateSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole } from '../lib/auth';

export const adminLlmRoutes = new Hono<AppEnv>();

adminLlmRoutes.get('/admin/llm/providers', async (c) => {
  await requireRole(c, ['admin']);
  return ok({ providers: await c.get('ports').llm.listProviders() });
});

adminLlmRoutes.post('/admin/llm/providers', async (c) => {
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, llmProviderCreateSchema);
  const provider = await c.get('ports').llm.createProvider(input);
  return ok({ provider }, 201);
});

adminLlmRoutes.patch('/admin/llm/providers/:id', async (c) => {
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, llmProviderUpdateSchema);
  const provider = await c.get('ports').llm.updateProvider(c.req.param('id'), input);
  if (!provider) throw new ApiError('NOT_FOUND', 'provider 不存在');
  return ok({ provider });
});

adminLlmRoutes.delete('/admin/llm/providers/:id', async (c) => {
  await requireRole(c, ['admin']);
  const deleted = await c.get('ports').llm.deleteProvider(c.req.param('id'));
  if (!deleted) throw new ApiError('NOT_FOUND', 'provider 不存在');
  return ok({ deleted: true });
});

adminLlmRoutes.post('/admin/llm/providers/:id/test', async (c) => {
  await requireRole(c, ['admin']);
  const id = c.req.param('id');
  try {
    const result = await c.get('ports').llm.testProvider(id);
    return ok(result);
  } catch (error) {
    throw new ApiError('NOT_FOUND', error instanceof Error ? error.message : 'provider 不存在');
  }
});

adminLlmRoutes.get('/admin/llm/logs', async (c) => {
  await requireRole(c, ['admin']);
  return ok({ logs: await c.get('ports').llm.listCallLogs(100) });
});

adminLlmRoutes.get('/admin/llm/health', async (c) => {
  await requireRole(c, ['admin']);
  return ok({ health: await c.get('ports').llm.listHealthLogs(100) });
});
