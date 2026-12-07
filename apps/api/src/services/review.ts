import type { ErrorRepository } from '../ports';
import { nextReviewSnapshot } from './fsrs';

export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

export interface ReviewResult {
  id: string;
  due_at: string;
  is_mastered: boolean;
  fsrs_reps: number;
  fsrs_lapses: number;
}

/** 学生自评复习：按 ts-fsrs 重排到期时间，不写答错（again 由自动判分链路负责） */
export async function reviewErrorRecord(
  repo: ErrorRepository,
  id: string,
  studentId: string,
  rating: ReviewRating,
): Promise<ReviewResult> {
  const row = await repo.findById(id, studentId);
  if (!row) throw new Error('ERROR_RECORD_NOT_FOUND');

  const snapshot = nextReviewSnapshot(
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

  await repo.updateReviewStateById(id, snapshot, false);

  return {
    id,
    due_at: snapshot.due_at,
    is_mastered: false,
    fsrs_reps: snapshot.reps,
    fsrs_lapses: snapshot.lapses,
  };
}
