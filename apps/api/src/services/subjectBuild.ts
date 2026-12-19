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
  /** 标题下的正文整段（解析到下一个知识点为止，保留原文顺序） */
  content_en?: string | null;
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
  const hrefs = [...html.matchAll(/href\s*=\s*[\"']([^\"']+)[\"']/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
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
 * 支持剑桥新版格式：C1.1 / E1.1、Unit 标题、Paper 1: ... 双栏表格。
 * 只做保守匹配，宁缺毋滥；解析不出的部分留给管理员在预览页手工补充。
 */
export function parseSyllabusText(text: string, code: string): BuildDraft {
  const isNoise = (value: string): boolean =>
    /^=+\s*PAGE\s+\d+\s*=+$/i.test(value) ||
    /^Cambridge\b.*\bsyllabus\b/i.test(value) ||
    /^\d+\s+www\.cambridgeinternational\.org/i.test(value) ||
    /^www\.cambridgeinternational\.org/i.test(value) ||
    /^Back to contents page\b/i.test(value);

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u00a0\u2000-\u200b]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => Boolean(line) && !isNoise(line));

  const units = new Map<string, BuildDraftUnit>();
  const isLoHeading = (value: string): boolean =>
    CAM_LO_RE.test(value) || GEN_LO_RE.test(value) || LO_CODE_ONLY_RE.test(value);

  /** 下一个知识点/单元/试卷标题的行号（从 from 开始，含该行本身） */
  const nextLoIndex = (from: number): number | undefined => {
    for (let i = from; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (!line) continue;
      if (isLoHeading(line)) return i;
      if (/^Cambridge IGCSE Mathematics 0580 syllabus/i.test(line)) return i;
      if (/^Back to contents page\b/i.test(line)) return i;
      if (/^\d{1,2}\s+.+ \(continued\)$/i.test(line)) return i;
      if (/^continued$/i.test(line)) return i;
      if (/^Back to contents page www\.cambridgeinternational\.org\b/i.test(line)) return i;
      if (/^Unit\s+\d{1,2}\b/i.test(line)) return i;
      if (/^Paper\s+\d{1,2}\b/i.test(line)) return i;
      if (/^(?:Core|Extended) subject content$/i.test(line)) return i;
    }
    return undefined;
  };

  const papers = new Map<string, BuildDraftPaper>();
  const paperQueue: BuildDraftPaper[] = [];

  // 页眉/页脚：不是学科内容，放进正文会把整页说明一起带进知识点
  const isChrome = (value: string): boolean =>
    /^Back to contents page\b/i.test(value) ||
    /^Cambridge IGCSE Mathematics 0580 syllabus for 2025, 2026 and 2027\. Subject content$/i.test(value) ||
    /^\d{1,2}\s+.+ \(continued\)$/i.test(value) ||
    /^continued$/i.test(value) ||
    /^Cambridge International General Certificate of Secondary Education/i.test(value) ||
    /^Cambridge Assessment International Education, The Triangle Building/i.test(value) ||
    /^We are always looking to improve the accessibility/i.test(value) ||
    /^If you need this document in a different format/i.test(value);

  /** 收集某个知识点标题下的正文整段：标题下一行到下一个知识点/单元/试卷标题（不截断）；保留换行，还原列表/分段 */
  const collectBody = (start: number, end: number): string => {
    const parts: string[] = [];
    for (let i = start; i < end; i += 1) {
      const line = lines[i] ?? '';
      if (!line) continue;
      if (isChrome(line)) continue;
      if (isLoHeading(line) && i > start) break;
      if (/^\d{1,2}\.?\\s+(?:Candidates are|Questions may)/i.test(line)) break;
      if (/^Unit\s+\d{1,2}\b/i.test(line)) break;
      if (/^Paper\s+\d{1,2}\b/i.test(line)) break;
      if (/^(?:Core|Extended) subject content$/i.test(line)) break;
      parts.push(line);
    }
    return parts.join('\n').replace(/[ \t]{2,}/g, ' ').trim();
  };

  const ensureUnit = (key: string, title: string): BuildDraftUnit => {
    const existing = units.get(key);
    if (existing) {
      if (title) existing.title_en = title;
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

  const cleanTitle = (value: string): string =>
    value
      .replace(/\.{2,}\s*\d+\s*$/, '')
      .replace(/\s+Notes and examples\s*$/i, '')
      .replace(/\s*\(continued\)\s*$/i, '')
      .trim();

  const parsePaperStats = (value: string): { duration: number | null; marks: number | null; weight: number | null } => {
    const hours = /(\d{1,2})\s*hours?\b/i.exec(value);
    const minutes = /(\d{1,2})\s*min(?:ute)?s?\b/i.exec(value);
    const duration = hours || minutes ? (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0) : null;
    const marks = /(\d{1,4})\s*marks?\b/i.exec(value);
    const percent = /(\d{1,3})\s*%/i.exec(value);
    const weight = percent ? Number(percent[1]) / 100 : null;
    return { duration, marks: marks ? Number(marks[1]) : null, weight };
  };

  const makePaper = (paperNumber: string, rest: string, tierHint: 'CORE' | 'EXTENDED' | null): BuildDraftPaper => {
    const stats = parsePaperStats(rest);
    const tierMatch = /\((Core|Extended)\)/i.exec(rest);
    const tier = tierMatch ? tierMatch[1].toUpperCase() : tierHint;
    const qtype = /multiple\s*choice|MCQ/i.test(rest)
      ? 'multiple_choice'
      : /practical|experimental/i.test(rest)
        ? 'practical'
        : /speaking/i.test(rest)
          ? 'speaking'
          : 'structured';
    return {
      paper_type: `P${paperNumber}`,
      tier,
      duration_min: stats.duration,
      marks: stats.marks,
      weight: stats.weight,
      qtype,
      is_practical: qtype === 'practical',
      grading_mode: qtype === 'speaking' ? 'rubric' : 'mark_points',
    };
  };

  const CAM_LO_RE = /^([CE])(\d{1,2})\.(\d{1,2})\b\s*(.*)$/i;
  const GEN_LO_RE = /^(?:\d{4}\.)?(\d{1,2})\.(\d{1,2})\s+(.{2,180})$/;
  const LO_CODE_ONLY_RE = /^(?:\d{4}\.)?(\d{1,2})\.(\d{1,2})$/;

  const addLo = (unit: BuildDraftUnit, lo: BuildDraftLo): void => {
    const existing = unit.los.find((item) => item.code === lo.code);
    if (!existing) {
      unit.los.push(lo);
      return;
    }
    // 同一知识点跨页时 PDF 会在下一页重复标题（带 (continued)），把后续正文拼回原知识点
    const extra = (lo.content_en ?? '').trim();
    if (!extra) return;
    const previous = (existing.content_en ?? '').trim();
    if (!previous) existing.content_en = extra;
    else if (!previous.includes(extra)) existing.content_en = `${previous}\n${extra}`.replace(/[ \t]{2,}/g, ' ').trim();
  };

  let currentTier: 'CORE' | 'EXTENDED' | null = null;
  let paperTier: 'CORE' | 'EXTENDED' | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    // 学科内容分区：Core subject content / Extended subject content
    if (/^Core subject content$/i.test(line)) {
      currentTier = 'CORE';
      continue;
    }
    if (/^Extended subject content$/i.test(line)) {
      currentTier = 'EXTENDED';
      continue;
    }
    if (/^Core assessment$/i.test(line)) {
      paperTier = 'CORE';
      continue;
    }
    if (/^Extended assessment$/i.test(line)) {
      paperTier = 'EXTENDED';
      continue;
    }

    // 试卷标题：Paper 1: Non-calculator (Core)   Paper 3: Calculator (Core)
    // 兼容旧格式：Paper 1 1 hour 30 minutes 80 marks
    if (/^Paper\s+\d{1,2}\b/i.test(line)) {
      const matches = [...line.matchAll(/\bPaper\s+(\d{1,2})\b/gi)];
      let created = false;
      for (let k = 0; k < matches.length; k += 1) {
        const match = matches[k];
        const start = (match.index ?? 0) + match[0].length;
        const end = k + 1 < matches.length ? (matches[k + 1].index ?? line.length) : line.length;
        const rawRest = line.slice(start, end);
        const looksHeading = /^\s*:/.test(rawRest) || /(marks?|minutes?|hours?)/i.test(rawRest);
        if (!looksHeading) continue;
        const rest = rawRest.replace(/^\s*[:.\-–—]\s*/, '').trim();
        const paperType = `P${match[1]}`;
        const existing = papers.get(paperType);
        if (existing) {
          const stats = parsePaperStats(rest);
          if (existing.duration_min === null) existing.duration_min = stats.duration;
          if (existing.marks === null) existing.marks = stats.marks;
          if (existing.weight === null) existing.weight = stats.weight;
          if (!existing.tier) existing.tier = paperTier;
        } else {
          const paper = makePaper(match[1], rest, paperTier);
          papers.set(paperType, paper);
          paperQueue.push(paper);
        }
        created = true;
      }
      if (created) continue;
    }

    // 试卷参数行：1 hour 30 minutes / 2 hours / 80 marks 50%
    // 双栏 PDF 可能把两栏合并为一行（如 \"1 hour 30 minutes 1 hour 30 minutes\"），按顺序分配给未填的试卷
    const isStatsLine = /^\d{1,2}\s*(?:hours?|minutes?)\b/i.test(line) || /^\d{1,4}\s*marks?\b/i.test(line);
    if (isStatsLine && paperQueue.length > 0) {
      const durations = [
        ...line.matchAll(/(\d{1,2})\s*hours?\b(?:\\s*(\d{1,2})\s*min(?:ute)?s?\b)?|(\d{1,2})\s*min(?:ute)?s?\b/gi),
      ]
        .map((match) =>
          match[1] !== undefined
            ? Number(match[1]) * 60 + (match[2] ? Number(match[2]) : 0)
            : Number(match[3]),
        )
        .filter((duration) => duration > 0);
      const marksList = [
        ...line.matchAll(/(\d{1,4})\s*marks?\b(?:\\s*(\d{1,3})\s*%)?/gi),
      ].map((match) => ({ marks: Number(match[1]), weight: match[2] ? Number(match[2]) / 100 : null }));

      let consumed = false;
      for (const duration of durations) {
        const target = paperQueue.find((paper) => paper.duration_min === null);
        if (!target) break;
        target.duration_min = duration;
        consumed = true;
      }
      for (const entry of marksList) {
        const target = paperQueue.find((paper) => paper.marks === null);
        if (!target) break;
        target.marks = entry.marks;
        if (entry.weight !== null) target.weight = entry.weight;
        consumed = true;
      }
      if (consumed) continue;
    }

    // 单元标题：Unit 1 · Number and algebra / Unit 1 Number
    const unitHeading = /^Unit\s+(\d{1,2})\b[\s·:.\-–—]*(.*)$/i.exec(line);
    if (unitHeading) {
      const rest = cleanTitle(unitHeading[2] ?? '');
      ensureUnit(unitHeading[1], rest ? `Unit ${unitHeading[1]} · ${rest}` : '');
      continue;
    }

    // 剑桥 LO 编号：C1.1 Types of number / E1.1 Types of number（C=Core，E=Extended）
    const camLo = CAM_LO_RE.exec(line);
    if (camLo) {
      const prefix = camLo[1].toUpperCase() as 'C' | 'E';
      const major = camLo[2];
      const minor = camLo[3];
      let title = cleanTitle(camLo[4] ?? '');
      if (!title) {
        const next = lines[i + 1] ?? '';
        if (next && next.length >= 2 && next.length <= 180 && !isLoHeading(next)) {
          title = cleanTitle(next);
          i += 1;
        }
      }
      if (title && !/^(?:extended|core) content only\.?$/i.test(title)) {
        const unit = ensureUnit(major, '');
        addLo(unit, {
          code: `${code}.${prefix}${major}.${minor}`,
          title_en: title,
          tier_scope: prefix === 'C' ? 'CORE' : 'EXTENDED',
          content_stage: 'content',
          content_en: collectBody(i + 1, nextLoIndex(i + 1) ?? lines.length),
        });
      }
      continue;
    }

    // 通用 LO 编号：1.1 Functions and straight-line graphs（兼容 0580.1.1 前缀）
    const loMatch = GEN_LO_RE.exec(line);
    if (loMatch) {
      const major = loMatch[1];
      const minor = loMatch[2];
      const title = cleanTitle(loMatch[3]);
      if (title && !/\bpaper\b/i.test(title) && !/^\d+$/.test(title)) {
        const unit = ensureUnit(major, '');
        addLo(unit, {
          code: `${code}.${major}.${minor}`,
          title_en: title,
          tier_scope: currentTier,
          content_stage: 'content',
          content_en: collectBody(i + 1, nextLoIndex(i + 1) ?? lines.length),
        });
      }
      continue;
    }

    // 单独一行的 LO 编号，标题在下一行
    const loCodeOnly = LO_CODE_ONLY_RE.exec(line);
    if (loCodeOnly) {
      const next = lines[i + 1];
      if (next && next.length >= 2 && next.length <= 180 && !isLoHeading(next)) {
        const major = loCodeOnly[1];
        const minor = loCodeOnly[2];
        const title = cleanTitle(next);
        if (title) {
          const unit = ensureUnit(major, '');
          addLo(unit, {
            code: `${code}.${major}.${minor}`,
            title_en: title,
            tier_scope: currentTier,
            content_stage: 'content',
            content_en: collectBody(i + 1, nextLoIndex(i + 1) ?? lines.length),
          });
          i += 1;
        }
      }
      continue;
    }

    // 单元标题：1 Number / 2 Algebra and graphs（下一行必须是 LO 标题，避开正文编号列表）
    const unitMatch = /^(\d{1,2})\s+([A-Z][A-Za-z&(),'’\-/ ].{1,90})$/.exec(line);
    if (unitMatch && !/^paper\b/i.test(line)) {
      const title = cleanTitle(unitMatch[2]);
      const next = lines[i + 1] ?? '';
      const looksLikeHeading =
        title.length <= 60 &&
        !/[.,;:]$/.test(title) &&
        !/\b(?:e\.g\.|i\.e\.)\b/i.test(title) &&
        !/\d/.test(title);
      if (title && looksLikeHeading && isLoHeading(next)) {
        ensureUnit(unitMatch[1], title);
      }
    }
  }

  // 单元标题：剑桥新版每科目只写一次（1 Number / 2 Algebra and graphs…），
  // 旧版（Unit 1 · Number）也能走同一条。PDF 里每个页脚有“1 Number (continued)”，
  // 标题行不带 (continued)，所以这里只在页眉出现时刷新一次。
  const unitTitles = new Map<string, string>();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const camUnit = /^(\d{1,2})\s+([A-Z][A-Za-z&(),'’\-/ ]{1,80})$/.exec(line);
    if (!camUnit) continue;
    const title = cleanTitle(camUnit[2]);
    if (!title || /(continued|notes and examples)/i.test(title)) continue;
    const next = lines[i + 1] ?? '';
    if (!isLoHeading(next)) continue;
    unitTitles.set(camUnit[1], title);
  }
  for (const [key, title] of unitTitles) {
    const unit = ensureUnit(key, title);
    unit.title_en = `Unit ${key} · ${title}`;
  }

  const draftUnits = [...units.values()]
    .map((unit) => ({ ...unit, los: unit.los.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })) }))
    .sort((a, b) => a.order_index - b.order_index);

  // 版本年份：syllabus for 2025, 2026 and 2027 / 2025–2027
  let examYears: string[] = [];
  const versionLine = /syllabus\s+for\s+([^\n]+)/i.exec(text);
  if (versionLine) {
    examYears = [...versionLine[1].matchAll(/\b(?:19|20)\d{2}\b/g)].map((m) => m[0]);
  }
  if (examYears.length === 0) {
    const range = /\b((?:19|20)\d{2})\s*[–—\-]\s*((?:19|20)\d{2})\b/.exec(text);
    if (range) examYears = [range[1], range[2]];
  }
  const uniqueYears = [...new Set(examYears)];
  return {
    syllabus_version:
      uniqueYears.length > 0
        ? {
            version: `${uniqueYears[0]}-${uniqueYears[uniqueYears.length - 1]}`,
            exam_years: uniqueYears,
          }
        : undefined,
    units: draftUnits.map((unit) => ({
      key: unit.key,
      title_en: unit.title_en,
      order_index: unit.order_index,
      los: unit.los.map((lo) => ({ ...lo, content_stage: 'content' })),
    })),
    papers: [...papers.values()].sort((a, b) => a.paper_type.localeCompare(b.paper_type)),
    paper_combos: [],
  };
}

/** 发布后：该科目每个单元的顺序、标题和知识点（含 status）。按 order_index 排。 */
export async function getPublishedOutline(ports: AppPorts, subjectId: string) {
  const { syllabus } = ports.repositories;
  const unitRows = await syllabus.listUnits(subjectId);
  const units: Array<{
    id: string;
    order_index: number;
    title_en: string;
    title_zh: string | null;
    los: Array<{
      id: string;
      code: string;
      title_en: string;
      title_zh: string | null;
      tier_scope: string | null;
      content_stage: string | null;
      content_en: string | null;
      content_zh: string | null;
      status: string;
    }>;
  }> = [];
  for (const unit of unitRows) {
    const loRows = await syllabus.listLearningOutcomes(unit.id);
    units.push({
      id: unit.id,
      order_index: unit.order_index,
      title_en: unit.title_en,
      title_zh: unit.title_zh,
      los: loRows.map((lo) => ({
        id: lo.id,
        code: lo.code,
        title_en: lo.title_en,
        title_zh: lo.title_zh,
        tier_scope: lo.tier_scope,
        content_stage: lo.content_stage,
        content_en: lo.content_en,
        content_zh: lo.content_zh,
        status: lo.status,
      })),
    });
  }
  return units;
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
  const currentLosByCode = new Map<string, BuildDraftLo>();
  for (const unit of current.units) {
    for (const lo of unit.los) currentLosByCode.set(lo.code, lo);
  }
  const mergedUnits = (patch.units ?? current.units).map((unit) => ({
    ...unit,
    los: unit.los.map((lo) => {
      if (lo.content_en !== undefined) return lo;
      const previous = currentLosByCode.get(lo.code);
      return previous?.content_en ? { ...lo, content_en: previous.content_en } : lo;
    }),
  }));
  const merged: BuildDraft = {
    syllabus_version: patch.syllabus_version ?? current.syllabus_version,
    units: mergedUnits,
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

  // 只引用草稿里真正存在的试卷；别的旧试卷保留在试卷表，不会挂到新卷组上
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
    // 试卷只按草稿里出现过的写：P1–P4 覆盖旧骨架，新增的也会写表；
    // 草稿里没有的旧试卷（如 0580 之外多出的 Paper 5）不会被打断卷组引用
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
        contentEn: lo.content_en ?? null,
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
