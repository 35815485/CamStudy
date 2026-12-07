import { TIERS, TIER_FORBIDDEN_QUALIFICATIONS, type Qualification } from './constants';

/**
 * 组卷合法性校验（纯函数，前后端共用）。
 * 规则全部来自纸面配置（paper_combos / subject_papers / paper_sections），不硬编码任何科目。
 */

export interface SectionDef {
  section_key: string;
  choose_count: number | null;
  question_count: number | null;
  marks_per_q: number | null;
}

export interface PaperDef {
  paper_type: string;
  tier: string | null;
  grading_mode: 'mark_points' | 'rubric';
  sections: SectionDef[];
}

export interface ComboDef {
  qualification: string;
  papers: string[];
  weights: Record<string, number> | null;
}

export interface SectionPlan {
  paper_type: string;
  section_key: string;
  question_ids: string[];
}

export interface SubjectBrief {
  code: string;
  has_tier: boolean;
  qualifications: string[];
}

export interface ValidatePaperComboInput {
  subject: SubjectBrief;
  qualification: string;
  tier?: string | null;
  papers: string[];
  paperDefs: PaperDef[];
  combos: ComboDef[];
  sectionPlan?: SectionPlan[];
  /** 专题/自定义练习不带卷组时，只校验资格与分层，不校验卷组 */
  allowEmptyPapers?: boolean;
}

export interface ValidationIssue {
  code: string;
  message: string;
  field?: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
  matchedCombo?: ComboDef;
}

function norm(paper: string): string {
  return String(paper).trim().toUpperCase();
}

/** 返回与所选卷组完全一致（顺序无关、数量一致）的合法组合；多组命中取第一组 */
export function matchCombo(combos: ComboDef[], qualification: string, papers: string[]): ComboDef | null {
  const want = papers.map(norm).sort();
  for (const combo of combos) {
    if (combo.qualification !== qualification) continue;
    const have = combo.papers.map(norm).sort();
    if (have.length === want.length && have.every((p, i) => p === want[i])) return combo;
  }
  return null;
}

