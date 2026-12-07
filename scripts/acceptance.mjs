#!/usr/bin/env node
/**
 * ACCEPTANCE.md 自测脚本（阶段 1 范围）。
 * 前置：wrangler dev 已在 8787 启动，迁移与种子已应用，管理员与学生账号已创建。
 * 用法：node scripts/acceptance.mjs
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';

const accounts = {
  admin: { email: process.env.ADMIN_EMAIL ?? 'admin@camstudy.local', password: process.env.ADMIN_PASSWORD ?? 'CamStudy@2026' },
  student: { email: process.env.STUDENT_EMAIL ?? 'student@camstudy.local', password: process.env.STUDENT_PASSWORD ?? 'Student@2026' },
  tutor: { email: process.env.TUTOR_EMAIL ?? 'tutor@camstudy.local', password: process.env.TUTOR_PASSWORD ?? 'Tutor@2026' },
};

const jar = { admin: '', student: '', tutor: '' };
const results = [];

function record(id, name, pass, detail = '') {
  results.push({ id, name, pass, detail });
  const mark = pass ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${id} ${name}${detail ? ` · ${detail}` : ''}`);
}

function cookieOf(role) {
  return jar[role] ? { cookie: jar[role] } : {};
}

async function request(method, path, options = {}) {
  const { role, body, headers = {}, expectRaw = false } = options;
  const finalHeaders = new Headers(headers);
  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) {
    finalHeaders.set('content-type', 'application/json');
    payload = JSON.stringify(body);
  }
  if (role && jar[role]) finalHeaders.set('cookie', jar[role]);
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: finalHeaders,
    body: payload,
  });
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  for (const raw of setCookies) {
    const pair = raw.split(';')[0];
    if (pair.startsWith('sid=') && role) jar[role] = pair;
  }
  if (expectRaw) return { status: response.status, response };
  let json = null;
  const text = await response.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: response.status, json };
}

const api = (path) => `/api/v1${path}`;

async function login(role) {
  const account = accounts[role];
  const res = await request('POST', api('/auth/login'), { body: account, role });
  if (res.status !== 200) throw new Error(`${role} 登录失败：${res.status} ${JSON.stringify(res.json)}`);
}

async function ensureAccounts() {
  for (const role of ['admin', 'student', 'tutor']) {
    const account = accounts[role];
    const res = await request('POST', api('/auth/login'), { body: account, role });
    if (res.status === 200) continue;
    const reg = await request('POST', api('/auth/register'), { body: account, role });
    if (reg.status !== 201 && reg.status !== 409) {
      throw new Error(`无法创建 ${role} 账号：${reg.status} ${JSON.stringify(reg.json)}`);
    }
    if (reg.status === 409) throw new Error(`${role} 账号已存在但密码不匹配，请检查 .tmp 或重建本地库`);
  }
}

function assert(name, condition, detail) {
  record(name, name, Boolean(condition), detail);
}

function check(id, condition, detail) {
  record(id, id, Boolean(condition), detail);
}

// ---------------- A. 科目与资格 ----------------
async function testSubjects() {
  const a1 = await request('GET', api('/subjects?code=0580'));
  const d1 = a1.json?.data;
  check('A1', a1.status === 200 && d1?.subject.qualifications.includes('IGCSE') && d1?.subject.has_tier === true && d1?.papers.length === 4, `status=${a1.status} papers=${d1?.papers.length}`);

  const a2 = await request('GET', api('/subjects?code=0495'));
  const d2 = a2.json?.data;
  const weights = (d2?.papers ?? []).map((p) => `${p.paper_type}:${p.weight}`).join(',');
  check('A2', a2.status === 200 && d2?.subject.has_tier === false && weights === 'P1:0.54,P2:0.46', weights);

  const a3 = await request('GET', api('/subjects?code=0511'));
  const d3 = a3.json?.data;
  const speaking = (d3?.papers ?? []).find((p) => p.paper_type === 'P3');
  check('A3', a3.status === 200 && d3?.subject.has_tier === false && speaking?.grading_mode === 'rubric', `P3=${speaking?.grading_mode}`);

  const codes = ['0580', '0625', '0610', '0620', '0606', '0460', '0495', '0511'];
  const a4 = [];
  for (const code of codes) {
    const res = await request('GET', api(`/subjects?code=${code}`));
    a4.push(res.status === 200 && String(res.json?.data?.subject.site_section ?? '').startsWith('igcse'));
  }
  check('A4', a4.every(Boolean), `${a4.filter(Boolean).length}/8 命中`);

  const a5 = await request('GET', api('/subjects?code=4024'));
  check('A5', a5.status === 200 && a5.json?.data?.subject.qualifications.includes('O_LEVEL') && !a5.json?.data?.subject.qualifications.includes('IGCSE'), JSON.stringify(a5.json?.data?.subject.qualifications));

  const a6 = await request('GET', api('/subjects?code=9709'));
  const q6 = a6.json?.data?.subject.qualifications ?? [];
  check('A6', a6.status === 200 && ['AS', 'A2', 'A_LEVEL'].every((q) => q6.includes(q)) && a6.json?.data?.subject.has_tier === false, JSON.stringify(q6));

  const codes7 = ['9709', '9231', '9702', '9700', '9701', '9696'];
  const a7 = [];
  for (const code of codes7) {
    const res = await request('GET', api(`/subjects?code=${code}`));
    a7.push(res.status === 200 && (res.json?.data?.combos ?? []).length > 0);
  }
  check('A7', a7.every(Boolean), `${a7.filter(Boolean).length}/6 有卷组`);

  // 权限：学生访问 admin 接口 403
  const forbidden = await request('POST', api('/admin/subjects/index'), { role: 'student' });
  check('P1-03b', forbidden.status === 403, `status=${forbidden.status}`);

  const unauthorized = await request('GET', api('/auth/me'));
  check('P1-03c', unauthorized.status === 401, `status=${unauthorized.status}`);
}

async function main() {
  await ensureAccounts();
  await testSubjects();
  const failed = results.filter((r) => !r.pass);
  console.log(`\n共 ${results.length} 项，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error('\n自测脚本异常：', error);
  process.exitCode = 1;
});
