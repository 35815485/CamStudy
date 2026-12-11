import { Hono } from 'hono';
import { loginSchema, registerSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { DuplicateUsernameError } from '../ports';
import { ApiError, ok, parseJson } from '../lib/http';
import { pbkdf2Hash, randomHex } from '../lib/crypto';
import {
  buildClearCookie,
  buildSessionCookie,
  createSession,
  destroySession,
  getUserById,
  requireUser,
} from '../lib/auth';

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/register', async (c) => {
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, registerSchema);
  const salt = randomHex(16);
  const hash = await pbkdf2Hash(input.password, salt, ports.config.pbkdf2Iterations);
  const id = `usr_${randomHex(8)}`;
  // email 可选：前端标签写"邮箱（可选）"，DB 有 NOT NULL + UNIQUE
  // 用户跳过邮箱时生成唯一占位符，避免 NOT NULL 和 UNIQUE 冲突
  const rawEmail = input.email?.trim().toLowerCase();
  const email = rawEmail && rawEmail.length > 0 ? rawEmail : `none_${input.username}@camstudy.local`;
  try {
    await ports.repositories.auth.createStudent({
      id,
      username: input.username,
      email,
      nameEn: input.name_en ?? null,
      nameZh: input.name_zh ?? null,
      pwdHash: hash,
      pwdSalt: salt,
    });
  } catch (error) {
    if (error instanceof DuplicateUsernameError) throw new ApiError('CONFLICT', '该用户名已注册');
    throw error;
  }
  const user = await getUserById(ports.repositories.auth, id);
  const session = await createSession(ports, id);
  return ok({ user }, 201, { 'Set-Cookie': buildSessionCookie(ports.config, session) });
});

authRoutes.post('/login', async (c) => {
  const ports = c.get('ports');
  const input = await parseJson(c.req.raw, loginSchema);
  // 兼容：用户可能输 email 也可能输 username，统一按 login 字段查
  const row = await ports.repositories.auth.findAuthByLogin(input.username);
  if (!row) throw new ApiError('UNAUTHORIZED', '用户名或密码错误');
  const hash = await pbkdf2Hash(input.password, row.pwd_salt, ports.config.pbkdf2Iterations);
  if (hash !== row.pwd_hash) throw new ApiError('UNAUTHORIZED', '用户名或密码错误');
  if (row.status !== 'active') throw new ApiError('FORBIDDEN', '账号已被停用');

  const session = await createSession(ports, row.id);
  const user = await getUserById(ports.repositories.auth, row.id);
  return ok({ user }, 200, { 'Set-Cookie': buildSessionCookie(ports.config, session) });
});

authRoutes.post('/logout', async (c) => {
  await destroySession(c);
  return ok({}, 200, { 'Set-Cookie': buildClearCookie() });
});

authRoutes.get('/me', async (c) => {
  const user = await requireUser(c);
  return ok({ user });
});

/**
 * 临时端点：一次性数据库修复（migrations 0012 因 duplicate column 被卡住）
 * 用 URL query 里的 secret 保护。修完后应删除此端点。
 */
