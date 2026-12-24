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
import { D1H5pContentRepository, D1H5pResultRepository } from './adapters/d1/h5p';
import { D1ExperimentRepository, D1ExperimentScoreRepository } from './adapters/d1/experiments';
import { D1TutorPanelRepository, D1UserLinkRepository } from './adapters/d1/tutorPanel';
import { D1KnowledgeRepository } from './adapters/d1/knowledge';
import { D1LearningGameRepository } from './adapters/d1/games';
import { R2BlobStorage } from './adapters/r2';
import { LlmClientAdapter } from './adapters/llmClient';
import { TtsClientAdapter } from './adapters/ttsClient';
import { createWorkerTaskScheduler } from './adapters/taskScheduler';
import { CloudflareVectorizeAdapter } from './adapters/cloudflare/vectorize';
import { VectorizeUnavailableError } from './ports/vectorize';

/**
 * 依赖装配点：Worker 入口只调用这里。
 * 迁移到自建 Node 服务时，替换本文件的适配器即可，ports 之上的代码零改动。
 */
export function createPorts(bindings: Env, ctx?: ExecutionContext): AppPorts {
  const config = loadConfig(bindings);
  const llmRepository = new D1LlmRepository(bindings.DB);
  const ttsRepository = new D1TtsRepository(bindings.DB);

  // Vectorize 可选装配（Cloudflare binding 未配置时给 null，services/rag.ts 自动降级 FTS）
  let vectorize: import('./ports/vectorize').VectorizePort | null = null;
  try {
    vectorize = new CloudflareVectorizeAdapter(bindings.AI, bindings.VECTORIZE);
  } catch (err) {
    if (!(err instanceof VectorizeUnavailableError)) {
      console.warn('[vectorize] 装配失败，降级 null：', err instanceof Error ? err.message : err);
    }
    vectorize = null;
  }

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
      h5pContent: new D1H5pContentRepository(bindings.DB),
      h5pResults: new D1H5pResultRepository(bindings.DB),
      experiments: new D1ExperimentRepository(bindings.DB),
      experimentScores: new D1ExperimentScoreRepository(bindings.DB),
      tutorPanel: new D1TutorPanelRepository(bindings.DB),
      userLinks: new D1UserLinkRepository(bindings.DB),
      knowledge: new D1KnowledgeRepository(bindings.DB),
      games: new D1LearningGameRepository(bindings.DB),
    },
    blob: new R2BlobStorage(bindings.BUCKET),
    llm: new LlmClientAdapter(llmRepository, config, bindings.AI),
    tts: new TtsClientAdapter(llmRepository, ttsRepository, config),
    tasks: createWorkerTaskScheduler(ctx),
    vectorize,
  };
}
