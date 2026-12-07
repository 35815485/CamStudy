import type { ErrorRepository } from '../ports';

/** 每日错题排期归一：把 date(due_at) < today 且未掌握的记录统一归到当天到期。
 *  幂等：重复执行不改变结果。Node cron / Bull 也可直接调用本函数。
 */
export async function runDailyReviewSchedule(repo: ErrorRepository): Promise<number> {
  const normalized = await repo.normalizeOverdueToToday();
  return normalized;
}
