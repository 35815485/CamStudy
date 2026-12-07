/**
 * 后台任务端口（可移植性规范 5）：
 * Worker 的 ctx.waitUntil、Node 的 setImmediate、Bull 队列都只是触发器，
 * 业务任务本身是独立纯函数（见 src/tasks/*）。
 */

export interface TaskScheduler {
  /** 不阻塞响应地执行后台任务 */
  schedule(task: Promise<unknown>): void;
}
