/**
 * 导入 v1 解析（阶段 1 只到「产出 import_drafts(pending)」）：
 * - 文本/URL 粘贴 → 按空行切块
 * - target=question 时尽力解析选项、答案、得分点与分值
 * - 不抓取任何网站正文，不做 OCR（OCR/PDF 解析在浏览器端）
 */

export interface ParsedDraft {
  draft_type: 'lo' | 'question';
  payload: Record<string, unknown>;
  parse_errors: string[];
}

const OPTION_PATTERN = /^([A-D])[.)、]\s*(.+)$/i;

function splitBlocks(text: string): string[] {
  return text
    .split(/\n\s*\n|^-{3,}$/m)
    .map((block) => block.trim())
    .filter(Boolean);
}

function parseQuestionBlock(block: string, defaults: Record<string, unknown>): ParsedDraft {
  const parseErrors: string[] = [];
  const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const stemLines: string[] = [];
  const options: string[] = [];
  let answer: string | null = null;
  let marks: number | null = null;
  const markSchemeLines: string[] = [];
  let inMarkScheme = false;

  for (const line of lines) {
    const option = line.match(OPTION_PATTERN);
    if (option) {
      options.push(`${option[1].toUpperCase()}. ${option[2]}`);
      continue;
    }
    const answerMatch = line.match(/^(?:answer|答案)[:：]\s*(.+)$/i);
    if (answerMatch) {
      answer = answerMatch[1].trim();
      continue;
    }
    if (/^mark\s*scheme|^评分标准|^得分点/i.test(line)) {
      inMarkScheme = true;
      const inline = line.replace(/^mark\s*scheme[:：]?\s*|^评分标准[:：]?\s*|^得分点[:：]?\s*/i, '').trim();
      if (inline) markSchemeLines.push(inline);
      continue;
    }
    if (inMarkScheme) {
      markSchemeLines.push(line.replace(/^[-*\d.)\s]+/, '').trim());
      continue;
    }
    const marksMatch = line.match(/^\((\d+)\s*marks?\)$|^marks?[:：]\s*(\d+)$/i);
    if (marksMatch) {
      marks = Number(marksMatch[1] ?? marksMatch[2]);
      continue;
    }
    stemLines.push(line);
  }

  const points = markSchemeLines
    .flatMap((line) => line.split(/[;；]/))
    .map((line) => line.trim())
    .filter(Boolean);

  const stem = stemLines.join(' ').trim();
  if (!stem) parseErrors.push('缺少题干');
  if (!answer && points.length === 0) parseErrors.push('缺少答案与得分点');
  if (!marks) marks = points.length || 1;

  const payload = {
    ...defaults,
    stem_en: stem || '(未能解析题干)',
    stem_zh: '',
    options_en_json: options.length ? options : null,
    options_zh_json: null,
    correct_answer: answer,
    marks_max: marks,
    question_type: options.length ? 'single_choice' : 'structured',
    grading_mode: 'mark_points',
    mark_scheme_en_json: points.length
      ? points.map((point) => ({ point_en: point, point_zh: '', marks: 1 }))
      : null,
    mark_scheme_zh_json: null,
    source_type: (defaults.source_type as string | undefined) ?? 'import',
    source_ref: null,
  };
  if (!payload.mark_scheme_en_json) parseErrors.push('缺少得分点，审核前需补齐');

  return { draft_type: 'question', payload, parse_errors: parseErrors };
}

export function parseImportText(
  text: string,
  target: 'question' | 'lo',
  defaults: Record<string, unknown> = {},
): ParsedDraft[] {
  const blocks = splitBlocks(text);
  if (target === 'lo') {
    return blocks.map((block) => {
      const [firstLine, ...rest] = block.split(/\r?\n/);
      return {
        draft_type: 'lo' as const,
        payload: {
          ...defaults,
          title_en: firstLine.trim().slice(0, 120),
          title_zh: '',
          content_en: block,
          content_zh: '',
        },
        parse_errors: rest.length === 0 ? ['暂无正文，仅标题'] : [],
      };
    });
  }
  return blocks.map((block) => parseQuestionBlock(block, defaults));
}
