import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// PDF 解析全部在浏览器端完成，Worker 只接收结构化文本（SPEC 1.2 / AGENT_NOTES 4.2）
pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

interface TextSpan {
  str: string;
  x: number;
  y: number;
  width: number;
}

interface TextLine {
  y: number;
  text: string;
}

const LINE_Y_TOLERANCE = 4;
const WORD_GAP_THRESHOLD = 1;
/** 栏间空白带最小宽度（pt）；小于该值不算分栏 */
const MIN_GUTTER_WIDTH = 12;
/** 与上一行间距超过「中位行距 × 该系数」时，视为新的一块（表格行/段落） */
const BLOCK_GAP_FACTOR = 1.4;
/** 页眉页脚带高度（pt），找分栏时排除 */
const PAGE_CHROME_BAND = 45;

function joinRow(row: TextSpan[]): string {
  row.sort((a, b) => a.x - b.x);
  let line = '';
  let previous: TextSpan | null = null;
  for (const span of row) {
    if (!previous) {
      line = span.str;
    } else {
      const gap = span.x - (previous.x + previous.width);
      line += gap > WORD_GAP_THRESHOLD || (/[A-Za-z0-9]$/.test(line) && /^[A-Za-z0-9]/.test(span.str))
        ? ` ${span.str}`
        : span.str;
    }
    previous = span;
  }
  return line.trim();
}

/** 按 y 坐标把文字块归成行（页面从上到下，同一行内按 x 拼接） */
function groupRows(spans: TextSpan[]): TextSpan[][] {
  const sorted = [...spans].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: TextSpan[][] = [];
  for (const span of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - span.y) <= LINE_Y_TOLERANCE) {
      lastRow.push(span);
    } else {
      rows.push([span]);
    }
  }
  return rows;
}

function buildLines(spans: TextSpan[]): TextLine[] {
  return groupRows(spans)
    .map((row) => ({ y: row[0].y, text: joinRow(row) }))
    .filter((line) => Boolean(line.text));
}

/**
 * 找双栏/两列表格的中缝：
 * 排除页眉页脚和跨栏宽行后，在页面中部找一条最宽的空白竖带，返回其中点 x。
 * 找不到（单栏页面）返回 null。
 */
function findColumnSplit(spans: TextSpan[], pageWidth: number, pageHeight: number): number | null {
  const body = spans.filter(
    (span) =>
      span.y > PAGE_CHROME_BAND &&
      span.y < pageHeight - PAGE_CHROME_BAND &&
      span.x >= pageWidth * 0.05 &&
      span.x <= pageWidth * 0.95 &&
      span.width <= pageWidth * 0.34,
  );
  if (body.length === 0) return null;
  const intervals = body
    .map((span) => [span.x, span.x + Math.max(span.width, 1)] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (last && interval[0] <= last[1] + 0.5) last[1] = Math.max(last[1], interval[1]);
    else merged.push([...interval]);
  }
  let best: { width: number; x: number } | null = null;
  for (let i = 0; i + 1 < merged.length; i += 1) {
    const gapStart = merged[i][1];
    const gapEnd = merged[i + 1][0];
    const width = gapEnd - gapStart;
    const center = (gapStart + gapEnd) / 2;
    if (width >= MIN_GUTTER_WIDTH && center >= pageWidth * 0.35 && center <= pageWidth * 0.65) {
      if (!best || width > best.width) best = { width, x: center };
    }
  }
  return best ? best.x : null;
}

/**
 * 按版面顺序还原一页文本：
 * - 单栏页面：按 y 从上到下直接输出；
 * - 有中缝（双栏/左右两列的表格）：左栏、右栏分开归行；跨栏宽行（通栏段落/页眉）单独保留；
 *   再按行距把页面切成若干「块」，每块内先输出通栏行，再输出左栏整段，最后输出右栏整段，
 *   避免左右两栏同一高度的文字被交错拼成一行。
 */
