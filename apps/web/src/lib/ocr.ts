/**
 * 浏览器端 OCR（tesseract.js，CDN 动态加载）。
 *
 * 约束（SPEC 1.2 / AGENT_NOTES 4.2）：识别算力不进 Worker，全部在浏览器完成；
 * 触发管理员手动选择图片，结果只作预填，必须人工校正后才进入导入草稿。
 */

const CDN_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

interface TesseractRecognizeResult {
  data: { text: string; confidence?: number };
}

interface TesseractLike {
  recognize(
    image: Blob | File | string,
    lang: string,
    options?: { logger?: (message: { status: string; progress: number }) => void },
  ): Promise<TesseractRecognizeResult>;
}

declare global {
  interface Window {
    Tesseract?: TesseractLike;
  }
}

let loader: Promise<TesseractLike> | null = null;

function loadTesseract(): Promise<TesseractLike> {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (loader) return loader;
  loader = new Promise<TesseractLike>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = CDN_URL;
    script.async = true;
    script.onload = () => {
      if (window.Tesseract) resolve(window.Tesseract);
      else reject(new Error('OCR 引擎加载后不可用'));
    };
    script.onerror = () => {
      loader = null;
      reject(new Error('无法从 CDN 加载 OCR 引擎，请检查网络后重试'));
    };
    document.head.appendChild(script);
  });
  return loader;
}

/**
 * 识别一张图片中的英文文本。
 * @param file 图片文件（png/jpg/webp 等）
 * @param onProgress 进度回调（status 为 tesseract 阶段名，progress 为 0–1）
 */
export async function recognizeImage(
  file: File | Blob,
  onProgress?: (status: string, progress: number) => void,
): Promise<{ text: string; confidence: number }> {
  const tesseract = await loadTesseract();
  const result = await tesseract.recognize(file, 'eng', {
    logger: (message) => onProgress?.(message.status, message.progress),
  });
  return {
    text: (result.data.text ?? '').trim(),
    confidence: result.data.confidence ?? 0,
  };
}

/** 预加载 OCR 引擎（管理员点开导入页时可提前拉取，减少首次等待） */
export function preloadOcr(): Promise<unknown> {
  return loadTesseract().catch(() => null);
}
