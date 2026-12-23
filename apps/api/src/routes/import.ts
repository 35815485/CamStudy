import { Hono } from 'hono';
import { importBatchRejectSchema, importReviewSchema, importTextSchema, importUrlSchema, questionCreateSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { SubjectRepository, SubjectRuleRecord } from '../ports';
import { ApiError, ok, parseJson } from '../lib/http';
import { requireRole } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { parseImportText } from '../services/importParser';
import { validateQuestionPayload } from '../services/questions';

export const importRoutes = new Hono<AppEnv>();

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;

/** 网页 HTML → 纯文本：去脚本/样式/标签，保留换行，便于按空行切块解析 */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/?(p|div|br|li|tr|h[1-6]|section|article)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCharCode(Number(code)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

async function fetchHtml(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'text/html,text/plain;q=0.9', 'user-agent': 'CamStudy/1.0 (+admin-import)' },
      redirect: 'follow',
    });
  } finally {
    clearTimeout(timer);
  }
}

/** 抓网页 HTML 并转纯文本；只读内容，不生成草稿 */
async function fetchPageText(rawUrl: string): Promise<{ pageUrl: URL; text: string }> {
  let pageUrl: URL;
  try {
    pageUrl = new URL(rawUrl);
  } catch {
    throw new ApiError('VALIDATION_FAIL', '网页 URL 不合法');
  }
  if (pageUrl.protocol !== 'http:' && pageUrl.protocol !== 'https:') {
    throw new ApiError('VALIDATION_FAIL', '网页 URL 只支持 http/https');
  }

  let html = '';
  try {
    const response = await fetchHtml(pageUrl.toString());
    if (!response.ok) throw new ApiError('FETCH_FAILED', `网页抓取失败：HTTP ${response.status}`, 502);
    const contentType = response.headers.get('content-type') ?? '';
    if (!/html|text\/plain/i.test(contentType)) {
      throw new ApiError('VALIDATION_FAIL', `链接不是网页（content-type=${contentType || '未知'}）；PDF 请用 PDF 上传`);
    }
    html = (await response.text()).slice(0, MAX_PAGE_BYTES);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('FETCH_FAILED', `网页抓取失败：${error instanceof Error ? error.message : '未知错误'}`, 502);
  }
  return { pageUrl, text: htmlToText(html) };
}

async function resolveSubject(
  subjects: SubjectRepository,
  key: { code?: string; id?: string },
): Promise<SubjectRuleRecord & { primaryQualification: string }> {
  const subject = await subjects.findByIdOrCode(key.code ?? key.id ?? '');
  if (!subject) throw new ApiError('NOT_FOUND', `科目 ${key.code ?? key.id} 不存在`);
  const qualifications = JSON.parse(subject.qualification_set_json) as string[];
  return { ...subject, primaryQualification: qualifications[0] ?? 'IGCSE' };
}

importRoutes.post('/import/text', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, importTextSchema);
  const subject = await resolveSubject(ports.repositories.subjects, { code: input.subject_code, id: input.subject_id });

  const defaults = {
    subject_id: subject.id,
    qualification: subject.primaryQualification,
    tier: null,
    source_type: input.question_kind === 'past_paper' ? 'past_paper' : 'import',
  };
  const parsed = parseImportText(input.text, input.target, defaults);
  if (parsed.length === 0) throw new ApiError('IMPORT_PARSE_FAILED', '没有解析出任何可用内容', 422);

  const jobId = input.job_id ?? `imp_${randomHex(8)}`;
  if (!input.job_id) {
    await ports.repositories.imports.createJob({ id: jobId, sourceType: input.source_type, submittedBy: user.id });
  } else {
    await ports.repositories.imports.updateJobStatus(jobId, 'parsed');
  }

  const drafts = [];
  for (const item of parsed) {
    const id = `draft_${randomHex(8)}`;
    const payload = { ...item.payload, subject_code: subject.code, parse_errors: item.parse_errors };
    await ports.repositories.imports.createDraft({
      id,
      jobId,
      draftType: item.draft_type,
      payloadJson: JSON.stringify(payload),
      sourceUrl: input.source_url ?? null,
    });
    drafts.push({ id, draft_type: item.draft_type, status: 'pending', payload, parse_errors: item.parse_errors });
  }

  return ok({ job_id: jobId, drafts_created: drafts.length, drafts }, 201);
});

