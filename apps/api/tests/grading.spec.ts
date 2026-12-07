import { describe, expect, it } from 'vitest';
import { GRADING_SCALES, gradeIgcse, GradeScaleMismatchError, requireScale, type GradeBand } from '@camstudy/shared';
import { gradeObjective, marksFromHitPoints, normalizeAnswer } from '../src/services/grading';

describe('答案归一化与客观题判分', () => {
  it('选项字母带前缀也能识别', () => {
    expect(normalizeAnswer('A. x = 5')).toBe('A');
    expect(normalizeAnswer('b')).toBe('B');
    expect(normalizeAnswer(['B', 'A'])).toBe('A,B');
  });

  it('全对得满分，答错 0 分', () => {
    const question = {
      id: 'q1',
      question_type: 'single_choice',
      grading_mode: 'mark_points',
      correct_answer: 'B',
      marks_max: 1,
      mark_scheme_en_json: null,
      mark_scheme_zh_json: null,
    };
    expect(gradeObjective(question, 'B').marks).toBe(1);
    expect(gradeObjective(question, 'C').marks).toBe(0);
    expect(gradeObjective(question, null).marks).toBe(0);
  });

  it('命中 2/4 个得分点得 2 分（B4）', () => {
    const points = [{ marks: 1 }, { marks: 1 }, { marks: 1 }, { marks: 1 }];
    expect(marksFromHitPoints(points, [0, 1], 4)).toBe(2);
    expect(marksFromHitPoints(points, [0, 1, 2, 3, 3], 4)).toBe(4);
  });
});

describe('等级标尺隔离', () => {
  const bands: GradeBand[] = [
    { grade: 'A*', min_percent: 90 },
    { grade: 'A', min_percent: 80 },
    { grade: 'B', min_percent: 70 },
  ];

  it('IGCSE 用 A*–G 标尺', () => {
    expect(gradeIgcse(85, bands)).toBe('A');
  });

  it('AS 与 A Level 不能共用 IGCSE 标尺', () => {
    expect(() => requireScale('AS', GRADING_SCALES.IGCSE)).toThrow(GradeScaleMismatchError);
    expect(() => requireScale('A_LEVEL', GRADING_SCALES.AS)).toThrow(GradeScaleMismatchError);
    expect(() => requireScale('IGCSE', GRADING_SCALES.IGCSE)).not.toThrow();
  });

  it('无分数线时返回 null，不臆造等级', () => {
    expect(gradeIgcse(85, [{ grade: 'A*', min_percent: null }])).toBeNull();
  });
});
