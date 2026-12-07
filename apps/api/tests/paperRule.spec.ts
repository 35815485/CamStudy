import { describe, expect, it } from 'vitest';
import { validatePaperCombo, type ComboDef, type PaperDef } from '@camstudy/shared';

const paper = (paper_type: string, tier: string | null = null, sections: PaperDef['sections'] = []): PaperDef => ({
  paper_type,
  tier,
  grading_mode: 'mark_points',
  sections,
});

const subject = (code: string, has_tier: boolean, qualifications: string[]) => ({ code, has_tier, qualifications });

describe('validatePaperCombo：资格与分层', () => {
  it('0580 Core 只能 P1+P3，Extended 只能 P2+P4', () => {
    const paperDefs = [paper('P1', 'CORE'), paper('P3', 'CORE'), paper('P2', 'EXTENDED'), paper('P4', 'EXTENDED')];
    const combos: ComboDef[] = [
      { qualification: 'IGCSE', papers: ['P1', 'P3'], weights: null },
      { qualification: 'IGCSE', papers: ['P2', 'P4'], weights: null },
    ];
    const ok = validatePaperCombo({
      subject: subject('0580', true, ['IGCSE']),
      qualification: 'IGCSE',
      tier: 'CORE',
      papers: ['P1', 'P3'],
      paperDefs,
      combos,
    });
    expect(ok.ok).toBe(true);

    const mismatch = validatePaperCombo({
      subject: subject('0580', true, ['IGCSE']),
      qualification: 'IGCSE',
      tier: 'EXTENDED',
      papers: ['P1', 'P3'],
      paperDefs,
      combos,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.issues.map((issue) => issue.code)).toContain('PAPER_TIER_MISMATCH');
  });

  it('分层科目缺 tier 直接拒绝', () => {
    const result = validatePaperCombo({
      subject: subject('0580', true, ['IGCSE']),
      qualification: 'IGCSE',
      tier: null,
      papers: ['P2', 'P4'],
      paperDefs: [paper('P2', 'EXTENDED'), paper('P4', 'EXTENDED')],
      combos: [{ qualification: 'IGCSE', papers: ['P2', 'P4'], weights: null }],
    });
    expect(result.issues.map((issue) => issue.code)).toContain('TIER_REQUIRED');
  });

  it('A2 不能独立建卷', () => {
    const result = validatePaperCombo({
      subject: subject('9709', false, ['AS', 'A2', 'A_LEVEL']),
      qualification: 'A2',
      papers: ['P1', 'P3'],
      paperDefs: [paper('P1'), paper('P3')],
      combos: [{ qualification: 'A_LEVEL', papers: ['P1', 'P3', 'P4', 'P5'], weights: null }],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('A2_NOT_STANDALONE');
  });

  it('AS 不允许 tier', () => {
    const result = validatePaperCombo({
      subject: subject('9709', false, ['AS', 'A2', 'A_LEVEL']),
      qualification: 'AS',
      tier: 'CORE',
      papers: ['P1', 'P2'],
      paperDefs: [paper('P1'), paper('P2')],
      combos: [{ qualification: 'AS', papers: ['P1', 'P2'], weights: null }],
    });
    expect(result.issues.map((issue) => issue.code)).toContain('TIER_NOT_ALLOWED');
  });
});

describe('validatePaperCombo：卷组匹配', () => {
  const paperDefs = [paper('P1'), paper('P2'), paper('P3'), paper('P4'), paper('P5'), paper('P6')];
  const combos: ComboDef[] = [
    { qualification: 'IGCSE', papers: ['P1', 'P3', 'P5'], weights: null },
    { qualification: 'IGCSE', papers: ['P2', 'P4', 'P6'], weights: null },
  ];

  it('8 种组合中的合法组合通过', () => {
    const result = validatePaperCombo({
      subject: subject('0625', false, ['IGCSE']),
      qualification: 'IGCSE',
      papers: ['P1', 'P3', 'P6'],
      paperDefs: [...paperDefs, paper('P6')].filter((item, index, arr) => arr.findIndex((p) => p.paper_type === item.paper_type) === index),
      combos: [...combos, { qualification: 'IGCSE', papers: ['P1', 'P3', 'P6'], weights: null }],
    });
    expect(result.ok).toBe(true);
  });

  it('非法组合给出合法清单', () => {
    const result = validatePaperCombo({
      subject: subject('0625', false, ['IGCSE']),
      qualification: 'IGCSE',
      papers: ['P1', 'P2', 'P3'],
      paperDefs,
      combos,
    });
    expect(result.ok).toBe(false);
    const issue = result.issues.find((item) => item.code === 'PAPER_COMBO_INVALID');
    expect(issue?.message).toContain('P1+P3+P5');
  });

  it('9709 AS 只允许 P1+P2 / P1+P4 / P1+P5', () => {
    const result = validatePaperCombo({
      subject: subject('9709', false, ['AS', 'A2', 'A_LEVEL']),
      qualification: 'AS',
      papers: ['P1', 'P3'],
      paperDefs: [paper('P1'), paper('P2'), paper('P3'), paper('P4'), paper('P5')],
      combos: [
        { qualification: 'AS', papers: ['P1', 'P2'], weights: null },
        { qualification: 'AS', papers: ['P1', 'P4'], weights: null },
        { qualification: 'AS', papers: ['P1', 'P5'], weights: null },
      ],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === 'PAPER_COMBO_INVALID')).toBe(true);
  });
});

describe('validatePaperCombo：卷内选题', () => {
  const paperDefs: PaperDef[] = [
    {
      paper_type: 'P1',
      tier: null,
      grading_mode: 'mark_points',
      sections: [
        { section_key: 'A', choose_count: 1, question_count: 3, marks_per_q: 25 },
        { section_key: 'B', choose_count: 1, question_count: 3, marks_per_q: 25 },
        { section_key: 'C', choose_count: 1, question_count: 3, marks_per_q: 25 },
      ],
    },
    paper('P2'),
  ];
  const combos: ComboDef[] = [
    { qualification: 'IGCSE', papers: ['P1', 'P2'], weights: null },
  ];

  it('0460 P1 只给 1 道题 → section 未覆盖', () => {
    const result = validatePaperCombo({
      subject: subject('0460', false, ['IGCSE']),
      qualification: 'IGCSE',
      papers: ['P1', 'P2'],
      paperDefs,
      combos,
      sectionPlan: [{ paper_type: 'P1', section_key: 'A', question_ids: ['q1'] }],
    });
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => issue.code);
    expect(codes).toContain('SECTION_NOT_COVERED');
  });

  it('三个 section 各 1 题 → 通过', () => {
    const result = validatePaperCombo({
      subject: subject('0460', false, ['IGCSE']),
      qualification: 'IGCSE',
      papers: ['P1', 'P2'],
      paperDefs,
      combos,
      sectionPlan: [
        { paper_type: 'P1', section_key: 'A', question_ids: ['q1'] },
        { paper_type: 'P1', section_key: 'B', question_ids: ['q2'] },
        { paper_type: 'P1', section_key: 'C', question_ids: ['q3'] },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('0495 四选二只选 1 篇 → 数量不符', () => {
    const defs: PaperDef[] = [
      {
        paper_type: 'P2',
        tier: null,
        grading_mode: 'mark_points',
        sections: [{ section_key: 'A', choose_count: 2, question_count: 4, marks_per_q: null }],
      },
    ];
    const result = validatePaperCombo({
      subject: subject('0495', false, ['IGCSE']),
      qualification: 'IGCSE',
      papers: ['P2'],
      paperDefs: defs,
      combos: [{ qualification: 'IGCSE', papers: ['P2'], weights: null }],
      sectionPlan: [{ paper_type: 'P2', section_key: 'A', question_ids: ['q1'] }],
    });
    expect(result.issues.map((issue) => issue.code)).toContain('SECTION_CHOOSE_COUNT_MISMATCH');
  });
});
