export type VocabImportItem = {
  term_en: string;
  term_zh?: string;
  definition_en?: string;
  definition_zh?: string;
  ipa?: string;
};

const CJK = /[\u3400-\u9fff]/;
const POS_PAREN = /^(.*?)\s*\((?:n|v|vt|vi|adj|adv|prep|conj|pron|num|art|interj|pl|sing|abbr)\.?\s*\)$/i;

/** 解析一行：支持逗号 / Tab / 中文逗号 / 竖线分隔，支持双引号包住含逗号的字段 */
export function splitVocabLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',' || ch === '\t' || ch === '，' || ch === '|') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function cleanTermEn(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim();
  // 以句号结尾的英文（如 "transistor."）多半是从段落句子拆出来的，不是词条
  if (/\.\s*$/.test(s)) return '';
  const m = POS_PAREN.exec(s);
  if (m) s = m[1]!.trim();
  s = s.replace(/[\s,;:]+$/, '');
  if (s.length > 80) return '';
  // 必须以字母开头，过滤 "3+" 这类从释义里拆出来的碎片
  if (!/^[A-Za-z]/.test(s)) return '';
  // 含分号 / @ 或斜杠结尾的多半是句子碎片，不是词条
  if (/[;@]/.test(s) || /[\/／]$/.test(s)) return '';
  return s;
}

/** 页眉页脚、页码、标题等非词条行 */
function isNoiseLine(line: string): boolean {
  if (/^page\s*\d+(\s*(of|\/)\s*\d+)?$/i.test(line)) return true;
  if (/^(第\s*)?\d+\s*页?(\s*(of|\/)\s*\d+\s*页?)?$/i.test(line)) return true;
  if (!/[A-Za-z\u3400-\u9fff]/.test(line)) return true;
  if (/(vocabulary\s*list|glossary|word\s*list|词汇表|詞彙表|单词表|生词表)/i.test(line)) return true;
  if (/^(english|英文|单词|term|word)\s*(chinese|中文|翻译|meaning|释义|解释)?$/i.test(line)) return true;
  return false;
}

interface ParsedSegment {
  kind: 'en' | 'zh';
  text: string;
}

/**
 * 把一个片段拆成英文 / 中文两类：
 * - "polarity 极性（方向）" → en "polarity" + zh "极性（方向）"
 * - "base 基极 The bottom electrode" → en "base" + zh "基极" + en "The bottom electrode"
 */