/** 网页解析：只抓 HTML 转纯文本返回给文本框，不生成草稿；核对后再调用 /import/text 生成草稿 */
importRoutes.post('/import/page-text', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, importUrlSchema);
  const { text } = await fetchPageText(input.url);
  if (!text) throw new ApiError('IMPORT_PARSE_FAILED', '网页里没有可用的文本', 422);
  return ok({ text });
});

/** 网页 URL 导入：服务端抓 HTML → 转纯文本 → 与粘贴文本走同一套解析，只产出待审核草稿 */
importRoutes.post('/import/url', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, importUrlSchema);
  const subject = await resolveSubject(ports.repositories.subjects, { code: input.subject_code, id: input.subject_id });
  const { pageUrl, text } = await fetchPageText(input.url);
  const defaults = { subject_id: subject.id, qualification: subject.primaryQualification, tier: null, source_type: input.question_kind === 'past_paper' ? 'past_paper' : 'import' };
  const parsed = parseImportText(text, input.target, defaults);
  if (parsed.length === 0) throw new ApiError('IMPORT_PARSE_FAILED', '网页里没有解析出任何可用内容', 422);

  const jobId = `imp_${randomHex(8)}`;
  await ports.repositories.imports.createJob({ id: jobId, sourceType: 'url', submittedBy: user.id });
  const drafts = [];
  for (const item of parsed) {
    const id = `draft_${randomHex(8)}`;
    const payload = { ...item.payload, subject_code: subject.code, parse_errors: item.parse_errors };
    await ports.repositories.imports.createDraft({
      id,
      jobId,
      draftType: item.draft_type,
      payloadJson: JSON.stringify(payload),
      sourceUrl: pageUrl.toString(),
    });
    drafts.push({ id, draft_type: item.draft_type, status: 'pending', payload, parse_errors: item.parse_errors });
  }
  return ok({ job_id: jobId, drafts_created: drafts.length, drafts }, 201);
});

/** PDF 原文上传：只存对象存储 + key，文本提取由浏览器 pdf.js 完成后再调用 /import/text */
importRoutes.post('/import/file', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin', 'tutor']);
  const form = await c.req.raw.formData();
  const entry: unknown = form.get('file');
  if (!entry || typeof entry === 'string') throw new ApiError('VALIDATION_FAIL', '缺少 file 字段');
  const file = entry as { size: number; type: string; arrayBuffer(): Promise<ArrayBuffer> };
  if (file.size > MAX_PDF_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE', 'PDF 不得超过 5MB', 413);

  const jobId = `imp_${randomHex(8)}`;
  const r2Key = `imports/${jobId}/raw.pdf`;
  await ports.blob.put(r2Key, await file.arrayBuffer(), {
    contentType: file.type || 'application/pdf',
  });
  await ports.repositories.imports.createJob({
    id: jobId,
    sourceType: 'file',
    submittedBy: user.id,
    rawR2Key: r2Key,
  });

  return ok({ job_id: jobId, r2_key: r2Key, size: file.size, content_type: file.type || 'application/pdf' }, 201);
});

importRoutes.get('/import/jobs', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const repo = c.get('ports').repositories.imports;
  const rows = await repo.listJobs(100);
  const counts = await repo.countDraftsByStatus();
  return ok({
    jobs: rows.map((row) => ({
      ...row,
      draft_counts: counts
        .filter((count) => count.job_id === row.id)
        .reduce<Record<string, number>>((acc, count) => ({ ...acc, [count.status]: count.total }), {}),
    })),
  });
});

importRoutes.get('/import/drafts', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const status = new URL(c.req.url).searchParams.get('status');
  const rows = await c.get('ports').repositories.imports.listDrafts({ status: status ?? undefined, limit: 200 });
  return ok({
    drafts: rows.map((row) => ({
      ...row,
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
      payload_json: undefined,
    })),
  });
});

/** 批量驳回草稿：一次请求处理多条，避免逐条请求过慢 */
importRoutes.post('/admin/import-drafts/batch-reject', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, importBatchRejectSchema);
  const rejected = await ports.repositories.imports.rejectDrafts(input.ids, user.id, input.review_note ?? null);
  return ok({ rejected });
});

