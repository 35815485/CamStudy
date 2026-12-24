import { Hono } from 'hono';
import type { AppEnv } from './env';
import { createPorts } from './container';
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
import { resultRoutes } from './routes/results';
import { vocabRoutes } from './routes/vocab';
import { docRoutes } from './routes/docs';
import { importRoutes } from './routes/import';
import { paperRoutes } from './routes/papers';
import { aiRoutes } from './routes/ai';
import { adminLlmRoutes } from './routes/adminLlm';
import { adminTtsRoutes } from './routes/adminTts';
import { commandWordRoutes } from './routes/commandWords';
import { gradeBoundaryRoutes } from './routes/gradeBoundaries';
import { h5pRoutes } from './routes/h5p';
import { ragRoutes } from './routes/rag';
import { experimentRoutes } from './routes/experiments';
import { tutorRoutes } from './routes/tutor';
import { knowledgeRoutes } from './routes/knowledge';
import { gamesRoutes } from './routes/games';
import { runProviderHealthProbes } from './tasks/llmHealth';
import { runDailyReviewSchedule } from './tasks/reviewSchedule';
import { runVocabTtsBatchTask } from './tasks/vocabTtsBatch';

const app = new Hono<AppEnv>();

/** 入口只做三件事：读绑定 → 实例化依赖 → 转交路由（可移植性规范 4） */
app.use('*', async (c, next) => {
  c.set('ports', createPorts(c.env));
  await next();
});

app.get('/api/health', (c) => healthHandler(c.get('ports').config));
app.route('/api/v1', healthRoutes);
app.route('/api/v1/auth', authRoutes);
app.route('/api/v1', subjectRoutes);
app.route('/api/v1', subjectBuildRoutes);
app.route('/api/v1', syllabusRoutes);
app.route('/api/v1', questionRoutes);
app.route('/api/v1', examRoutes);
app.route('/api/v1', attemptRoutes);
app.route('/api/v1', errorRoutes);
app.route('/api/v1', resultRoutes);
app.route('/api/v1', vocabRoutes);
app.route('/api/v1', docRoutes);
app.route('/api/v1', importRoutes);
app.route('/api/v1', paperRoutes);
app.route('/api/v1', aiRoutes);
app.route('/api/v1', adminLlmRoutes);
app.route('/api/v1', adminTtsRoutes);
app.route('/api/v1', commandWordRoutes);
app.route('/api/v1', gradeBoundaryRoutes);
app.route('/api/v1', h5pRoutes);
app.route('/api/v1', ragRoutes);
app.route('/api/v1', experimentRoutes);
app.route('/api/v1', tutorRoutes);
app.route('/api/v1', knowledgeRoutes);
app.route('/api/v1', gamesRoutes);

app.notFound((c) => {
  const path = new URL(c.req.url).pathname;
  return fail('NOT_FOUND', `未找到接口 ${c.req.method} ${path}`);
});

app.onError((error) => toResponse(error));

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: AppEnv['Bindings'], ctx: ExecutionContext) {
    const ports = createPorts(env, ctx);
    if (event.cron === '0 1 * * *') {
      ctx.waitUntil(runDailyReviewSchedule(ports.repositories.errors));
    } else if (event.cron === '0 2 * * *') {
      // 每日 TTS 增量：按词频优先生成一批词汇音频（ttsBatchEnabled 开关控制）
      if (ports.config.ttsBatchEnabled) {
        ctx.waitUntil(runVocabTtsBatchTask(ports));
      }
    } else {
      ctx.waitUntil(runProviderHealthProbes(ports.llm));
    }
  },
};
