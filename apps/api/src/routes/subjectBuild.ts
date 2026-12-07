import { Hono } from 'hono';
import { buildDraftSubmitSchema, buildDraftUpdateSchema, buildStartSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole } from '../lib/auth';
import {
  getBuildJob,
  jobView,
  publishBuild,
  startBuild,
  submitBuildDraft,
  updateBuildDraft,
} from '../services/subjectBuild';

export const subjectBuildRoutes = new Hono<AppEnv>();

/** 建档任务列表（管理员），可按代码过滤 */
subjectBuildRoutes.get('/admin/subjects/build', async (c) => {
  await requireRole(c, ['admin']);
  const code = new URL(c.req.url).searchParams.get('code');
  const rows = await c.get('ports').repositories.build.list({ code: code ?? undefined, limit: 50 });
  return ok({ jobs: rows.map((row) => jobView(row)) });
});

/** M13 第一步：输入代码 → 索引命中 → 抓主页 → 取 syllabus PDF → 存 R2 → 建任务 */
subjectBuildRoutes.post('/admin/subjects/:code/build', async (c) => {
  const ports = c.get('ports');
  const admin = await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, buildStartSchema);
  const result = await startBuild(ports, {
    code: c.req.param('code'),
    homepageUrl: input.homepage_url,
    syllabusUrl: input.syllabus_url,
    version: input.version,
    adminId: admin.id,
  });
  return ok({ build: result }, 201);
});

/** M13 任务详情：含解析草稿与人工确认后的版本 */
subjectBuildRoutes.get('/admin/subjects/build/:jobId', async (c) => {
  await requireRole(c, ['admin']);
  const job = await getBuildJob(c.get('ports').repositories.build, c.req.param('jobId'));
  return ok({ job: jobView(job) });
});

/** 管理员取回 syllabus PDF 原文，供浏览器 pdf.js 解析；不提供公开直链 */
subjectBuildRoutes.get('/admin/subjects/build/:jobId/file', async (c) => {
  const ports = c.get('ports');
  await requireRole(c, ['admin']);
  const job = await getBuildJob(ports.repositories.build, c.req.param('jobId'));
  if (!job.syllabus_r2_key) throw new ApiError('NOT_FOUND', '该任务没有 syllabus 文件');
  const object = await ports.blob.get(job.syllabus_r2_key);
  if (!object) throw new ApiError('NOT_FOUND', 'R2 中找不到 syllabus 文件');
  return new Response(object.body, {
    headers: {
      'content-type': 'application/pdf',
      'cache-control': 'no-store',
      'content-disposition': `inline; filename="${job.subject_code}-syllabus.pdf"`,
    },
  });
});

/** M13 第二步：浏览器 pdf.js 抽出的文本回传，生成 LO / 试卷表草稿 */
subjectBuildRoutes.post('/admin/subjects/build/:jobId/draft', async (c) => {
  const ports = c.get('ports');
  await requireRole(c, ['admin']);
  const job = await getBuildJob(ports.repositories.build, c.req.param('jobId'));
  const input = await parseJson(c.req.raw, buildDraftSubmitSchema);
  const draft = await submitBuildDraft(ports, job, input.text);
  return ok({
    job_id: job.id,
    status: 'parsed',
    draft,
    counts: {
      units: draft.units.length,
      los: draft.units.reduce((sum, unit) => sum + unit.los.length, 0),
      papers: draft.papers.length,
      paper_combos: draft.paper_combos.length,
    },
  });
});

/** M13 第三步：人工修订草稿（单元/LO/试卷表/卷组） */
subjectBuildRoutes.patch('/admin/subjects/build/:jobId', async (c) => {
  const ports = c.get('ports');
  await requireRole(c, ['admin']);
  const job = await getBuildJob(ports.repositories.build, c.req.param('jobId'));
  const input = await parseJson(c.req.raw, buildDraftUpdateSchema);
  const draft = await updateBuildDraft(ports.repositories.build, job, input);
  return ok({ job_id: job.id, status: 'previewed', draft });
});

/** M13 第四步：人工确认后发布（写 units / LOs / 试卷表 / 卷组） */
subjectBuildRoutes.post('/admin/subjects/build/:jobId/publish', async (c) => {
  const ports = c.get('ports');
  const admin = await requireRole(c, ['admin']);
  const job = await getBuildJob(ports.repositories.build, c.req.param('jobId'));
  if (job.status === 'published') throw new ApiError('CONFLICT', '该建档任务已发布');
  const result = await publishBuild(ports, job, admin.id);
  return ok(result);
});
