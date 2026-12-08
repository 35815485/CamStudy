#!/usr/bin/env node
/**
 * ACCEPTANCE.md 阶段 1 自测脚本（API 层）。
 * 前置：
 *   1. npm run db:migrate:local
 *   2. npm run db:seed:admin
 *   3. npm run dev:api（8787 端口）
 *   4. node scripts/dev-audio-fixture.mjs（可选，用于 E1 的真实 mp3 用例）
 * 用法：node scripts/acceptance.mjs
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';

const accounts = {
  admin: { email: process.env.ADMIN_EMAIL ?? 'admin@camstudy.local', password: process.env.ADMIN_PASSWORD ?? 'CamStudy@2026' },
  student: { email: process.env.STUDENT_EMAIL ?? 'student@camstudy.local', password: process.env.STUDENT_PASSWORD ?? 'Student@2026' },
};

const jar = { admin: '', student: '', p3: '', p3diag: '' };
const results = [];
const createdProviderIds = [];

function check(id, name, pass, detail = '') {
  results.push({ id, name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${id} ${name}${detail ? ` · ${detail}` : ''}`);
}

async function request(method, path, options = {}) {
  const { role, body, headers = {}, form } = options;
  const finalHeaders = new Headers(headers);
  let payload;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    finalHeaders.set('content-type', 'application/json');
    payload = JSON.stringify(body);
  }
  if (role && jar[role]) finalHeaders.set('cookie', jar[role]);
  const response = await fetch(`${BASE}${path}`, { method, headers: finalHeaders, body: payload });
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  for (const raw of setCookies) {
    const pair = raw.split(';')[0];
    if (pair.startsWith('sid=') && role) jar[role] = pair;
  }
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: response.status, json, headers: response.headers };
}

const api = (path) => `/api/v1${path}`;

async function ensureAccounts() {
  for (const role of ['admin', 'student']) {
    const account = accounts[role];
    const res = await request('POST', api('/auth/login'), { body: account, role });
    if (res.status === 200) continue;
    const reg = await request('POST', api('/auth/register'), { body: account, role });
    if (reg.status !== 201) throw new Error(`无法准备 ${role} 账号：${reg.status} ${JSON.stringify(reg.json)}`);
  }
  const admin = await request('POST', api('/auth/login'), { body: accounts.admin, role: 'admin' });
  if (admin.status !== 200) throw new Error('管理员登录失败，请先执行 npm run db:seed:admin');
}

// ---------- A. 科目与资格 ----------
async function testA() {
  const a1 = await request('GET', api('/subjects?code=0580'));
  const d1 = a1.json?.data;
  const tiers = new Set((d1?.papers ?? []).map((paper) => paper.tier));
  check('A1', '0580 资格/分层/4 卷', a1.status === 200 && d1?.subject.qualifications.includes('IGCSE') && d1?.subject.has_tier === true && d1?.papers.length === 4 && tiers.has('CORE') && tiers.has('EXTENDED'), `papers=${d1?.papers.length} tiers=${[...tiers].join('/')}`);

  const a2 = await request('GET', api('/subjects?code=0495'));
  const d2 = a2.json?.data;
  const weights = (d2?.papers ?? []).map((paper) => `${paper.paper_type}:${paper.weight}`).join(',');
  check('A2', '0495 无 tier 且权重 54/46', a2.status === 200 && d2?.subject.has_tier === false && weights === 'P1:0.54,P2:0.46', weights);

  const a3 = await request('GET', api('/subjects?code=0511'));
  const d3 = a3.json?.data;
  const speaking = (d3?.papers ?? []).find((paper) => paper.paper_type === 'P3');
  check('A3', '0511 无 tier 且口语为 rubric', a3.status === 200 && d3?.subject.has_tier === false && speaking?.grading_mode === 'rubric', `P3=${speaking?.grading_mode}`);

  const codes = ['0580', '0625', '0610', '0620', '0606', '0460', '0495', '0511'];
  const hits = [];
  for (const code of codes) {
    const res = await request('GET', api(`/subjects?code=${code}`));
    hits.push(res.status === 200 && String(res.json?.data?.subject.site_section ?? '').startsWith('igcse'));
  }
  check('A4', '8 个 IGCSE 代码全部命中', hits.every(Boolean), `${hits.filter(Boolean).length}/8`);

  const a5 = await request('GET', api('/subjects?code=4024'));
  const q5 = a5.json?.data?.subject.qualifications ?? [];
  check('A5', '4024 为 O Level 而非 IGCSE', a5.status === 200 && q5.includes('O_LEVEL') && !q5.includes('IGCSE'), JSON.stringify(q5));

  const a6 = await request('GET', api('/subjects?code=9709'));
  const q6 = a6.json?.data?.subject.qualifications ?? [];
  check('A6', '9709 为 AS/A2/A Level 且无 tier', a6.status === 200 && ['AS', 'A2', 'A_LEVEL'].every((q) => q6.includes(q)) && a6.json?.data?.subject.has_tier === false, JSON.stringify(q6));

  const codes7 = ['9709', '9231', '9702', '9700', '9701', '9696'];
  const hits7 = [];
  for (const code of codes7) {
    const res = await request('GET', api(`/subjects?code=${code}`));
    hits7.push(res.status === 200 && (res.json?.data?.combos ?? []).length > 0);
  }
  check('A7', '第二批 6 科卷组非空', hits7.every(Boolean), `${hits7.filter(Boolean).length}/6`);

  const a8 = await request('POST', api('/exams'), { role: 'admin', body: { code: '9709', qualification: 'AS' } });
  const papers8 = (a8.json?.data?.exam?.papers ?? []).join('+');
  check('A8', '9709 AS 单独建卷 200', a8.status === 201 && ['P1+P2', 'P1+P4', 'P1+P5'].includes(papers8), `status=${a8.status} papers=${papers8}`);

  const a9 = await request('POST', api('/exams'), { role: 'admin', body: { code: '9709', qualification: 'A2' } });
  check('A9', 'A2 独立建卷被拒', a9.status === 400 && a9.json?.error?.code === 'VALIDATION_FAIL' && a9.json?.error?.message.includes('A2'), `status=${a9.status} code=${a9.json?.error?.code}`);

  const a10 = await request('POST', api('/exams'), { role: 'admin', body: { code: '9709', qualification: 'AS', papers: ['P1', 'P3'] } });
  check('A10', '9709 AS 非法卷组被拒且提示合法组合', a10.status === 400 && a10.json?.error?.message.includes('P1+P2'), `status=${a10.status}`);

  const a11 = await request('POST', api('/exams'), {
    role: 'admin',
    body: { code: '0460', qualification: 'IGCSE', papers: ['P1', 'P2'], sections: [{ paper_type: 'P1', section_key: 'A', question_ids: ['q_0460_01'] }] },
  });
  check('A11', '0460 P1 section 未覆盖被拒', a11.status === 400 && a11.json?.error?.message.includes('section'), `status=${a11.status} msg=${a11.json?.error?.message?.slice(0, 40)}`);
}

// ---------- B. 题库与判分 ----------
async function approve(questionId) {
  const res = await request('PATCH', api(`/admin/questions/${questionId}/status`), { role: 'admin', body: { status: 'approved' } });
  if (res.status !== 200) throw new Error(`审核题目 ${questionId} 失败：${res.status} ${JSON.stringify(res.json)}`);
}

async function testB() {
  const missing = await request('POST', api('/questions'), {
    role: 'admin',
    body: {
      subject_id: 's_0625',
      qualification: 'IGCSE',
      paper_type: 'P3',
      question_type: 'structured',
      stem_en: 'Explain why the sky is blue.',
      stem_zh: '解释天空为什么是蓝色。',
      marks_max: 2,
      grading_mode: 'mark_points',
    },
  });
  check('B1', '结构化题缺得分点 → 422', missing.status === 422 && missing.json?.error?.code === 'MARK_SCHEME_REQUIRED', `status=${missing.status} code=${missing.json?.error?.code}`);

  const rubric = await request('POST', api('/questions'), {
    role: 'admin',
    body: {
      subject_id: 's_0511',
      qualification: 'IGCSE',
      paper_type: 'P3',
      question_type: 'essay',
      stem_en: 'Speaking: describe your favourite place.',
      stem_zh: '口语：描述你最喜欢的地方。',
      marks_max: 40,
      grading_mode: 'rubric',
      rubric_key: '0511_speaking',
    },
  });
  check('B2', '0511 rubric 题可入库且不要求得分点', rubric.status === 201 && rubric.json?.data?.question?.rubric_key === '0511_speaking', `status=${rubric.status}`);

  for (const id of ['q_0625_01', 'q_0625_02', 'q_0625_03', 'q_0625_04']) await approve(id);
  for (const id of ['q_0580_04', 'q_0580_08']) await approve(id);

  const exam = await request('POST', api('/exams'), {
    role: 'admin',
    body: { subject_id: 's_0625', qualification: 'IGCSE', tier: 'EXTENDED', exam_type: 'topic', question_ids: ['q_0625_01', 'q_0625_02', 'q_0625_03'] },
  });
  const examId = exam.json?.data?.exam?.id;
  const attempt = await request('POST', api('/attempts'), { role: 'student', body: { exam_id: examId } });
  const attemptId = attempt.json?.data?.attempt?.id;
  const submit = await request('POST', api(`/attempts/${attemptId}/submit`), {
    role: 'student',
    body: {
      answers: [
        { question_id: 'q_0625_01', answer_json: 'B' },
        { question_id: 'q_0625_02', answer_json: 'B' },
        { question_id: 'q_0625_03', answer_json: 'C' },
      ],
    },
  });
  const graded = submit.json?.data?.attempt;
  check('B3', '客观题全对 → 分数=满分', submit.status === 200 && graded?.score === graded?.max_score && graded?.score === 3, `score=${graded?.score}/${graded?.max_score}`);

  const wrongExam = await request('POST', api('/exams'), {
    role: 'admin',
    body: { subject_id: 's_0625', qualification: 'IGCSE', tier: 'EXTENDED', exam_type: 'topic', question_ids: ['q_0625_02'] },
  });
  const wrongAttempt = await request('POST', api('/attempts'), { role: 'student', body: { exam_id: wrongExam.json?.data?.exam?.id } });
  const wrongSubmit = await request('POST', api(`/attempts/${wrongAttempt.json?.data?.attempt?.id}/submit`), {
    role: 'student',
    body: { answers: [{ question_id: 'q_0625_02', answer_json: 'A' }] },
  });
  const wrongScore = wrongSubmit.json?.data?.attempt;
  check('F1', '答错自动入库且按 ts-fsrs 排期', wrongScore?.score === 0, `score=${wrongScore?.score}`);
  const errors = await request('GET', api('/errors'), { role: 'student' });
  const dueError = (errors.json?.data?.errors ?? []).find((item) => item.question_id === 'q_0625_02');
  check('F1b', '错题记录含 due_at 与 stability', Boolean(dueError?.due_at) && typeof dueError?.fsrs_stability === 'number', `due=${dueError?.due_at?.slice(0, 10)}`);

  const structuredExam = await request('POST', api('/exams'), {
    role: 'admin',
    body: { subject_id: 's_0580', qualification: 'IGCSE', tier: 'EXTENDED', exam_type: 'topic', question_ids: ['q_0580_08'] },
  });
  const structuredAttempt = await request('POST', api('/attempts'), { role: 'student', body: { exam_id: structuredExam.json?.data?.exam?.id } });
  const structuredSubmit = await request('POST', api(`/attempts/${structuredAttempt.json?.data?.attempt?.id}/submit`), {
    role: 'student',
    body: { answers: [{ question_id: 'q_0580_08', answer_json: 'x=3, y=4' }] },
  });
  const answerId = structuredSubmit.json?.data?.answers?.[0]?.answer_id;
  const scored = await request('PATCH', api(`/attempt-answers/${answerId}/score`), {
    role: 'admin',
    body: { hit_mark_point_indexes: [0, 1] },
  });
  check('B4', '结构化题命中 2/4 得分点 → 2 分', scored.status === 200 && scored.json?.data?.marks_gained === 2 && scored.json?.data?.attempt_score === 2, `marks=${scored.json?.data?.marks_gained}`);
}

// ---------- C. LLM 调度 ----------
async function testC() {
  const created = await request('POST', api('/admin/llm/providers'), {
    role: 'admin',
    body: {
      name: 'unreachable-own',
      type: 'user_own',
      base_url: 'http://127.0.0.1:9/v1',
      model_name: 'test-model',
      api_key: 'sk-test-abcdef123456',
      priority: 1,
      enabled: true,
      timeout_ms: 2000,
      allowed_use_json: ['tutor', 'score'],
      capability: 'strong',
    },
  });
  const providerId = created.json?.data?.provider?.id;
  if (providerId) createdProviderIds.push(providerId);
  const masked = created.json?.data?.provider?.api_key_masked ?? '';
  check('C1', '自备模型可添加且 Key 不明文返回', created.status === 201 && !masked.includes('abcdef') && masked.includes('***'), `masked=${masked}`);

  const list = await request('GET', api('/admin/llm/providers'), { role: 'admin' });
  const serialized = JSON.stringify(list.json);
  check('C2', '列表接口不下发明文 Key', list.status === 200 && !serialized.includes('sk-test-abcdef123456'), 'ok');

  const tutor = await request('POST', api('/ai/tutor'), {
    role: 'student',
    body: { messages: [{ role: 'user', content: 'Explain terminal velocity.' }] },
  });
  check('C4', '自备失败且未允许降级 → 503 AI_UNAVAILABLE', tutor.status === 503 && tutor.json?.error?.code === 'AI_UNAVAILABLE', `status=${tutor.status} code=${tutor.json?.error?.code}`);

  const afterFail = await request('GET', api('/admin/llm/providers'), { role: 'admin' });
  const failedProvider = (afterFail.json?.data?.providers ?? []).find((item) => item.id === providerId);
  check('C7a', '失败计数落库', Number(failedProvider?.fail_count) >= 1, `fail_count=${failedProvider?.fail_count}`);

  await request('PATCH', api(`/admin/llm/providers/${providerId}`), { role: 'admin', body: { capability: 'weak' } });
  const draftScore = await request('POST', api('/ai/draft-score'), {
    role: 'admin',
    body: { question_id: 'q_0580_08', answer_text: 'x = 3, y = 4 because I added the equations.' },
  });
  check('C6', '只有弱模型时评分 → AI_SCORE_UNAVAILABLE', draftScore.status === 503 && draftScore.json?.error?.code === 'AI_SCORE_UNAVAILABLE', `status=${draftScore.status} code=${draftScore.json?.error?.code}`);

  for (const id of createdProviderIds) await request('DELETE', api(`/admin/llm/providers/${id}`), { role: 'admin' });
}

// ---------- E. 发音资源 ----------
async function testE() {
  const withAudio = await request('GET', api('/vocab/v_0580_gradient/audio'), { role: 'student' });
  check('E1', '已就绪音频返回 200 且 immutable 缓存', withAudio.status === 200 && String(withAudio.headers.get('cache-control') ?? '').includes('immutable'), `status=${withAudio.status}`);
  const missing = await request('GET', api('/vocab/v_0625_speed/audio'), { role: 'student' });
  check('E3', '无音频返回 404（前端降级 Web Speech）', missing.status === 404 && missing.json?.error?.code === 'NOT_FOUND', `status=${missing.status}`);
}

// ---------- G. 导入 ----------
async function testG() {
  const sample = [
    'Solve 5x - 3 = 12.',
    'A. x = 1.8',
    'B. x = 3',
    'C. x = 9',
    'D. x = 15',
    'Answer: B',
    'Mark scheme: 5x = 15; x = 3',
    '(2 marks)',
  ].join('\n');
  const imported = await request('POST', api('/import/text'), {
    role: 'admin',
    body: { text: sample, subject_code: '0580', target: 'question', source_type: 'text' },
  });
  const drafts = imported.json?.data?.drafts ?? [];
  check('G1', '文本导入产出 pending 草稿', imported.status === 201 && drafts.length === 1 && drafts[0].status === 'pending', `drafts=${drafts.length}`);

  const forbidden = await request('GET', api('/import/drafts'), { role: 'student' });
  check('G1b', '学生不能看到导入草稿', forbidden.status === 403, `status=${forbidden.status}`);

  const big = new Uint8Array(5 * 1024 * 1024);
  big.set(new TextEncoder().encode('%PDF-1.4\n'));
  const form = new FormData();
  form.append('file', new Blob([big], { type: 'application/pdf' }), 'sample.pdf');
  const uploaded = await request('POST', api('/import/file'), { role: 'admin', form });
  check('G2', '5MB PDF 上传返回 job 与 R2 key', uploaded.status === 201 && String(uploaded.json?.data?.r2_key ?? '').startsWith('imports/'), `status=${uploaded.status} key=${uploaded.json?.data?.r2_key}`);

  const tooBig = new Uint8Array(6 * 1024 * 1024);
  const bigForm = new FormData();
  bigForm.append('file', new Blob([tooBig], { type: 'application/pdf' }), 'too-big.pdf');
  const rejected = await request('POST', api('/import/file'), { role: 'admin', form: bigForm });
  check('G3', '超过 5MB 拒绝', rejected.status === 413, `status=${rejected.status}`);
}

// ---------- H / P1-05 / P1-06 / P1-10 ----------
async function testMisc() {
  const syllabus = await request('GET', api('/subjects/s_0580/syllabus'), { role: 'student' });
  const versions = syllabus.json?.data?.versions ?? [];
  const units = syllabus.json?.data?.units ?? [];
  check('H1', '0580 两个大纲版本共存且单元绑定版本', syllabus.status === 200 && versions.length === 2 && units[0]?.syllabus_version_id === 'sv_0580_2025_2027', `versions=${versions.length}`);

  const subjects = ['0580', '0625', '0610', '0620', '0606', '0460', '0495', '0511'];
  const browsable = [];
  for (const code of subjects) {
    const res = await request('GET', api(`/subjects/${code}/syllabus`), { role: 'student' });
    browsable.push(res.status === 200 && (res.json?.data?.units ?? []).length > 0);
  }
  check('P1-05a', '8 科大纲骨架均可浏览', browsable.every(Boolean), `${browsable.filter(Boolean).length}/8`);

  const esl = await request('GET', api('/subjects/0511/syllabus'), { role: 'student' });
  const eslText = JSON.stringify(esl.json);
  check('P1-05b', '0511 不出现 Core/Extended', esl.status === 200 && !/Core|Extended/.test(eslText), 'ok');

  const studentQuestions = await request('GET', api('/questions?subject_id=s_0625'), { role: 'student' });
  const statuses = new Set((studentQuestions.json?.data?.questions ?? []).map((item) => item.status));
  check('P1-06b', '学生端只看到已审核题目', studentQuestions.status === 200 && [...statuses].every((status) => status === 'approved'), `statuses=${[...statuses].join(',')}`);

  const extract = await request('POST', api('/admin/vocab/extract'), { role: 'admin', body: { code: '0625', scope: 'all' } });
  check('P1-10a', '术语抽取产出 pending 词条', extract.status === 200 && (extract.json?.data?.created ?? 0) >= 0, `created=${extract.json?.data?.created} skipped=${extract.json?.data?.skipped_existing}`);

  const vocab = await request('GET', api('/vocab?subject_code=0625'), { role: 'student' });
  const vocabStatuses = new Set((vocab.json?.data?.vocab ?? []).map((item) => item.status));
  check('P1-10b', '学生端只看到已校对词汇', vocab.status === 200 && [...vocabStatuses].every((status) => status === 'approved'), `statuses=${[...vocabStatuses].join(',')}`);

  const me = await request('GET', api('/auth/me'), { role: 'student' });
  check('P1-03a', '会话与角色正确', me.status === 200 && me.json?.data?.user?.role === 'student', `role=${me.json?.data?.user?.role}`);
}

// ---------- A12/A13. 跨资格前置关系（P3-04） ----------
async function testPrerequisites() {
  const math = await request('GET', api('/subjects?code=9231'), { role: 'admin' });
  const mathPre = (math.json?.data?.prerequisites ?? []).map((item) => item.code);
  check('A12', '9231 先修关系含 9709', math.status === 200 && mathPre.includes('9709'), `codes=${mathPre.join(',')}`);

  const bio = await request('GET', api('/subjects?code=9700'), { role: 'admin' });
  const bioPre = (bio.json?.data?.prerequisites ?? []).map((item) => item.code);
  check('A13', '9700 先修关系含 0610', bio.status === 200 && bioPre.includes('0610'), `codes=${bioPre.join(',')}`);
}

// ---------- P3. AS 独立认证 / A Level 依赖 ----------
async function testP3() {
  const stamp = Date.now();
  const email = `p3_${stamp}@camstudy.local`;
  await request('POST', api('/auth/register'), { body: { email, password: 'Student@2026', name_en: 'P3 Student' } });
  jar.p3 = '';
  const login = await request('POST', api('/auth/login'), { role: 'p3', body: { email, password: 'Student@2026' } });
  if (login.status !== 200) throw new Error('P3 学生登录失败');

  const createApprovedQuestion = async (subjectId, stem) => {
    const created = await request('POST', api('/questions'), {
      role: 'admin',
      body: {
        subject_id: subjectId,
        qualification: 'AS',
        paper_type: 'P1',
        question_type: 'single_choice',
        stem_en: stem,
        stem_zh: `${stem}（中文）`,
        options_en_json: ['A', 'B'],
        options_zh_json: ['A', 'B'],
        correct_answer: 'A',
        marks_max: 10,
        grading_mode: 'mark_points',
        mark_scheme_en_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
        mark_scheme_zh_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
      },
    });
    const id = created.json?.data?.question?.id;
    await approve(id);
    return id;
  };

  const q9709 = await createApprovedQuestion('s_9709', `P3 AS ${stamp}`);
  const q9702 = await createApprovedQuestion('s_9702', `P3 AL ${stamp}`);

  const createExam = (subjectId, qualification, papers, questionIds) =>
    request('POST', api('/exams'), {
      role: 'admin',
      body: { subject_id: subjectId, qualification, tier: null, papers, exam_type: 'paper_sim', question_ids: questionIds },
    });

  const asExam = await createExam('s_9709', 'AS', ['P1', 'P2'], [q9709]);
  const al9709 = await createExam('s_9709', 'A_LEVEL', ['P1', 'P3', 'P4', 'P5'], [q9709]);
  const al9702 = await createExam('s_9702', 'A_LEVEL', ['P1', 'P2', 'P3', 'P4', 'P5'], [q9702]);

  const asAttempt = await request('POST', api('/attempts'), { role: 'p3', body: { exam_id: asExam.json?.data?.exam?.id } });
  const asAttemptId = asAttempt.json?.data?.attempt?.id;
  await request('POST', api(`/attempts/${asAttemptId}/submit`), {
    role: 'p3',
    body: { answers: [{ question_id: q9709, answer_json: 'A' }] },
  });

  const issued = await request('POST', api(`/attempts/${asAttemptId}/result`), { role: 'p3' });
  const result = issued.json?.data?.result;
  check(
    'P3-01',
    'AS 作答可签发成绩单（未配分数线只出百分比）',
    issued.status === 201 && result?.percentage === 100 && result?.grade === null && result?.band_configured === false,
    `status=${issued.status} pct=${result?.percentage} grade=${result?.grade}`,
  );

  const again = await request('POST', api(`/attempts/${asAttemptId}/result`), { role: 'p3' });
  check('P3-02', '重复签发返回同一快照', again.status === 201 && again.json?.data?.result?.id === result?.id, `id=${again.json?.data?.result?.id}`);

  const blocked = await request('POST', api('/attempts'), { role: 'p3', body: { exam_id: al9702.json?.data?.exam?.id } });
  check(
    'P3-03',
    'A Level 无 AS 成绩 → 400 AS_RESULT_REQUIRED',
    blocked.status === 400 && blocked.json?.error?.code === 'AS_RESULT_REQUIRED',
    `status=${blocked.status} code=${blocked.json?.error?.code}`,
  );

  const cf = await request('POST', api('/me/carry-forward'), {
    role: 'p3',
    body: { subject_id: 's_9702', as_series: '2026-06', papers: ['P1', 'P2', 'P3'], marks: 240, expires_at: '2027-06-30' },
  });
  const withCf = await request('POST', api('/attempts'), {
    role: 'p3',
    body: { exam_id: al9702.json?.data?.exam?.id, carry_forward_id: cf.json?.data?.carry_forward?.id },
  });
  check(
    'P3-04',
    'carry_forward 放行 A Level 作答',
    cf.status === 201 && withCf.status === 201 && withCf.json?.data?.attempt?.as_dependency?.source === 'carry_forward',
    `status=${withCf.status} source=${withCf.json?.data?.attempt?.as_dependency?.source}`,
  );

  const expiredCf = await request('POST', api('/me/carry-forward'), {
    role: 'p3',
    body: { subject_id: 's_9702', marks: 100, expires_at: '2020-01-01' },
  });
  const expiredAttempt = await request('POST', api('/attempts'), {
    role: 'p3',
    body: { exam_id: al9702.json?.data?.exam?.id, carry_forward_id: expiredCf.json?.data?.carry_forward?.id },
  });
  check(
    'P3-05',
    '过期 carry_forward 被拒',
    expiredAttempt.status === 400 && expiredAttempt.json?.error?.code === 'CARRY_FORWARD_INVALID',
    `code=${expiredAttempt.json?.error?.code}`,
  );

  const alOk = await request('POST', api('/attempts'), { role: 'p3', body: { exam_id: al9709.json?.data?.exam?.id } });
  check(
    'P3-06',
    '已有 AS 成绩后同科目 A Level 可作答',
    alOk.status === 201 && alOk.json?.data?.attempt?.as_dependency?.source === 'as_result',
    `status=${alOk.status}`,
  );

  const mine = await request('GET', api('/me/results?qualification=AS'), { role: 'p3' });
  check('P3-07', '我的 AS 成绩单列表可查', mine.status === 200 && (mine.json?.data?.results ?? []).length >= 1, `count=${(mine.json?.data?.results ?? []).length}`);
}

// ---------- P3-11. RAG 全文索引重建 ----------
async function testP3Rag() {
  const rebuild = await request('POST', api('/admin/rag/rebuild'), { role: 'admin' });
  const data = rebuild.json?.data ?? {};
  check(
    'P3-11',
    'FTS 索引可重建且原文/索引行数一致',
    rebuild.status === 200 && typeof data.chunks === 'number' && data.chunks === data.fts,
    `chunks=${data.chunks} fts=${data.fts}`,
  );

  const forbidden = await request('POST', api('/admin/rag/rebuild'), { role: 'student' });
  check('P3-11b', '学生不能触发索引重建', forbidden.status === 403, `status=${forbidden.status}`);
}

// ---------- P3-12. 错题复习自评 + 每日排期 cron ----------
async function testP3Review() {
  const stamp = Date.now();
  const email = `p3rev_${stamp}@camstudy.local`;
  await request('POST', api('/auth/register'), { body: { email, password: 'Student@2026', name_en: 'P3 Review' } });
  jar.p3 = '';
  const login = await request('POST', api('/auth/login'), { role: 'p3', body: { email, password: 'Student@2026' } });
  if (login.status !== 200) throw new Error('P3 review 学生登录失败');

  // 造一道 approved 单选题，建卷，p3 学生答错
  const created = await request('POST', api('/questions'), {
    role: 'admin',
    body: {
      subject_id: 's_9709',
      qualification: 'AS',
      paper_type: 'P1',
      question_type: 'single_choice',
      stem_en: `P3Review ${stamp}`,
      stem_zh: `P3Review ${stamp} 中文`,
      options_en_json: ['A', 'B'],
      options_zh_json: ['A', 'B'],
      correct_answer: 'A',
      marks_max: 10,
      grading_mode: 'mark_points',
      mark_scheme_en_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
      mark_scheme_zh_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
    },
  });
  const qid = created.json?.data?.question?.id;
  await approve(qid);

  const exam = await request('POST', api('/exams'), {
    role: 'admin',
    body: { subject_id: 's_9709', qualification: 'AS', tier: null, papers: ['P1', 'P2'], exam_type: 'paper_sim', question_ids: [qid] },
  });
  const attempt = await request('POST', api('/attempts'), { role: 'p3', body: { exam_id: exam.json?.data?.exam?.id } });
  await request('POST', api(`/attempts/${attempt.json?.data?.attempt?.id}/submit`), {
    role: 'p3',
    body: { answers: [{ question_id: qid, answer_json: 'B' }] },
  });

  // 拿错题 id
  const errors = await request('GET', api('/errors'), { role: 'p3' });
  const record = (errors.json?.data?.errors ?? []).find((item) => item.question_id === qid);
  if (!record) throw new Error('找不到错题记录');
  const errorId = record.id;

  // 复习自评 good
  const review = await request('POST', api(`/errors/${errorId}/review`), { role: 'p3', body: { rating: 'good' } });
  const rd = review.json?.data?.review ?? {};
  check(
    'P3-12a',
    '复习自评 good 返回新 due_at 与 fsrs_reps>=1',
    review.status === 200 && typeof rd.due_at === 'string' && rd.is_mastered === false && Number(rd.fsrs_reps) >= 1,
    `status=${review.status} reps=${rd.fsrs_reps} due=${rd.due_at?.slice(0, 10)}`,
  );

  // 非本人访问 → 404
  const other = await request('POST', api(`/errors/${errorId}/review`), { role: 'student', body: { rating: 'good' } });
  check('P3-12b', '他人访问复习接口 → 404', other.status === 404, `status=${other.status}`);

  // 无效 rating → 400 VALIDATION_FAIL（Zod 校验失败统一走 VALIDATION_FAIL→400）
  const bad = await request('POST', api(`/errors/${errorId}/review`), { role: 'p3', body: { rating: 'perfect' } });
  check(
    'P3-12c',
    '无效 rating → 400 VALIDATION_FAIL',
    bad.status === 400 && bad.json?.error?.code === 'VALIDATION_FAIL',
    `status=${bad.status} code=${bad.json?.error?.code}`,
  );
}

// ---------- P3-13. C 项：学情诊断（薄弱 LO + AS 缺口回溯） ----------
async function testP3Diagnose() {
  const stamp = Date.now();
  const email = `p3diag_${stamp}@camstudy.local`;
  await request('POST', api('/auth/register'), { body: { email, password: 'Student@2026', name_en: 'P3 Diag' } });
  jar.p3diag = '';
  await request('POST', api('/auth/login'), { role: 'p3diag', body: { email, password: 'Student@2026' } });

  // 未登录 → 401
  const noAuth = await fetch(`${BASE}${api('/me/diagnose')}`);
  check('P3-13a', '未登录诊断 → 401', noAuth.status === 401, `status=${noAuth.status}`);

  // 新学生无作答 → 空 weak 和空 gaps
  const empty = await request('GET', api('/me/diagnose'), { role: 'p3diag' });
  const emptyData = empty.json?.data?.diagnosis ?? {};
  check(
    'P3-13b',
    '新学生诊断 → 空 weak 和空 prerequisite_gaps',
    empty.status === 200 && Array.isArray(emptyData.weak) && emptyData.weak.length === 0 && Array.isArray(emptyData.prerequisite_gaps) && emptyData.prerequisite_gaps.length === 0,
    `weak=${emptyData.weak?.length} gaps=${emptyData.prerequisite_gaps?.length}`,
  );

  // 造题：single_choice 满分 10，学生全对 → 100%，不在 weak 里
  const q = await request('POST', api('/questions'), {
    role: 'admin',
    body: {
      subject_id: 's_0625',
      qualification: 'IGCSE',
      tier: 'CORE',
      paper_type: 'P1',
      question_type: 'single_choice',
      stem_en: `P3Diag Q ${stamp}`,
      stem_zh: `P3Diag Q ${stamp} 中文`,
      options_en_json: ['A', 'B'],
      correct_answer: 'A',
      marks_max: 10,
      grading_mode: 'mark_points',
      mark_scheme_en_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
      mark_scheme_zh_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
      source_ref: '0625.1.1',
    },
  });
  if (q.status !== 201) throw new Error(`P3-13 造题失败：${q.status} ${JSON.stringify(q.json)}`);
  const qid = q.json?.data?.question?.id;
  await approve(qid);

  const exam = await request('POST', api('/exams'), {
    role: 'admin',
    body: { subject_id: 's_0625', qualification: 'IGCSE', tier: 'EXTENDED', exam_type: 'topic', question_ids: [qid] },
  });
  const attempt = await request('POST', api('/attempts'), { role: 'p3diag', body: { exam_id: exam.json?.data?.exam?.id } });
  await request('POST', api(`/attempts/${attempt.json?.data?.attempt?.id}/submit`), {
    role: 'p3diag',
    body: { answers: [{ question_id: qid, answer_json: 'A' }] },
  });

  // 答对 → 该 LO 不应出现在 weak
  const after = await request('GET', api('/me/diagnose'), { role: 'p3diag' });
  const afterData = after.json?.data?.diagnosis ?? {};
  const inWeak = afterData.weak.some((item) => item.code === '0625.1.1');
  check('P3-13c', '全对后 LO 0625.1.1 不在 weak', !inWeak, `weak_codes=${afterData.weak.map((w) => w.code).join(',')}`);

  // 再造题：同 LO，但答错 → 0%，应出现在 weak
  const q2 = await request('POST', api('/questions'), {
    role: 'admin',
    body: {
      subject_id: 's_0625',
      qualification: 'IGCSE',
      tier: 'CORE',
      paper_type: 'P1',
      question_type: 'single_choice',
      stem_en: `P3Diag Q2 ${stamp}`,
      stem_zh: `P3Diag Q2 ${stamp} 中文`,
      options_en_json: ['A', 'B'],
      correct_answer: 'B',
      marks_max: 10,
      grading_mode: 'mark_points',
      mark_scheme_en_json: [{ point_en: 'B', point_zh: 'B', marks: 10 }],
      mark_scheme_zh_json: [{ point_en: 'B', point_zh: 'B', marks: 10 }],
      source_ref: '0625.1.2',
    },
  });
  if (q2.status !== 201) throw new Error(`P3-13 Q2 造题失败：${q2.status} ${JSON.stringify(q2.json)}`);
  const qid2 = q2.json?.data?.question?.id;
  await approve(qid2);
  const exam2 = await request('POST', api('/exams'), {
    role: 'admin',
    body: { subject_id: 's_0625', qualification: 'IGCSE', tier: 'EXTENDED', exam_type: 'topic', question_ids: [qid2] },
  });
  const attempt2 = await request('POST', api('/attempts'), { role: 'p3diag', body: { exam_id: exam2.json?.data?.exam?.id } });
  await request('POST', api(`/attempts/${attempt2.json?.data?.attempt?.id}/submit`), {
    role: 'p3diag',
    body: { answers: [{ question_id: qid2, answer_json: 'A' }] },
  });

  // 0625.1.2 得分 0/10 → 应在 weak
  const final = await request('GET', api('/me/diagnose'), { role: 'p3diag' });
  const finalData = final.json?.data?.diagnosis ?? {};
  const weakItem = finalData.weak.find((item) => item.code === '0625.1.2');
  check(
    'P3-13d',
    '答错后 LO 0625.1.2 出现在 weak（percentage=0）',
    Boolean(weakItem) && weakItem.percentage === 0,
    `weak=${finalData.weak.map((w) => `${w.code}:${w.percentage}%`).join(',')}`,
  );
}

// ---------- P3-14. D 项：AI 变式题（无 LLM provider 时走 503 失败） ----------
async function testP3Variant() {
  const stamp = Date.now();

  // 未登录 → 401
  const noAuth = await fetch(`${BASE}${api('/ai/variant')}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question_id: 'x', count: 1 }) });
  check('P3-14a', '未登录变式题 → 401', noAuth.status === 401, `status=${noAuth.status}`);

  // 学生（非 admin/tutor）→ 403
  const student = await request('POST', api('/ai/variant'), { role: 'student', body: { question_id: 'x', count: 1 } });
  check('P3-14b', '学生访问变式题 → 403', student.status === 403, `status=${student.status}`);

  // 造 approved 题
  const created = await request('POST', api('/questions'), {
    role: 'admin',
    body: {
      subject_id: 's_0625',
      qualification: 'IGCSE',
      tier: 'CORE',
      paper_type: 'P1',
      question_type: 'single_choice',
      stem_en: `P3Variant ${stamp}`,
      stem_zh: `P3Variant ${stamp} 中文`,
      options_en_json: ['A', 'B'],
      correct_answer: 'A',
      marks_max: 10,
      grading_mode: 'mark_points',
      mark_scheme_en_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
      mark_scheme_zh_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
      source_ref: '0625.1.1',
    },
  });
  if (created.status !== 201) throw new Error(`P3-14 造题失败：${created.status} ${JSON.stringify(created.json)}`);
  const qid = created.json?.data?.question?.id;
  await approve(qid);

  // 无 LLM provider（本地 dev 无 key）→ 503
  const variant = await request('POST', api('/ai/variant'), { role: 'admin', body: { question_id: qid, count: 1 } });
  check(
    'P3-14c',
    'admin 请求变式题（无 provider）→ 503',
    variant.status === 503,
    `status=${variant.status} code=${variant.json?.error?.code}`,
  );

  // count 超范围 → 400
  const badCount = await request('POST', api('/ai/variant'), { role: 'admin', body: { question_id: qid, count: 6 } });
  check('P3-14d', 'count=6 超范围 → 400', badCount.status === 400, `status=${badCount.status}`);
}

// ---------- P3-15. E 项：批量导入（xlsx/csv 前端解析 → /admin/questions/batch） ----------
async function testP3BatchImport() {
  // 未登录 → 401
  const noAuth = await fetch(`${BASE}${api('/admin/questions/batch')}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subject_id: 's_0625', qualification: 'IGCSE', paper_type: 'P1', rows: [{ stem_en: 'x', question_type: 'single_choice', marks_max: 1 }] }) });
  check('P3-15a', '未登录批量导入 → 401', noAuth.status === 401, `status=${noAuth.status}`);

  // 学生 → 403
  const student = await request('POST', api('/admin/questions/batch'), {
    role: 'student',
    body: { subject_id: 's_0625', qualification: 'IGCSE', paper_type: 'P1', rows: [{ stem_en: 'x', question_type: 'single_choice', marks_max: 1 }] },
  });
  check('P3-15b', '学生批量导入 → 403', student.status === 403, `status=${student.status}`);

  // admin 批量导入：1 行正确 + 1 行缺 mark_scheme（structured）
  const stamp = Date.now();
  const batch = await request('POST', api('/admin/questions/batch'), {
    role: 'admin',
    body: {
      subject_id: 's_0625',
      qualification: 'IGCSE',
      tier: 'CORE',
      paper_type: 'P1',
      rows: [
        {
          stem_en: `Batch Q1 ${stamp}`,
          stem_zh: `Batch Q1 ${stamp} 中文`,
          question_type: 'single_choice',
          marks_max: 10,
          grading_mode: 'mark_points',
          correct_answer: 'A',
          options_en_json: ['A', 'B'],
          mark_scheme_en_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
          mark_scheme_zh_json: [{ point_en: 'A', point_zh: 'A', marks: 10 }],
          lo_source_refs: ['0625.1.1'],
        },
        {
          stem_en: `Batch Q2 ${stamp}`,
          stem_zh: `Batch Q2 ${stamp} 中文`,
          question_type: 'structured',
          marks_max: 5,
          grading_mode: 'mark_points',
          // 缺 mark_scheme_en_json，应失败
        },
      ],
    },
  });

  const data = batch.json?.data ?? {};
  check(
    'P3-15c',
    '批量导入：1 行成功 + 1 行失败',
    batch.status === 201 && data.succeeded === 1 && data.failed === 1 && Array.isArray(data.created) && data.created.length === 1 && Array.isArray(data.errors) && data.errors.length === 1,
    `total=${data.total} ok=${data.succeeded} err=${data.failed}`,
  );

  // 空行数组 → 400（min(1) 校验）
  const emptyRows = await request('POST', api('/admin/questions/batch'), {
    role: 'admin',
    body: { subject_id: 's_0625', qualification: 'IGCSE', paper_type: 'P1', rows: [] },
  });
  check('P3-15d', '空行数组 → 400', emptyRows.status === 400, `status=${emptyRows.status}`);

  // 验证已创建题目的 source_ref（第一个 LO code，mapQuestion 返回单值字段）
  if (data.created?.length === 1) {
    const qid = data.created[0].id;
    const fetched = await request('GET', api(`/questions/${qid}`), { role: 'admin' });
    const sourceRef = fetched.json?.data?.question?.source_ref ?? null;
    check(
      'P3-15e',
      '批量导入题目 source_ref 关联（0625.1.1）',
      fetched.status === 200 && sourceRef === '0625.1.1',
      `source_ref=${sourceRef}`,
    );
  }
}

// ---------- P4. TTS 音频批量生成（adminTts.ts） ----------
async function testP4Tts() {
  // 未登录 → 401
  const noAuth = await fetch(`${BASE}${api('/admin/tts/vocab/batch')}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ limit: 1 }) });
  check('P4-01', '未登录批量生成 → 401', noAuth.status === 401, `status=${noAuth.status}`);

  // 学生 → 403
  const student = await request('POST', api('/admin/tts/vocab/batch'), { role: 'student', body: { limit: 1 } });
  check('P4-02', '学生触发批量生成 → 403', student.status === 403, `status=${student.status}`);

  // 无可用 TTS provider → 预检直接 503，且不 claim（词汇状态不变）
  const noProvider = await request('POST', api('/admin/tts/vocab/batch'), { role: 'admin', body: { limit: 1 } });
  check('P4-03', '无可用 TTS provider → 503 TTS_UNAVAILABLE', noProvider.status === 503 && noProvider.json?.error?.code === 'TTS_UNAVAILABLE', `status=${noProvider.status} code=${noProvider.json?.error?.code}`);

  // limit 超范围 → 400
  const tooBig = await request('POST', api('/admin/tts/vocab/batch'), { role: 'admin', body: { limit: 100 } });
  check('P4-04', 'limit=100 超范围 → 400', tooBig.status === 400, `status=${tooBig.status}`);

  // 学生访问 stats → 403
  const studentStats = await request('GET', api('/admin/tts/stats'), { role: 'student' });
  check('P4-05', '学生查询 stats → 403', studentStats.status === 403, `status=${studentStats.status}`);

  // admin 查 stats → 200（返回 Array<{audio_status,count}>）
  const stats = await request('GET', api('/admin/tts/stats'), { role: 'admin' });
  const statsArr = stats.json?.data?.stats;
  check('P4-06', 'admin 查 stats → 200 返回状态数组', stats.status === 200 && Array.isArray(statsArr), `status=${stats.status} entries=${Array.isArray(statsArr) ? statsArr.length : 'not-array'}`);

  // 学生访问 retry → 403
  const studentRetry = await request('POST', api('/admin/tts/vocab/v_test/retry'), { role: 'student' });
  check('P4-07', '学生重试 → 403', studentRetry.status === 403, `status=${studentRetry.status}`);

  // 不存在的 vocab id → 404
  const missingRetry = await request('POST', api('/admin/tts/vocab/v_not_exists/retry'), { role: 'admin' });
  check('P4-08', '不存在词汇重试 → 404', missingRetry.status === 404 && missingRetry.json?.error?.code === 'NOT_FOUND', `status=${missingRetry.status} code=${missingRetry.json?.error?.code}`);
}

// ---------- P4-CW. command word 专项（commandWords.ts） ----------
async function testP4CommandWords() {
  // 未登录 → 401
  const noAuth = await fetch(`${BASE}${api('/command-words')}`);
  check('P4-CW-01', '未登录查词表 → 401', noAuth.status === 401, `status=${noAuth.status}`);

  // 学生可读词表，且种子为通用释义
  const list = await request('GET', api('/command-words'), { role: 'student' });
  const words = list.json?.data?.words ?? [];
  const explainSeed = words.find((w) => w.key === 'explain');
  check(
    'P4-CW-02',
    '学生查词表 → 200 且含通用释义词条',
    list.status === 200 && words.length === 10 && explainSeed?.source === 'general' && Boolean(explainSeed?.requirement_zh),
    `count=${words.length} source=${explainSeed?.source}`,
  );

  // 单词详情
  const detail = await request('GET', api('/command-words/explain'), { role: 'student' });
  check(
    'P4-CW-03',
    '单词详情 → 200 且返回答题要求与题目数组',
    detail.status === 200 && detail.json?.data?.word?.key === 'explain' && Array.isArray(detail.json?.data?.questions),
    `key=${detail.json?.data?.word?.key} q=${detail.json?.data?.questions?.length}`,
  );

  // 未登记单词 → 404
  const missing = await request('GET', api('/command-words/not-a-command-word'), { role: 'student' });
  check('P4-CW-04', '未登记单词 → 404', missing.status === 404 && missing.json?.error?.code === 'NOT_FOUND', `status=${missing.status}`);

  // 学生改写词条 → 403
  const studentPut = await request('PUT', api('/admin/command-words/explain'), {
    role: 'student',
    body: { requirement_zh: '学生不该能改' },
  });
  check('P4-CW-05', '学生改写词条 → 403', studentPut.status === 403, `status=${studentPut.status}`);

  // admin 改写 → 200，再把原文改回（避免污染本地数据）
  const adminPut = await request('PUT', api('/admin/command-words/state'), {
    role: 'admin',
    body: { word_zh: '指出（验收临时）', source: 'custom' },
  });
  const putBack = await request('PUT', api('/admin/command-words/state'), {
    role: 'admin',
    body: { word_zh: '指出', source: 'general' },
  });
  check(
    'P4-CW-06',
    'admin 改写词条 → 200 且可改回',
    adminPut.status === 200 && adminPut.json?.data?.word?.word_zh === '指出（验收临时）' && adminPut.json?.data?.word?.source === 'custom' && putBack.status === 200,
    `status=${adminPut.status} zh=${adminPut.json?.data?.word?.word_zh}`,
  );

  // 造题自动识别首词
  const stamp = Date.now();
  const created = await request('POST', api('/questions'), {
    role: 'admin',
    body: {
      subject_id: 's_0625',
      qualification: 'IGCSE',
      tier: 'CORE',
      paper_type: 'P1',
      question_type: 'structured',
      stem_en: `Explain why the resistance of a wire increases with length. ${stamp}`,
      stem_zh: `解释导线电阻为何随长度增加。${stamp}`,
      marks_max: 2,
      grading_mode: 'mark_points',
      mark_scheme_en_json: [
        { point_en: 'longer wire has more collisions', point_zh: '更长的导线碰撞更多', marks: 1 },
        { point_en: 'so resistance increases', point_zh: '因此电阻增大', marks: 1 },
      ],
      mark_scheme_zh_json: [
        { point_en: 'longer wire has more collisions', point_zh: '更长的导线碰撞更多', marks: 1 },
        { point_en: 'so resistance increases', point_zh: '因此电阻增大', marks: 1 },
      ],
    },
  });
  const qid = created.json?.data?.question?.id;
  check(
    'P4-CW-07',
    '造题自动识别 command word（Explain → explain）',
    created.status === 201 && created.json?.data?.question?.command_word === 'explain',
    `status=${created.status} cw=${created.json?.data?.question?.command_word}`,
  );

  // 人工校正为 describe
  const patched = await request('PATCH', api(`/admin/questions/${qid}/command-word`), {
    role: 'admin',
    body: { command_word: 'describe' },
  });
  check('P4-CW-08', '人工校正 command word → 200', patched.status === 200 && patched.json?.data?.command_word === 'describe', `status=${patched.status} cw=${patched.json?.data?.command_word}`);

  // 学生校正 → 403
  const studentPatch = await request('PATCH', api(`/admin/questions/${qid}/command-word`), {
    role: 'student',
    body: { command_word: 'describe' },
  });
  check('P4-CW-09', '学生校正 command word → 403', studentPatch.status === 403, `status=${studentPatch.status}`);

  // 未登记 key → 400
  const badKey = await request('PATCH', api(`/admin/questions/${qid}/command-word`), {
    role: 'admin',
    body: { command_word: 'outline' },
  });
  check('P4-CW-10', '未登记的 command word → 400', badKey.status === 400 && badKey.json?.error?.code === 'VALIDATION_FAIL', `status=${badKey.status} code=${badKey.json?.error?.code}`);

  // 本人统计
  const stats = await request('GET', api('/me/command-words/stats'), { role: 'student' });
  check(
    'P4-CW-11',
    '本人 command word 统计 → 200 且为数组',
    stats.status === 200 && Array.isArray(stats.json?.data?.stats),
    `status=${stats.status} entries=${stats.json?.data?.stats?.length}`,
  );

  // 错题按错因过滤（专项练习入口）
  const byTag = await request('GET', api('/errors?error_tag=misread_command_word'), { role: 'student' });
  check(
    'P4-CW-12',
    '错题按 error_tag 过滤 → 200',
    byTag.status === 200 && Array.isArray(byTag.json?.data?.errors) && byTag.json.data.errors.every((item) => (item.error_tags ?? []).includes('misread_command_word')),
    `status=${byTag.status} count=${byTag.json?.data?.errors?.length}`,
  );

  // 无效 error_tag → 400
  const badTag = await request('GET', api('/errors?error_tag=nope'), { role: 'student' });
  check('P4-CW-13', '无效 error_tag → 400', badTag.status === 400, `status=${badTag.status}`);
}

// ---------- P4-GR. 等级预估分数线录入（gradeBoundaries.ts） ----------
async function testP4GradeBoundaries() {
  const payload = (overrides = {}) => ({
    subject_code: '0580',
    qualification: 'IGCSE',
    exam_series: '2026-05',
    component: 'P1',
    max_marks: 100,
    source: 'manual',
    bands: [
      { grade: 'A', min_percent: 80 },
      { grade: 'B', min_percent: 65 },
    ],
    ...overrides,
  });

  // 开跑前先清理上次残留，确保 P4-GR-02 能看到空表
  await request('DELETE', api('/admin/grade-boundaries?subject_code=0580&exam_series=2026-05&component=P1'), { role: 'admin' });

  // 未登录查分数线 → 401
  const noAuth = await fetch(`${BASE}${api('/grade-boundaries?subject_code=0580')}`);
  check('P4-GR-01', '未登录查分数线 → 401', noAuth.status === 401, `status=${noAuth.status}`);

  // 无匹配分数线 → 200 且空数组（不补默认值）
  const empty = await request('GET', api('/grade-boundaries?subject_code=0580&exam_series=2026-05&component=P1'), { role: 'student' });
  check('P4-GR-02', '无匹配分数线 → 200 空数组', empty.status === 200 && Array.isArray(empty.json?.data?.boundaries) && empty.json.data.boundaries.length === 0, `status=${empty.status} count=${empty.json?.data?.boundaries?.length}`);

  // 学生录入 → 403
  const studentPut = await request('PUT', api('/admin/grade-boundaries'), { role: 'student', body: payload() });
  check('P4-GR-03', '学生录入分数线 → 403', studentPut.status === 403, `status=${studentPut.status}`);

  // admin 录入 → 200
  const put = await request('PUT', api('/admin/grade-boundaries'), { role: 'admin', body: payload() });
  check('P4-GR-04', 'admin 录入分数线 → 200', put.status === 200 && put.json?.data?.inserted === 2, `status=${put.status} inserted=${put.json?.data?.inserted}`);

  // 幂等替换：同样组合再录一次不累积
  await request('PUT', api('/admin/grade-boundaries'), { role: 'admin', body: payload() });
  const list = await request('GET', api('/grade-boundaries?subject_code=0580&exam_series=2026-05&component=P1'), { role: 'student' });
  const rows = list.json?.data?.boundaries ?? [];
  check('P4-GR-05', '重复录入幂等替换 → 仍为 2 条', list.status === 200 && rows.length === 2, `status=${list.status} count=${rows.length}`);

  // 未登记科目 → 404
  const badSubject = await request('PUT', api('/admin/grade-boundaries'), { role: 'admin', body: payload({ subject_code: '9999' }) });
  check('P4-GR-06', '未登记科目 → 404', badSubject.status === 404 && badSubject.json?.error?.code === 'NOT_FOUND', `status=${badSubject.status} code=${badSubject.json?.error?.code}`);

  // 非法 exam_series → 400
  const badSeries = await request('PUT', api('/admin/grade-boundaries'), { role: 'admin', body: payload({ exam_series: '2026年5月' }) });
  check('P4-GR-07', '非法 exam_series → 400', badSeries.status === 400 && badSeries.json?.error?.code === 'VALIDATION_FAIL', `status=${badSeries.status} code=${badSeries.json?.error?.code}`);

  // 档位缺两个阈值都填 → 400
  const emptyBand = await request('PUT', api('/admin/grade-boundaries'), { role: 'admin', body: payload({ bands: [{ grade: 'A' }] }) });
  check('P4-GR-08', '档位缺 min_marks 和 min_percent → 400', emptyBand.status === 400 && emptyBand.json?.error?.code === 'VALIDATION_FAIL', `status=${emptyBand.status} code=${emptyBand.json?.error?.code}`);

  // admin 删除 → 200
  const del = await request('DELETE', api('/admin/grade-boundaries?subject_code=0580&exam_series=2026-05&component=P1'), { role: 'admin' });
  check('P4-GR-09', 'admin 删除分数线组合 → 200', del.status === 200 && del.json?.data?.removed === 2, `status=${del.status} removed=${del.json?.data?.removed}`);

  // 学生删除 → 403
  const studentDel = await request('DELETE', api('/admin/grade-boundaries?subject_code=0580&exam_series=2026-05&component=P1'), { role: 'student' });
  check('P4-GR-10', '学生删除分数线 → 403', studentDel.status === 403, `status=${studentDel.status}`);

  // 删除缺参数 → 400
  const badDel = await request('DELETE', api('/admin/grade-boundaries?subject_code=0580'), { role: 'admin' });
  check('P4-GR-11', '删除缺 exam_series/component → 400', badDel.status === 400 && badDel.json?.error?.code === 'VALIDATION_FAIL', `status=${badDel.status} code=${badDel.json?.error?.code}`);
}

async function main() {
  await ensureAccounts();
  await testA();
  await testB();
  await testC();
  await testE();
  await testG();
  await testMisc();
  await testPrerequisites();
  await testP3();
  await testP3Rag();
  await testP3Review();
  await testP3Diagnose();
  await testP3Variant();
  await testP3BatchImport();
  await testP4Tts();
  await testP4CommandWords();
  await testP4GradeBoundaries();

  const failed = results.filter((item) => !item.pass);
  console.log(`\nAPI 自测（阶段 1 + 3 + 4）：共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);
  if (failed.length) {
    console.log('失败项：', failed.map((item) => item.id).join(', '));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('\n自测脚本异常：', error);
  process.exitCode = 1;
});
