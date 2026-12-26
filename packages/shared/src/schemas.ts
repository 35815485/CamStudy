import { z } from 'zod';

/** 前后端共用的入参校验（Zod）。业务红线校验另在 services 内完成。 */

export const qualificationSchema = z.enum(['IGCSE', 'IGCSE_9_1', 'O_LEVEL', 'AS', 'A2', 'A_LEVEL']);
export const tierSchema = z.enum(['CORE', 'EXTENDED']);
export const gradingModeSchema = z.enum(['mark_points', 'rubric']);
export const questionTypeSchema = z.enum([
  'single_choice',
  'multiple_choice',
  'true_false',
  'short_answer',
  'structured',
  'essay',
  'practical',
]);
export const errorTagSchema = z.enum([
  'misread_command_word',
  'misunderstanding_definition',
  'calculation_error',
  'poor_exam_technique',
  'confusing_similar_concepts',
]);

export const registerSchema = z.object({
  username: z.string().trim().min(2, '用户名至少 2 位').max(40).regex(/^[\w\u4e00-\u9fa5]+$/, '用户名仅支持字母/数字/下划线/中文'),
  password: z.string().min(8, '密码至少 8 位').max(128),
  email: z.string().trim().toLowerCase().email('邮箱格式不正确').optional().or(z.literal('')),
  name_en: z.string().trim().max(80).optional(),
  name_zh: z.string().trim().max(80).optional(),
});

export const loginSchema = z.object({
  /** username 优先；也兼容 email 输入（自动检测 @ 符） */
  username: z.string().trim().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
});

export const subjectQuerySchema = z.object({
  code: z.string().trim().min(1).optional(),
  id: z.string().trim().min(1).optional(),
  qualification: qualificationSchema.optional(),
  q: z.string().trim().optional(),
});

const markPointSchema = z.object({
  point_en: z.string().trim().min(1),
  point_zh: z.string().trim().min(1),
  marks: z.number().int().positive().optional(),
});

export const markSchemeSchema = z.array(markPointSchema);

export const questionCreateSchema = z.object({
  subject_id: z.string().min(1),
  qualification: qualificationSchema,
  tier: tierSchema.nullish(),
  syllabus_version_id: z.string().min(1).nullish(),
  paper_type: z.string().trim().min(1),
  question_type: questionTypeSchema,
  difficulty: z.number().int().min(1).max(5).nullish(),
  source_type: z.string().trim().max(40).nullish(),
  source_ref: z.string().trim().max(200).nullish(),
  source_url: z.string().trim().max(500).nullish(),
  stem_en: z.string().trim().min(1, '缺少英文题干'),
  stem_zh: z.string().trim().min(1, '缺少中文题干'),
  options_en_json: z.array(z.string()).nullish(),
  options_zh_json: z.array(z.string()).nullish(),
  correct_answer: z.string().trim().nullish(),
  marks_max: z.number().int().positive(),
  mark_scheme_en_json: markSchemeSchema.nullish(),
  mark_scheme_zh_json: markSchemeSchema.nullish(),
  grading_mode: gradingModeSchema,
  rubric_key: z.string().trim().nullish(),
  explanation_en: z.string().nullish(),
  explanation_zh: z.string().nullish(),
  examiner_note_en: z.string().nullish(),
  examiner_note_zh: z.string().nullish(),
  vocab_ids_json: z.array(z.string()).nullish(),
  /** command word（小写 key）；不传时由服务端按题干自动识别 */
  command_word: z.string().trim().toLowerCase().max(40).nullish(),
});

export const questionUpdateSchema = questionCreateSchema.partial();

export const questionStatusSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']),
  review_note: z.string().max(500).optional(),
});

export const sectionPlanSchema = z.object({
  paper_type: z.string().trim().min(1),
  section_key: z.string().trim().min(1),
  question_ids: z.array(z.string().min(1)).default([]),
});

export const examValidateSchema = z.object({
  code: z.string().trim().optional(),
  subject_id: z.string().trim().optional(),
  qualification: qualificationSchema,
  tier: tierSchema.nullish(),
  papers: z.array(z.string().min(1)).default([]),
  sections: z.array(sectionPlanSchema).optional(),
});

