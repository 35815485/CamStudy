/** D1 适配器公共工具：SQL 只允许出现在 adapters 层 */

export async function allRows<T>(db: D1Database, sql: string, bindings: unknown[] = []): Promise<T[]> {
  const statement = db.prepare(sql);
  const result = bindings.length ? await statement.bind(...bindings).all<T>() : await statement.all<T>();
  // Cloudflare D1 .all() 返回 { results: T[] } 包装对象
  const wrapped = result as unknown as { results?: T[] };
  if (wrapped && Array.isArray(wrapped.results)) return wrapped.results;
  if (Array.isArray(result)) return result as unknown as T[];
  return [];
}

export async function firstRow<T>(db: D1Database, sql: string, bindings: unknown[] = []): Promise<T | null> {
  const statement = db.prepare(sql);
  const raw = bindings.length
    ? statement.bind(...bindings).first<T>()
    : statement.first<T>();

  // Cloudflare D1 的坑：
  //   正常查到数据 → 返回真实 row 对象 { id, role, ... }
  //   查不到数据 → 返回 {} 空对象（不是 null！）但 JSON.stringify = '{}' 且 truthy
  // 必须用 Object.keys 来判断是不是空壳
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object' && raw !== null && Object.keys(raw as object).length === 0) return null;
  return raw as T;
}

export async function runSql(db: D1Database, sql: string, bindings: unknown[] = []): Promise<D1Result> {
  const statement = db.prepare(sql);
  return bindings.length ? statement.bind(...bindings).run() : statement.run();
}

export function isUniqueConstraintError(error: unknown): boolean {
  return String(error).toUpperCase().includes('UNIQUE');
}
