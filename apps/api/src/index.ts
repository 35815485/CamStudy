import { Hono } from 'hono';
import type { AppEnv } from './env';
import { fail, toResponse } from './lib/http';
import { healthHandler, healthRoutes } from './routes/health';
import { authRoutes } from './routes/auth';
import { subjectRoutes } from './routes/subjects';
import { subjectBuildRoutes } from './routes/subjectBuild';
import { syllabusRoutes } from './routes/syllabus';
import { questionRoutes } from './routes/questions';
import { examRoutes } from './routes/exams';
import { attemptRoutes } from './routes/attempts';
import { errorRoutes } from './routes/errors';
import { vocabRoutes } from './routes/vocab';
import { importRoutes } from './routes/import';
import { paperRoutes } from './routes/papers';
import { aiRoutes } from './routes/ai';
import { adminLlmRoutes } from './routes/adminLlm';
import { runProviderHealthProbes } from './cron/llmHealth';

const app = new Hono<AppEnv>();

app.get('/api/health', (c) => healthHandler(c.env));
app.route('/api/v1', healthRoutes);
app.route('/api/v1/auth', authRoutes);
app.route('/api/v1', subjectRoutes);
app.route('/api/v1', subjectBuildRoutes);
app.route('/api/v1', syllabusRoutes);
app.route('/api/v1', questionRoutes);
app.route('/api/v1', examRoutes);
app.route('/api/v1', attemptRoutes);
app.route('/api/v1', errorRoutes);
app.route('/api/v1', vocabRoutes);
app.route('/api/v1', importRoutes);
app.route('/api/v1', paperRoutes);
app.route('/api/v1', aiRoutes);
app.route('/api/v1', adminLlmRoutes);

app.notFound((c) => {
  const path = new URL(c.req.url).pathname;
  return fail('NOT_FOUND', `未找到接口 ${c.req.method} ${path}`);
});

app.onError((error) => toResponse(error));

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: AppEnv['Bindings'], ctx: ExecutionContext) {
    ctx.waitUntil(runProviderHealthProbes(env));
  },
};