export const examCreateSchema = examValidateSchema.extend({
  title_en: z.string().trim().max(200).optional(),
  title_zh: z.string().trim().max(200).optional(),
  exam_type: z.enum(['topic', 'custom', 'paper_sim']).optional(),
  duration_min: z.number().int().positive().nullish(),
  question_ids: z.array(z.string().min(1)).default([]),
});

export const attemptCreateSchema = z.object({
  exam_id: z.string().min(1),
  /** A Level 作答必须先有 AS 成绩：可显式关联一条 carry_forward，否则用已签发的 AS 成绩单 */
  carry_forward_id: z.string().min(1).optional(),
});

/** AS 成绩快照（carry_forward）：学生自填，导师可改 */
export const carryForwardCreateSchema = z.object({
  subject_id: z.string().min(1),
  as_series: z.string().trim().max(50).optional(),
  papers: z.array(z.string().min(1)).default([]),
  marks: z.number().int().nonnegative(),
  expires_at: z.string().trim().min(1).optional(),
});

export const carryForwardUpdateSchema = carryForwardCreateSchema.partial();

export const resultQuerySchema = z.object({
  qualification: qualificationSchema.optional(),
  subject_id: z.string().optional(),
});

export const attemptSubmitSchema = z.object({
  answers: z
    .array(
      z.object({
        question_id: z.string().min(1),
        answer_json: z.unknown(),
      }),
    )
    .default([]),
  time_used_sec: z.number().int().nonnegative().optional(),
});

export const answerScoreSchema = z.object({
  hit_mark_point_indexes: z.array(z.number().int().nonnegative()).default([]),
  feedback_en: z.string().max(2000).optional(),
  feedback_zh: z.string().max(2000).optional(),
});

export const errorQuerySchema = z.object({
  subject_id: z.string().optional(),
  is_mastered: z.enum(['0', '1']).optional(),
  due: z.enum(['today', 'all']).optional(),
  /** 按错因筛选（如 misread_command_word），用于 command word 专项练习 */
  error_tag: errorTagSchema.optional(),
});

export const errorPatchSchema = z.object({
  is_mastered: z.boolean().optional(),
  error_tags_json: z.array(errorTagSchema).optional(),
});

// ---------- command word 专项（阶段 4 · P4-B） ----------

/** command word key：小写英文，允许连字符（如 give-an-example） */
export const commandWordKeySchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z-]{1,39}$/, 'command word key 只能是小写英文与连字符');

/** 后台词条更新（部分字段可选）；source 决定是不是通用释义还是人工改写 */
export const commandWordUpdateSchema = z.object({
  word_en: z.string().trim().min(1).max(40).optional(),
  word_zh: z.string().trim().min(1).max(40).optional(),
  requirement_en: z.string().trim().min(1).max(600).optional(),
  requirement_zh: z.string().trim().min(1).max(600).optional(),
  marks_hint: z.string().trim().max(200).nullish(),
  source: z.enum(['general', 'custom', 'official']).optional(),
  sort_order: z.number().int().min(0).max(9999).optional(),
  enabled: z.boolean().optional(),
});

/** 人工校正某题的 command word；传 null 表示清空 */
export const questionCommandWordSchema = z.object({
  command_word: commandWordKeySchema.nullable(),
});

// ---------- 等级预估分数线（阶段 4 · P4-D） ----------

/** 单个档位：至少要有 min_marks 或 min_percent 之一，否则无法判定 */
export const gradeBoundaryBandSchema = z
  .object({
    grade: z.string().trim().min(1).max(4),
    min_marks: z.number().nonnegative().nullish(),
    min_percent: z.number().min(0).max(100).nullish(),
  })
  .refine((band) => band.min_marks != null || band.min_percent != null, {
    message: '每个档位至少填写 min_marks 或 min_percent 之一',
  });

