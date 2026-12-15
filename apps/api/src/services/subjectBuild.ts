import type { AppPorts, BuildJobRow, BuildRepository, PublishBundle, SubjectRepository } from '../ports';
import { ApiError } from '../lib/http';
import { randomHex, toHex } from '../lib/crypto';

export type { BuildJobRow };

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

export async function resolveBuildSubject(subjects: SubjectRepository, code: string) {
  const index = await subjects.findCodeIndexEntry(code);
  if (!index) throw new ApiError('NOT_FOUND', `代码索引里没有 ${code}，请先执行 POST /api/v1/admin/subjects/index`);

  const subject = await subjects.findByIdOrCode(code);
  return {
    index,
    subject: subject ? { id: subject.id, code: subject.code, has_tier: subject.has_tier } : null,
  };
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
  ports: AppPorts,
  input: { code: string; homepageUrl?: string; syllabusUrl?: string; version?: string; adminId: string },
): Promise<BuildStartResult> {
  const { index, subject } = await resolveBuildSubject(ports.repositories.subjects, input.code);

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
  await ports.blob.put(r2Key, bytes, { contentType: 'application/pdf' });

  await ports.repositories.build.insert({
    id: jobId,
    subjectCode: input.code,
    subjectId: subject?.id ?? null,
    homepageUrl,
    syllabusUrl: pdfUrl,
    syllabusR2Key: r2Key,
    syllabusHash: hash,
    syllabusVersion: input.version ?? null,
    createdBy: input.adminId,
  });

  await ports.repositories.subjects.markCodeIndexStatus(input.code, 'fetched', hash);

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

    // 单元标题：Unit 1 · Number and algebra / Unit 1 Number
    const unitHeading = /^Unit\s+(\d{1,2})\b[\s·:.\-–—]*(.*)$/i.exec(line);
    if (unitHeading) {
      const rest = unitHeading[2].trim();
      ensureUnit(unitHeading[1], rest ? `Unit ${unitHeading[1]} · ${rest}` : '');
      continue;
    }

    // LO 编号：1.1 Functions and straight-line graphs（兼容 0580.1.1 前缀）
    const loMatch = /^(?:\d{4}\.)?(\d{1,2})\.(\d{1,2})\s+(.{2,180})$/.exec(line);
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
    const loCodeOnly = /^(?:\d{4}\.)?(\d{1,2})\.(\d{1,2})$/.exec(line);
    if (loCodeOnly) {
      const next = lines[i + 1];
      if (next && next.length >= 2 && next.length <= 180 && !/^(?:\d{4}\.)?\d{1,2}\.\d{1,2}/.test(next)) {
        const major = loCodeOnly[1];
        const minor = loCodeOnly[2];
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

export async function getBuildJob(repo: BuildRepository, jobId: string): Promise<BuildJobRow> {
  const job = await repo.findById(jobId);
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
export async function submitBuildDraft(ports: AppPorts, job: BuildJobRow, text: string): Promise<BuildDraft> {
  const draft = parseSyllabusText(text, job.subject_code);

  const { subject } = await resolveBuildSubject(ports.repositories.subjects, job.subject_code);
  if (subject) {
    const comboRows = await ports.repositories.subjects.listCombos(subject.id);
    draft.paper_combos = comboRows.map((combo) => ({
      qualification: combo.qualification,
      papers: parseJson<string[]>(combo.papers_json, []),
      weights: combo.weights_json ? parseJson<Record<string, number> | null>(combo.weights_json, null) : null,
    }));

    const paperRows = await ports.repositories.subjects.listPapers(subject.id);
    const merged = new Map(draft.papers.map((paper) => [paper.paper_type, paper]));
    for (const row of paperRows) {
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
  await ports.repositories.build.saveDraft({
    jobId: job.id,
    draftJson: JSON.stringify(draft),
    version,
  });
  return draft;
}

/** 第三步：人工修订草稿（合并字段，不整体覆盖） */
export async function updateBuildDraft(build: BuildRepository, job: BuildJobRow, patch: Partial<BuildDraft>): Promise<BuildDraft> {
  const current = parseJson<BuildDraft | null>(job.confirmed_json, null) ?? parseJson<BuildDraft | null>(job.draft_json, null);
  if (!current) throw new ApiError('CONFLICT', '还没有解析草稿，请先提交 PDF 文本');
  const merged: BuildDraft = {
    syllabus_version: patch.syllabus_version ?? current.syllabus_version,
    units: patch.units ?? current.units,
    papers: patch.papers ?? current.papers,
    paper_combos: patch.paper_combos ?? current.paper_combos,
  };
  await build.saveConfirmed({
    jobId: job.id,
    confirmedJson: JSON.stringify(merged),
    version: merged.syllabus_version?.version ?? null,
  });
  return merged;
}

const MAX_UNITS = 200;
const MAX_LOS = 1200;

/** 第四步：发布。发布前做卷组/资格/版本校验，非法一律 400，不静默成功 */
export async function publishBuild(ports: AppPorts, job: BuildJobRow, staffId: string) {
  const draft = parseJson<BuildDraft | null>(job.confirmed_json, null) ?? parseJson<BuildDraft | null>(job.draft_json, null);
  if (!draft) throw new ApiError('CONFLICT', '还没有草稿可发布');
  if (draft.units.length === 0) throw new ApiError('VALIDATION_FAIL', '草稿里没有单元/知识点，不能发布');
  if (draft.units.length > MAX_UNITS) throw new ApiError('VALIDATION_FAIL', `单元数超过上限 ${MAX_UNITS}`);
  const loCount = draft.units.reduce((sum, unit) => sum + unit.los.length, 0);
  if (loCount > MAX_LOS) throw new ApiError('VALIDATION_FAIL', `知识点数超过上限 ${MAX_LOS}`);

  const { index, subject } = await resolveBuildSubject(ports.repositories.subjects, job.subject_code);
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

  const knownPapers = new Set(await ports.repositories.subjects.listPaperTypes(subjectId));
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
    versionRow = await ports.repositories.subjects.findLatestVersion(subjectId);
  }
  if (!versionRow) {
    throw new ApiError('SYLLABUS_VERSION_REQUIRED', '缺少 syllabus 版本，请先在预览里填写版本号与考试年份', 422);
  }

  const bundle: PublishBundle = {
    jobId: job.id,
    subjectId,
    subjectCode: job.subject_code,
    staffId,
    // subjects 行不存在时补建（只插数据，不改表结构）
    subject: subject
      ? null
      : {
          id: subjectId,
          codeFamily: job.subject_code,
          nameEn: index.title_en,
          nameZh: index.title_zh,
          qualificationSetJson: index.qualifications_json,
          hasTier: index.has_tier,
          gradingScale: index.grading_scale,
        },
    version: {
      id: versionRow.id,
      version: versionRow.version,
      examYearsJson: versionRow.exam_years_json,
      validFrom: versionRow.valid_from,
      validTo: versionRow.valid_to,
      r2Key: job.syllabus_r2_key,
    },
    papers: [...draftPapers.values()].map((paper) => ({
      id: `p_${job.subject_code}_${paper.paper_type}`,
      paperType: paper.paper_type,
      tier: paper.tier ?? null,
      durationMin: paper.duration_min ?? null,
      marks: paper.marks ?? null,
      weight: paper.weight ?? null,
      qtype: paper.qtype ?? null,
      isPractical: paper.is_practical,
      gradingMode: paper.grading_mode,
    })),
    units: draft.units.map((unit) => ({
      id: `u_${job.subject_code}_${unit.key}`,
      orderIndex: unit.order_index,
      titleEn: unit.title_en,
      titleZh: unit.title_zh ?? null,
      los: unit.los.map((lo) => ({
        id: `lo_${job.subject_code}_${lo.code.replace(/[^0-9a-zA-Z]/g, '_')}`,
        code: lo.code,
        titleEn: lo.title_en,
        titleZh: lo.title_zh ?? null,
        tierScope: lo.tier_scope ?? null,
        contentStage: lo.content_stage ?? null,
      })),
    })),
    combos: draft.paper_combos.map((combo, indexInList) => ({
      id: `pc_${job.subject_code}_${combo.qualification.toLowerCase()}_${indexInList + 1}`,
      qualification: combo.qualification,
      papersJson: JSON.stringify(combo.papers),
      weightsJson: combo.weights ? JSON.stringify(combo.weights) : null,
    })),
    // 卷组：按资格整体替换（人工确认后的结果为准）
    comboQualificationsToReplace: [...new Set(draft.paper_combos.map((combo) => combo.qualification))],
  };

  await ports.repositories.build.publish(bundle);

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