function pushSegment(seg: string, out: ParsedSegment[]): void {
  const text = seg.trim();
  if (!text) return;
  const firstCjk = text.search(CJK);
  if (firstCjk === -1) {
    out.push({ kind: 'en', text });
    return;
  }
  if (firstCjk > 0) {
    const enPart = text.slice(0, firstCjk).trim();
    if (enPart) out.push({ kind: 'en', text: enPart });
  }
  const rest = text.slice(firstCjk).trim();
  // 中文后面又跟了一段英文（至少 2 个英文词）→ 当作英文解释
  const tail = /^([\s\S]*?)\s+([A-Za-z][A-Za-z0-9'’\-.,;:()\s]*)$/.exec(rest);
  if (tail && CJK.test(tail[1]!)) {
    const after = tail[2]!.trim();
    const words = after.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
    if (words.length >= 2) {
      out.push({ kind: 'zh', text: tail[1]!.trim() });
      out.push({ kind: 'en', text: after });
      return;
    }
  }
  out.push({ kind: 'zh', text: rest });
}

/** 一行 PDF 词表可能带 " / "、" | "、Tab 等分隔，一个格子可能同时含英文和中文 */
function splitGlossaryCells(line: string): string[] {
  return line
    .replace(/\u3000/g, ' ')
    .replace(/\s+[\/／|｜]\s+/g, ' | ')
    .replace(/\t+/g, ' | ')
    .replace(/\s*[|｜]\s*/g, ' | ')
    .split(' | ')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 解析 PDF 词表风格的一行，返回 0..N 条词条：
 * - "base / collector / 基极 / 集电极" → base↔基极、collector↔集电极
 * - "emitter / 发射极" → emitter↔发射极
 * - "polarity 极性（方向）" → polarity↔极性（方向）
 * - "base 基极 The bottom electrode" → base / 基极 / 英文解释
 * 纯英文段落或纯中文行返回空数组（不是词条）。
 */
export function parseGlossaryLine(line: string): VocabImportItem[] {
  const segs: ParsedSegment[] = [];
  for (const cell of splitGlossaryCells(line)) pushSegment(cell, segs);

  const items: VocabImportItem[] = [];
  let i = 0;
  while (i < segs.length) {
    const enGroup: string[] = [];
    while (i < segs.length && segs[i]!.kind === 'en') {
      enGroup.push(segs[i]!.text);
      i += 1;
    }
    const zhGroup: string[] = [];
    while (i < segs.length && segs[i]!.kind === 'zh') {
      zhGroup.push(segs[i]!.text);
      i += 1;
    }
    // 中文后面紧跟的英文：如果后面还有中文，那它是下一组词；否则是英文解释
    const defStart = i;
    const defGroup: string[] = [];
    while (i < segs.length && segs[i]!.kind === 'en') {
      defGroup.push(segs[i]!.text);
      i += 1;
    }
    if (defGroup.length > 0 && i < segs.length && segs[i]!.kind === 'zh') {
      i = defStart;
      defGroup.length = 0;
    }
    if (enGroup.length === 0 || zhGroup.length === 0) continue;
    const defEn = defGroup.join(' ').trim();

    if (enGroup.length === 1) {
      const term = cleanTermEn(enGroup[0]!);
      if (term) {
        const item: VocabImportItem = { term_en: term, term_zh: zhGroup.join('；') };
        if (defEn) item.definition_en = defEn;
        items.push(item);
      }
      continue;
    }
    // 多个英文词 + 多个中文释义：按顺序一一配对
    const pairCount = Math.min(enGroup.length, zhGroup.length);
    for (let k = 0; k < pairCount; k += 1) {
      const term = cleanTermEn(enGroup[k]!);
      if (!term) continue;
      const item: VocabImportItem = { term_en: term, term_zh: zhGroup[k]! };
      if (defEn) item.definition_en = defEn;
      items.push(item);
    }
    // 多出来的英文词：保留词条，中文留空给人工校对
    for (let k = pairCount; k < enGroup.length; k += 1) {
      const term = cleanTermEn(enGroup[k]!);
      if (!term) continue;
      const item: VocabImportItem = { term_en: term };
      if (defEn) item.definition_en = defEn;
      items.push(item);
    }
  }
  return items;
}

/**
 * 「单词@英文释义@中文释义」格式（也可只写两段：单词@中文释义 或 单词@英文释义）。
 * 用 @ 分隔，缺的部分留空（之后可在词条管理里用「LLM 补全所选」补全）。不符合返回 null。
 */
function parseAtFormatLine(line: string): VocabImportItem | null {
  if (!line.includes('@')) return null;
  const parts = line.split('@').map((s) => s.trim());
  if (parts.length < 2 || parts.length > 3) return null;
  const termRaw = parts[0] ?? '';
  if (!termRaw || CJK.test(termRaw) || !/^[A-Za-z]/.test(termRaw)) return null;
  const term = cleanTermEn(termRaw);
  if (!term) return null;
  const second = parts[1] ?? '';
  const third = parts[2] ?? '';
  const item: VocabImportItem = { term_en: term };
  if (parts.length === 2) {
    // 两段：第二段含中文当作中文释义，否则当作英文释义
    if (CJK.test(second)) item.term_zh = second;
    else if (second) item.definition_en = second;
  } else {
    if (second) item.definition_en = second;
    if (third) item.term_zh = third;
  }
  if (!item.term_zh && !item.definition_en) return null;
  return item;
}

/**
 * 「英文：英文释义/中文释义；」格式：
 * - 一行可写多条，用 ； / ; 分隔；
 * - 冒号后按 / 分成英文释义和中文释义（含中文的一段为中文释义），按原文保存，不翻译；
 * - 缺少英文释义或中文释义时留空，由导入接口自动补齐。
 * 不符合该格式返回 null，交给其他解析方式。
 */
function parseColonFormatLine(line: string): VocabImportItem[] | null {
  if (!/[:：]/.test(line)) return null;
  const parts = line.split(/[；;]/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const out: VocabImportItem[] = [];
  for (const part of parts) {
    const m = /^([^:：]+?)\s*[:：]\s*(.+)$/.exec(part);
    if (!m) return null;
    const termRaw = m[1]!.trim();
    const rest = m[2]!.trim();
    if (CJK.test(termRaw) || !/^[A-Za-z]/.test(termRaw)) return null;
    const term = cleanTermEn(termRaw);
    if (!term) return null;
    const segs = rest.split(/\s*[\/／]\s*/).map((s) => s.trim()).filter(Boolean);
    let defEn = '';
    let zh = '';
    for (const seg of segs) {
      if (CJK.test(seg)) zh = zh ? `${zh}；${seg}` : seg;
      else defEn = defEn ? `${defEn}/${seg}` : seg;
    }
    if (!defEn && !zh) return null;
    const item: VocabImportItem = { term_en: term };
    if (zh) item.term_zh = zh;
    if (defEn) item.definition_en = defEn;
    out.push(item);
  }
  return out.length > 0 ? out : null;
}

/** 逗号 / Tab / 竖线分隔的单行词条（TXT / CSV / 粘贴） */
function looksLikeCsvLine(line: string): boolean {
  if (/\s[\/／｜|]\s/.test(line)) return false;
  const firstSep = line.search(/[,\t，|｜]/);
  if (firstSep <= 0) return false;
  const head = line.slice(0, firstSep);
  return !CJK.test(head) && /^[\s"A-Za-z]/.test(head);
}

function parseCsvLine(line: string): VocabImportItem | null {
  const cells = splitVocabLine(line);
  const en = cells[0]?.trim() ?? '';
  if (!en) return null;
  const item: VocabImportItem = { term_en: en };
  const zh = cells[1]?.trim();
  if (zh) item.term_zh = zh;
  const defEn = cells[2]?.trim();
  if (defEn) item.definition_en = defEn;
  return item;
}

function dedupeItems(items: VocabImportItem[]): VocabImportItem[] {
  const seen = new Map<string, VocabImportItem>();
  const out: VocabImportItem[] = [];
  for (const it of items) {
    const term = it.term_en.replace(/\s+/g, ' ').trim();
    if (!term) continue;
    const key = term.toLowerCase();
    const prev = seen.get(key);
    if (prev) {
      // 重复词条：把后面出现的英文解释 / 中文释义补到已有条目上
      if (!prev.definition_en && it.definition_en) prev.definition_en = it.definition_en;
      if (!prev.term_zh && it.term_zh) prev.term_zh = it.term_zh;
      continue;
    }
    const copy = { ...it, term_en: term };
    seen.set(key, copy);
    out.push(copy);
  }
  return out;
}

/**
 * 自定义分隔符格式：英文词 + fieldSep + 英文释义 + fieldSep + 中文释义。
 * 缺的部分留空（之后可在词条管理里用「LLM 补全所选」补全）。不符合返回 null。
 */
function parseSepFormatLine(line: string, fieldSep: string): VocabImportItem | null {
  if (!fieldSep || !line.includes(fieldSep)) return null;
  const parts = line.split(fieldSep).map((s) => s.trim());
  if (parts.length < 2) return null;
  const termRaw = parts[0] ?? '';
  if (!termRaw || CJK.test(termRaw) || !/^[A-Za-z]/.test(termRaw)) return null;
  const term = cleanTermEn(termRaw);
  if (!term) return null;
  const item: VocabImportItem = { term_en: term };
  if (parts.length === 2) {
    // 两段：第二段含中文当作中文释义，否则当作英文释义
    const second = parts[1] ?? '';
    if (CJK.test(second)) item.term_zh = second;
    else if (second) item.definition_en = second;
  } else {
    const second = parts[1] ?? '';
    const third = parts.slice(2).map((s) => s.trim()).filter(Boolean).join(fieldSep);
    if (second) item.definition_en = second;
    if (third) item.term_zh = third;
  }
  if (!item.term_zh && !item.definition_en) return null;
  return item;
}

export interface VocabImportOptions {
  /** 英文词 / 英文释义 / 中文释义之间的分隔符，默认 @ */
  fieldSep?: string;
  /** 每条词条结尾的分隔符，默认 <br>（也兼容 <br/>、<br /> 和换行） */
  recordSep?: string;
}

/** 把每条结尾的分隔符统一替换成换行 */
function splitRecords(text: string, recordSep: string): string[] {
  let normalized = text;
  const sep = recordSep.trim();
  if (sep && sep.toLowerCase() !== '\\n' && sep.toLowerCase() !== 'newline') {
    if (/^<br\s*\/?>$/i.test(sep)) {
      normalized = normalized.replace(/<br\s*\/?>/gi, '\n');
    } else {
      const escaped = sep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      normalized = normalized.replace(new RegExp(escaped, 'g'), '\n');
    }
  }
  return normalized
    .split(/\r?\n/)
    .map((line) => line.replace(/\u00a0/g, ' ').replace(/\u3000/g, ' ').trim())
    .filter(Boolean)
    .filter((line) => !isNoiseLine(line));
}

/**
 * 把文本框内容解析成词条：
 * - 先按「每条结尾分隔符」（默认 <br>，也支持换行）切分记录；
 * - 每条记录内按「字段分隔符」（默认 @）切出 英文词 / 英文释义 / 中文释义；
 * - 首行是表头（含 term_en / word / english / 英文 / 单词）则按表头列映射；
 * - 没有字段分隔符时，仍兼容旧格式：冒号格式、逗号/Tab/竖线分隔、PDF 词表行。
 * 页码、页眉、"English 中文" 表头、纯英文段落会被自动跳过。
 */
export function parseVocabImportText(text: string, options: VocabImportOptions = {}): VocabImportItem[] {
  const fieldSep = options.fieldSep === undefined ? '@' : options.fieldSep;
  const recordSep = options.recordSep === undefined ? '<br>' : options.recordSep;
  const lines = splitRecords(text, recordSep);
  if (lines.length === 0) return [];

  const header = splitVocabLine(lines[0]!).map((cell) => cell.toLowerCase());
  const hasHeader = header.some((cell) => ['term_en', 'word', 'english', '英文', '单词'].includes(cell));

  const items: VocabImportItem[] = [];
  if (hasHeader) {
    const col = { en: 0, zh: 1, defEn: -1, defZh: -1, ipa: -1 };
    col.en = header.findIndex((h) => ['term_en', 'word', 'english', '英文', '单词'].includes(h));
    col.zh = header.findIndex((h) => ['term_zh', 'meaning', 'translation', '中文', '释义'].includes(h));
    col.defEn = header.findIndex((h) => ['definition_en', 'definition'].includes(h));
    col.defZh = header.findIndex((h) => ['definition_zh', 'definition_cn'].includes(h));
    col.ipa = header.findIndex((h) => h === 'ipa');
    if (col.en < 0) col.en = 0;
    for (let i = 1; i < lines.length; i += 1) {
      const cells = splitVocabLine(lines[i]!);
      const en = cells[col.en]?.trim() ?? '';
      if (!en) continue;
      const item: VocabImportItem = { term_en: en };
      const zh = col.zh >= 0 ? cells[col.zh]?.trim() : '';
      if (zh) item.term_zh = zh;
      if (col.defEn >= 0 && cells[col.defEn]?.trim()) item.definition_en = cells[col.defEn]!.trim();
      if (col.defZh >= 0 && cells[col.defZh]?.trim()) item.definition_zh = cells[col.defZh]!.trim();
      if (col.ipa >= 0 && cells[col.ipa]?.trim()) item.ipa = cells[col.ipa]!.trim();
      items.push(item);
    }
    return dedupeItems(items);
  }

  for (const line of lines) {
    const sepItem = parseSepFormatLine(line, fieldSep);
    if (sepItem) {
      items.push(sepItem);
      continue;
    }
    const atItem = parseAtFormatLine(line);
    if (atItem) {
      items.push(atItem);
      continue;
    }
    const colonItems = parseColonFormatLine(line);
    if (colonItems) {
      items.push(...colonItems);
      continue;
    }
    if (looksLikeCsvLine(line)) {
      const item = parseCsvLine(line);
      if (item) items.push(item);
    } else {
      items.push(...parseGlossaryLine(line));
    }
  }
  return dedupeItems(items);
}
