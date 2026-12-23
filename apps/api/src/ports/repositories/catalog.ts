/** 科目 / 大纲 / 题目 / 考试 仓储端口 */

export interface SubjectRecord {
  id: string;
  code: string;
  name_en: string;
  name_zh: string | null;
  qualification_set_json: string;
  has_tier: number;
  grading_scale: string | null;
  status: string;
  site_section: string | null;
  canonical_url: string | null;
}

export interface SubjectRuleRecord {
  id: string;
  code: string;
  qualification_set_json: string;
  has_tier: number;
}

export interface SubjectPaperRecord {
  id: string;
  subject_id: string;
  paper_type: string;
  tier: string | null;
  duration_min: number | null;
  marks: number | null;
  weight: number | null;
  qtype: string | null;
  is_practical: number;
  grading_mode: 'mark_points' | 'rubric';
}

export interface SubjectPaperSectionRecord {
  section_key: string;
  title_en: string | null;
  title_zh: string | null;
  choose_count: number | null;
  question_count: number | null;
  marks_per_q: number | null;
  paper_type: string;
  tier: string | null;
}

export interface RulePaperRecord {
  id: string;
  paper_type: string;
  tier: string | null;
  grading_mode: 'mark_points' | 'rubric';
}

export interface RuleSectionRecord {
  section_key: string;
  choose_count: number | null;
  question_count: number | null;
  marks_per_q: number | null;
  subject_paper_id: string;
}

export interface PaperComboRecord {
  qualification: string;
  papers_json: string;
  weights_json: string | null;
}

export interface SyllabusVersionRecord {
  id: string;
  version: string;
  exam_years_json: string;
  valid_from: string | null;
  valid_to: string | null;
}

export interface SubjectPrerequisiteRecord {
  code: string;
  name_en: string;
  name_zh: string | null;
  kind: string;
  note_en: string | null;
  note_zh: string | null;
}

export interface SubjectCodeIndexRecord {
  code: string;
  title_en: string;
  title_zh: string | null;
  site_section: string;
  qualifications_json: string;
  has_tier: number;
  grading_scale: string | null;
  canonical_url: string | null;
  status: string;
}

export interface ExistingSubjectCodeRecord {
  code: string;
  site_section: string;
  qualifications_json: string;
}

export interface UpsertSubjectCodeInput {
  code: string;
  site_section: string;
  title_en: string;
  canonical_url: string;
  qualifications: string[];
}

export interface UnitRecord {
  id: string;
  subject_id: string;
  syllabus_version_id: string | null;
  parent_id: string | null;
  order_index: number;
  title_en: string;
  title_zh: string | null;
}

export interface LearningOutcomeRecord {
  id: string;
  unit_id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  tier_scope: string | null;
  content_stage: string | null;
  content_en: string | null;
  content_zh: string | null;
  status: string;
}

export interface QuestionRow {
  id: string;
  subject_id: string;
  qualification: string;
  tier: string | null;
  syllabus_version_id: string | null;
  paper_type: string | null;
  question_type: string;
  difficulty: number | null;
  source_type: string | null;
  source_ref: string | null;
  source_url: string | null;
  stem_en: string;
  stem_zh: string;
  options_en_json: string | null;
  options_zh_json: string | null;
  correct_answer: string | null;
  marks_max: number;
  mark_scheme_en_json: string | null;
  mark_scheme_zh_json: string | null;
  grading_mode: 'mark_points' | 'rubric';
  rubric_key: string | null;
  explanation_en: string | null;
  explanation_zh: string | null;
  examiner_note_en: string | null;
  examiner_note_zh: string | null;
  vocab_ids_json: string | null;
  command_word?: string | null;
  status: string;
  created_at?: string;
  updated_at?: string;
}

export interface QuestionFilter {
  subject_id?: string;
  qualification?: string;
  status?: string;
  paper_type?: string;
  limit?: number;
  onlyApproved?: boolean;
}

export interface QuestionBrief {
  id: string;
  subject_id: string;
  status: string;
  marks_max: number;
}

/** 题目写入：两条入库链路（手工建档 / 导入审核）共用同一列集合 */
export interface QuestionInsertRecord {
  id: string;
  subject_id: string;
  qualification: string;
  tier: string | null;
  syllabus_version_id?: string | null;
  paper_type: string | null;
  question_type: string;
  difficulty: number | null;
  source_type: string | null;
  source_ref: string | null;
  source_url?: string | null;
  stem_en: string;
  stem_zh: string;
  options_en_json: string | null;
  options_zh_json: string | null;
  correct_answer: string | null;
  marks_max: number;
  mark_scheme_en_json: string | null;
  mark_scheme_zh_json: string | null;
  grading_mode: 'mark_points' | 'rubric';
  rubric_key: string | null;
  explanation_en?: string | null;
  explanation_zh?: string | null;
  examiner_note_en?: string | null;
  examiner_note_zh?: string | null;
  vocab_ids_json?: string | null;
  /** command word（小写 key）；未识别时为 null */
  command_word?: string | null;
  status: string;
  created_by: string;
}

export interface ExamRecord {
  id: string;
  title_en: string;
  title_zh: string;
  exam_type: string;
  subject_id: string;
  qualification: string;
  tier: string | null;
  paper_combo_json: string | null;
  duration_min: number | null;
  total_marks: number;
  question_ids_json: string;
  status: string;
}

export interface ExamInsertRecord {
  id: string;
  title_en: string;
  title_zh: string;
  exam_type: string;
  subject_id: string;
  qualification: string;
  tier: string | null;
  papers: string[] | null;
  duration_min: number | null;
  total_marks: number;
  question_ids: string[];
  created_by: string;
}