export function validatePaperCombo(input: ValidatePaperComboInput): ValidationResult {
  const issues: ValidationIssue[] = [];
  const { subject, qualification } = input;
  const tier = input.tier ?? null;
  const papers = (input.papers ?? []).map(norm);

  if (!qualification) {
    issues.push({ code: 'QUALIFICATION_REQUIRED', message: '必须指定 qualification', field: 'qualification' });
  } else if (!subject.qualifications.includes(qualification)) {
    issues.push({
      code: 'QUALIFICATION_NOT_AVAILABLE',
      message: `科目 ${subject.code} 未开设 ${qualification}（可选：${subject.qualifications.join(' / ')}）`,
      field: 'qualification',
    });
  }

  // 资格红线：A2 不是独立资格，只能作为 A Level 后半段（SPEC 6.18）
  if (qualification === 'A2') {
    issues.push({
      code: 'A2_NOT_STANDALONE',
      message: 'A2 不能作为独立资格建卷/建证，请改选 A_LEVEL（AS 可独立）',
      field: 'qualification',
    });
  }

  // tier 规则：只有分层 IGCSE 有 tier；AS/A2/A_LEVEL 与无分层科目必须为 null
  const tierForbidden =
    TIER_FORBIDDEN_QUALIFICATIONS.includes(qualification as Qualification) || !subject.has_tier;
  if (tierForbidden && tier !== null) {
    issues.push({
      code: 'TIER_NOT_ALLOWED',
      message: `${subject.code}（${qualification}）不允许设置 tier，必须为 null`,
      field: 'tier',
    });
  }
  if (!tierForbidden && subject.has_tier && tier === null) {
    issues.push({
      code: 'TIER_REQUIRED',
      message: `${subject.code} 为分层科目，必须指定 tier（${TIERS.join(' / ')}）`,
      field: 'tier',
    });
  }
  if (tier !== null && !TIERS.includes(tier as never)) {
    issues.push({ code: 'TIER_INVALID', message: `tier 只能是 ${TIERS.join(' / ')}`, field: 'tier' });
  }

  if (papers.length === 0 && !input.allowEmptyPapers) {
    issues.push({ code: 'PAPERS_REQUIRED', message: '必须至少选择 1 张试卷', field: 'papers' });
  }
  const dup = papers.filter((p, i) => papers.indexOf(p) !== i);
  if (dup.length > 0) {
    issues.push({ code: 'PAPER_DUPLICATED', message: `试卷重复：${[...new Set(dup)].join(', ')}`, field: 'papers' });
  }

  const paperDefMap = new Map(input.paperDefs.map((p) => [norm(p.paper_type), p]));
  for (const paper of papers) {
    if (!paperDefMap.has(paper)) {
      issues.push({
        code: 'PAPER_UNKNOWN',
        message: `科目 ${subject.code} 不存在试卷 ${paper}`,
        field: 'papers',
      });
    }
  }

  let matchedCombo: ComboDef | undefined;
  if (papers.length > 0 && qualification) {
    matchedCombo = matchCombo(input.combos, qualification, papers) ?? undefined;
    if (!matchedCombo) {
      const legal = input.combos
        .filter((c) => c.qualification === qualification)
        .map((c) => c.papers.map(norm).sort().join('+'));
      issues.push({
        code: 'PAPER_COMBO_INVALID',
        message: legal.length
          ? `卷组非法：${papers.slice().sort().join('+')}；${subject.code} ${qualification} 的合法组合为 ${legal.join(' 或 ')}`
          : `卷组非法：${subject.code} 未配置 ${qualification} 的卷组规则`,
        field: 'papers',
      });
    }
  }

  // 分层科目的试卷 tier 必须与所选 tier 一致（0580 Core=P1+P3、Extended=P2+P4）
  if (subject.has_tier && tier !== null) {
    for (const paper of papers) {
      const def = paperDefMap.get(paper);
      if (def?.tier && def.tier !== tier) {
        issues.push({
          code: 'PAPER_TIER_MISMATCH',
          message: `${paper} 属于 ${def.tier}，不能用于 ${tier} 的卷组`,
          field: 'papers',
        });
      }
    }
  }

  // 卷内选题规则（0460 三选一、0495 必答+选答、9696 Section A 必答 + B 选一）
  const plans = input.sectionPlan ?? [];
  const plansByPaper = new Map<string, SectionPlan[]>();
  for (const plan of plans) {
    const key = norm(plan.paper_type);
    if (!papers.includes(key)) {
      issues.push({
        code: 'SECTION_PAPER_NOT_SELECTED',
        message: `为未选中的试卷 ${plan.paper_type} 提交了 section 覆盖`,
        field: 'sections',
      });
      continue;
    }
    const list = plansByPaper.get(key) ?? [];
    list.push(plan);
    plansByPaper.set(key, list);
  }

  for (const paper of papers) {
    const def = paperDefMap.get(paper);
    if (!def || def.sections.length === 0) continue;
    const paperPlans = plansByPaper.get(paper) ?? [];
    const seen = new Set<string>();
    const allQuestionIds: string[] = [];

    for (const plan of paperPlans) {
      if (seen.has(plan.section_key)) {
        issues.push({
          code: 'SECTION_DUPLICATED',
          message: `${paper} 的 section ${plan.section_key} 重复提交`,
          field: 'sections',
        });
      }
      seen.add(plan.section_key);
      allQuestionIds.push(...(plan.question_ids ?? []));
    }

    for (const section of def.sections) {
      const plan = paperPlans.find((p) => p.section_key === section.section_key);
      if (!plan) {
        issues.push({
          code: 'SECTION_NOT_COVERED',
          message: `${paper} 缺少 section ${section.section_key}（该卷要求覆盖：${def.sections
            .map((s) => s.section_key)
            .join('、')}）`,
          field: 'sections',
        });
        continue;
      }
      const count = plan.question_ids?.length ?? 0;
      if (count === 0) {
        issues.push({
          code: 'SECTION_EMPTY',
          message: `${paper} 的 section ${section.section_key} 未提供题目`,
          field: 'sections',
        });
      }
      if (section.choose_count !== null && count !== section.choose_count) {
        issues.push({
          code: 'SECTION_CHOOSE_COUNT_MISMATCH',
          message: `${paper} 的 section ${section.section_key} 需选 ${section.choose_count} 题，实际 ${count} 题`,
          field: 'sections',
        });
      }
      if (section.question_count !== null && count > section.question_count) {
        issues.push({
          code: 'SECTION_OVERFLOW',
          message: `${paper} 的 section ${section.section_key} 可选题目最多 ${section.question_count} 题`,
          field: 'sections',
        });
      }
    }

    for (const plan of paperPlans) {
      if (!def.sections.some((s) => s.section_key === plan.section_key)) {
        issues.push({
          code: 'SECTION_UNKNOWN',
          message: `${paper} 不存在 section ${plan.section_key}`,
          field: 'sections',
        });
      }
    }

    const dupQuestions = allQuestionIds.filter((id, i) => allQuestionIds.indexOf(id) !== i);
    if (dupQuestions.length > 0) {
      issues.push({
        code: 'QUESTION_DUPLICATED',
        message: `${paper} 同一题目被重复选入：${[...new Set(dupQuestions)].join(', ')}`,
        field: 'sections',
      });
    }
  }

  return { ok: issues.length === 0, issues, matchedCombo };
}