/** 一次替换某个「科目 + 考季 + 组件」下的全套档位 */
export const gradeBoundarySetSchema = z
  .object({
    subject_id: z.string().trim().min(1).optional(),
    subject_code: z.string().trim().min(1).optional(),
    qualification: qualificationSchema,
    /** 'YYYY-MM' 或 'all'（不区分考季） */
    exam_series: z
      .string()
      .trim()
      .regex(/^(\d{4}-\d{2}|all)$/, 'exam_series 需为 YYYY-MM 或 all'),
    component: z.string().trim().min(1).max(20),
    /** 该组件满分，用于把原始分换算成得分率；可不传 */
    max_marks: z.number().positive().nullish(),
    source: z.enum(['manual', 'official']).default('manual'),
    note: z.string().trim().max(200).nullish(),
    bands: z.array(gradeBoundaryBandSchema).min(1).max(12),
  })
  .refine((value) => Boolean(value.subject_id || value.subject_code), {
    message: '需提供 subject_id 或 subject_code',
  });

export const errorReviewSchema = z.object({
  rating: z.enum(['again', 'hard', 'good', 'easy']),
});

export const vocabQuerySchema = z.object({
  q: z.string().trim().optional(),
  subject_code: z.string().trim().optional(),
  category: z.string().trim().optional(),
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  limit: z.coerce.number().int().min(1).max(2000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const vocabStatusSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']),
  translation_status: z.enum(['machine', 'human']).optional(),
});

export const vocabExtractSchema = z.object({
  code: z.string().trim().optional(),
  subject_id: z.string().trim().optional(),
  scope: z.enum(['lo', 'question', 'all']).default('all'),
  url: z.string().trim().url().optional(),
  /** 浏览器端 PDF 提取的文本；提供时跳过服务端 URL 抓取（Worker 不做 PDF 解析） */
  extra_text: z.string().trim().max(200_000).optional(),
});

export const ttsBatchSchema = z.object({
  limit: z.number().int().min(1).max(50).optional(),
  subject_code: z.string().trim().max(20).optional(),
});

/** 后台设置词汇发音音色 */
export const ttsSettingsSchema = z.object({
  voice: z.string().trim().min(1).max(100),
  /** true 时把已有音频全部重置为待生成，按新音色重新生成 */
  regenerate: z.boolean().optional(),
});

export const importTextSchema = z.object({
  source_type: z.enum(['text', 'url', 'file']).default('text'),
  source_url: z.string().trim().max(1000).optional(),
  text: z.string().trim().min(1, '导入内容不能为空').max(200_000),
  subject_code: z.string().trim().optional(),
  subject_id: z.string().trim().optional(),
  target: z.enum(['question', 'lo']).default('question'),
  job_id: z.string().trim().optional(),
  /** 题目分类：练习题（practice）或真题（past_paper），写入 question.source_type */
  question_kind: z.enum(['practice', 'past_paper']).default('practice'),
});

export const importUrlSchema = z.object({
  url: z.string().trim().url('网页 URL 不合法').max(1000),
  subject_code: z.string().trim().optional(),
  subject_id: z.string().trim().optional(),
  target: z.enum(['question', 'lo']).default('question'),
  /** 题目分类：练习题（practice）或真题（past_paper），写入 question.source_type */
  question_kind: z.enum(['practice', 'past_paper']).default('practice'),
});

export const loStatusSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']),
});

/** 管理员审核后编辑知识点（标题与正文）；只传要改的字段，或传 null 清空 */
export const loUpdateSchema = z.object({
  code: z.string().trim().min(1).max(40).optional(),
  title_en: z.string().trim().min(1).max(300).optional(),
  title_zh: z.string().trim().max(300).nullish(),
  tier_scope: tierSchema.nullish(),
  content_stage: z.string().trim().max(20).nullish(),
  content_en: z.string().trim().max(60000).nullish(),
  content_zh: z.string().trim().max(60000).nullish(),
});

export const importReviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  review_note: z.string().max(1000).optional(),
  unit_id: z.string().trim().optional(),
  code: z.string().trim().optional(),
  payload_patch: z.record(z.string(), z.unknown()).optional(),
});

export const importBatchRejectSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(1000),
  review_note: z.string().max(1000).optional(),
});

