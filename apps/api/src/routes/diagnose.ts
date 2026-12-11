/** 临时诊断端点：测试 D1 各种 API 返回格式 */
import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { ok } from '../lib/http';
import { requireRole } from '../lib/auth';

export const diagnoseRoutes = new Hono<AppEnv>();

diagnoseRoutes.get('/diagnose/d1', async (c) => {
  await requireRole(c, 'admin');
  const db = c.env.DB;
  const result: Record<string, unknown> = {};

  const testSql = `SELECT * FROM vocab_proposals LIMIT 3`;
  const countSql = `SELECT COUNT(*) AS cnt FROM vocab_proposals`;
  const userSql = `SELECT username, role FROM users LIMIT 2`;

  // 1. statement.all() - 当前用的
  try {
    const stmt = db.prepare(testSql);
    const r = await stmt.all();
    result['all_vocab'] = {
      type: typeof r,
      keys: Object.keys(r),
      isArray: Array.isArray(r),
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['all_vocab_err'] = String(e);
  }

  // 2. statement.allT<T>() - 带泛型
  try {
    const stmt = db.prepare(testSql);
    const r = await stmt.all<{ id: string; word: string }>();
    result['allT_vocab'] = {
      type: typeof r,
      keys: Object.keys(r),
      isArray: Array.isArray(r),
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['allT_vocab_err'] = String(e);
  }

  // 3. statement.raw() - 返回原始数组
  try {
    const stmt = db.prepare(testSql);
    const r = await stmt.raw();
    result['raw_vocab'] = {
      type: typeof r,
      keys: typeof r === 'object' && r !== null ? Object.keys(r) : [],
      isArray: Array.isArray(r),
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['raw_vocab_err'] = String(e);
  }

  // 4. all() on users table (已知有数据)
  try {
    const stmt = db.prepare(userSql);
    const r = await stmt.all();
    result['all_users'] = {
      type: typeof r,
      keys: Object.keys(r),
      isArray: Array.isArray(r),
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['all_users_err'] = String(e);
  }

  // 5. statement.first() on vocab_proposals
  try {
    const stmt = db.prepare(testSql);
    const r = await stmt.first();
    result['first_vocab'] = {
      type: typeof r,
      keys: typeof r === 'object' && r !== null ? Object.keys(r) : [],
      isNull: r === null,
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['first_vocab_err'] = String(e);
  }

  // 6. first() on COUNT
  try {
    const stmt = db.prepare(countSql);
    const r = await stmt.first();
    result['first_count'] = {
      type: typeof r,
      keys: typeof r === 'object' && r !== null ? Object.keys(r) : [],
      isNull: r === null,
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['first_count_err'] = String(e);
  }

  // 7. db.query() 新 API
  try {
    const r = await db.query(testSql);
    result['query_vocab'] = {
      type: typeof r,
      keys: Object.keys(r),
      isArray: Array.isArray(r),
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['query_vocab_err'] = String(e);
  }

  // 8. db.exec() - 返回 D1Result
  try {
    const r = await db.exec(testSql);
    result['exec_vocab'] = {
      type: typeof r,
      keys: Object.keys(r),
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['exec_vocab_err'] = String(e);
  }

  // 9. raw() on users table
  try {
    const stmt = db.prepare(userSql);
    const r = await stmt.raw();
    result['raw_users'] = {
      type: typeof r,
      isArray: Array.isArray(r),
      json: JSON.stringify(r).slice(0, 500),
    };
  } catch (e: unknown) {
    result['raw_users_err'] = String(e);
  }

  // 10. 检查 vocab_proposals 表是否存在（PRAGMA）
  try {
    const r = await db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='vocab_proposals'`).first();
    result['table_exists'] = r;
  } catch (e: unknown) {
    result['table_exists_err'] = String(e);
  }

  // 11. INSERT test A: statement.run() with spread args (same pattern as vocab.ts)
  try {
    const id = `vp_test_${Date.now()}`;
    const r = await db.prepare(
      `INSERT INTO vocab_proposals (id, word, suggested_zh, context, subject_code, proposer_id, proposer_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'))`,
    ).run(id, 'testword', '测试中文', 'test context', 'biology', 'usr_test', 'testuser');
    result['insert_A_run'] = r;
  } catch (e: unknown) {
    result['insert_A_run_err'] = String(e);
  }

  // 12. INSERT test B: statement.bind().run() (explicit bind)
  try {
    const id = `vp_test_${Date.now() + 1}`;
    const r = await db.prepare(
      `INSERT INTO vocab_proposals (id, word, suggested_zh, context, subject_code, proposer_id, proposer_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'))`,
    ).bind(id, 'testword2', '测试2', 'ctx2', 'physics', 'usr_test', 'testuser2').run();
    result['insert_B_bind_run'] = r;
  } catch (e: unknown) {
    result['insert_B_bind_run_err'] = String(e);
  }

  // 13. INSERT test C: simple INSERT with minimal columns
  try {
    const id = `vp_test_${Date.now() + 2}`;
    const r = await db.prepare(
      `INSERT INTO vocab_proposals (id, word, proposer_id, status, created_at) VALUES (?, ?, ?, 'pending', datetime('now'))`,
    ).run(id, 'simpleword', 'usr_test');
    result['insert_C_simple'] = r;
  } catch (e: unknown) {
    result['insert_C_simple_err'] = String(e);
  }

  // 14. 最终验证 COUNT
  try {
    const r = await db.prepare(countSql).first<{ cnt: number }>();
    result['final_count'] = r;
  } catch (e: unknown) {
    result['final_count_err'] = String(e);
  }

  return ok({ diagnose: result });
});
