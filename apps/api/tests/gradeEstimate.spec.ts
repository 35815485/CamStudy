import { describe, expect, it } from 'vitest';
import { estimateGrade, toPercent, type GradeBandLike } from '../src/services/gradeEstimate';

function band(overrides: Partial<GradeBandLike>): GradeBandLike {
  return { grade: 'A', min_marks: null, max_marks: null, min_percent: null, ...overrides };
}

describe('等级预估换算', () => {
  it('原始分优先：按 min_marks 从高到低匹配', () => {
    const bands = [
      band({ grade: 'A*', min_marks: 80, max_marks: 100 }),
      band({ grade: 'A', min_marks: 70, max_marks: 100 }),
      band({ grade: 'B', min_marks: 60, max_marks: 100 }),
    ];
    expect(estimateGrade(bands, { marksGained: 75, marksMax: 100 })).toEqual({
      grade: 'A',
      basis: 'marks',
      reason: null,
    });
    expect(estimateGrade(bands, { marksGained: 90, marksMax: 100 }).grade).toBe('A*');
  });

  it('低于所有原始分阈值时取最低档', () => {
    const bands = [
      band({ grade: 'A', min_marks: 70, max_marks: 100 }),
      band({ grade: 'B', min_marks: 60, max_marks: 100 }),
    ];
    expect(estimateGrade(bands, { marksGained: 10, marksMax: 100 }).grade).toBe('B');
  });

  it('没有原始分时回退得分率', () => {
    const bands = [
      band({ grade: 'A*', min_percent: 90 }),
      band({ grade: 'A', min_percent: 80 }),
      band({ grade: 'B', min_percent: 70 }),
    ];
    const result = estimateGrade(bands, { marksGained: 82, marksMax: 100 });
    expect(result.grade).toBe('A');
    expect(result.basis).toBe('percent');
  });

  it('原始分与得分率同时存在时，优先原始分', () => {
    const bands = [
      band({ grade: 'A', min_marks: 70, max_marks: 100, min_percent: 95 }),
      band({ grade: 'B', min_marks: 50, max_marks: 100, min_percent: 60 }),
    ];
    // 75/100：按原始分是 A，按得分率 75% 只能到 B
    const result = estimateGrade(bands, { marksGained: 75, marksMax: 100 });
    expect(result.grade).toBe('A');
    expect(result.basis).toBe('marks');
  });

  it('没有任何分数线时返回空等级与 NO_BOUNDARIES', () => {
    expect(estimateGrade([], { marksGained: 80, marksMax: 100 })).toEqual({
      grade: null,
      basis: null,
      reason: 'NO_BOUNDARIES',
    });
  });

  it('有档位但缺可用阈值时返回 NO_USABLE_BAND，不臆造等级', () => {
    const bands = [band({ grade: 'A' }), band({ grade: 'B' })];
    expect(estimateGrade(bands, { marksGained: 80, marksMax: 100 })).toEqual({
      grade: null,
      basis: null,
      reason: 'NO_USABLE_BAND',
    });
  });

  it('原始分缺 max_marks 时不算可用，回退到得分率', () => {
    const bands = [
      band({ grade: 'A', min_marks: 70, min_percent: 90 }),
      band({ grade: 'B', min_marks: 50, min_percent: 60 }),
    ];
    const result = estimateGrade(bands, { marksGained: 62, marksMax: 100 });
    expect(result.basis).toBe('percent');
    expect(result.grade).toBe('B');
  });

  it('满分非法时得分率为 null', () => {
    expect(toPercent(10, 0)).toBeNull();
    expect(toPercent(10, 40)).toBe(25);
  });
});
