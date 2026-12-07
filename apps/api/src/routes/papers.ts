import { Hono } from 'hono';
import { paperFetchSchema, paperPreviewSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole } from '../lib/auth';
import { randomHex, toHex } from '../lib/crypto';

/**
 * M14 真题手动抓取（版权红线，见 SPEC 1.3 / AGENT_NOTES 2）：
 * - 只允许管理员逐份手动触发，必须勾选合规声明；
 * - 每次抓取完整留痕（操作人/时间/URL/R2 key/hash/声明）；
 * - 只支持单条 URL，禁止批量；总开关默认关闭并限速；
 * - 原始 PDF 仅管理员可取，不提供公开外链，可一键删除。
 */

export const paperRoutes = new Hono<AppEnv>();

const MAX_PAPER_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 25_000;

interface PaperJobRow {
  id: string;
  admin_id: string;
  subject_code: string;
  exam_year: number | null;
  series: string | null;
  paper: string | null;
  variant: string | null;
  source_url: string;
  r2_key: string | null;
  hash: string | null;
  declaration_accepted: number;
  status: string;
  content_type: string | null;
  size_bytes: number | null;
  file_name: string | null;
  created_at: string;
}

function assertFetchableUrl(value: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ApiError('VALIDATION_FAIL', `${label} 不是合法 URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ApiError('VALIDATION_FAIL', `${label} 只支持 http/https`);
  }
  return url;
}

async function fetchWithTimeout(url: string, accept: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { accept, 'user-agent': 'CamStudy/1.0 (+admin-manual-fetch)' },
      redirect: 'follow',
    });
  } finally {
    clearTimeout(timer);
  }
}

function jobView(row: PaperJobRow) {
  return {
    id: row.id,
    admin_id: row.admin_id,
    subject_code: row.subject_code,
    exam_year: row.exam_year,
    series: row.series,
    paper: row.paper,
    variant: row.variant,
    source_url: row.source_url,
    r2_key: row.r2_key,
    hash: row.hash,
    declaration_accepted: Boolean(row.declaration_accepted),
    status: row.status,
    content_type: row.content_type,
    size_bytes: row.size_bytes,
    file_name: row.file_name,
    created_at: row.created_at,
  };
}

/** 抓取留痕列表（管理员） */
paperRoutes.get('/admin/papers', async (c) => {
  await requireRole(c, ['admin']);
  const params = new URL(c.req.url).searchParams;
  const code = params.get('subject_code');
  const statement = c.env.DB.prepare(
    `SELECT * FROM paper_fetch_jobs ${code ? 'WHERE subject_code = ?' : ''} ORDER BY created_at DESC LIMIT 100`,
  );
  const rows = code ? await statement.bind(code).all<PaperJobRow>() : await statement.all<PaperJobRow>();
  return ok({ papers: (rows.results ?? []).map((row) => jobView(row)) });
});

/** 列候选（只读页面链接，不下载文件） */
paperRoutes.post('/papers/preview', async (c) => {
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, paperPreviewSchema);
  const pageUrl = assertFetchableUrl(input.source_url, 'source_url').toString();

  let html = '';
  try {
    const response = await fetchWithTimeout(pageUrl, 'text/html');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    html = await response.text();
  } catch (error) {
    throw new ApiError('FETCH_FAILED', `读取页面失败：${error instanceof Error ? error.message : '未知错误'}`, 502);
  }

  const seen = new Set<string>();
  const candidates: Array<{ url: string; name: string }> = [];
  for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    const href = match[1].replace(/&amp;/g, '&');
    if (!/\.pdf(\?|#|$)/i.test(href)) continue;
    let absolute: string;
    try {
      absolute = new URL(href, pageUrl).toString();
    } catch {
      continue;
    }
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    const name = decodeURIComponent(absolute.split('/').pop() ?? absolute);
    candidates.push({ url: absolute, name });
    if (candidates.length >= 100) break;
  }

  return ok({ subject_code: input.subject_code, source_url: pageUrl, candidates });
});

/** 逐份抓取：必须单 URL + 合规勾选 + 总开关 + 限速，全部留痕 */
paperRoutes.post('/papers/fetch', async (c) => {
  const admin = await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, paperFetchSchema);

  // D1：未勾选合规声明时，连网络请求都不发起
  if (input.compliance_confirm !== true) {
    throw new ApiError('COMPLIANCE_REQUIRED', '必须勾选合规声明后才能抓取', 400);
  }
  if ((c.env.PAPER_FETCH_ENABLED ?? 'false') !== 'true') {
    throw new ApiError('PAPER_FETCH_DISABLED', '真题抓取总开关未开启（PAPER_FETCH_ENABLED）', 403);
  }

  // 限速：同一管理员两次抓取之间至少间隔 PAPER_FETCH_MIN_INTERVAL_SEC 秒
  const intervalSec = Number(c.env.PAPER_FETCH_MIN_INTERVAL_SEC ?? '30');
  const last = await c.env.DB.prepare(
    'SELECT created_at FROM paper_fetch_jobs WHERE admin_id = ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(admin.id)
    .first<{ created_at: string }>();
  if (last && intervalSec > 0) {
    const lastMs = new Date(`${last.created_at.replace(' ', 'T')}Z`).getTime();
    const elapsed = (Date.now() - lastMs) / 1000;
    if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < intervalSec) {
      throw new ApiError(
        'RATE_LIMITED',
        `抓取过于频繁，请在 ${Math.ceil(intervalSec - elapsed)} 秒后重试`,
        429,
      );
    }
  }

  const pdfUrl = assertFetchableUrl(input.source_url, 'source_url').toString();
  let bytes: ArrayBuffer;
  let contentType = 'application/pdf';
  try {
    const response = await fetchWithTimeout(pdfUrl, 'application/pdf');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    contentType = response.headers.get('content-type') ?? 'application/octet-stream';
    const length = Number(response.headers.get('content-length') ?? '0');
    if (length > MAX_PAPER_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE', '真题 PDF 超过 25MB', 413);
    bytes = await response.arrayBuffer();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('FETCH_FAILED', `下载失败：${error instanceof Error ? error.message : '未知错误'}`, 502);
  }

  if (bytes.byteLength === 0) throw new ApiError('FETCH_FAILED', '下载到的文件为空', 502);
  if (bytes.byteLength > MAX_PAPER_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE', '真题 PDF 超过 25MB', 413);
  if (!/pdf/i.test(contentType)) {
    throw new ApiError('VALIDATION_FAIL', `目标不是 PDF（content-type=${contentType}），已拒绝入库`, 422);
  }

  const hash = toHex(await crypto.subtle.digest('SHA-256', bytes));
  const jobId = `pf_${randomHex(8)}`;
  const r2Key = `papers/${input.subject_code}/${jobId}.pdf`;
  await c.env.BUCKET.put(r2Key, bytes, { httpMetadata: { contentType: 'application/pdf' } });

  const fileName = input.file_name ?? decodeURIComponent(pdfUrl.split('/').pop() ?? `${jobId}.pdf`);
  await c.env.DB.prepare(
    `INSERT INTO paper_fetch_jobs (id, admin_id, subject_code, exam_year, series, paper, variant, source_url,
      r2_key, hash, declaration_accepted, status, content_type, size_bytes, file_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,1, 'fetched', ?,?,?)`,
  )
    .bind(
      jobId,
      admin.id,
      input.subject_code,
      input.exam_year ?? null,
      input.series ?? null,
      input.paper ?? null,
      input.variant ?? null,
      pdfUrl,
      r2Key,
      hash,
      contentType,
      bytes.byteLength,
      fileName,
    )
    .run();

  return ok(
    {
      paper: {
        id: jobId,
        subject_code: input.subject_code,
        source_url: pdfUrl,
        r2_key: r2Key,
        hash,
        size_bytes: bytes.byteLength,
        content_type: contentType,
        declaration_accepted: true,
        status: 'fetched',
      },
    },
    201,
  );
});

/** 原始真题只允许管理员取回（D4：学生 403），且不提供公开直链 */
paperRoutes.get('/papers/:id/file', async (c) => {
  await requireRole(c, ['admin']);
  const job = await c.env.DB.prepare('SELECT * FROM paper_fetch_jobs WHERE id = ?')
    .bind(c.req.param('id'))
    .first<PaperJobRow>();
  if (!job) throw new ApiError('NOT_FOUND', '抓取记录不存在');
  if (!job.r2_key) throw new ApiError('NOT_FOUND', '该记录没有文件');
  const object = await c.env.BUCKET.get(job.r2_key);
  if (!object) throw new ApiError('NOT_FOUND', 'R2 中找不到文件');

  return new Response(object.body, {
    headers: {
      'content-type': job.content_type ?? 'application/pdf',
      'cache-control': 'no-store',
      'content-disposition': `inline; filename="${job.file_name ?? `${job.id}.pdf`}"`,
    },
  });
});

/** 一键删除：R2 文件 + 由该来源派生的草稿 + 留痕记录（D5） */
paperRoutes.delete('/papers/:id', async (c) => {
  await requireRole(c, ['admin']);
  const job = await c.env.DB.prepare('SELECT * FROM paper_fetch_jobs WHERE id = ?')
    .bind(c.req.param('id'))
    .first<PaperJobRow>();
  if (!job) throw new ApiError('NOT_FOUND', '抓取记录不存在');

  if (job.r2_key) await c.env.BUCKET.delete(job.r2_key);

  const drafts = await c.env.DB.prepare('SELECT COUNT(*) AS total FROM import_drafts WHERE source_url = ?')
    .bind(job.source_url)
    .first<{ total: number }>();
  await c.env.DB.prepare('DELETE FROM import_drafts WHERE source_url = ?').bind(job.source_url).run();
  await c.env.DB.prepare('DELETE FROM paper_fetch_jobs WHERE id = ?').bind(job.id).run();

  return ok({ id: job.id, r2_deleted: Boolean(job.r2_key), drafts_deleted: Number(drafts?.total ?? 0) });
});
