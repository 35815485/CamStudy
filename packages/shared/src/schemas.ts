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
  email: z.string().trim().toLowerCase().email('邮箱格式不正确'),
  password: z.string().min(8, '密码至少 8 位').max(128),
  name_en: z.string().trim().max(80).optional(),
  name_zh: z.string().trim().max(80).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('邮箱格式不正确'),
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
});

export const errorPatchSchema = z.object({
  is_mastered: z.boolean().optional(),
  error_tags_json: z.array(errorTagSchema).optional(),
});

export const vocabQuerySchema = z.object({
  q: z.string().trim().optional(),
  subject_code: z.string().trim().optional(),
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export const vocabStatusSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']),
  translation_status: z.enum(['machine', 'human']).optional(),
});

export const vocabExtractSchema = z.object({
  code: z.string().trim().optional(),
  subject_id: z.string().trim().optional(),
  scope: z.enum(['lo', 'question', 'all']).default('all'),
});

export const importTextSchema = z.object({
  source_type: z.enum(['text', 'url', 'file']).default('text'),
  source_url: z.string().trim().max(1000).optional(),
  text: z.string().trim().min(1, '导入内容不能为空').max(200_000),
  subject_code: z.string().trim().optional(),
  subject_id: z.string().trim().optional(),
  target: z.enum(['question', 'lo']).default('question'),
  job_id: z.string().trim().optional(),
});

export const importReviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  review_note: z.string().max(1000).optional(),
  unit_id: z.string().trim().optional(),
  code: z.string().trim().optional(),
  payload_patch: z.record(z.string(), z.unknown()).optional(),
});

export const llmProviderCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(['user_own', 'cf_worker_ai', 'third_party_free']),
  base_url: z.string().trim().url('base_url 必须是合法 URL'),
  model_name: z.string().trim().min(1),
  api_key: z.string().trim().min(1, '缺少 API Key'),
  priority: z.number().int().min(1).max(999).default(100),
  enabled: z.boolean().default(true),
  timeout_ms: z.number().int().min(1000).max(60_000).default(15_000),
  allowed_use_json: z.array(z.enum(['tutor', 'score', 'translate', 'extract'])).min(1),
  capability: z.enum(['strong', 'weak']).default('strong'),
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
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type QuestionCreateInput = z.infer<typeof questionCreateSchema>;
export type ExamCreateInput = z.infer<typeof examCreateSchema>;
export type LlmProviderCreateInput = z.infer<typeof llmProviderCreateSchema>;
export type MarkPoint = z.infer<typeof markPointSchema>;
