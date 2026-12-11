/** D1 适配器公共工具：SQL 只允许出现在 adapters 层
 *
 * Cloudflare D1 的坑：
 *   .all()   返回 { results: T[], ... }  不是数组
 *   .first() 返回 {} 空对象（查不到时） 不是 null
 *   .first() 返回 { result: T } 包装对象？（不同版本行为不一致）
 *
 * 所以所有 DB 查询必须走这里的 helper，不能直接 .all() / .first()。
 */

export async function allRows<T>(db: D1Database, sql: string, bindings: unknown[] = []): Promise<T[]> {
  const statement = db.prepare(sql);
  const result = bindings.length ? await statement.bind(...bindings).all<T>() : await statement.all<T>();
  // D1 包装: { results: [...] }
  const wrapped = result as unknown as { results?: T[] };
  if (wrapped && Array.isArray(wrapped.results)) return wrapped.results;
  // 兜底：如果直接是数组
  if (Array.isArray(result)) return result as unknown as T[];
  return [];
}

export async function firstRow<T>(db: D1Database, sql: string, bindings: unknown[] = []): Promise<T | null> {
  const statement = db.prepare(sql);
  const raw = bindings.length
    ? statement.bind(...bindings).first<T>()
    : statement.first<T>();

  // D1 查不到时返回 {} 空对象（不是 null）
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object' && raw !== null) {
    const keys = Object.keys(raw as object);
    if (keys.length === 0) return null;
    // 安全：如果第一个 key 是 "result" 且值是 null，也返回 null
    // （某些 D1 版本可能包装成 { result: null }）
    const wrapped = raw as unknown as { result?: unknown };
    if (keys.length === 1 && keys[0] === 'result' && wrapped.result === null) return null;
  }

  return raw as T;
}

export async function runSql(db: D1Database, sql: string, bindings: unknown[] = []): Promise<D1Result> {
  const statement = db.prepare(sql);
  return bindings.length ? statement.bind(...bindings).run() : statement.run();
}

export function isUniqueConstraintError(error: unknown): boolean {
  return String(error).toUpperCase().includes('UNIQUE');
}