export const llmProviderCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(['user_own', 'cf_worker_ai', 'third_party_free', 'tts_openai', 'tts_custom']),
  base_url: z.string().trim().url('base_url 必须是合法 URL'),
  model_name: z.string().trim().min(1),
  api_key: z.string().trim().min(1, '缺少 API Key'),
  priority: z.number().int().min(1).max(999).default(100),
  enabled: z.boolean().default(true),
  timeout_ms: z.number().int().min(1000).max(60_000).default(15_000),
  allowed_use_json: z.array(z.enum(['tutor', 'score', 'translate', 'extract', 'variant', 'tts'])).min(1),
  capability: z.enum(['strong', 'weak']).default('strong'),
  // TTS 专用字段（type 为 tts_openai/tts_custom 时使用）
  endpoint_path: z.string().trim().max(200).optional(),      // 如 '/audio/speech'
  voice: z.string().trim().max(50).optional(),               // 默认音色
  audio_format: z.enum(['mp3', 'opus', 'wav']).optional().default('mp3'),
  request_template_json: z.string().max(2000).optional(),    // tts_custom 协议模板
});

export const llmProviderUpdateSchema = llmProviderCreateSchema.partial();

export const tutorSchema = z.object({
  subject_code: z.string().trim().optional(),
  lo_id: z.string().trim().optional(),
  question_id: z.string().trim().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(8000),
      }),
    )
    .min(1),
});

export const draftScoreSchema = z.object({
  question_id: z.string().min(1),
  answer_text: z.string().min(1).max(8000),
  /** 可选：来自某次作答时，把建议分写成 ai_score_drafts 草稿，等待人工确认 */
  attempt_answer_id: z.string().min(1).optional(),
});

// ---------------- 阶段 2 · M13 科目建档 ----------------

const buildLoInputSchema = z.object({
  code: z.string().trim().min(1),
  title_en: z.string().trim().min(1),
  title_zh: z.string().trim().optional(),
  tier_scope: tierSchema.nullish(),
  content_stage: z.string().trim().max(20).nullish(),
  content_en: z.string().trim().max(60000).nullish(),
});

const buildUnitInputSchema = z.object({
  key: z.string().trim().min(1),
  title_en: z.string().trim().min(1),
  title_zh: z.string().trim().optional(),
  order_index: z.number().int().nonnegative().default(0),
  los: z.array(buildLoInputSchema).default([]),
});

const buildPaperInputSchema = z.object({
  paper_type: z.string().trim().min(1),
  tier: tierSchema.nullish(),
  duration_min: z.number().int().positive().nullish(),
  marks: z.number().int().positive().nullish(),
  weight: z.number().min(0).max(1).nullish(),
  qtype: z.string().trim().max(40).nullish(),
  is_practical: z.boolean().default(false),
  grading_mode: gradingModeSchema.default('mark_points'),
});

const buildComboInputSchema = z.object({
  qualification: qualificationSchema,
  papers: z.array(z.string().trim().min(1)).min(1),
  weights: z.record(z.string(), z.number().min(0).max(1)).nullish(),
});

export const buildStartSchema = z.object({
  /** 索引里没有 canonical_url 时，管理员可直接给主页或 PDF 地址 */
  homepage_url: z.string().trim().url().optional(),
  syllabus_url: z.string().trim().url().optional(),
  version: z.string().trim().max(40).optional(),
});

export const buildDraftSubmitSchema = z.object({
  /** 浏览器 pdf.js 抽取出的文本；服务端只做结构化字段提取，不解析 PDF */
  text: z.string().trim().min(20, '解析文本过短').max(400_000),
});

export const buildDraftUpdateSchema = z.object({
  syllabus_version: z
    .object({
      version: z.string().trim().min(1),
      exam_years: z.array(z.string().min(1)).default([]),
      valid_from: z.string().trim().nullish(),
      valid_to: z.string().trim().nullish(),
    })
    .optional(),
  units: z.array(buildUnitInputSchema).optional(),
  papers: z.array(buildPaperInputSchema).optional(),
  paper_combos: z.array(buildComboInputSchema).optional(),
});

