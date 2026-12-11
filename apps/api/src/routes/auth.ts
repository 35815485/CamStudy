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

/** 极度临时诊断：直接看 D1 .first() 在 users 表返回什么 */
authRoutes.get('/d1-debug', async (c) => {
  const secret = new URL(c.req.url).searchParams.get('secret');
  if (secret !== 'camstudy-debug-2026') throw new ApiError('FORBIDDEN', 'bad secret');
  const db = c.env.DB;
  const info: Record<string, unknown> = {};

  // 0. 先看 DB 绑定到底是什么
  info.dbType = typeof db;
  info.dbKeys = db && typeof db === 'object' ? Object.keys(db as object) : [];
  info.dbProto = db && typeof db === 'object' ? Object.getOwnPropertyNames(Object.getPrototypeOf(db)) : 'n/a';
  try {
    info.dbJson = JSON.stringify(db);
  } catch (e) { info.dbJsonFAIL = String(e); }

  // 0b. 直接调 prepare 看看返回什么
  try {
    const stmt = db.prepare("SELECT 1 as one");
    info.stmtType = typeof stmt;
    info.stmtProto = Object.getOwnPropertyNames(Object.getPrototypeOf(stmt));
  } catch (e) { info.stmtFAIL = String(e); }

  // 1. 直接 .first() 查
  const stmt1 = db.prepare("SELECT id, role, username FROM users WHERE username='seedadmin007'");
  const raw1 = stmt1.first();
  info.seedDirectFirst = raw1;
  info.seedDirectFirstKeys = raw1 && typeof raw1 === 'object' ? Object.keys(raw1 as object) : 'not-object';
  info.seedDirectFirstBool = !!raw1;

  // 2. 试 .bind() 后的 .first()
  const stmt2 = db.prepare("SELECT id, role, username FROM users WHERE username=?");
  const raw2 = stmt2.bind('seedadmin007').first();
  info.seedBindFirst = raw2;
  info.seedBindFirstKeys = raw2 && typeof raw2 === 'object' ? Object.keys(raw2 as object) : 'not-object';

  // 3. 试 .all()
  const rawAll = db.prepare("SELECT id FROM users LIMIT 1").all();
  info.userDirectAll = rawAll;
  info.userDirectAllKeys = rawAll && typeof rawAll === 'object' ? Object.keys(rawAll as object) : 'not-object';

  // 4. 试 COUNT
  const rawCount = db.prepare("SELECT COUNT(*) as cnt FROM users").first();
  info.countFirst = rawCount;
  info.countFirstKeys = rawCount && typeof rawCount === 'object' ? Object.keys(rawCount as object) : 'not-object';

  // 5. 试 run() 一个 INSERT 验证 DB 活着
  try {
    const runTest = db.prepare("SELECT 1 as test_val").run();
    info.runTest = runTest;
    info.runTestType = typeof runTest;
    if (runTest && typeof runTest === 'object') info.runTestKeys = Object.keys(runTest as object);
  } catch (e) { info.runTestFAIL = (e as Error).message; }

  // 6. 试 exec()
  try {
    const execResult = db.exec("SELECT * FROM users LIMIT 1");
    info.execResult = execResult;
  } catch (e) { info.execFAIL = (e as Error).message; }

  // 7. 用 firstRow helper
  try {
    const fromHelper = await c.get('ports').repositories.auth.findAuthByLogin('seedadmin007');
    info.helperResult = fromHelper;
    info.helperBool = !!fromHelper;
    if (fromHelper && typeof fromHelper === 'object') info.helperKeys = Object.keys(fromHelper as object);
  } catch (e) { info.helperFAIL = (e as Error).message; }

  // 8. 最简单的测试：SELECT sqlite_version() + SELECT 1
  try {
    const v = db.prepare("SELECT sqlite_version() as v").first();
    info.sqliteVersion = v;
  } catch (e) { info.versionFAIL = (e as Error).message; }

  // 9. 用 .raw() 看看
  try {
    const stmt = db.prepare("SELECT id, username FROM users WHERE username='seedadmin007'");
    info.rawResult = stmt.raw();
    info.rawResultType = typeof info.rawResult;
    if (info.rawResult && typeof info.rawResult === 'object') {
      info.rawResultKeys = Object.keys(info.rawResult as object);
      // raw 可能返回二维数组 [[value1, value2], ...]
      // 让我 try 把值展开
      const val = info.rawResult;
      if (Array.isArray(val)) {
        info.rawResultFirstRow = val[0] if val.length > 0 else 'empty-array';
      }
    }
  } catch (e) { info.rawFAIL = (e as Error).message; }

  // 10. 检查是不是 Pages 代理层在搞鬼：请求是否真的到达 Worker?
  info.requestUrl = c.req.url;
  info.requestCf = (c.req as Request & { cf?: unknown }).cf;

  return ok(info);
});
