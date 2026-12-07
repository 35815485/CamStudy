import type { Env } from '../env';
import { ApiError } from '../lib/http';
import { randomHex, toHex } from '../lib/crypto';

/**
 * M13 科目代码建档流水线（服务端只做 I/O 与结构化字段提取，PDF 解析在浏览器 pdf.js 完成）：
 * 输入代码 → 索引命中 → 抓主页 → 取 syllabus PDF → 存 R2 → 浏览器解析投稿 → 生成草稿
 * → 人工确认 paper_combos → 发布（写 units / learning_outcomes / subject_papers / paper_combos）。
 * 版权红线：只存 PDF 供解析，不搬运官方正文；新 LO 一律 pending，审核后才可见。
 */

export interface BuildDraftLo {
  code: string;
  title_en: string;
  title_zh?: string;
  tier_scope?: string | null;
  content_stage?: string | null;
}

export interface BuildDraftUnit {
  key: string;
  title_en: string;
  title_zh?: string;
  order_index: number;
  los: BuildDraftLo[];
}

export interface BuildDraftPaper {
  paper_type: string;
  tier?: string | null;
  duration_min?: number | null;
  marks?: number | null;
  weight?: number | null;
  qtype?: string | null;
  is_practical: boolean;
  grading_mode: 'mark_points' | 'rubric';
}

export interface BuildDraftCombo {
  qualification: string;
  papers: string[];
  weights?: Record<string, number> | null;
}

export interface BuildDraft {
  syllabus_version?: {
    version: string;
    exam_years: string[];
    valid_from?: string | null;
    valid_to?: string | null;
  };
  units: BuildDraftUnit[];
  papers: BuildDraftPaper[];
  paper_combos: BuildDraftCombo[];
}

const MAX_SYLLABUS_BYTES = 20 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;

