/** D1 适配器公共工具：SQL 只允许出现在 adapters 层 */

export async function allRows<T>(db: D1Database, sql: string, bindings: unknown[] = []): Promise<T[]> {
  const statement = db.prepare(sql);
  const result = bindings.length ? await statement.bind(...bindings).all<T>() : await statement.all<T>();

  // Cloudflare D1 坑：.all() 在不同环境可能返回不同格式
  // 1) 返回数组本身：直接用
  // 2) 返回 { results: T[] } 包装
  // 3) 返回 {} 空对象（查不到）
  if (Array.isArray(result)) return result;
  if (result && typeof result === 'object') {
    const wrapped = result as { results?: T[] };
    if (Array.isArray(wrapped.results)) return wrapped.results;
  }
  return [];
}

export async function firstRow<T>(db: D1Database, sql: string, bindings: unknown[] = []): Promise<T | null> {
  const statement = db.prepare(sql);
  return bindings.length
    ? statement.bind(...bindings).first<T>()
    : statement.first<T>();
}

export async function runSql(db: D1Database, sql: string, bindings: unknown[] = []): Promise<D1Result> {
  const statement = db.prepare(sql);
  return bindings.length ? statement.bind(...bindings).run() : statement.run();
}

export function isUniqueConstraintError(error: unknown): boolean {
  return String(error).toUpperCase().includes('UNIQUE');
}
