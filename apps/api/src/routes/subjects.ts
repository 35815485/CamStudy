import { Hono } from 'hono';
import { subjectQuerySchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseQuery } from '../lib/http';
import { requireRole } from '../lib/auth';
import { listSubjects, loadSubjectDetail } from '../services/subjects';
import { buildSubjectIndex } from '../services/subjectIndex';
import { buildSitemapUrl } from '../services/sitemap';

export const subjectRoutes = new Hono<AppEnv>();

/** 公开：按代码/ID 查科目详情，或列出科目 */
subjectRoutes.get('/subjects', async (c) => {
  const repo = c.get('ports').repositories.subjects;
  const params = Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const query = parseQuery(params, subjectQuerySchema);

  if (query.code || query.id) {
    const detail = await loadSubjectDetail(repo, { code: query.code, id: query.id });
    if (!detail) throw new ApiError('NOT_FOUND', `未找到科目 ${query.code ?? query.id}`);
    return ok(detail);
  }

  const subjects = await listSubjects(repo, { q: query.q, qualification: query.qualification });
  return ok({ subjects });
});

/** 管理员：列出代码索引里的全部科目代码（供下拉选择） */
subjectRoutes.get('/admin/subjects/index', async (c) => {
  await requireRole(c, ['admin']);
  const repo = c.get('ports').repositories.subjects;
  const rows = await repo.listCodeIndex();
  return ok({
    codes: rows.map((row) => ({
      code: row.code,
      title_en: row.title_en,
      site_section: row.site_section,
      status: row.status,
    })),
  });
});

/** 管理员：抓 sitemap 建代码索引（只建索引，不抓内容） */
subjectRoutes.post('/admin/subjects/index', async (c) => {
  await requireRole(c, ['admin']);
  const result = await buildSubjectIndex(
    c.get('ports').repositories.subjects,
    buildSitemapUrl(c.req.url),
  );
  return ok(result);
});
