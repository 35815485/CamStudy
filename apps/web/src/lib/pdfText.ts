import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// PDF 解析全部在浏览器端完成，Worker 只接收结构化文本（SPEC 1.2 / AGENT_NOTES 4.2）
pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

/**
 * 抽取 PDF 文本，按 y 坐标变化换行，尽量保留"编号 + 标题"的行结构，
 * 便于服务端用保守规则提取 LO 编号与试卷参数。
 */
export async function extractPdfText(data: ArrayBuffer): Promise<string> {
  const document = await pdfjsLib.getDocument({ data }).promise;
  const lines: string[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    let currentY: number | null = null;
    let current = '';
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const text = item.str;
      if (!text) continue;
      const y = item.transform[5];
      if (currentY === null || Math.abs(y - currentY) <= 2) {
        current = current ? `${current} ${text}` : text;
      } else {
        if (current.trim()) lines.push(current.trim());
        current = text;
      }
      currentY = y;
    }
    if (current.trim()) lines.push(current.trim());
    page.cleanup();
  }
  await document.destroy();
  return lines.join('\n');
}
