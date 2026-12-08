import type { AppPorts } from './ports';
import { loadConfig } from './ports';
import type { Env } from './env';
import { D1AuthRepository } from './adapters/d1/auth';
import {
  D1ExamRepository,
  D1QuestionRepository,
  D1SubjectRepository,
  D1SyllabusRepository,
} from './adapters/d1/catalog';
import { D1AttemptRepository, D1ErrorRepository, D1VocabRepository } from './adapters/d1/learning';
import {
  D1CarryForwardRepository,
  D1QualificationResultRepository,
} from './adapters/d1/qualifications';
import {
  D1BuildRepository,
  D1ImportRepository,
  D1PaperRepository,
} from './adapters/d1/content';
import { D1LlmRepository, D1RagRepository, D1TtsRepository } from './adapters/d1/ai';
import { D1CommandWordRepository } from './adapters/d1/commandWords';
import { D1GradeBoundaryRepository } from './adapters/d1/gradeBoundaries';
import { R2BlobStorage } from './adapters/r2';
import { LlmClientAdapter } from './adapters/llmClient';
import { TtsClientAdapter } from './adapters/ttsClient';
import { createWorkerTaskScheduler } from './adapters/taskScheduler';

/**
 * 依赖装配点：Worker 入口只调用这里。
 * 迁移到自建 Node 服务时，替换本文件的适配器即可，ports 之上的代码零改动。
 */
export function createPorts(bindings: Env, ctx?: ExecutionContext): AppPorts {
  const config = loadConfig(bindings);
  const llmRepository = new D1LlmRepository(bindings.DB);
  const ttsRepository = new D1TtsRepository(bindings.DB);

  return {
    config,
    repositories: {
      auth: new D1AuthRepository(bindings.DB),
      subjects: new D1SubjectRepository(bindings.DB),
      syllabus: new D1SyllabusRepository(bindings.DB),
      questions: new D1QuestionRepository(bindings.DB),
      exams: new D1ExamRepository(bindings.DB),
      attempts: new D1AttemptRepository(bindings.DB),
      errors: new D1ErrorRepository(bindings.DB),
      results: new D1QualificationResultRepository(bindings.DB),
      carryForward: new D1CarryForwardRepository(bindings.DB),
      vocab: new D1VocabRepository(bindings.DB),
      imports: new D1ImportRepository(bindings.DB),
      papers: new D1PaperRepository(bindings.DB),
      build: new D1BuildRepository(bindings.DB),
      llm: llmRepository,
      rag: new D1RagRepository(bindings.DB),
      commandWords: new D1CommandWordRepository(bindings.DB),
      gradeBoundaries: new D1GradeBoundaryRepository(bindings.DB),
    },
    blob: new R2BlobStorage(bindings.BUCKET),
    llm: new LlmClientAdapter(llmRepository, config, bindings.AI),
    tts: new TtsClientAdapter(llmRepository, ttsRepository, config),
    tasks: createWorkerTaskScheduler(ctx),
  };
}
