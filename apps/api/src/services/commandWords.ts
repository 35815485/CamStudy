/**
 * command word 识别（阶段 4 · P4-B）。
 * 只按题干首词精确匹配已登记词条，命中不了就返回 null——不猜测、不臆造。
 */

/** 常见题干前缀，跳过它们后再看首词（如 "1. Explain ..." / "a) Describe ..."） */
const LEADING_NOISE = /^(?:\d+\s*[.)、]?\s*|[a-h]\s*[.)]\s*|\(\d+\)\s*|\([a-h]\)\s*)/i;

/**
 * 从英文题干识别 command word。
 * @param stemEn 英文题干
 * @param knownKeys 已登记且启用的 command word key（小写）
 * @returns 命中的 key；无法判定返回 null
 */
export function detectCommandWord(stemEn: string, knownKeys: readonly string[]): string | null {
  if (!stemEn) return null;
  const normalizedKeys = new Set(knownKeys.map((key) => key.toLowerCase()));

  let text = stemEn.trim();
  if (!text) return null;
  text = text.replace(LEADING_NOISE, '').trim();

  const match = text.match(/^([A-Za-z][A-Za-z-]*)/);
  if (!match) return null;

  const first = match[1].toLowerCase();
  return normalizedKeys.has(first) ? first : null;
}

/** 错题统计补上正确率，供前端直接展示 */
export function withAccuracy(
  rows: Array<{ command_word: string; attempted: number; wrong: number }>,
): Array<{ command_word: string; attempted: number; wrong: number; accuracy: number }> {
  return rows.map((row) => ({
    ...row,
    accuracy: row.attempted > 0 ? Math.round(((row.attempted - row.wrong) / row.attempted) * 100) : 0,
  }));
}
