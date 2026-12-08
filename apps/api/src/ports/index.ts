import type { AppConfig } from './config';
import type { BlobStorage } from './blob';
import type { LlmClient } from './llm';
import type { TaskScheduler } from './tasks';
import type { TtsClient } from './tts';
import type { AuthRepository } from './repositories/auth';
import type { SubjectRepository, SyllabusRepository, QuestionRepository, ExamRepository } from './repositories/catalog';
import type { AttemptRepository, ErrorRepository, VocabRepository } from './repositories/learning';
import type {
  CarryForwardRepository,
  QualificationResultRepository,
} from './repositories/qualifications';
import type { ImportRepository, PaperRepository, BuildRepository } from './repositories/content';
import type { LlmRepository, RagRepository } from './repositories/ai';
import type { CommandWordRepository } from './repositories/commandWords';
import type { GradeBoundaryRepository } from './repositories/gradeBoundaries';

export * from './config';
export * from './blob';
export * from './llm';
export * from './tts';
export * from './tasks';
export * from './repositories/auth';
export * from './repositories/catalog';
export * from './repositories/learning';
export * from './repositories/qualifications';
export * from './repositories/content';
export * from './repositories/ai';
export * from './repositories/commandWords';
export * from './repositories/gradeBoundaries';

export interface Repositories {
  auth: AuthRepository;
  subjects: SubjectRepository;
  syllabus: SyllabusRepository;
  questions: QuestionRepository;
  exams: ExamRepository;
  attempts: AttemptRepository;
  errors: ErrorRepository;
  results: QualificationResultRepository;
  carryForward: CarryForwardRepository;
  vocab: VocabRepository;
  imports: ImportRepository;
  papers: PaperRepository;
  build: BuildRepository;
  llm: LlmRepository;
  rag: RagRepository;
  commandWords: CommandWordRepository;
  gradeBoundaries: GradeBoundaryRepository;
}

/**
 * 应用依赖容器：业务层只认识这些端口。
 * 迁移到 Node 时，替换 container 里的适配器实现即可，路由与服务不需要改动。
 */
export interface AppPorts {
  config: AppConfig;
  repositories: Repositories;
  blob: BlobStorage;
  llm: LlmClient;
  tts: TtsClient;
  tasks: TaskScheduler;
}
