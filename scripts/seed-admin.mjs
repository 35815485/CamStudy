#!/usr/bin/env node
/**
 * 本地/远程创建管理员账号（密码用 PBKDF2-SHA256 10 万次，与 Worker 内一致）。
 * 用法：
 *   node scripts/seed-admin.mjs [email] [password] [--remote]
 * 默认：admin@camstudy.local / CamStudy@2026（本地开发用，请勿用于生产）
 */
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const positional = args.filter((a) => !a.startsWith('--'));
const email = (positional[0] ?? 'admin@camstudy.local').toLowerCase();
const password = positional[1] ?? 'CamStudy@2026';
const iterations = 100000;
const salt = randomBytes(16).toString('hex');
const hash = pbkdf2Sync(password, Buffer.from(salt, 'hex'), iterations, 32, 'sha256').toString('hex');
const id = `usr_admin_${randomBytes(4).toString('hex')}`;

const sql = [
  `INSERT INTO users (id, role, email, name_en, name_zh, pwd_hash, pwd_salt)`,
  `VALUES ('${id}', 'admin', '${email}', 'Administrator', '管理员', '${hash}', '${salt}')`,
  `ON CONFLICT(email) DO UPDATE SET role = 'admin', pwd_hash = '${hash}', pwd_salt = '${salt}', status = 'active', updated_at = datetime('now');`,
].join(' ');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = path.join(root, 'apps', 'api');
const configHome = path.join(root, '.wrangler-config');
const sqlDir = path.join(configHome, 'tmp');
mkdirSync(sqlDir, { recursive: true });
const sqlFile = path.join(sqlDir, 'seed-admin.sql');
writeFileSync(sqlFile, `${sql}\n`, 'utf8');

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(
  npx,
  ['wrangler', 'd1', 'execute', 'camstudy', remote ? '--remote' : '--local', '--file', sqlFile],
  {
    cwd: apiDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, XDG_CONFIG_HOME: configHome },
  },
);
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`\n管理员账号已写入 ${remote ? '远程' : '本地'} D1：${email}`);
console.log(`初始密码：${password}（登录后请尽快修改）`);