function layoutPage(spans: TextSpan[], pageWidth: number, pageHeight: number): string[] {
  const split = findColumnSplit(spans, pageWidth, pageHeight);
  if (split === null) return buildLines(spans).map((line) => line.text);

  const left: TextLine[] = [];
  const right: TextLine[] = [];
  const wide: TextLine[] = [];

  for (const row of groupRows(spans)) {
    const crossesGutter = row.some((span) => span.x < split && span.x + span.width > split + 1);
    if (crossesGutter) {
      const text = joinRow(row);
      if (text) wide.push({ y: row[0].y, text });
      continue;
    }
    const leftSpans = row.filter((span) => span.x + span.width <= split + 1);
    const rightSpans = row.filter((span) => span.x >= split - 1);
    if (leftSpans.length > 0) {
      const text = joinRow(leftSpans);
      if (text) left.push({ y: row[0].y, text });
    }
    if (rightSpans.length > 0) {
      const text = joinRow(rightSpans);
      if (text) right.push({ y: row[0].y, text });
    }
  }

  // 中位行距 → 块切分阈值
  const gaps: number[] = [];
  for (const column of [left, right, wide]) {
    for (let i = 1; i < column.length; i += 1) {
      const gap = column[i - 1].y - column[i].y;
      if (gap > 1 && gap < 80) gaps.push(gap);
    }
  }
  gaps.sort((a, b) => a - b);
  const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 14;
  const blockGap = medianGap * BLOCK_GAP_FACTOR;

  const anchors: number[] = [];
  for (const column of [left, right, wide]) {
    for (let i = 0; i < column.length; i += 1) {
      const gap = i === 0 ? Infinity : column[i - 1].y - column[i].y;
      if (i === 0 || gap > blockGap) anchors.push(column[i].y);
    }
  }
  anchors.sort((a, b) => b - a);
  const blockY: number[] = [];
  for (const y of anchors) {
    if (blockY.length === 0 || Math.abs(blockY[blockY.length - 1] - y) > LINE_Y_TOLERANCE) blockY.push(y);
  }

  const blocks = blockY.map((y) => ({ y, wide: [] as string[], left: [] as string[], right: [] as string[] }));
  const place = (lines: TextLine[], key: 'wide' | 'left' | 'right'): void => {
    for (const line of lines) {
      let index = 0;
      for (let i = 0; i < blocks.length; i += 1) {
        if (blocks[i].y >= line.y - LINE_Y_TOLERANCE) index = i;
        else break;
      }
      blocks[index][key].push(line.text);
    }
  };
  place(wide, 'wide');
  place(left, 'left');
  place(right, 'right');

  const lines: string[] = [];
  for (const block of blocks) lines.push(...block.wide, ...block.left, ...block.right);
  return lines;
}

/**
 * 抽取 PDF 文本：
 * 1. 收集每个文字块的坐标，按 y 从上到下、x 从左到右排序；
 * 2. y 坐标接近的块归为同一行，按 x 拼接（按间距补空格）；
 * 3. 两栏/两列表格按「通栏 → 左栏 → 右栏」的版面顺序输出，保留“编号 + 标题”的整行结构。
 */
export async function extractPdfText(data: ArrayBuffer): Promise<string> {
  const document = await pdfjsLib.getDocument({ data }).promise;
  const lines: string[] = [];

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    const spans: TextSpan[] = [];

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = item.str.replace(/\s+/g, ' ').trim();
      if (!str) continue;
      spans.push({
        str,
        x: item.transform[4],
        y: item.transform[5],
        width: item.width,
      });
    }

    const pageWidth = page.view[2] - page.view[0];
    const pageHeight = page.view[3] - page.view[1];
    lines.push(...layoutPage(spans, pageWidth, pageHeight));

    page.cleanup();
  }

  await document.destroy();
  return lines.join('\n');
}