importRoutes.patch('/admin/import-drafts/:id', async (c) => {
  const ports = c.get('ports');
  const user = await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, importReviewSchema);
  const draft = await ports.repositories.imports.findDraft(c.req.param('id'));
  if (!draft) throw new ApiError('NOT_FOUND', '草稿不存在');
  if (draft.status !== 'pending') throw new ApiError('CONFLICT', '该草稿已审核');

  const payload = {
    ...(JSON.parse(draft.payload_json) as Record<string, unknown>),
    ...(input.payload_patch ?? {}),
  };

  if (input.action === 'reject') {
    await ports.repositories.imports.rejectDraft(draft.id, user.id, input.review_note ?? null);
    return ok({ id: draft.id, status: 'rejected' });
  }

  let createdId: string | null = null;

  if (draft.draft_type === 'question') {
    const parsed = questionCreateSchema.safeParse({ ...payload, status: undefined });
    if (!parsed.success) {
      throw new ApiError(
        'VALIDATION_FAIL',
        `草稿不能直接入库：${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`,
      );
    }
    await validateQuestionPayload(ports.repositories.subjects, parsed.data);
    createdId = `q_${randomHex(8)}`;
    const q = parsed.data;
    await ports.repositories.questions.insert({
      id: createdId,
      subject_id: q.subject_id,
      qualification: q.qualification,
      tier: q.tier ?? null,
      paper_type: q.paper_type,
      question_type: q.question_type,
      difficulty: q.difficulty ?? null,
      source_type: q.source_type ?? 'import',
      source_ref: q.source_ref ?? null,
      stem_en: q.stem_en,
      stem_zh: q.stem_zh,
      options_en_json: q.options_en_json ? JSON.stringify(q.options_en_json) : null,
      options_zh_json: q.options_zh_json ? JSON.stringify(q.options_zh_json) : null,
      correct_answer: q.correct_answer ?? null,
      marks_max: q.marks_max,
      mark_scheme_en_json: q.mark_scheme_en_json ? JSON.stringify(q.mark_scheme_en_json) : null,
      mark_scheme_zh_json: q.mark_scheme_zh_json ? JSON.stringify(q.mark_scheme_zh_json) : null,
      grading_mode: q.grading_mode,
      rubric_key: q.rubric_key ?? null,
      status: 'approved',
      created_by: user.id,
    });
  } else if (draft.draft_type === 'lo') {
    if (!input.unit_id || !input.code) throw new ApiError('VALIDATION_FAIL', '批准知识点草稿必须提供 unit_id 与 code');
    const unit = await ports.repositories.imports.findUnit(input.unit_id);
    if (!unit) throw new ApiError('NOT_FOUND', '单元不存在');
    createdId = `lo_${randomHex(8)}`;
    await ports.repositories.syllabus.insertLearningOutcome({
      id: createdId,
      unitId: input.unit_id,
      code: input.code,
      titleEn: String(payload.title_en ?? input.code),
      titleZh: String(payload.title_zh ?? ''),
      contentEn: String(payload.content_en ?? ''),
      contentZh: String(payload.content_zh ?? ''),
    });
  } else {
    if (!payload.term_en) throw new ApiError('VALIDATION_FAIL', '词条草稿缺少 term_en');
    createdId = `v_${randomHex(8)}`;
    await ports.repositories.imports.insertApprovedVocab({
      id: createdId,
      termEn: String(payload.term_en),
      termZh: (payload.term_zh as string | null | undefined) ?? null,
      definitionEn: (payload.definition_en as string | null | undefined) ?? null,
      definitionZh: (payload.definition_zh as string | null | undefined) ?? null,
      subjectCode: (payload.subject_code as string | null | undefined) ?? null,
    });
  }

  await ports.repositories.imports.approveDraft(draft.id, user.id, input.review_note ?? null, createdId);

  return ok({ id: draft.id, status: 'approved', created_id: createdId });
});

/** 供审核界面确认题目是否真的入库 */
importRoutes.get('/admin/import-drafts/:id', async (c) => {
  const ports = c.get('ports');
  await requireRole(c, ['admin', 'tutor']);
  const draft = await ports.repositories.imports.findDraft(c.req.param('id'));
  if (!draft) throw new ApiError('NOT_FOUND', '草稿不存在');
  // 用审核时记下的 created_id，不能取“全库最新导入题”，否则会指到别的草稿
  const relatedQuestionId = draft.draft_type === 'question' ? (draft.created_id ?? null) : null;
  return ok({
    draft: {
      ...draft,
      payload: JSON.parse(draft.payload_json) as Record<string, unknown>,
      payload_json: undefined,
    },
    related_question_id: relatedQuestionId,
  });
});
