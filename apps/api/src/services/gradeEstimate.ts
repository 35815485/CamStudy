/**
 * 等级预估换算（阶段 4 · P4-D）。
 * 规则（需求方确认）：
 * 1) 原始分优先：档位有 min_marks 且知道该组件满分时，按 min_marks 匹配；
 * 2) 否则回退得分率：档位有 min_percent 时按百分比匹配；
 * 3) 都没有可用阈值 → 不评级（grade=null），由前端只展示得分率，绝不臆造。
 */

export interface GradeBandLike {
  grade: string;
  min_marks: number | null;
  max_marks: number | null;
  min_percent: number | null;
}

export interface GradeEstimateResult {
  grade: string | null;
  /** 判定依据：marks=原始分，percent=得分率，null=无可用阈值 */
  basis: 'marks' | 'percent' | null;
  /** 无等级时说明原因，便于前端提示 */
  reason: string | null;
}

/** 把分数换成百分比，保留一位小数 */
export function toPercent(marksGained: number, marksMax: number): number | null {
  if (!Number.isFinite(marksGained) || !Number.isFinite(marksMax) || marksMax <= 0) return null;
  return Math.round((marksGained / marksMax) * 1000) / 10;
}

export function estimateGrade(
  bands: GradeBandLike[],
  scored: { marksGained: number; marksMax: number },
): GradeEstimateResult {
  if (bands.length === 0) {
    return { grade: null, basis: null, reason: 'NO_BOUNDARIES' };
  }

  // 1) 原始分优先
  const byMarks = bands.filter(
    (band) => typeof band.min_marks === 'number' && typeof band.max_marks === 'number' && band.max_marks > 0,
  );
  if (byMarks.length > 0) {
    const sorted = [...byMarks].sort((a, b) => (b.min_marks as number) - (a.min_marks as number));
    const hit = sorted.find((band) => scored.marksGained >= (band.min_marks as number));
    if (hit) return { grade: hit.grade, basis: 'marks', reason: null };
    // 低于所有阈值：取最低档
    return { grade: sorted[sorted.length - 1].grade, basis: 'marks', reason: null };
  }

  // 2) 回退得分率
  const percentage = toPercent(scored.marksGained, scored.marksMax);
  const byPercent = bands.filter((band) => typeof band.min_percent === 'number');
  if (percentage !== null && byPercent.length > 0) {
    const sorted = [...byPercent].sort((a, b) => (b.min_percent as number) - (a.min_percent as number));
    const hit = sorted.find((band) => percentage >= (band.min_percent as number));
    if (hit) return { grade: hit.grade, basis: 'percent', reason: null };
    return { grade: sorted[sorted.length - 1].grade, basis: 'percent', reason: null };
  }

  // 3) 有档位但缺可用阈值：不评级
  return { grade: null, basis: null, reason: 'NO_USABLE_BAND' };
}