authRoutes.post('/fix-db', async (c) => {
  const secret = new URL(c.req.url).searchParams.get('secret');
  if (secret !== 'camstudy-fix-db-2026') {
    throw new ApiError('FORBIDDEN', 'bad secret');
  }
  const db = c.env.DB;
  const results: string[] = [];

  // 1. seedadmin007 → admin（强制更新 role）
  try {
    const r = db.prepare("UPDATE users SET role = 'admin' WHERE username = 'seedadmin007'").run();
    results.push(`seedadmin007→admin: ${JSON.stringify(r)}`);
  } catch (e) {
    results.push(`seedadmin007→admin FAIL: ${e}`);
  }

  // 2. 创建 admin 用户并强制设置密码
  try {
    // 先检查是否已存在
    const existing = db.prepare("SELECT id FROM users WHERE username='admin' OR email='admin@camstudy.local'").first() as { id: string } | null;
    if (existing) {
      // 已存在 → UPDATE role + 重置密码
      db.prepare(
        `UPDATE users SET role='admin', pwd_hash=?, pwd_salt=?, status='active' WHERE username='admin' OR email='admin@camstudy.local'`
      ).run(
        'ec0747235cb760fa852c9872dfdc0e40f22ec7c9e37648832ea3cdf86b663e8b',
        '1c7bee94ffa6bdd2b63e626b57e28aa0',
      );
      results.push(`admin user: updated existing`);
    } else {
      // 不存在 → INSERT
      db.prepare(
        `INSERT INTO users (id, role, username, email, name_en, name_zh, pwd_hash, pwd_salt, status, prefs_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'usr_admin_manual', 'admin', 'admin', 'admin@camstudy.local',
        'Admin', '管理员',
        'ec0747235cb760fa852c9872dfdc0e40f22ec7c9e37648832ea3cdf86b663e8b',
        '1c7bee94ffa6bdd2b63e626b57e28aa0', 'active', '{}'
      );
      results.push(`admin user: inserted`);
    }
  } catch (e) {
    results.push(`admin user FAIL: ${e}`);
  }

  // 3. 补全缺失 email 的用户
  try {
    const r = db.prepare(
      `UPDATE users SET email = 'unknown_' || username || '@camstudy.local' WHERE email IS NULL OR email = ''`
    ).run();
    results.push(`fill missing email: ${JSON.stringify(r)}`);
  } catch (e) {
    results.push(`fill missing email FAIL: ${e}`);
  }

  // 4. 创建 vocab_proposals 表（migration 0013 被跳过）
  try {
    db.prepare(`CREATE TABLE IF NOT EXISTS vocab_proposals (
      id TEXT PRIMARY KEY,
      word TEXT NOT NULL,
      suggested_zh TEXT,
      context TEXT,
      subject_code TEXT,
      proposer_id TEXT NOT NULL,
      proposer_name TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','merged')),
      target_vocab_id TEXT,
      note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT
    )`).run();
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_vp_status ON vocab_proposals(status)`).run();
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_vp_word ON vocab_proposals(word)`).run();
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_vp_subject ON vocab_proposals(subject_code)`).run();
    results.push(`vocab_proposals table: created (or already existed)`);
  } catch (e) {
    results.push(`vocab_proposals FAIL: ${e}`);
  }

  // 4. 查询当前状态（用完全不同的方式）
  const debug: Record<string, unknown> = {};
  try {
    // 用端口层已有的 repository 来查询（确保和 login 用的是同一套 DB）
    const ports = c.get('ports');
    const user = await ports.repositories.auth.findAuthByLogin('seedadmin007');
    debug.seedRepo = user;
    debug.seedRepoType = typeof user;
    debug.seedRepoKeys = user ? Object.keys(user as object) : [];
  } catch (e) {
    debug.seedRepo = `FAIL: ${(e as Error).message}`;
  }
  try {
    const ports = c.get('ports');
    const admin = await ports.repositories.auth.findAuthByLogin('admin');
    debug.adminRepo = admin;
  } catch (e) {
    debug.adminRepo = `FAIL: ${(e as Error).message}`;
  }
  // 试直接 DB 但 JSON.stringify 替代方案
  try {
    const db = c.env.DB;
    const stmt = db.prepare("SELECT username, role FROM users WHERE username='seedadmin007'");
    const row = stmt.first();
    debug.dbRawFirst = row;
    // 展开返回
    if (row && typeof row === 'object') {
      for (const k of Object.keys(row)) {
        debug[`dbRow_${k}`] = (row as Record<string, unknown>)[k];
      }
    }
  } catch (e) {
    debug.dbRawFirst = `FAIL: ${(e as Error).message}`;
  }

  // 5. 检查 vocab_proposals 表和 admin 查询（诊断用）
  const debug2: Record<string, unknown> = {};
  try {
    const portRows = await ports.repositories.vocab.listProposals?.();
    debug2.portProposals = portRows;
  } catch (e) {
    debug2.portProposals = `FAIL: ${(e as Error).message}`;
  }
  try {
    // 直接用 db.prepare 查 vocab_proposals
    const count = db.prepare("SELECT COUNT(*) as cnt FROM vocab_proposals").first();
    debug2.vpCountRaw = count;
    // 用 repository 方式查（因为它用正确的 all()）
    const allVp = db.prepare("SELECT * FROM vocab_proposals LIMIT 5").all();
    debug2.vpAll = allVp;
    debug2.vpAllType = Array.isArray(allVp) ? 'array' : typeof allVp;
    debug2.vpAllIsArray = Array.isArray(allVp);
  } catch (e) {
    debug2.vpDiag = `FAIL: ${(e as Error).message}`;
  }

  return ok({ results, debug, debug2 });
});