export interface SubjectRepository {
  list(filter?: { q?: string; qualification?: string }): Promise<SubjectRecord[]>;
  findWithIndex(key: { code?: string; id?: string }): Promise<SubjectRecord | null>;
  /** 按 id 或 code 同时匹配（大纲/知识点接口用） */
  findDetailByIdOrCode(value: string): Promise<SubjectRecord | null>;
  /** 题目/导入/词表等场景下按 id 或 code 查科目（id OR code 同时匹配） */
  findByIdOrCode(value: string): Promise<SubjectRuleRecord | null>;
  findRuleById(id: string): Promise<SubjectRuleRecord | null>;
  listPapers(subjectId: string): Promise<SubjectPaperRecord[]>;
  listRulePapers(subjectId: string): Promise<RulePaperRecord[]>;
  listPaperSections(subjectId: string): Promise<SubjectPaperSectionRecord[]>;
  listRuleSections(subjectId: string): Promise<RuleSectionRecord[]>;
  listCombos(subjectId: string): Promise<PaperComboRecord[]>;
  /** 组卷校验用：按插入顺序返回，保持历史行为 */
  listRuleCombos(subjectId: string): Promise<PaperComboRecord[]>;
  listVersions(subjectId: string): Promise<SyllabusVersionRecord[]>;
  findLatestVersion(subjectId: string): Promise<SyllabusVersionRecord | null>;
  listPrerequisites(subjectId: string): Promise<SubjectPrerequisiteRecord[]>;
  countRubricBands(subjectId: string, rubricKey: string): Promise<number>;
  /** 等级标尺（as_a_e / igcse_a_star_g / a_level_a_star_e） */
  findGradingScale(scaleKey: string): Promise<{ scale_key: string; qualification: string; bands_json: string } | null>;
  sumPaperDuration(subjectId: string, papers: string[], tier: string | null): Promise<number>;
  listPaperTypes(subjectId: string): Promise<string[]>;

  /** subject_codes 索引 */
  findCodeIndex(code: string): Promise<ExistingSubjectCodeRecord | null>;
  findCodeIndexEntry(code: string): Promise<SubjectCodeIndexRecord | null>;
  /** 列出代码索引里的全部科目代码 */
  listCodeIndex(): Promise<SubjectCodeIndexRecord[]>;
  insertCodeIndex(input: UpsertSubjectCodeInput): Promise<void>;
  updateCodeIndexSection(input: UpsertSubjectCodeInput): Promise<void>;
  touchCodeIndexCanonicalUrl(code: string, canonicalUrl: string): Promise<void>;
  markCodeIndexStatus(code: string, status: string, sourceHash?: string): Promise<void>;
}

export interface SyllabusRepository {
  listUnits(subjectId: string): Promise<UnitRecord[]>;
  findUnit(id: string): Promise<{ id: string; subject_id: string; title_en: string; title_zh: string | null } | null>;
  findUnitSubjectId(unitId: string): Promise<{ subject_id: string } | null>;
  listLearningOutcomes(unitId: string, options?: { onlyApproved?: boolean }): Promise<LearningOutcomeRecord[]>;
  findLearningOutcome(id: string): Promise<LearningOutcomeRecord | null>;
  listLearningOutcomeTexts(subjectId: string): Promise<Array<{ id: string; content_en: string | null; content_zh: string | null }>>;
  listQuestionsByLearningOutcome(
    subjectId: string,
    loId: string,
    options?: { onlyApproved?: boolean },
  ): Promise<QuestionRow[]>;
  insertLearningOutcome(input: {
    id: string;
    unitId: string;
    code: string;
    titleEn: string;
    titleZh: string;
    contentEn: string;
    contentZh: string;
  }): Promise<void>;
  updateLearningOutcomeStatus(id: string, status: string): Promise<boolean>;
  /** 审核后编辑：只更新传入的字段；null 表示清空 */
  updateLearningOutcome(
    id: string,
    patch: {
      code?: string;
      title_en?: string;
      title_zh?: string | null;
      tier_scope?: string | null;
      content_stage?: string | null;
      content_en?: string | null;
      content_zh?: string | null;
    },
  ): Promise<boolean>;
  /** 审核后删除：同时清掉题目关联与 H5P 挂接 */
  deleteLearningOutcome(id: string): Promise<boolean>;
  /** 删除单元：同时删掉单元下的知识点及相关关联 */
  deleteUnit(id: string): Promise<boolean>;
  approvePendingLearningOutcomes(subjectId: string): Promise<number>;
}

export interface QuestionRepository {
  findById(id: string): Promise<QuestionRow | null>;
  list(filter: QuestionFilter): Promise<QuestionRow[]>;
  listByIds(ids: string[]): Promise<QuestionBrief[]>;
  listBySubject(subjectId: string): Promise<Array<{
    id: string;
    stem_en: string;
    stem_zh: string;
    options_en_json: string | null;
    mark_scheme_en_json: string | null;
    correct_answer: string | null;
    explanation_en: string | null;
  }>>;
  findLatestImported(): Promise<QuestionRow | null>;
  insert(record: QuestionInsertRecord): Promise<void>;
  updateFields(id: string, fields: Record<string, unknown>): Promise<void>;
  updateStatus(id: string, status: string): Promise<void>;
  /** 硬删除题目，并清理学习目标关联、附件、AI 草稿、错题记录与作答记录 */
  remove(id: string): Promise<boolean>;
  syncLearningOutcomeLink(questionId: string, sourceRef: string | null): Promise<void>;
  /** E 项批量导入专用：只 INSERT，不 DELETE 已有关联（支持多 LO 累加） */
  addLearningOutcomeLink(questionId: string, sourceRef: string): Promise<void>;
}

export interface ExamRepository {
  findById(id: string): Promise<ExamRecord | null>;
  insert(record: ExamInsertRecord): Promise<void>;
}