// ---------------- 阶段 2 · M14 真题手动抓取 ----------------

export const paperFetchSchema = z.object({
  subject_code: z.string().trim().min(1),
  source_url: z.string().trim().url('必须提供合法的单条 URL'),
  exam_year: z.coerce.number().int().min(1990).max(2100).optional(),
  series: z.string().trim().max(40).optional(),
  paper: z.string().trim().max(20).optional(),
  variant: z.string().trim().max(20).optional(),
  file_name: z.string().trim().max(200).optional(),
  /** 合规声明必须显式勾选；这里只收集，路由层再强制校验 */
  compliance_confirm: z.boolean().default(false),
});

export const paperPreviewSchema = z.object({
  subject_code: z.string().trim().min(1),
  source_url: z.string().trim().url('必须提供合法的页面 URL'),
});

// ---------------- 阶段 2 · AI 建议分人工确认 ----------------

export const aiDraftReviewSchema = z.object({
  action: z.enum(['accept', 'reject']),
  final_marks: z.number().int().nonnegative().optional(),
  feedback_en: z.string().max(4000).optional(),
  feedback_zh: z.string().max(4000).optional(),
});

// ---------------- 阶段 3 · P3-05 D/E ----------------

export const variantRequestSchema = z.object({
  question_id: z.string().trim().min(1),
  count: z.number().int().min(1).max(5).default(1),
});

export const questionBatchImportSchema = z.object({
  subject_id: z.string().trim().min(1),
  qualification: qualificationSchema,
  tier: tierSchema.nullish(),
  paper_type: z.string().trim().min(1),
  rows: z
    .array(
      z.object({
        stem_en: z.string().trim().min(1),
        stem_zh: z.string().trim().optional(),
        question_type: questionTypeSchema,
        marks_max: z.number().int().positive(),
        grading_mode: gradingModeSchema.default('mark_points'),
        correct_answer: z.string().trim().optional(),
        options_en_json: z.array(z.string().trim()).optional(),
        options_zh_json: z.array(z.string().trim()).optional(),
        mark_scheme_en_json: z.array(markPointSchema).optional(),
        mark_scheme_zh_json: z.array(markPointSchema).optional(),
        lo_source_refs: z.array(z.string().trim()).optional(),
      }),
    )
    .min(1, '至少一行数据'),
});

// ---------------- 阶段 4 · P4-E H5P 互动课堂 ----------------

/** H5P library 白名单（首批建议 3 个：image-hotspot / drag-text / chart） */
export const h5pLibrarySchema = z.enum([
  'H5P.ImageHotspotQuestion',
  'H5P.DragText',
  'H5P.Chart',
  'H5P.MultiChoice',
  'H5P.SingleChoiceSet',
  'H5P.BranchingScenario',
  'H5P.CoursePresentation',
  'H5P.MemoryGame',
  'H5P.Flashcards',
]);

export const h5pDifficultySchema = z.enum(['beginner', 'intermediate', 'advanced']);

/** 创建 H5P 互动内容（管理员） */
export const h5pContentCreateSchema = z.object({
  subject_id: z.string().trim().min(1),
  lo_id: z.string().trim().min(1).nullish(),
  title_en: z.string().trim().min(1).max(200),
  title_zh: z.string().trim().min(1).max(200),
  description_en: z.string().trim().max(2000).nullish(),
  description_zh: z.string().trim().max(2000).nullish(),
  library: h5pLibrarySchema,
  /** H5P content.json 的 JSON 内容（组件配置），前端直接传给 H5P renderer */
  content_json: z.string().min(10, 'content_json 过短').max(500_000),
  tags_json: z.array(z.string().trim().min(1).max(40)).default([]),
  difficulty: h5pDifficultySchema.default('intermediate'),
  vocab_ids_json: z.array(z.string().min(1)).default([]),
});

export const h5pContentUpdateSchema = h5pContentCreateSchema.partial().extend({
  status: z.enum(['draft', 'pending', 'approved', 'rejected']).optional(),
});

