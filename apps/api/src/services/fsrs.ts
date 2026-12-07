import { createEmptyCard, fsrs, Rating } from 'ts-fsrs';

/** 复习调度固定使用 ts-fsrs，不自写 SM-2（AGENT_NOTES 6.3） */

export interface FsrsSnapshot {
  stability: number | null;
  difficulty: number | null;
  reps: number;
  lapses: number;
  due_at: string;
}

export function firstWrongSnapshot(now: Date = new Date()): FsrsSnapshot {
  const scheduler = fsrs();
  const empty = createEmptyCard(now);
  const next = scheduler.next(empty, now, Rating.Again);
  return {
    stability: next.card.stability ?? null,
    difficulty: next.card.difficulty ?? null,
    reps: next.card.reps,
    lapses: next.card.lapses,
    due_at: new Date(next.card.due).toISOString(),
  };
}

export function nextReviewSnapshot(
  current: { stability: number | null; difficulty: number | null; reps: number; lapses: number; due_at: string | null },
  now: Date = new Date(),
  rating: 'again' | 'hard' | 'good' | 'easy' = 'good',
): FsrsSnapshot {
  const scheduler = fsrs();
  const card = {
    due: current.due_at ? new Date(current.due_at) : now,
    stability: current.stability ?? 0,
    difficulty: current.difficulty ?? 0,
    elapsed_days: 0,
    scheduled_days: 0,
    reps: current.reps,
    lapses: current.lapses,
    state: 1 as never,
    last_review: now,
  };
  const ratingMap = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy };
  const next = scheduler.next(card as never, now, ratingMap[rating]);
  return {
    stability: next.card.stability ?? null,
    difficulty: next.card.difficulty ?? null,
    reps: next.card.reps,
    lapses: next.card.lapses,
    due_at: new Date(next.card.due).toISOString(),
  };
}
