import type { TaskScheduler } from '../ports';

/** Worker 实现：Cron / waitUntil 只是触发器，任务本体在 src/tasks/* 里 */
export function createWorkerTaskScheduler(ctx?: ExecutionContext): TaskScheduler {
  return {
    schedule(task: Promise<unknown>): void {
      if (ctx) {
        ctx.waitUntil(task);
        return;
      }
      task.catch(() => undefined);
    },
  };
}
