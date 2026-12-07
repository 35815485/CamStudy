import type { Env } from '../env';
import { firstWrongSnapshot, nextReviewSnapshot } from './fsrs';

export interface WrongAnswerContext {
  errorTags?: string[];
  loCodes?: string[];
  vocabIds?: string[];
}

/** 答错自动进入错题本；due_at 由 ts-fsrs 计算（P1-08 / F1） */
export async function recordWrongAnswer(
  env: Env,
  studentId: string,
  questionId: string,
  context: WrongAnswerContext = {},
): Promise<void> {
  const now = new Date();
  const existing = await env.DB.prepare(
    'SELECT fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, due_at FROM error_records WHERE student_id = ? AND question_id = ?',
  )
    .bind(studentId, questionId)
    .first<{
      fsrs_stability: number | null;
      fsrs_difficulty: number | null;
      fsrs_reps: number;
      fsrs_lapses: number;
      due_at: string | null;
    }>();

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
    await env.DB.prepare(
      `UPDATE error_records SET fsrs_stability = ?, fsrs_difficulty = ?, fsrs_reps = ?, fsrs_lapses = ?,
        due_at = ?, is_mastered = 0, updated_at = datetime('now') WHERE student_id = ? AND question_id = ?`,
    )
      .bind(snapshot.stability, snapshot.difficulty, snapshot.reps, snapshot.lapses, snapshot.due_at, studentId, questionId)
      .run();
    return;
  }

  const snapshot = firstWrongSnapshot(now);
  const id = `err_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await env.DB.prepare(
    `INSERT INTO error_records (id, student_id, question_id, first_wrong_at, error_tags_json, lo_ids_json, vocab_ids_json,
      fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, due_at, is_mastered)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)
     ON CONFLICT(student_id, question_id) DO UPDATE SET
      fsrs_stability = excluded.fsrs_stability, fsrs_difficulty = excluded.fsrs_difficulty,
      fsrs_reps = excluded.fsrs_reps, fsrs_lapses = excluded.fsrs_lapses, due_at = excluded.due_at,
      is_mastered = 0, updated_at = datetime('now')`,
  )
    .bind(
      id,
      studentId,
      questionId,
      now.toISOString(),
      JSON.stringify(context.errorTags ?? []),
      JSON.stringify(context.loCodes ?? []),
      JSON.stringify(context.vocabIds ?? []),
      snapshot.stability,
      snapshot.difficulty,
      snapshot.reps,
      snapshot.lapses,
      snapshot.due_at,
    )
    .run();
}
