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

const LINE_Y_TOLERANCE = 3;
const WORD_GAP_THRESHOLD = 1;

/**
 * 抽取 PDF 文本：
 * 1. 收集每个文字块的坐标，按 y 从上到下、x 从左到右排序；
 * 2. y 坐标接近的块归为同一行，按 x 拼接（按间距补空格）；
 * 3. 保留“编号 + 标题”的整行结构，便于服务端规则提取。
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

    // y 降序（页面从上到下），同一高度按 x 升序
    spans.sort((a, b) => b.y - a.y || a.x - b.x);

    const rows: TextSpan[][] = [];
    for (const span of spans) {
      const lastRow = rows[rows.length - 1];
      if (lastRow && Math.abs(lastRow[0].y - span.y) <= LINE_Y_TOLERANCE) {
        lastRow.push(span);
      } else {
        rows.push([span]);
      }
    }

    for (const row of rows) {
      row.sort((a, b) => a.x - b.x);
      let line = '';
      let previous: TextSpan | null = null;
      for (const span of row) {
        if (!previous) {
          line = span.str;
        } else {
          const gap = span.x - (previous.x + previous.width);
          line += gap > WORD_GAP_THRESHOLD || /[A-Za-z0-9]$/.test(line) && /^[A-Za-z0-9]/.test(span.str)
            ? ` ${span.str}`
            : span.str;
        }
        previous = span;
      }
      if (line.trim()) lines.push(line.trim());
    }

    page.cleanup();
  }

  await document.destroy();
  return lines.join('\n');
}