export interface BuildJobRow {
  id: string;
  subject_code: string;
  subject_id: string | null;
  homepage_url: string | null;
  syllabus_url: string | null;
  syllabus_r2_key: string | null;
  syllabus_hash: string | null;
  syllabus_version: string | null;
  status: string;
  draft_json: string | null;
  confirmed_json: string | null;
  error: string | null;
  created_by: string;
  confirmed_by: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** 只允许 http/https，避免把 Worker 当成任意协议代理 */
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

/** 从主页 HTML 里找 syllabus PDF 链接（数量多时按关键词打分取最高分） */
export function extractSyllabusPdfUrl(html: string, baseUrl: string, code: string): string | null {
  const hrefs = [...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
  const scored: Array<{ url: string; score: number }> = [];
  for (const href of hrefs) {
    if (!/\.pdf(\?|#|$)/i.test(href)) continue;
    let absolute: string;
    try {
      absolute = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    let score = 0;
    if (/syllabus/i.test(absolute)) score += 10;
    if (absolute.includes(code)) score += 5;
    if (/specification/i.test(absolute)) score -= 5;
    if (score > 0) scored.push({ url: absolute, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.url ?? null;
}

async function fetchWithTimeout(url: string, accept: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { accept, 'user-agent': 'CamStudy/1.0 (+admin-build)' },
      redirect: 'follow',
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveBuildSubject(env: Env, code: string) {
  const index = await env.DB.prepare(
    'SELECT code, title_en, title_zh, site_section, qualifications_json, has_tier, grading_scale, canonical_url, status FROM subject_codes WHERE code = ?',
  )
    .bind(code)
    .first<{
      code: string;
      title_en: string;
      title_zh: string | null;
      site_section: string;
      qualifications_json: string;
      has_tier: number;
      grading_scale: string | null;
      canonical_url: string | null;
      status: string;
    }>();
  if (!index) throw new ApiError('NOT_FOUND', `代码索引里没有 ${code}，请先执行 POST /api/v1/admin/subjects/index`);

  const subject = await env.DB.prepare('SELECT id, code, has_tier FROM subjects WHERE code = ?')
    .bind(code)
    .first<{ id: string; code: string; has_tier: number }>();
  return { index, subject };
}

export interface BuildStartResult {
  job_id: string;
  subject_code: string;
  homepage_url: string | null;
  syllabus_url: string;
  r2_key: string;
  hash: string;
  size: number;
}

/** 第一步：抓主页找 PDF（或直接用管理员给的 PDF），存 R2 并建任务 */
export async function startBuild(
  env: Env,
  input: { code: string; homepageUrl?: string; syllabusUrl?: string; version?: string; adminId: string },
): Promise<BuildStartResult> {
  const { index, subject } = await resolveBuildSubject(env, input.code);

  let homepageUrl = input.homepageUrl ?? index.canonical_url ?? null;
  let syllabusUrl = input.syllabusUrl ?? null;

  if (!syllabusUrl) {
    if (!homepageUrl) {
      throw new ApiError(
        'SYLLABUS_URL_REQUIRED',
        `索引里没有 ${input.code} 的主页地址，请先执行代码索引，或直接提供 syllabus_url`,
        422,
      );
    }
    const pageUrl = assertFetchableUrl(homepageUrl, 'homepage_url').toString();
    let html = '';
    try {
      const response = await fetchWithTimeout(pageUrl, 'text/html');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      html = await response.text();
    } catch (error) {
      throw new ApiError(
        'FETCH_FAILED',
        `抓取主页失败：${error instanceof Error ? error.message : '未知错误'}（可改用 syllabus_url 直接给 PDF 地址）`,
        502,
      );
    }
    const found = extractSyllabusPdfUrl(html, pageUrl, input.code);
    if (!found) {
      throw new ApiError(
        'SYLLABUS_NOT_FOUND',
        '主页里没有找到 syllabus PDF 链接，请直接提供 syllabus_url（管理员手动确认）',
        422,
      );
    }
    syllabusUrl = found;
    homepageUrl = pageUrl;
  }

  const pdfUrl = assertFetchableUrl(syllabusUrl, 'syllabus_url').toString();
  let bytes: ArrayBuffer;
  let contentType = 'application/pdf';
  try {
    const response = await fetchWithTimeout(pdfUrl, 'application/pdf');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    contentType = response.headers.get('content-type') ?? 'application/pdf';
    const length = Number(response.headers.get('content-length') ?? '0');
    if (length > MAX_SYLLABUS_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE', 'syllabus PDF 超过 20MB', 413);
    bytes = await response.arrayBuffer();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      'FETCH_FAILED',
      `下载 syllabus PDF 失败：${error instanceof Error ? error.message : '未知错误'}`,
      502,
    );
  }

  if (bytes.byteLength === 0) throw new ApiError('FETCH_FAILED', 'syllabus PDF 为空', 502);
  if (bytes.byteLength > MAX_SYLLABUS_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE', 'syllabus PDF 超过 20MB', 413);
  const looksPdf = /pdf/i.test(contentType) || pdfUrl.toLowerCase().endsWith('.pdf');
  if (!looksPdf) throw new ApiError('VALIDATION_FAIL', `目标不是 PDF（content-type=${contentType}）`, 422);

  const hash = toHex(await crypto.subtle.digest('SHA-256', bytes));
  const jobId = `sb_${randomHex(8)}`;
  const r2Key = `syllabus/${input.code}/${hash.slice(0, 12)}.pdf`;
  await env.BUCKET.put(r2Key, bytes, { httpMetadata: { contentType: 'application/pdf' } });

  await env.DB.prepare(
    `INSERT INTO subject_build_jobs (id, subject_code, subject_id, homepage_url, syllabus_url, syllabus_r2_key,
      syllabus_hash, syllabus_version, status, created_by) VALUES (?,?,?,?,?,?,?,?, 'fetched', ?)`,
  )
    .bind(
      jobId,
      input.code,
      subject?.id ?? null,
      homepageUrl,
      pdfUrl,
      r2Key,
      hash,
      input.version ?? null,
      input.adminId,
    )
    .run();

  await env.DB.prepare(
    "UPDATE subject_codes SET status = 'fetched', source_hash = ?, last_synced_at = datetime('now'), updated_at = datetime('now') WHERE code = ?",
  )
    .bind(hash, input.code)
    .run();

  return {
    job_id: jobId,
    subject_code: input.code,
    homepage_url: homepageUrl,
    syllabus_url: pdfUrl,
    r2_key: r2Key,
    hash,
    size: bytes.byteLength,
  };
}

/**
 * 从 syllabus 文本抽取结构化字段（编号 / 标题 / 试卷参数）。
 * 只做保守匹配，宁缺毋滥；解析不出的部分留给管理员在预览页手工补充。
 */
export function parseSyllabusText(text: string, code: string): BuildDraft {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const units = new Map<string, BuildDraftUnit>();
  const papers = new Map<string, BuildDraftPaper>();

  const ensureUnit = (key: string, title: string): BuildDraftUnit => {
    const existing = units.get(key);
    if (existing) {
      if (title && existing.title_en.startsWith('Unit ')) existing.title_en = title;
      return existing;
    }
    const unit: BuildDraftUnit = {
      key,
      title_en: title || `Unit ${key}`,
      order_index: Number(key) || units.size + 1,
      los: [],
    };
    units.set(key, unit);
    return unit;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    // 试卷行：Paper 1 1 hour 30 minutes 80 marks / Paper 2 45 minutes 40 marks
    const paperMatch = /^Paper\s+(\d{1,2})\b(.*)$/i.exec(line);
    if (paperMatch) {
      const rest = paperMatch[2] ?? '';
      if (/(marks?|minutes?|hours?)/i.test(rest)) {
        const paperType = `P${paperMatch[1]}`;
        const hours = /(\d{1,2})\s*hours?/i.exec(rest);
        const minutes = /(\d{1,2})\s*min/i.exec(rest);
        const marks = /(\d{1,4})\s*marks?/i.exec(rest);
        const duration = hours || minutes ? (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0) : null;
        const qtype = /multiple\s*choice|MCQ/i.test(rest)
          ? 'multiple_choice'
          : /practical|experimental/i.test(rest)
            ? 'practical'
            : /speaking/i.test(rest)
              ? 'speaking'
              : 'structured';
        papers.set(paperType, {
          paper_type: paperType,
          tier: null,
          duration_min: duration,
          marks: marks ? Number(marks[1]) : null,
          weight: null,
          qtype,
          is_practical: qtype === 'practical',
          grading_mode: qtype === 'speaking' ? 'rubric' : 'mark_points',
        });
      }
      continue;
    }

    // LO 编号：1.1 Functions and straight-line graphs
    const loMatch = /^(\d{1,2})\.(\d{1,2})\s+(.{2,180})$/.exec(line);
    if (loMatch) {
      const major = loMatch[1];
      const minor = loMatch[2];
      const title = loMatch[3].replace(/\.{2,}\s*\d+\s*$/, '').trim();
      if (!/\bpaper\b/i.test(title) && !/^\d+$/.test(title)) {
        const unit = ensureUnit(major, '');
        const loCode = `${code}.${major}.${minor}`;
        if (!unit.los.some((lo) => lo.code === loCode)) {
          unit.los.push({ code: loCode, title_en: title });
        }
      }
      continue;
    }

    // 单独一行的 LO 编号，标题在下一行
    if (/^\d{1,2}\.\d{1,2}$/.test(line)) {
      const next = lines[i + 1];
      if (next && next.length >= 2 && next.length <= 180 && !/^\d{1,2}\.\d{1,2}/.test(next)) {
        const [major, minor] = line.split('.');
        const unit = ensureUnit(major, '');
        const loCode = `${code}.${major}.${minor}`;
        if (!unit.los.some((lo) => lo.code === loCode)) {
          unit.los.push({ code: loCode, title_en: next.replace(/\.{2,}\s*\d+\s*$/, '').trim() });
        }
        i += 1;
      }
      continue;
    }

    // 单元标题：1 Functions / 2 Algebra and graphs
    const unitMatch = /^(\d{1,2})\s+([A-Z][A-Za-z&(),'\-/ ].{2,90})$/.exec(line);
    if (unitMatch && !/^paper\b/i.test(line)) {
      ensureUnit(unitMatch[1], unitMatch[2].trim());
    }
  }

  const draftUnits = [...units.values()]
    .map((unit) => ({ ...unit, los: unit.los.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })) }))
    .sort((a, b) => a.order_index - b.order_index);

  const years = /(\d{4})\s*[–—-]\s*(\d{4})/.exec(text);
  return {
    syllabus_version: years ? { version: `${years[1]}-${years[2]}`, exam_years: [] } : undefined,
    units: draftUnits,
    papers: [...papers.values()],
    paper_combos: [],
  };
}

export async function getBuildJob(env: Env, jobId: string): Promise<BuildJobRow> {
  const job = await env.DB.prepare('SELECT * FROM subject_build_jobs WHERE id = ?').bind(jobId).first<BuildJobRow>();
  if (!job) throw new ApiError('NOT_FOUND', '建档任务不存在');
  return job;
}

export function jobView(job: BuildJobRow) {
  return {
    id: job.id,
    subject_code: job.subject_code,
    subject_id: job.subject_id,
    homepage_url: job.homepage_url,
    syllabus_url: job.syllabus_url,
    syllabus_r2_key: job.syllabus_r2_key,
    syllabus_hash: job.syllabus_hash,
    syllabus_version: job.syllabus_version,
    status: job.status,
    error: job.error,
    draft: parseJson<BuildDraft | null>(job.draft_json, null),
    confirmed: parseJson<BuildDraft | null>(job.confirmed_json, null),
    created_by: job.created_by,
    confirmed_by: job.confirmed_by,
    published_at: job.published_at,
    created_at: job.created_at,
  };
}

/** 第二步：浏览器 pdf.js 抽取文本后回传，服务端生成草稿（含索引里已有的卷组，供人工确认） */
export async function submitBuildDraft(env: Env, job: BuildJobRow, text: string): Promise<BuildDraft> {
  const draft = parseSyllabusText(text, job.subject_code);

  const { subject } = await resolveBuildSubject(env, job.subject_code);
  if (subject) {
    const comboRows = await env.DB.prepare(
      'SELECT qualification, papers_json, weights_json FROM paper_combos WHERE subject_id = ? ORDER BY qualification, id',
    )
      .bind(subject.id)
      .all<{ qualification: string; papers_json: string; weights_json: string | null }>();
    draft.paper_combos = (comboRows.results ?? []).map((combo) => ({
      qualification: combo.qualification,
      papers: parseJson<string[]>(combo.papers_json, []),
      weights: combo.weights_json ? parseJson<Record<string, number> | null>(combo.weights_json, null) : null,
    }));

    const paperRows = await env.DB.prepare(
      'SELECT paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode FROM subject_papers WHERE subject_id = ?',
    )
      .bind(subject.id)
      .all<{
        paper_type: string;
        tier: string | null;
        duration_min: number | null;
        marks: number | null;
        weight: number | null;
        qtype: string | null;
        is_practical: number;
        grading_mode: 'mark_points' | 'rubric';
      }>();
    const merged = new Map(draft.papers.map((paper) => [paper.paper_type, paper]));
    for (const row of paperRows.results ?? []) {
      if (!merged.has(row.paper_type)) {
        merged.set(row.paper_type, {
          paper_type: row.paper_type,
          tier: row.tier,
          duration_min: row.duration_min,
          marks: row.marks,
          weight: row.weight,
          qtype: row.qtype,
          is_practical: Boolean(row.is_practical),
          grading_mode: row.grading_mode,
        });
      }
    }
    draft.papers = [...merged.values()].sort((a, b) => a.paper_type.localeCompare(b.paper_type));
  }

  const version = job.syllabus_version ?? draft.syllabus_version?.version ?? null;
  await env.DB.prepare(
    `UPDATE subject_build_jobs SET draft_json = ?, syllabus_version = COALESCE(?, syllabus_version), status = 'parsed',
      error = NULL, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(JSON.stringify(draft), version, job.id)
    .run();
  return draft;
}

/** 第三步：人工修订草稿（合并字段，不整体覆盖） */
export async function updateBuildDraft(env: Env, job: BuildJobRow, patch: Partial<BuildDraft>): Promise<BuildDraft> {
  const current = parseJson<BuildDraft | null>(job.confirmed_json, null) ?? parseJson<BuildDraft | null>(job.draft_json, null);
  if (!current) throw new ApiError('CONFLICT', '还没有解析草稿，请先提交 PDF 文本');
  const merged: BuildDraft = {
    syllabus_version: patch.syllabus_version ?? current.syllabus_version,
    units: patch.units ?? current.units,
    papers: patch.papers ?? current.papers,
    paper_combos: patch.paper_combos ?? current.paper_combos,
  };
  await env.DB.prepare(
    `UPDATE subject_build_jobs SET confirmed_json = ?, status = 'previewed',
      syllabus_version = COALESCE(?, syllabus_version), updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(JSON.stringify(merged), merged.syllabus_version?.version ?? null, job.id)
    .run();
  return merged;
}

const MAX_UNITS = 200;
const MAX_LOS = 1200;

/** 第四步：发布。发布前做卷组/资格/版本校验，非法一律 400，不静默成功 */
export async function publishBuild(env: Env, job: BuildJobRow, staffId: string) {
  const draft = parseJson<BuildDraft | null>(job.confirmed_json, null) ?? parseJson<BuildDraft | null>(job.draft_json, null);
  if (!draft) throw new ApiError('CONFLICT', '还没有草稿可发布');
  if (draft.units.length === 0) throw new ApiError('VALIDATION_FAIL', '草稿里没有单元/知识点，不能发布');
  if (draft.units.length > MAX_UNITS) throw new ApiError('VALIDATION_FAIL', `单元数超过上限 ${MAX_UNITS}`);
  const loCount = draft.units.reduce((sum, unit) => sum + unit.los.length, 0);
  if (loCount > MAX_LOS) throw new ApiError('VALIDATION_FAIL', `知识点数超过上限 ${MAX_LOS}`);

  const { index, subject } = await resolveBuildSubject(env, job.subject_code);
  const qualifications = parseJson<string[]>(index.qualifications_json, []);
  const subjectId = subject?.id ?? `s_${job.subject_code}`;

  // A2 不是独立资格，组合层面也不允许出现"A2 独立卷组"
  for (const combo of draft.paper_combos) {
    if (combo.qualification === 'A2') {
      throw new ApiError('VALIDATION_FAIL', 'A2 不是独立资格，卷组必须归入 AS 或 A_LEVEL');
    }
    if (!qualifications.includes(combo.qualification)) {
      throw new ApiError('VALIDATION_FAIL', `${job.subject_code} 不支持资格 ${combo.qualification}`);
    }
  }

  const existingPapers = await env.DB.prepare('SELECT paper_type FROM subject_papers WHERE subject_id = ?')
    .bind(subjectId)
    .all<{ paper_type: string }>();
  const knownPapers = new Set((existingPapers.results ?? []).map((row) => row.paper_type));
  const draftPapers = new Map(draft.papers.map((paper) => [paper.paper_type, paper]));
  for (const combo of draft.paper_combos) {
    for (const paperType of combo.papers) {
      if (!knownPapers.has(paperType) && !draftPapers.has(paperType)) {
        throw new ApiError('VALIDATION_FAIL', `卷组引用了不存在的试卷 ${paperType}，请先在草稿里补全试卷表`);
      }
    }
  }

  // 版本：草稿给优先；否则沿用该科最新版本；都没有则要求管理员填写
  let versionRow = null as null | { id: string; version: string; exam_years_json: string; valid_from: string | null; valid_to: string | null };
  if (draft.syllabus_version?.version) {
    versionRow = {
      id: `sv_${job.subject_code}_${draft.syllabus_version.version.replace(/[^0-9a-zA-Z]/g, '_')}`,
      version: draft.syllabus_version.version,
      exam_years_json: JSON.stringify(draft.syllabus_version.exam_years ?? []),
      valid_from: draft.syllabus_version.valid_from ?? null,
      valid_to: draft.syllabus_version.valid_to ?? null,
    };
  } else if (subject) {
    versionRow = await env.DB.prepare(
      'SELECT id, version, exam_years_json, valid_from, valid_to FROM syllabus_versions WHERE subject_id = ? ORDER BY valid_from DESC LIMIT 1',
    )
      .bind(subjectId)
      .first();
  }
  if (!versionRow) {
    throw new ApiError('SYLLABUS_VERSION_REQUIRED', '缺少 syllabus 版本，请先在预览里填写版本号与考试年份', 422);
  }

  const statements: D1PreparedStatement[] = [];

  // subjects 行不存在时补建（只插数据，不改表结构）
  if (!subject) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO subjects (id, code, code_family, name_en, name_zh, qualification_set_json, has_tier, grading_scale, status)
         VALUES (?,?,?,?,?,?,?,?, 'active')`,
      ).bind(
        subjectId,
        job.subject_code,
        job.subject_code,
        index.title_en,
        index.title_zh,
        index.qualifications_json,
        index.has_tier,
        index.grading_scale,
      ),
    );
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO syllabus_versions (id, subject_id, version, exam_years_json, valid_from, valid_to, r2_key)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(subject_id, version) DO UPDATE SET exam_years_json = excluded.exam_years_json,
         valid_from = excluded.valid_from, valid_to = excluded.valid_to, r2_key = excluded.r2_key,
         updated_at = datetime('now')`,
    ).bind(
      versionRow.id,
      subjectId,
      versionRow.version,
      versionRow.exam_years_json,
      versionRow.valid_from,
      versionRow.valid_to,
      job.syllabus_r2_key,
    ),
  );

  for (const paper of draftPapers.values()) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(subject_id, paper_type, tier) DO UPDATE SET duration_min = excluded.duration_min,
           marks = excluded.marks, weight = excluded.weight, qtype = excluded.qtype,
           is_practical = excluded.is_practical, grading_mode = excluded.grading_mode, updated_at = datetime('now')`,
      ).bind(
        `p_${job.subject_code}_${paper.paper_type}`,
        subjectId,
        paper.paper_type,
        paper.tier ?? null,
        paper.duration_min ?? null,
        paper.marks ?? null,
        paper.weight ?? null,
        paper.qtype ?? null,
        paper.is_practical ? 1 : 0,
        paper.grading_mode,
      ),
    );
  }

  for (const unit of draft.units) {
    const unitId = `u_${job.subject_code}_${unit.key}`;
    statements.push(
      env.DB.prepare(
        `INSERT INTO units (id, subject_id, syllabus_version_id, parent_id, order_index, title_en, title_zh)
         VALUES (?,?,?,NULL,?,?,?)
         ON CONFLICT(id) DO UPDATE SET syllabus_version_id = excluded.syllabus_version_id,
           order_index = excluded.order_index, title_en = excluded.title_en, title_zh = excluded.title_zh,
           updated_at = datetime('now')`,
      ).bind(unitId, subjectId, versionRow.id, unit.order_index, unit.title_en, unit.title_zh ?? null),
    );

    for (const lo of unit.los) {
      const loId = `lo_${job.subject_code}_${lo.code.replace(/[^0-9a-zA-Z]/g, '_')}`;
      // 已存在的 LO 不改状态（避免把已审核内容打回 pending）；新 LO 一律 pending
      statements.push(
        env.DB.prepare(
          `INSERT INTO learning_outcomes (id, unit_id, code, title_en, title_zh, tier_scope, content_stage, status)
           VALUES (?,?,?,?,?,?,?, 'pending')
           ON CONFLICT(id) DO UPDATE SET unit_id = excluded.unit_id, title_en = excluded.title_en,
             title_zh = COALESCE(excluded.title_zh, learning_outcomes.title_zh),
             tier_scope = COALESCE(excluded.tier_scope, learning_outcomes.tier_scope),
             content_stage = COALESCE(excluded.content_stage, learning_outcomes.content_stage),
             updated_at = datetime('now')`,
        ).bind(
          loId,
          unitId,
          lo.code,
          lo.title_en,
          lo.title_zh ?? null,
          lo.tier_scope ?? null,
          lo.content_stage ?? null,
        ),
      );
    }
  }

  // 卷组：按资格整体替换（人工确认后的结果为准）
  const comboQualifications = new Set(draft.paper_combos.map((combo) => combo.qualification));
  for (const qualification of comboQualifications) {
    statements.push(
      env.DB.prepare('DELETE FROM paper_combos WHERE subject_id = ? AND qualification = ?').bind(subjectId, qualification),
    );
  }
  draft.paper_combos.forEach((combo, indexInList) => {
    statements.push(
      env.DB.prepare(
        `INSERT INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES (?,?,?,?,?)`,
      ).bind(
        `pc_${job.subject_code}_${combo.qualification.toLowerCase()}_${indexInList + 1}`,
        subjectId,
        combo.qualification,
        JSON.stringify(combo.papers),
        combo.weights ? JSON.stringify(combo.weights) : null,
      ),
    );
  });

  statements.push(
    env.DB.prepare("UPDATE subject_codes SET status = 'built', updated_at = datetime('now') WHERE code = ?").bind(
      job.subject_code,
    ),
    env.DB.prepare(
      `UPDATE subject_build_jobs SET status = 'published', confirmed_by = ?, published_at = datetime('now'),
        subject_id = ?, updated_at = datetime('now') WHERE id = ?`,
    ).bind(staffId, subjectId, job.id),
  );

  await env.DB.batch(statements);

  return {
    job_id: job.id,
    subject_id: subjectId,
    subject_code: job.subject_code,
    syllabus_version: versionRow.version,
    units: draft.units.length,
    los: loCount,
    papers: draftPapers.size,
    paper_combos: draft.paper_combos.length,
    status: 'published',
  };
}
