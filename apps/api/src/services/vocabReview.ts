import type { VocabRepository } from '../ports';
import { firstReviewSnapshot, nextReviewSnapshot } from './fsrs';

export type VocabRating = 'again' | 'hard' | 'good' | 'easy';

/** 复习词汇：首次复习用 firstWrongSnapshot，后续用 nextReviewSnapshot（ts-fsrs） */
export async function reviewVocabTerm(
  repo: VocabRepository,
  studentId: string,
  vocabId: string,
  rating: VocabRating,
): Promise<{ id: string; due_at: string; fsrs_reps: number }> {
  const row = await repo.findOrCreateReview(studentId, vocabId);

  const snapshot =
    row.fsrs_stability === null && row.fsrs_reps === 0
      ? firstReviewSnapshot(new Date(), rating) // 首次复习也按学生给的分评级
      : nextReviewSnapshot(
          {
            stability: row.fsrs_stability,
            difficulty: row.fsrs_difficulty,
            reps: row.fsrs_reps,
            lapses: row.fsrs_lapses,
            due_at: row.due_at,
          },
          new Date(),
          rating,
        );

  await repo.updateReview(row.id, snapshot);

  return {
    id: row.id,
    due_at: snapshot.due_at,
    fsrs_reps: snapshot.reps,
  };
}
