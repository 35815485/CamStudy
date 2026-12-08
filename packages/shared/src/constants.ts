/**
 * 资格 / 分层 / 评分 / 错因等受文档约束的枚举。
 * 注意：不得按科目号段推断资格（4024 是 O Level，9709 是 AS/A Level），一律以 subject_codes.qual_type 为准。
 */

export const QUALIFICATIONS = ['IGCSE', 'IGCSE_9_1', 'O_LEVEL', 'AS', 'A2', 'A_LEVEL'] as const;
export type Qualification = (typeof QUALIFICATIONS)[number];

/** 只允许出现在 exam_type / 证书上的资格：A2 不得独立存在（A_LEVEL = AS + A2） */
export const STANDALONE_EXAM_QUALIFICATIONS = ['IGCSE', 'IGCSE_9_1', 'O_LEVEL', 'AS', 'A_LEVEL'] as const;

export const TIERS = ['CORE', 'EXTENDED'] as const;
export type Tier = (typeof TIERS)[number];

/** AS / A2 / A_LEVEL 的 tier 永远为 null */
export const TIER_FORBIDDEN_QUALIFICATIONS: readonly Qualification[] = ['AS', 'A2', 'A_LEVEL'];

/** 已取消分层、不得出现 Core/Extended 的科目（SPEC 禁止事项 13） */
export const NO_TIER_SUBJECT_CODES = ['0511', '0606', '0460', '0495'] as const;

export const GRADING_MODES = ['mark_points', 'rubric'] as const;
export type GradingMode = (typeof GRADING_MODES)[number];

export const QUESTION_TYPES = [
  'single_choice',
  'multiple_choice',
  'true_false',
  'short_answer',
  'structured',
  'essay',
  'practical',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** 客观题：服务端可直接判分 */
export const OBJECTIVE_QUESTION_TYPES: readonly QuestionType[] = ['single_choice', 'multiple_choice', 'true_false'];

/** 错因标签固定五类，不得增删 */
export const ERROR_TAGS = [
  'misread_command_word',
  'misunderstanding_definition',
  'calculation_error',
  'poor_exam_technique',
  'confusing_similar_concepts',
] as const;
export type ErrorTag = (typeof ERROR_TAGS)[number];

/** 等级标尺：IGCSE A*–G / AS a–e / A Level A*–E 不得共用同一换算 */
export const GRADING_SCALES = {
  IGCSE: 'igcse_a_star_g',
  AS: 'as_a_e',
  A_LEVEL: 'a_level_a_star_e',
} as const;
export type GradingScaleKey = (typeof GRADING_SCALES)[keyof typeof GRADING_SCALES];

/** qualification → 允许的等级标尺；null 表示文档未定义（阶段 1 不换算） */
export function gradingScaleForQualification(qualification: string): string | null {
  if (qualification === 'IGCSE') return GRADING_SCALES.IGCSE;
  if (qualification === 'AS') return GRADING_SCALES.AS;
  if (qualification === 'A_LEVEL') return GRADING_SCALES.A_LEVEL;
  // IGCSE_9_1 / O_LEVEL / A2 文档未给出标尺，返回 null，避免自造换算
  return null;
}

export const LANG_MODES = ['en', 'zh', 'bilingual'] as const;
export type LangMode = (typeof LANG_MODES)[number];

export const VOCAB_AUDIO_STATUS = ['none', 'generating', 'ready', 'failed'] as const;
export type VocabAudioStatus = (typeof VOCAB_AUDIO_STATUS)[number];

export const LLM_PURPOSES = ['tutor', 'score', 'translate', 'extract', 'variant', 'tts'] as const;
export type LlmPurpose = (typeof LLM_PURPOSES)[number];

export const LLM_CAPABILITIES = ['strong', 'weak'] as const;
export type LlmCapability = (typeof LLM_CAPABILITIES)[number];

export const LLM_PROVIDER_TYPES = [
  'user_own',
  'cf_worker_ai',
  'third_party_free',
  'tts_openai',
  'tts_custom',
] as const;
export type LlmProviderType = (typeof LLM_PROVIDER_TYPES)[number];

export const TTS_PROVIDER_TYPES = ['tts_openai', 'tts_custom'] as const;
export type TtsProviderType = (typeof TTS_PROVIDER_TYPES)[number];

export const PROVIDER_CATEGORIES = ['llm', 'tts'] as const;
export type ProviderCategory = (typeof PROVIDER_CATEGORIES)[number];

export const TTS_AUDIO_FORMATS = ['mp3', 'opus', 'wav'] as const;
export type TtsAudioFormat = (typeof TTS_AUDIO_FORMATS)[number];

export const ROLES = ['admin', 'tutor', 'student'] as const;
export type Role = (typeof ROLES)[number];

export const SITE_SECTIONS = ['igcse', 'igcse_9_1', 'o_level', 'as_a_level', 'lower_secondary', 'ipq'] as const;
export type SiteSection = (typeof SITE_SECTIONS)[number];

export const QUALIFICATION_LABEL: Record<Qualification, { en: string; zh: string }> = {
  IGCSE: { en: 'IGCSE', zh: 'IGCSE' },
  IGCSE_9_1: { en: 'IGCSE (9-1)', zh: 'IGCSE（9-1 分制）' },
  O_LEVEL: { en: 'Cambridge O Level', zh: 'O Level' },
  AS: { en: 'AS Level', zh: 'AS 阶段' },
  A2: { en: 'A2 (part of A Level)', zh: 'A2（A Level 后半段）' },
  A_LEVEL: { en: 'A Level', zh: 'A Level' },
};
