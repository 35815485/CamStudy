import type { ErrorRepository } from '../ports';
import { firstWrongSnapshot, nextReviewSnapshot } from './fsrs';

export interface WrongAnswerContext {
  errorTags?: string[];
  loCodes?: string[];
  vocabIds?: string[];
}

/** 答错自动进入错题本；due_at 由 ts-fsrs 计算（P1-08 / F1） */
export async function recordWrongAnswer(
  repo: ErrorRepository,
  studentId: string,
  questionId: string,
  context: WrongAnswerContext = {},
): Promise<void> {
  const now = new Date();
  const existing = await repo.find(studentId, questionId);

  if (existing) {
    const snapshot = nextReviewSnapshot(
      {
        stability: existing.fsrs_stability,
        difficulty: existing.fsrs_difficulty,
        reps: existing.fsrs_reps,
        lapses: existing.fsrs_lapses,
        due_at: existing.due_at,
      },
      now,
      'again',
    );
    await repo.updateReviewState(studentId, questionId, snapshot);
    return;
  }

  const snapshot = firstWrongSnapshot(now);
  const id = `err_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await repo.insert({
    id,
    studentId,
    questionId,
    firstWrongAt: now.toISOString(),
    errorTagsJson: JSON.stringify(context.errorTags ?? []),
    loIdsJson: JSON.stringify(context.loCodes ?? []),
    vocabIdsJson: JSON.stringify(context.vocabIds ?? []),
    snapshot,
  });
}