/** 学生端查询（支持按科目、LO、状态筛选） */
export const h5pContentQuerySchema = z.object({
  subject_id: z.string().trim().optional(),
  subject_code: z.string().trim().optional(),
  lo_id: z.string().trim().optional(),
  library: h5pLibrarySchema.optional(),
  status: z.enum(['draft', 'pending', 'approved', 'rejected']).optional(),
  difficulty: h5pDifficultySchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** xAPI 结果回传（H5P interaction 完成后前端回传） */
export const h5pResultSubmitSchema = z.object({
  h5p_content_id: z.string().min(1),
  /** xAPI statement JSON（actor + verb + object + result） */
  xapi_json: z.string().min(10, 'xapi_json 过短').max(100_000),
  score: z.number().nonnegative().optional(),
  max_score: z.number().nonnegative().optional(),
  interaction_type: z.string().trim().max(80).optional(),
  completed: z.boolean().default(true),
  session_id: z.string().trim().max(80).optional(),
});

/** 查询某学生在某 H5P 内容上的历史结果 */
export const h5pResultQuerySchema = z.object({
  h5p_content_id: z.string().min(1).optional(),
  student_id: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

// ========== P5-EX 实验技能专项 ==========

export const experimentStepSchema = z.object({
  step_no: z.number().int().positive(),
  title_en: z.string().trim().min(1),
  title_zh: z.string().trim().min(1),
  detail_en: z.string().trim(),
  detail_zh: z.string().trim(),
  equipment_en: z.string().trim().optional(),
  equipment_zh: z.string().trim().optional(),
});

export const experimentRubricSchema = z.object({
  skill_en: z.string().trim().min(1),
  skill_zh: z.string().trim().min(1),
  max_marks: z.number().int().positive(),
  descriptors_en: z.array(z.string().trim().min(1)).min(1),
  descriptors_zh: z.array(z.string().trim().min(1)).min(1),
});

/** Admin 创建 / 更新实验 */
export const experimentCreateSchema = z.object({
  subject_id: z.string().trim().min(1),
  paper_id: z.string().trim().min(1).optional(),
  title_en: z.string().trim().min(1).max(120),
  title_zh: z.string().trim().min(1).max(120),
  description_en: z.string().trim().max(1000).optional(),
  description_zh: z.string().trim().max(1000).optional(),
  steps: z.array(experimentStepSchema).min(1),
  rubric: z.array(experimentRubricSchema).min(1),
  duration_min: z.number().int().positive().optional(),
  status: z.enum(['draft', 'published']).default('published'),
});

export const experimentUpdateSchema = experimentCreateSchema.partial();

/** 学生端查询 */
export const experimentQuerySchema = z.object({
  subject_id: z.string().trim().optional(),
  subject_code: z.string().trim().optional(),
  status: z.enum(['draft', 'published']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Admin 打分：给某学生的某实验打分 */
export const experimentScoreSubmitSchema = z.object({
  experiment_id: z.string().min(1),
  student_id: z.string().min(1),
  grade_json: z
    .array(
      z.object({
        rubric_index: z.number().int().min(0),
        skill: z.string().trim().min(1),
        max_marks: z.number().int().positive(),
        awarded: z.number().int().min(0),
        descriptor_key: z.number().int().min(0).optional(),
        note: z.string().trim().max(300).optional(),
      }),
    )
    .min(1),
  notes: z.string().trim().max(1000).optional(),
});

/** 查询某实验的所有打分（admin）/ 某学生的所有实验得分 */
export const experimentScoreQuerySchema = z.object({
  experiment_id: z.string().min(1).optional(),
  student_id: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type QuestionCreateInput = z.infer<typeof questionCreateSchema>;
export type ExamCreateInput = z.infer<typeof examCreateSchema>;
export type LlmProviderCreateInput = z.infer<typeof llmProviderCreateSchema>;
export type MarkPoint = z.infer<typeof markPointSchema>;
export type VariantRequestInput = z.infer<typeof variantRequestSchema>;
export type QuestionBatchImportInput = z.infer<typeof questionBatchImportSchema>;
