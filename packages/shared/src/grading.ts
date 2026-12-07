import { GRADING_SCALES, type Qualification } from './constants';

/**
 * 等级换算：IGCSE A*–G、AS a–e、A Level A*–E 三套标尺彼此隔离。
 * 文档未给出分数线（band 的 min_percent），阶段 1 只提供结构与隔离校验，
 * 真正换算（阶段 4 等级预估）读取 grading_scales.bands_json。
 */
export interface GradeBand {
  grade: string;
  min_percent: number | null;
}

export class GradeScaleMismatchError extends Error {
  constructor(
    public readonly qualification: string,
    public readonly scaleKey: string,
  ) {
    super(`等级标尺混用：qualification=${qualification} 不能使用 scale=${scaleKey}`);
    this.name = 'GradeScaleMismatchError';
  }
}

export function requireScale(qualification: Qualification | string, scaleKey: string): void {
  const expected: string | null =
    qualification === 'IGCSE'
      ? GRADING_SCALES.IGCSE
      : qualification === 'AS'
        ? GRADING_SCALES.AS
        : qualification === 'A_LEVEL'
          ? GRADING_SCALES.A_LEVEL
          : null;
  if (expected === null || expected !== scaleKey) {
    throw new GradeScaleMismatchError(String(qualification), scaleKey);
  }
}

/** 按档位从高到低匹配；无 min_percent（文档未给分数线）时返回 null，不臆造分数 */
export function convertWithScale(bands: GradeBand[], percentage: number): string | null {
  if (!Number.isFinite(percentage)) return null;
  const usable = bands.filter((b) => typeof b.min_percent === 'number');
  if (usable.length === 0) return null;
  const sorted = [...usable].sort((a, b) => (b.min_percent as number) - (a.min_percent as number));
  for (const band of sorted) {
    if (percentage >= (band.min_percent as number)) return band.grade;
  }
  return sorted[sorted.length - 1].grade;
}

export function gradeIgcse(percentage: number, bands: GradeBand[] = []): string | null {
  requireScale('IGCSE', GRADING_SCALES.IGCSE);
  return convertWithScale(bands, percentage);
}

export function gradeAs(percentage: number, bands: GradeBand[] = []): string | null {
  requireScale('AS', GRADING_SCALES.AS);
  return convertWithScale(bands, percentage);
}

export function gradeALevel(percentage: number, bands: GradeBand[] = []): string | null {
  requireScale('A_LEVEL', GRADING_SCALES.A_LEVEL);
  return convertWithScale(bands, percentage);
}
