<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { currentUser, refreshSession } from '../lib/session';
import { extractPdfText } from '../lib/pdfText';
import { recognizeImage } from '../lib/ocr';

interface SubjectDto {
  id: string;
  code: string;
  name_en: string;
  qualifications: string[];
  has_tier: boolean;
}

interface AdminQuestion {
  id: string;
  subject_id: string;
  qualification: string;
  tier: string | null;
  paper_type: string | null;
  question_type: string;
  stem_en: string;
  stem_zh: string;
  marks_max: number;
  grading_mode: string;
  status: string;
}

interface DraftItem {
  id: string;
  job_id: string;
  draft_type: string;
  status: string;
  payload: Record<string, unknown>;
}

interface VocabItem {
  id: string;
  term_en: string;
  term_zh: string | null;
  subject_code: string | null;
  status: string;
  translation_status: string;
}

interface ProviderItem {
  id: string;
  name: string;
  type: string;
  base_url: string;
  model_name: string;
  api_key_masked: string;
  priority: number;
  enabled: boolean;
  capability: string;
  status: string;
  fail_count: number;
  last_error: string | null;
}

interface BuildDraft {
  syllabus_version?: { version: string; exam_years: string[] } | null;
  units: Array<{ key: string; title_en: string; order_index: number; los: Array<{ code: string; title_en: string }> }>;
  papers: Array<{ paper_type: string; duration_min: number | null; marks: number | null; qtype: string | null }>;
  paper_combos: Array<{ qualification: string; papers: string[]; weights?: Record<string, number> | null }>;
}

interface BuildJob {
  id: string;
  subject_code: string;
  status: string;
  homepage_url: string | null;
  syllabus_url: string | null;
  syllabus_version: string | null;
  draft: BuildDraft | null;
  confirmed: BuildDraft | null;
}

type Tab = 'questions' | 'import' | 'vocab' | 'llm' | 'build' | 'papers' | 'ai' | 'index';
const tab = ref<Tab>('questions');
const error = ref('');

// ===== vocab tab 用的 computed（避免模板里写复杂表达式） =====
const pendingProposals = computed(() => proposals.value.filter((p) => p.status === 'pending'));
const approvedProposals = computed(() => proposals.value.filter((p) => p.status !== 'pending'));
/** status 筛选：空 = 全部 */
const proposalStatusFilter = ref<'' | 'pending' | 'approved' | 'merged' | 'rejected'>('');
const filteredProposals = computed(() =>
  proposalStatusFilter.value ? proposals.value.filter((p) => p.status === proposalStatusFilter.value) : proposals.value,
);
const statusCounts = computed(() => {
  const c = { total: proposals.value.length, pending: 0, approved: 0, merged: 0, rejected: 0 };
  for (const p of proposals.value) c[p.status as keyof typeof c] = (c[p.status as keyof typeof c] ?? 0) + 1;
  return c;
});
const message = ref('');

const subjects = ref<SubjectDto[]>([]);
const pendingQuestions = ref<AdminQuestion[]>([]);
const drafts = ref<DraftItem[]>([]);
const pendingVocab = ref<VocabItem[]>([]);
/** 全部词条（admin 视角，含未通过），用于多选删除 */
const allVocab = ref<VocabItem[]>([]);
const selectedVocabIds = ref<Set<string>>(new Set());
const allVocabSelected = computed(() => allVocab.value.length > 0 && allVocab.value.every((v) => selectedVocabIds.value.has(v.id)));
/** 学生划词申请加入词汇表 */
const proposals = ref<Array<{
  id: string;
  word: string;
  suggested_zh?: string | null;
  context?: string;
  subject_code?: string | null;
  proposer_name: string;
  pending_count: number;
  created_at: string;
  reviewed_at?: string | null;
  target_vocab_id?: string | null;
  status: string;
}>>([]);
/** 每个 proposal 的审批表单临时值 */
const proposalForms = ref<Record<string, { term_zh: string; definition_zh: string; subject_code: string }>>({});

/** 打开审批表单（展开并预填学生建议释义） */
function openProposalApprove(p: typeof proposals.value[number]): void {
  const key = 'pf-' + p.id;
  const el = document.getElementById(key);
  if (el) el.style.display = el.style.display === 'none' ? '' : ''; // 确保显示
  proposalForms.value[p.id] = {
    term_zh: p.suggested_zh ?? '',
    definition_zh: '',
    subject_code: p.subject_code ?? '',
  };
  // 滚到这个表单
  setTimeout(() => el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
}
const providers = ref<ProviderItem[]>([]);
const logs = ref<Array<Record<string, unknown>>>([]);

const importText = ref('');
const importTarget = ref<'question' | 'lo'>('question');
const importSubject = ref('');
const uploadJobId = ref('');
const ocrBusy = ref(false);
const ocrStatus = ref('');
const ocrConfidence = ref<number | null>(null);

const newQuestion = ref({
  subject_id: '',
  qualification: '',
  tier: '' as '' | 'CORE' | 'EXTENDED',
  paper_type: 'P1',
  question_type: 'single_choice',
  stem_en: '',
  stem_zh: '',
  options: '',
  correct_answer: '',
  marks_max: 1,
  grading_mode: 'mark_points' as 'mark_points' | 'rubric',
  rubric_key: '',
  mark_scheme: '',
});

const providerForm = ref({
  name: '',
  type: 'user_own' as 'user_own' | 'cf_worker_ai' | 'third_party_free',
  base_url: '',
  model_name: '',
  api_key: '',
  priority: 1,
  capability: 'strong' as 'strong' | 'weak',
});
/** 正在编辑的 provider id；null 表示新增模式 */
const editingProviderId = ref<string | null>(null);
/** 连通性测试结果缓存：provider.id → {ok, latency_ms, status, error} */
const providerTestResults = ref<Record<string, { ok: boolean; latency_ms: number; status?: number; error?: string }>>({});
/** 正在跑连通性测试的 provider ids */
const testingIds = ref<string[]>([]);

const isAdmin = computed(() => currentUser.value?.role === 'admin');

const buildCode = ref('9709');
const buildHomepage = ref('');
const buildSyllabus = ref('');
const buildJob = ref<BuildJob | null>(null);
const buildVersion = ref('');
const buildExamYears = ref('2026,2027,2028');
const buildCombos = ref<Array<{ qualification: string; papers: string }>>([]);
const buildText = ref('');
const buildBusy = ref('');

const paperSubject = ref('9709');
const paperUrl = ref('');
const paperYear = ref<number | ''>('');
const paperSeries = ref('');
const paperPaper = ref('');
const paperCompliant = ref(false);
const paperJobs = ref<
  Array<{ id: string; subject_code: string; source_url: string; file_name: string | null; size_bytes: number | null; created_at: string }>
>([]);

const aiDrafts = ref<
  Array<{ id: string; attempt_id: string; question_id: string; draft_marks: number; status: string; draft_feedback_en: string | null }>
>([]);
const aiFinal = ref<Record<string, number>>({});

// Excel 导入（浏览器 SheetJS 解析，逐题走 /questions 校验）
const EXCEL_HEADERS = [
  '题号',
  '科目代码',
  '资格',
  'tier',
  '试卷',
  '题型',
  '题干EN',
  '题干ZH',
  '选项EN',
  '选项ZH',
  '正确答案',
  '满分',
  '评分方式',
  'rubric_key',
  '得分点EN',
  '得分点ZH',
  '解析EN',
  '解析ZH',
  '考官提示EN',
  '考官提示ZH',
];
const excelRows = ref<Array<Record<string, unknown>>>([]);
const excelLog = ref<string[]>([]);
const excelBusy = ref(false);

async function guard<T>(action: () => Promise<T>): Promise<T | null> {
  error.value = '';
  message.value = '';
  try {
    return await action();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败';
    return null;
  }
}

function splitLines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

async function loadAll(): Promise<void> {
  await refreshSession();
  if (!currentUser.value) return;
  await guard(async () => {
    const data = await api<{ subjects: SubjectDto[] }>('/subjects');
    subjects.value = data.subjects ?? [];
    if (subjects.value.length > 0 && !importSubject.value) importSubject.value = subjects.value[0].code;
    if (subjects.value.length > 0 && !newQuestion.value.subject_id) newQuestion.value.subject_id = subjects.value[0].id;
  });
  await Promise.all([loadQuestions(), loadDrafts(), loadVocab(), loadProviders(), loadProposals()]);
}

async function loadQuestions(): Promise<void> {
  await guard(async () => {
    const data = await api<{ questions: AdminQuestion[] }>('/questions?status=pending&limit=100');
    pendingQuestions.value = data.questions ?? [];
  });
}

async function reviewQuestion(id: string, status: 'approved' | 'rejected'): Promise<void> {
  await guard(async () => {
    await api(`/admin/questions/${id}/status`, { method: 'PATCH', json: { status } });
    message.value = `题目 ${id} 已${status === 'approved' ? '通过' : '驳回'}`;
    await loadQuestions();
  });
}

async function createQuestion(): Promise<void> {
  await guard(async () => {
    const subject = subjects.value.find((item) => item.id === newQuestion.value.subject_id);
    if (!subject) throw new Error('请选择科目');
    const qualification = newQuestion.value.qualification || subject.qualifications[0];
    const options = splitLines(newQuestion.value.options);
    const markScheme = splitLines(newQuestion.value.mark_scheme).map((point) => ({ point_en: point, point_zh: point, marks: 1 }));
    const payload: Record<string, unknown> = {
      subject_id: subject.id,
      qualification,
      tier: subject.has_tier ? newQuestion.value.tier || 'EXTENDED' : null,
      paper_type: newQuestion.value.paper_type,
      question_type: newQuestion.value.question_type,
      stem_en: newQuestion.value.stem_en,
      stem_zh: newQuestion.value.stem_zh || newQuestion.value.stem_en,
      marks_max: Number(newQuestion.value.marks_max),
      grading_mode: newQuestion.value.grading_mode,
      source_type: 'original',
    };
    if (newQuestion.value.grading_mode === 'rubric') {
      payload.rubric_key = newQuestion.value.rubric_key;
    } else {
      payload.mark_scheme_en_json = markScheme;
      payload.mark_scheme_zh_json = markScheme;
    }
    if (options.length > 0) {
      payload.options_en_json = options;
      payload.options_zh_json = options;
      payload.correct_answer = newQuestion.value.correct_answer;
    }
    const data = await api<{ question: AdminQuestion }>('/questions', { method: 'POST', json: payload });
    message.value = `题目已创建（${data.question.id}），状态 pending，需审核后学生可见`;
    await loadQuestions();
  });
}

async function submitText(): Promise<void> {
  await guard(async () => {
    const data = await api<{ job_id: string; drafts: DraftItem[] }>('/import/text', {
      method: 'POST',
      json: {
        text: importText.value,
        target: importTarget.value,
        subject_code: importSubject.value,
        source_type: 'text',
        job_id: uploadJobId.value || undefined,
      },
    });
    message.value = `解析出 ${data.drafts.length} 条草稿（job ${data.job_id}）`;
    await loadDrafts();
  });
}

/** 图片 OCR：浏览器本地识别（tesseract.js CDN），结果只预填文本框，需人工校正 */
async function runOcr(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  ocrBusy.value = true;
  ocrStatus.value = '准备引擎…';
  ocrConfidence.value = null;
  await guard(async () => {
    try {
      const result = await recognizeImage(file, (status, progress) => {
        ocrStatus.value = `${status} ${Math.round(progress * 100)}%`;
      });
      ocrConfidence.value = Math.round(result.confidence);
      importText.value = importText.value ? `${importText.value}\n${result.text}` : result.text;
      message.value = `OCR 完成（置信度 ${Math.round(result.confidence)}%），已填入文本框，请人工校正后再解析。`;
    } finally {
      ocrBusy.value = false;
      ocrStatus.value = '';
    }
  });
  input.value = '';
}

async function uploadFile(event: Event): Promise<void> {  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await guard(async () => {
    const form = new FormData();
    form.append('file', file);
    const response = await fetch('/api/v1/import/file', { method: 'POST', body: form, credentials: 'include' });
    const payload = (await response.json()) as { ok: boolean; data?: { job_id: string }; error?: { message: string } };
    if (!payload.ok) throw new Error(payload.error?.message ?? '上传失败');
    uploadJobId.value = payload.data?.job_id ?? '';
    message.value = `PDF 已存 R2（job ${uploadJobId.value}）。注意：Worker 不做 PDF 解析，请在浏览器端提取文本后粘贴到上方文本框再解析。`;
  });
  input.value = '';
}

async function loadDrafts(): Promise<void> {
  await guard(async () => {
    const data = await api<{ drafts: DraftItem[] }>('/import/drafts?status=pending');
    drafts.value = data.drafts ?? [];
  });
}

async function reviewDraft(draft: DraftItem, action: 'approve' | 'reject'): Promise<void> {
  await guard(async () => {
    await api(`/admin/import-drafts/${draft.id}`, { method: 'PATCH', json: { action } });
    message.value = `草稿 ${draft.id} 已${action === 'approve' ? '通过入库' : '驳回'}`;
    await loadDrafts();
  });
}

async function loadVocab(): Promise<void> {
  await guard(async () => {
    const [pending, all] = await Promise.all([
      api<{ vocab: VocabItem[] }>('/vocab?status=pending'),
      api<{ vocab: VocabItem[] }>('/vocab?limit=300'),
    ]);
    pendingVocab.value = pending.vocab ?? [];
    allVocab.value = all.vocab ?? [];
  });
}

function toggleSelectVocab(id: string): void {
  const next = new Set(selectedVocabIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedVocabIds.value = next;
}

function toggleSelectAllVocab(): void {
  selectedVocabIds.value = allVocabSelected.value ? new Set() : new Set(allVocab.value.map((v) => v.id));
}

async function deleteSelectedVocab(): Promise<void> {
  const ids = [...selectedVocabIds.value];
  if (ids.length === 0) return;
  const label = ids.length === 1 ? allVocab.value.find((v) => v.id === ids[0])?.term_en ?? '该词条' : `选中的 ${ids.length} 个词条`;
  if (!confirm(`确定删除「${label}」？删除后复习记录、例句来源与申请关联会一并清理，且不可恢复。`)) return;
  await guard(async () => {
    for (const id of ids) {
      await api(`/admin/vocab/${id}`, { method: 'DELETE' });
    }
    selectedVocabIds.value = new Set();
    const [pending, all] = await Promise.all([
      api<{ vocab: VocabItem[] }>('/vocab?status=pending'),
      api<{ vocab: VocabItem[] }>('/vocab?limit=300'),
    ]);
    pendingVocab.value = pending.vocab ?? [];
    allVocab.value = all.vocab ?? [];
    message.value = `已删除 ${ids.length} 个词条`;
  });
}

async function reviewVocab(id: string, status: 'approved' | 'rejected'): Promise<void> {
  await guard(async () => {
    await api(`/admin/vocab/${id}/status`, { method: 'PATCH', json: { status, translation_status: 'human' } });
    message.value = `词条 ${id} 已${status === 'approved' ? '通过' : '驳回'}`;
    await loadVocab();
  });
}

async function extractVocab(): Promise<void> {
  await guard(async () => {
    const data = await api<{ created: number; skipped_existing: number }>('/admin/vocab/extract', {
      method: 'POST',
      json: { code: importSubject.value, scope: 'all' },
    });
    message.value = `抽取完成：新增 ${data.created}，已存在 ${data.skipped_existing}`;
    await loadVocab();
  });
}

async function loadProposals(): Promise<void> {
  await guard(async () => {
    const data = await api<{ proposals: typeof proposals.value }>('/admin/vocab/proposals');
    proposals.value = data.proposals ?? [];
  });
}

async function reviewProposal(
  id: string,
  action: 'approve' | 'reject',
  form: { term_zh?: string; definition_zh?: string; subject_code?: string } = {}
): Promise<void> {
  await guard(async () => {
    await api(`/admin/vocab/proposals/${id}/review`, {
      method: 'POST',
      json: { action, ...form },
    });
    message.value = `申请已${action === 'approve' ? '通过，已自动建词条' : '驳回'}`;
    await loadProposals();
    await loadVocab();
  });
}

async function loadProviders(): Promise<void> {
  await guard(async () => {
    const data = await api<{ providers: ProviderItem[] }>('/admin/llm/providers');
    providers.value = data.providers ?? [];
  });
}

async function addProvider(): Promise<void> {
  await guard(async () => {
    await api('/admin/llm/providers', {
      method: 'POST',
      json: {
        name: providerForm.value.name,
        type: providerForm.value.type,
        base_url: providerForm.value.base_url,
        model_name: providerForm.value.model_name,
        api_key: providerForm.value.api_key,
        priority: Number(providerForm.value.priority),
        enabled: true,
        allowed_use_json: ['tutor', 'score'],
        capability: providerForm.value.capability,
      },
    });
    message.value = 'provider 已添加（Key 加密存储，仅回显掩码）';
    providerForm.value.api_key = '';
    await loadProviders();
  });
}

async function toggleProvider(provider: ProviderItem): Promise<void> {
  await guard(async () => {
    await api(`/admin/llm/providers/${provider.id}`, { method: 'PATCH', json: { enabled: !provider.enabled } });
    await loadProviders();
  });
}

async function testProvider(provider: ProviderItem): Promise<void> {
  await guard(async () => {
    if (testingIds.value.includes(provider.id)) return;
    testingIds.value.push(provider.id);
    try {
      const data = await api<{ ok: boolean; latency_ms: number; status?: number; error?: string }>(
        `/admin/llm/providers/${provider.id}/test`,
        { method: 'POST' }
      );
      providerTestResults.value[provider.id] = data;
      message.value = data.ok
        ? `✅ 连通性 OK · ${data.latency_ms}ms`
        : `❌ 连通性失败 · ${data.error ?? `HTTP ${data.status}`}`;
    } finally {
      testingIds.value = testingIds.value.filter((id) => id !== provider.id);
      await loadProviders();
    }
  });
}

async function removeProvider(provider: ProviderItem): Promise<void> {
  await guard(async () => {
    await api(`/admin/llm/providers/${provider.id}`, { method: 'DELETE' });
    // 删的是正在编辑的那条 → 退出编辑态
    if (editingProviderId.value === provider.id) cancelProviderEdit();
    await loadProviders();
  });
}

/** 进入编辑模式：把 provider 数据填入表单 */
function editProvider(provider: ProviderItem): void {
  editingProviderId.value = provider.id;
  providerForm.value = {
    name: provider.name,
    type: provider.type as typeof providerForm.value.type,
    base_url: provider.base_url,
    model_name: provider.model_name,
    api_key: '', // 出于安全，编辑态不回填旧 key；如果不填则后端保留原值
    priority: provider.priority,
    capability: provider.capability as typeof providerForm.value.capability,
  };
  window.scrollTo({ top: document.querySelector('.card h2')?.scrollTop ?? 0, behavior: 'smooth' });
}

/** 取消编辑 */
function cancelProviderEdit(): void {
  editingProviderId.value = null;
  providerForm.value = {
    name: '',
    type: 'user_own',
    base_url: '',
    model_name: '',
    api_key: '',
    priority: 1,
    capability: 'strong',
  };
}

/** 保存（新增 或 修改） */
async function saveProvider(): Promise<void> {
  await guard(async () => {
    const payload = {
      name: providerForm.value.name,
      type: providerForm.value.type,
      base_url: providerForm.value.base_url,
      model_name: providerForm.value.model_name,
      api_key: providerForm.value.api_key || undefined, // 编辑时不填则 undefined，后端跳过
      priority: Number(providerForm.value.priority),
      enabled: true,
      allowed_use_json: ['tutor', 'score'],
      capability: providerForm.value.capability,
    };
    if (editingProviderId.value) {
      await api(`/admin/llm/providers/${editingProviderId.value}`, {
        method: 'PATCH',
        json: payload,
      });
      message.value = 'provider 已更新';
    } else {
      await api('/admin/llm/providers', { method: 'POST', json: payload });
      message.value = 'provider 已添加';
    }
    cancelProviderEdit();
    await loadProviders();
  });
}

async function loadLogs(): Promise<void> {
  await guard(async () => {
    const data = await api<{ logs: Array<Record<string, unknown>> }>('/admin/llm/logs');
    logs.value = data.logs ?? [];
  });
}

async function buildIndex(): Promise<void> {
  await guard(async () => {
    const data = await api<Record<string, unknown>>('/admin/subjects/index', { method: 'POST' });
    message.value = `索引构建完成：${JSON.stringify(data)}`;
  });
}

function syncBuildForm(job: BuildJob): void {
  buildJob.value = job;
  const draft = job.confirmed ?? job.draft;
  buildVersion.value = draft?.syllabus_version?.version ?? job.syllabus_version ?? '';
  buildExamYears.value = (draft?.syllabus_version?.exam_years ?? []).join(',');
  buildCombos.value = (draft?.paper_combos ?? []).map((combo) => ({
    qualification: combo.qualification,
    papers: combo.papers.join(','),
  }));
}

/** M13 第一步：代码命中索引 → 抓主页 → 取 syllabus PDF → 存 R2 */
async function startBuild(): Promise<void> {
  await guard(async () => {
    buildBusy.value = '正在抓取主页与 syllabus PDF…';
    const data = await api<{ build: { job_id: string } }>(`/admin/subjects/${buildCode.value.trim()}/build`, {
      method: 'POST',
      json: {
        homepage_url: buildHomepage.value.trim() || undefined,
        syllabus_url: buildSyllabus.value.trim() || undefined,
        version: buildVersion.value.trim() || undefined,
      },
    });
    const detail = await api<{ job: BuildJob }>(`/admin/subjects/build/${data.build.job_id}`);
    syncBuildForm(detail.job);
    message.value = `建档任务 ${data.build.job_id} 已创建，PDF 已存 R2。`;
  });
  buildBusy.value = '';
}

/** M13 第二步：浏览器 pdf.js 解析 PDF 文本 → 回传生成草稿 */
async function parseBuildPdf(): Promise<void> {
  if (!buildJob.value) return;
  await guard(async () => {
    buildBusy.value = '浏览器正在解析 PDF…';
    const response = await fetch(`/api/v1/admin/subjects/build/${buildJob.value?.id}/file`, { credentials: 'include' });
    if (!response.ok) throw new Error(`取回 PDF 失败（HTTP ${response.status}）`);
    const text = await extractPdfText(await response.arrayBuffer());
    buildText.value = text;
    await submitBuildText();
  });
  buildBusy.value = '';
}

/** 手工粘贴文本也能生成草稿（pdf.js 不可用时的退路） */
async function submitBuildText(): Promise<void> {
  if (!buildJob.value) return;
  await guard(async () => {
    buildBusy.value = '服务端提取结构化字段…';
    const data = await api<{ draft: BuildDraft; counts: Record<string, number> }>(
      `/admin/subjects/build/${buildJob.value?.id}/draft`,
      { method: 'POST', json: { text: buildText.value } },
    );
    const detail = await api<{ job: BuildJob }>(`/admin/subjects/build/${buildJob.value?.id}`);
    syncBuildForm(detail.job);
    message.value = `解析完成：单元 ${data.counts.units}，知识点 ${data.counts.los}，试卷 ${data.counts.papers}，卷组 ${data.counts.paper_combos}。请人工确认卷组后发布。`;
  });
  buildBusy.value = '';
}

function addBuildCombo(): void {
  buildCombos.value.push({ qualification: 'AS', papers: 'P1,P2' });
}

function removeBuildCombo(index: number): void {
  buildCombos.value.splice(index, 1);
}

/** M13 第三步：人工确认版本与卷组 */
async function saveBuildDraft(): Promise<void> {
  const job = buildJob.value;
  if (!job) return;
  await guard(async () => {
    const paperCombos = buildCombos.value
      .map((combo) => ({
        qualification: combo.qualification,
        papers: combo.papers
          .split(',')
          .map((paper) => paper.trim().toUpperCase())
          .filter(Boolean),
      }))
      .filter((combo) => combo.papers.length > 0);
    const data = await api<{ draft: BuildDraft }>(`/admin/subjects/build/${job.id}`, {
      method: 'PATCH',
      json: {
        syllabus_version: buildVersion.value.trim()
          ? {
              version: buildVersion.value.trim(),
              exam_years: buildExamYears.value
                .split(',')
                .map((year) => year.trim())
                .filter(Boolean),
            }
          : undefined,
        paper_combos: paperCombos,
      },
    });
    buildJob.value = { ...job, confirmed: data.draft, status: 'previewed' };
    message.value = '草稿已保存（pending 状态），确认无误后可发布。';
  });
}

/** M13 第四步：发布（写 units / LOs / 试卷表 / 卷组，新 LO 仍是 pending） */
async function publishBuild(): Promise<void> {
  if (!buildJob.value) return;
  await guard(async () => {
    const data = await api<Record<string, unknown>>(`/admin/subjects/build/${buildJob.value?.id}/publish`, {
      method: 'POST',
    });
    message.value = `已发布：${JSON.stringify(data)}`;
    const detail = await api<{ job: BuildJob }>(`/admin/subjects/build/${buildJob.value?.id}`);
    syncBuildForm(detail.job);
  });
}

async function loadPapers(): Promise<void> {
  await guard(async () => {
    const data = await api<{ papers: typeof paperJobs.value }>('/admin/papers');
    paperJobs.value = data.papers ?? [];
  });
}

/** M14：单条 URL + 合规勾选，逐份抓取并留痕 */
async function fetchPaper(): Promise<void> {
  await guard(async () => {
    const data = await api<{ paper: { id: string } }>('/papers/fetch', {
      method: 'POST',
      json: {
        subject_code: paperSubject.value.trim(),
        source_url: paperUrl.value.trim(),
        exam_year: paperYear.value === '' ? undefined : Number(paperYear.value),
        series: paperSeries.value.trim() || undefined,
        paper: paperPaper.value.trim() || undefined,
        compliance_confirm: paperCompliant.value,
      },
    });
    message.value = `已抓取 ${data.paper.id}，原文仅管理员可取，已写入 paper_fetch_jobs 留痕。`;
    paperUrl.value = '';
    paperCompliant.value = false;
    await loadPapers();
  });
}

async function deletePaper(id: string): Promise<void> {
  await guard(async () => {
    const data = await api<{ drafts_deleted: number }>(`/papers/${id}`, { method: 'DELETE' });
    message.value = `已删除快照与派生草稿（草稿 ${data.drafts_deleted} 条）。`;
    await loadPapers();
  });
}

async function loadAiDrafts(): Promise<void> {
  await guard(async () => {
    const data = await api<{ drafts: typeof aiDrafts.value }>('/admin/ai-score-drafts?status=pending');
    aiDrafts.value = data.drafts ?? [];
    aiFinal.value = Object.fromEntries(aiDrafts.value.map((draft) => [draft.id, draft.draft_marks]));
  });
}

/** AI 只给建议分，人工确认后才写 marks_gained */
async function reviewAiDraft(id: string, action: 'accept' | 'reject'): Promise<void> {
  await guard(async () => {
    const data = await api<{ status: string; marks_gained?: number }>(`/admin/ai-score-drafts/${id}`, {
      method: 'PATCH',
      json: { action, final_marks: action === 'accept' ? Number(aiFinal.value[id]) : undefined },
    });
    message.value =
      data.status === 'accepted' ? `已确认，写入 ${data.marks_gained} 分` : '已驳回该 AI 建议分';
    await loadAiDrafts();
  });
}

function splitExcelList(value: unknown): string[] {
  return String(value ?? '')
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseExcelScheme(value: unknown): Array<{ point_en: string; point_zh: string; marks?: number }> {
  return splitExcelList(value)
    .map((entry) => {
      const [text, marksText] = entry.split('::');
      const marks = Number(marksText);
      return { text: text.trim(), marks: Number.isFinite(marks) && marks > 0 ? marks : undefined };
    })
    .filter((entry) => entry.text)
    .map((entry) => ({ point_en: entry.text, point_zh: entry.text, ...(entry.marks ? { marks: entry.marks } : {}) }));
}

/** 下载固定列模板（SheetJS 按需加载，避免主包变大） */
async function downloadExcelTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const sheet = XLSX.utils.aoa_to_sheet([EXCEL_HEADERS]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'questions');
  XLSX.writeFile(book, 'camstudy-questions-template.xlsx');
}

async function readExcel(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    excelRows.value = rows;
    excelLog.value = [`读取 ${rows.length} 行；表头：${Object.keys(rows[0] ?? {}).join(' / ')}`];
    if (rows.length === 0) excelLog.value.push('文件里没有数据行');
  } catch (e) {
    excelLog.value = [`Excel 解析失败：${e instanceof Error ? e.message : '未知错误'}`];
  }
}

/** 逐题建题：每行都走现有 /questions 校验，失败只见错误日志，不中断其它行 */
async function importExcel(): Promise<void> {
  if (excelRows.value.length === 0) return;
  excelBusy.value = true;
  const log: string[] = [];
  try {
    for (const [index, row] of excelRows.value.entries()) {
      const line = index + 2;
      const code = String(row['科目代码'] ?? '').trim();
      const subject = subjects.value.find((item) => item.code === code);
      if (!subject) {
        log.push(`第 ${line} 行：科目 ${code || '(空)'} 不存在`);
        continue;
      }
      const gradingMode = String(row['评分方式'] ?? 'mark_points').trim() || 'mark_points';
      const scheme = parseExcelScheme(row['得分点EN']);
      const zhScheme = parseExcelScheme(row['得分点ZH']);
      const payload: Record<string, unknown> = {
        subject_id: subject.id,
        qualification: String(row['资格'] ?? subject.qualifications[0] ?? 'IGCSE').trim(),
        tier: String(row['tier'] ?? '').trim() || null,
        paper_type: String(row['试卷'] ?? '').trim(),
        question_type: String(row['题型'] ?? '').trim(),
        source_type: 'excel',
        source_ref: String(row['题号'] ?? '').trim() || null,
        stem_en: String(row['题干EN'] ?? '').trim(),
        stem_zh: String(row['题干ZH'] ?? '').trim(),
        options_en_json: splitExcelList(row['选项EN']).length ? splitExcelList(row['选项EN']) : null,
        options_zh_json: splitExcelList(row['选项ZH']).length ? splitExcelList(row['选项ZH']) : null,
        correct_answer: String(row['正确答案'] ?? '').trim() || null,
        marks_max: Number(row['满分']),
        grading_mode: gradingMode,
        rubric_key: String(row['rubric_key'] ?? '').trim() || null,
        mark_scheme_en_json: scheme.length ? scheme : null,
        mark_scheme_zh_json: zhScheme.length ? zhScheme : null,
        explanation_en: String(row['解析EN'] ?? '').trim() || null,
        explanation_zh: String(row['解析ZH'] ?? '').trim() || null,
        examiner_note_en: String(row['考官提示EN'] ?? '').trim() || null,
        examiner_note_zh: String(row['考官提示ZH'] ?? '').trim() || null,
      };
      try {
        const created = await api<{ question: { id: string } }>('/questions', { method: 'POST', json: payload });
        log.push(`第 ${line} 行：成功 ${created.question.id}`);
      } catch (e) {
        log.push(`第 ${line} 行：失败 ${e instanceof Error ? e.message : '未知错误'}`);
      }
    }
  } finally {
    excelBusy.value = false;
    excelLog.value = log;
  }
}

onMounted(() => {
  void loadAll();
});
</script>

<template>
  <section class="page">
    <h1>管理后台</h1>
    <p v-if="!currentUser" class="muted small">未登录。请在右上角登录管理员账号。</p>
    <p v-else-if="!isAdmin" class="badge bad">当前角色 {{ currentUser.role }} 无管理权限（仅 admin 可操作）。</p>

    <div class="tabs">
      <button class="tab" :class="{ active: tab === 'questions' }" type="button" @click="tab = 'questions'">题库审核</button>
      <button class="tab" :class="{ active: tab === 'import' }" type="button" @click="tab = 'import'">导入</button>
      <button class="tab" :class="{ active: tab === 'build' }" type="button" @click="tab = 'build'">科目建档</button>
      <button class="tab" :class="{ active: tab === 'papers' }" type="button" @click="tab = 'papers'; loadPapers()">真题抓取</button>
      <button class="tab" :class="{ active: tab === 'ai' }" type="button" @click="tab = 'ai'; loadAiDrafts()">AI 建议分</button>
      <button class="tab" :class="{ active: tab === 'vocab' }" type="button" @click="tab = 'vocab'; loadProposals(); loadVocab()">词汇校对</button>
      <button class="tab" :class="{ active: tab === 'llm' }" type="button" @click="tab = 'llm'">LLM 配置</button>
      <button class="tab" :class="{ active: tab === 'index' }" type="button" @click="tab = 'index'">代码索引</button>
    </div>

    <p v-if="error" class="badge bad">{{ error }}</p>
    <p v-if="message" class="small muted">{{ message }}</p>

    <template v-if="tab === 'questions'">
      <div class="card">
        <h2>待审核题目（{{ pendingQuestions.length }}）</h2>
        <p v-if="pendingQuestions.length === 0" class="muted small">没有待审核题目。</p>
        <div v-for="question in pendingQuestions" :key="question.id" class="draft-item">
          <div class="small muted">{{ question.id }} · {{ question.question_type }} · {{ question.marks_max }} 分 · {{ question.paper_type }}</div>
          <p class="small">{{ question.stem_en }}</p>
          <p class="small muted">{{ question.stem_zh }}</p>
          <div class="btn-row">
            <button class="btn primary" type="button" @click="reviewQuestion(question.id, 'approved')">通过</button>
            <button class="btn ghost" type="button" @click="reviewQuestion(question.id, 'rejected')">驳回</button>
          </div>
        </div>
      </div>

      <div class="card">
        <h2>新建题目（入库为 pending）</h2>
        <div class="form-grid">
          <label>
            科目
            <select v-model="newQuestion.subject_id" class="input">
              <option v-for="subject in subjects" :key="subject.id" :value="subject.id">{{ subject.code }}</option>
            </select>
          </label>
          <label>
            资格
            <select v-model="newQuestion.qualification" class="input">
              <option value="">默认</option>
              <option v-for="item in subjects.find((s) => s.id === newQuestion.subject_id)?.qualifications ?? []" :key="item" :value="item">{{ item }}</option>
            </select>
          </label>
          <label>
            Tier
            <select v-model="newQuestion.tier" class="input" :disabled="!subjects.find((s) => s.id === newQuestion.subject_id)?.has_tier">
              <option value="">无 / 默认</option>
              <option value="CORE">Core</option>
              <option value="EXTENDED">Extended</option>
            </select>
          </label>
          <label>
            题型
            <select v-model="newQuestion.question_type" class="input">
              <option value="single_choice">single_choice</option>
              <option value="multiple_choice">multiple_choice</option>
              <option value="true_false">true_false</option>
              <option value="structured">structured</option>
              <option value="essay">essay</option>
            </select>
          </label>
          <label>
            试卷
            <input v-model="newQuestion.paper_type" class="input" />
          </label>
          <label>
            满分
            <input v-model.number="newQuestion.marks_max" class="input" type="number" min="1" />
          </label>
          <label>
            判分方式
            <select v-model="newQuestion.grading_mode" class="input">
              <option value="mark_points">mark_points</option>
              <option value="rubric">rubric</option>
            </select>
          </label>
          <label>
            正确答案（选择题）
            <input v-model="newQuestion.correct_answer" class="input" placeholder="如 B" />
          </label>
        </div>
        <label class="block">
          题干（英文）
          <textarea v-model="newQuestion.stem_en" class="input textarea" />
        </label>
        <label class="block">
          题干（中文）
          <textarea v-model="newQuestion.stem_zh" class="input textarea" />
        </label>
        <label class="block">
          选项（每行一个，选择题）
          <textarea v-model="newQuestion.options" class="input textarea" placeholder="A. ...&#10;B. ..." />
        </label>
        <label v-if="newQuestion.grading_mode === 'rubric'" class="block">
          rubric_key
          <input v-model="newQuestion.rubric_key" class="input" placeholder="如 0511_speaking" />
        </label>
        <label v-else class="block">
          得分点（每行一条；缺得分点会被 422 拒绝）
          <textarea v-model="newQuestion.mark_scheme" class="input textarea" />
        </label>
        <div class="btn-row">
          <button class="btn primary" type="button" @click="createQuestion">创建题目</button>
        </div>
      </div>
    </template>

    <template v-if="tab === 'import'">
      <div class="card">
        <h2>粘贴文本 / 上传 PDF</h2>
        <div class="form-grid">
          <label>
            科目
            <select v-model="importSubject" class="input">
              <option v-for="subject in subjects" :key="subject.code" :value="subject.code">{{ subject.code }}</option>
            </select>
          </label>
          <label>
            目标
            <select v-model="importTarget" class="input">
              <option value="question">question</option>
              <option value="lo">lo</option>
            </select>
          </label>
          <label>
            PDF（≤5MB，浏览器解析后粘贴）
            <input class="input" type="file" accept="application/pdf" @change="uploadFile" />
          </label>
          <label>
            图片 OCR（浏览器本地识别英文，需联网加载引擎）
            <input class="input" type="file" accept="image/*" :disabled="ocrBusy" @change="runOcr" />
          </label>
        </div>
        <p v-if="ocrBusy" class="small muted">识别中：{{ ocrStatus }}</p>
        <p v-else-if="ocrConfidence !== null" class="small muted">上次 OCR 置信度：{{ ocrConfidence }}%</p>
        <p v-if="uploadJobId" class="small muted">已上传 job：{{ uploadJobId }}</p>
        <label class="block">
          文本内容
          <textarea v-model="importText" class="input textarea big" placeholder="题干 / 选项 / Answer / Mark scheme / (2 marks)" />
        </label>
        <div class="btn-row">
          <button class="btn primary" type="button" :disabled="!importText.trim()" @click="submitText">解析为草稿</button>
          <button class="btn ghost" type="button" @click="loadDrafts">刷新草稿</button>
        </div>
      </div>

      <div class="card">
        <h2>Excel 批量导入（固定列模板）</h2>
        <p class="small muted">
          浏览器 SheetJS 解析后逐题调用 /questions 校验；多选题选项用 <code>|</code> 分隔，得分点用
          <code>|</code> 分隔、条内用 <code>::分数</code>。任一行失败只记日志，不影响其它行。
        </p>
        <p class="small muted">列：{{ EXCEL_HEADERS.join(' / ') }}</p>
        <div class="btn-row">
          <button class="btn ghost" type="button" @click="downloadExcelTemplate">下载模板</button>
          <input class="input" type="file" accept=".xlsx,.xls,.csv" @change="readExcel" />
          <button class="btn primary" type="button" :disabled="excelBusy || excelRows.length === 0" @click="importExcel">
            {{ excelBusy ? '导入中…' : `导入 ${excelRows.length} 行` }}
          </button>
        </div>
        <pre v-if="excelLog.length" class="payload">{{ excelLog.join('\n') }}</pre>
      </div>

      <div class="card">
        <h2>待审核草稿（{{ drafts.length }}）</h2>
        <p v-if="drafts.length === 0" class="muted small">暂无待审核草稿。</p>
        <div v-for="draft in drafts" :key="draft.id" class="draft-item">
          <div class="small muted">{{ draft.id }} · {{ draft.draft_type }} · job {{ draft.job_id }}</div>
          <pre class="payload">{{ JSON.stringify(draft.payload, null, 2) }}</pre>
          <div class="btn-row">
            <button class="btn primary" type="button" @click="reviewDraft(draft, 'approve')">通过入库</button>
            <button class="btn ghost" type="button" @click="reviewDraft(draft, 'reject')">驳回</button>
          </div>
        </div>
      </div>
    </template>

    <template v-if="tab === 'build'">
      <div class="card">
        <h2>M13 科目建档</h2>
        <p class="small muted">
          输入代码 → 索引命中 → 抓主页 → 取 syllabus PDF（只存 R2，不搬运正文）→ 浏览器 pdf.js 解析 → 生成草稿 →
          人工确认卷组 → 发布。新知识点默认 pending，审核后才对学生可见。
        </p>
        <div class="form-grid">
          <label>科目代码<input v-model="buildCode" class="input" placeholder="9709" /></label>
          <label>主页 URL（可空）<input v-model="buildHomepage" class="input" placeholder="索引无 canonical_url 时填写" /></label>
          <label>Syllabus PDF URL（可空）<input v-model="buildSyllabus" class="input" placeholder="主页找不到 PDF 时直接给地址" /></label>
          <label>版本号（可空）<input v-model="buildVersion" class="input" placeholder="2026-2028" /></label>
        </div>
        <div class="btn-row">
          <button class="btn primary" type="button" :disabled="!!buildBusy" @click="startBuild">开始建档</button>
          <span v-if="buildBusy" class="small muted">{{ buildBusy }}</span>
        </div>
      </div>

      <div v-if="buildJob" class="card">
        <h2>任务 {{ buildJob.id }} · {{ buildJob.subject_code }} · 状态 {{ buildJob.status }}</h2>
        <p class="small muted">{{ buildJob.syllabus_url }}</p>
        <div class="btn-row">
          <button class="btn" type="button" :disabled="!!buildBusy" @click="parseBuildPdf">浏览器解析 PDF 并生成草稿</button>
          <a v-if="buildJob.syllabus_url" class="btn ghost" :href="buildJob.syllabus_url" target="_blank" rel="noreferrer">查看 PDF 来源</a>
        </div>
        <label class="block">
          解析文本（可手工修正后重新生成）
          <textarea v-model="buildText" class="input textarea big" placeholder="pdf.js 抽取的文本" />
        </label>
        <div class="btn-row">
          <button class="btn" type="button" :disabled="!buildText.trim() || !!buildBusy" @click="submitBuildText">
            用当前文本生成草稿
          </button>
        </div>

        <template v-if="buildJob.confirmed || buildJob.draft">
          <div class="form-grid">
            <label>版本号<input v-model="buildVersion" class="input" /></label>
            <label>考试年份（逗号分隔）<input v-model="buildExamYears" class="input" /></label>
          </div>
          <h3>人工确认卷组</h3>
          <p class="small muted">A2 不是独立资格，不能出现在卷组里；卷组引用的试卷必须先在试卷表存在。</p>
          <div v-for="(combo, index) in buildCombos" :key="index" class="draft-item">
            <div class="form-grid">
              <label>
                资格
                <select v-model="combo.qualification" class="input">
                  <option value="IGCSE">IGCSE</option>
                  <option value="AS">AS</option>
                  <option value="A_LEVEL">A_LEVEL</option>
                  <option value="O_LEVEL">O_LEVEL</option>
                </select>
              </label>
              <label>试卷（逗号分隔）<input v-model="combo.papers" class="input" placeholder="P1,P2" /></label>
            </div>
            <div class="btn-row">
              <button class="btn ghost" type="button" @click="removeBuildCombo(index)">删除该卷组</button>
            </div>
          </div>
          <div class="btn-row">
            <button class="btn ghost" type="button" @click="addBuildCombo">新增卷组</button>
            <button class="btn primary" type="button" :disabled="!!buildBusy" @click="saveBuildDraft">保存人工确认</button>
            <button
              class="btn primary"
              type="button"
              :disabled="!!buildBusy || buildJob.status === 'published'"
              @click="publishBuild"
            >
              发布
            </button>
          </div>
          <pre class="payload">{{ JSON.stringify({ papers: (buildJob.confirmed ?? buildJob.draft)?.papers, combos: buildCombos }, null, 2) }}</pre>
        </template>
      </div>
    </template>

    <template v-if="tab === 'papers'">
      <div class="card">
        <h2>M14 真题手动抓取</h2>
        <p class="small muted">
          版权红线：禁止自动批量抓取。这里只支持管理员逐份手动触发；必须勾选合规声明；每次抓取写入
          paper_fetch_jobs（操作人 / 时间 / URL / R2 key / hash / 声明），原文仅管理员可取，可一键删除。
        </p>
        <div class="form-grid">
          <label>科目代码<input v-model="paperSubject" class="input" placeholder="9709" /></label>
          <label>考试年份<input v-model.number="paperYear" class="input" type="number" min="1990" max="2100" /></label>
          <label>考季<input v-model="paperSeries" class="input" placeholder="June / November" /></label>
          <label>卷号<input v-model="paperPaper" class="input" placeholder="P1" /></label>
        </div>
        <label class="block">
          单条 PDF URL
          <input v-model="paperUrl" class="input" placeholder="https://.../9709_s25_qp_1.pdf" />
        </label>
        <label class="block small">
          <input v-model="paperCompliant" type="checkbox" />
          我确认仅抓取单份、用于个人教学研究，并遵守来源网站的版权与使用条款（必须勾选）
        </label>
        <div class="btn-row">
          <button
            class="btn primary"
            type="button"
            :disabled="!paperCompliant || !paperUrl.trim() || !paperSubject.trim()"
            @click="fetchPaper"
          >
            抓取这一份
          </button>
          <button class="btn ghost" type="button" @click="loadPapers">刷新留痕</button>
        </div>
      </div>

      <div class="card">
        <h2>抓取留痕（{{ paperJobs.length }}）</h2>
        <p v-if="paperJobs.length === 0" class="muted small">暂无抓取记录。</p>
        <div v-for="job in paperJobs" :key="job.id" class="draft-item">
          <div class="small muted">
            {{ job.id }} · {{ job.subject_code }} · {{ job.created_at }} · {{ job.size_bytes ?? 0 }} bytes
          </div>
          <p class="small">{{ job.file_name ?? job.source_url }}</p>
          <div class="btn-row">
            <a class="btn ghost" :href="`/api/v1/papers/${job.id}/file`" target="_blank" rel="noreferrer">管理员查看</a>
            <button class="btn ghost" type="button" @click="deletePaper(job.id)">删除快照</button>
          </div>
        </div>
      </div>
    </template>

    <template v-if="tab === 'ai'">
      <div class="card">
        <h2>AI 建议分 · 人工确认</h2>
        <p class="small muted">
          AI 只产出待审核草稿（ai_score_drafts）；只有人工点「确认写入」才会写 attempt_answers.marks_gained。
          弱模型不参与主观评分（AI_SCORE_UNAVAILABLE）。
        </p>
        <div class="btn-row">
          <button class="btn ghost" type="button" @click="loadAiDrafts">刷新待确认</button>
        </div>
        <p v-if="aiDrafts.length === 0" class="muted small">暂无待确认的 AI 建议分。</p>
        <div v-for="draft in aiDrafts" :key="draft.id" class="draft-item">
          <div class="small muted">{{ draft.id }} · {{ draft.question_id }} · {{ draft.attempt_id }}</div>
          <p class="small">{{ draft.draft_feedback_en ?? '（无反馈文本）' }}</p>
          <div class="btn-row">
            <label class="small">
              确认分数
              <input v-model.number="aiFinal[draft.id]" class="input inline" type="number" min="0" />
            </label>
            <button class="btn primary" type="button" @click="reviewAiDraft(draft.id, 'accept')">确认写入</button>
            <button class="btn ghost" type="button" @click="reviewAiDraft(draft.id, 'reject')">驳回</button>
          </div>
        </div>
      </div>
    </template>

    <template v-if="tab === 'vocab'">
      <!-- 学生划词申请 -->
      <div class="card">
        <h2>📋 学生词汇申请
          <span class="muted small">
            共 {{ statusCounts.total }} 条
            <span v-if="statusCounts.pending"> · {{ statusCounts.pending }} 待审核</span>
            <span v-if="statusCounts.approved"> · {{ statusCounts.approved }} 已自动通过</span>
            <span v-if="statusCounts.merged"> · {{ statusCounts.merged }} 已关联</span>
            <span v-if="statusCounts.rejected"> · {{ statusCounts.rejected }} 已驳回</span>
          </span>
        </h2>
        <p class="small muted">学生在划词弹窗中申请 → 自动进词汇表（无翻译则 AI 翻译）。admin 可查看全部申请记录，手动清理或修正。</p>
        <div class="btn-row" style="margin-bottom: 0.6rem">
          <button
            v-for="opt in [['', '全部'], ['pending', '待审核'], ['approved', '已通过'], ['merged', '已关联'], ['rejected', '已驳回']]"
            :key="opt[0]"
            class="btn ghost small-btn"
            :class="{ primary: proposalStatusFilter === opt[0] }"
            type="button"
            @click="proposalStatusFilter = opt[0] as typeof proposalStatusFilter"
          >{{ opt[1] }}</button>
          <span class="flex-grow"></span>
          <button class="btn ghost" type="button" @click="loadProposals">🔄 刷新</button>
        </div>
        <p v-if="proposals.length === 0" class="small muted">暂无申请。让学生在做题/看大纲时划词试试～</p>
        <p v-else-if="filteredProposals.length === 0" class="small muted">当前筛选下没有记录。</p>
        <div v-for="p in filteredProposals" :key="p.id" class="draft-item">
          <div class="small muted">
            {{ p.proposer_name }} · {{ p.created_at }}
            <span v-if="p.pending_count > 1" class="badge ok">{{ p.pending_count }} 人申请</span>
            <span class="badge" :class="p.status === 'pending' ? 'bad' : p.status === 'approved' ? 'ok' : 'warn'">{{ p.status }}</span>
          </div>
          <p class="small">
            <strong>{{ p.word }}</strong>
            <span v-if="p.subject_code" class="muted"> · {{ p.subject_code }}</span>
          </p>
          <p v-if="p.suggested_zh" class="small">
            <span class="muted">释义：</span>{{ p.suggested_zh }}
            <span v-if="p.status === 'approved'" class="badge warn small">AI/自动</span>
          </p>
          <p v-else class="small muted">⚠️ 无释义 —— 该词汇可能没有 AI 翻译，建议 admin 补充</p>
          <p v-if="p.context" class="small muted">语境：{{ p.context.slice(0, 120) }}{{ p.context.length > 120 ? '…' : '' }}</p>
          <div v-if="p.status === 'pending'" class="btn-row">
            <button class="btn primary" type="button" @click="openProposalApprove(p)">通过（自动建词条）</button>
            <button class="btn ghost" type="button" @click="reviewProposal(p.id, 'reject')">驳回</button>
          </div>
          <div v-if="p.status === 'pending' && proposalForms[p.id]" class="proposal-form" :id="'pf-' + p.id">
            <input v-model="proposalForms[p.id].term_zh" class="input" placeholder="中文释义（必填）" />
            <input v-model="proposalForms[p.id].definition_zh" class="input" placeholder="详细定义（可选）" />
            <input v-model="proposalForms[p.id].subject_code" class="input" placeholder="科目代码，如 0625（可选）" />
            <button class="btn" type="button" @click="reviewProposal(p.id, 'approve', proposalForms[p.id])">确认通过</button>
          </div>
        </div>
      </div>

      <!-- 原有：抽取术语 + 待校对词条 -->
      <div class="card">
        <div class="btn-row">
          <button class="btn" type="button" @click="extractVocab">从 {{ importSubject || '所选科目' }} 抽取术语</button>
          <button class="btn ghost" type="button" @click="loadVocab">刷新</button>
        </div>
      </div>
      <div class="card">
        <h2>待校对词条（{{ pendingVocab.length }}）</h2>
        <p v-if="pendingVocab.length === 0" class="muted small">没有待校对词条。</p>
        <div v-for="item in pendingVocab" :key="item.id" class="draft-item">
          <div class="small muted">{{ item.id }} · {{ item.subject_code ?? '—' }} · {{ item.translation_status }}</div>
          <p class="small"><strong>{{ item.term_en }}</strong> · {{ item.term_zh }}</p>
          <div class="btn-row">
            <button class="btn primary" type="button" @click="reviewVocab(item.id, 'approved')">通过</button>
            <button class="btn ghost" type="button" @click="reviewVocab(item.id, 'rejected')">驳回</button>
          </div>
        </div>
      </div>

      <!-- 词条管理：表格多选删除 -->
      <div class="card">
        <h2>词条管理（{{ allVocab.length }}）</h2>
        <p class="small muted">勾选后可批量删除。删除为硬删，会一并清理复习记录、例句来源与申请关联。</p>
        <div class="btn-row">
          <span class="flex-grow"></span>
          <button class="btn ghost" type="button" @click="loadVocab">🔄 刷新</button>
          <button
            class="btn ghost danger"
            type="button"
            :disabled="selectedVocabIds.size === 0"
            @click="deleteSelectedVocab"
          >🗑️ 删除选中（{{ selectedVocabIds.size }}）</button>
        </div>
        <p v-if="allVocab.length === 0" class="muted small">暂无词条。</p>
        <table v-else class="table">
          <thead>
            <tr>
              <th><input type="checkbox" :checked="allVocabSelected" @change="toggleSelectAllVocab" /></th>
              <th>term_en</th>
              <th>term_zh</th>
              <th>科目</th>
              <th>翻译</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in allVocab" :key="item.id" :class="{ selected: selectedVocabIds.has(item.id) }">
              <td><input type="checkbox" :checked="selectedVocabIds.has(item.id)" @change="toggleSelectVocab(item.id)" /></td>
              <td>{{ item.term_en }}</td>
              <td>{{ item.term_zh ?? '—' }}</td>
              <td>{{ item.subject_code ?? '—' }}</td>
              <td>{{ item.translation_status }}</td>
              <td>{{ item.status }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-if="tab === 'llm'">
      <div class="card">
        <h2>已配置 provider（{{ providers.length }}）</h2>
        <p class="small muted">调度：priority 升序，先试启用的 user_own；全部失败后按 LLM_ALLOW_3P_FALLBACK 决定是否降级第三方。</p>
        <div v-for="provider in providers" :key="provider.id" class="draft-item">
          <div class="small muted">
            #{{ provider.priority }} · {{ provider.type }} · {{ provider.capability }} ·
            <span class="badge" :class="provider.enabled ? 'ok' : 'bad'">{{ provider.enabled ? '启用' : '停用' }}</span>
            · 状态 {{ provider.status }} · 失败 {{ provider.fail_count }} 次
          </div>
          <p class="small">{{ provider.name }} · {{ provider.model_name }} · {{ provider.base_url }}</p>
          <p class="small muted">Key：{{ provider.api_key_masked }}</p>
          <p v-if="provider.last_error" class="small badge bad">最近错误：{{ provider.last_error }}</p>
          <div v-if="providerTestResults[provider.id]" class="small"
               :class="providerTestResults[provider.id].ok ? 'badge ok' : 'badge bad'">
            连通性：{{ providerTestResults[provider.id].ok
              ? `✅ OK · ${providerTestResults[provider.id].latency_ms}ms`
              : `❌ 失败 · ${providerTestResults[provider.id].error ?? providerTestResults[provider.id].status}` }}
          </div>
          <div class="btn-row">
            <button class="btn" type="button" @click="toggleProvider(provider)">{{ provider.enabled ? '停用' : '启用' }}</button>
            <button class="btn ghost" type="button" @click="editProvider(provider)">修改</button>
            <button
              class="btn ghost danger"
              type="button"
              :disabled="provider.enabled"
              :title="provider.enabled ? '请先停用再删除' : '删除此 provider'"
              @click="removeProvider(provider)"
            >删除</button>
            <button class="btn ghost" type="button" :disabled="testingIds.includes(provider.id)" @click="testProvider(provider)">
              {{ testingIds.includes(provider.id) ? '测试中…' : '测试' }}
            </button>
            <button class="btn ghost" type="button" @click="loadLogs">日志</button>
          </div>
        </div>
        <pre v-if="logs.length" class="payload">{{ JSON.stringify(logs.slice(0, 10), null, 2) }}</pre>
      </div>

      <div class="card">
        <h2>{{ editingProviderId ? '修改 provider' : '新增 provider' }}</h2>
        <p v-if="editingProviderId" class="small muted">编辑时 API Key 留空 → 保留原值；填写则更新。</p>
        <div class="form-grid provider-form">
          <label>名称<input v-model="providerForm.name" class="input" /></label>
          <label>
            类型
            <select v-model="providerForm.type" class="input">
              <option value="user_own">user_own</option>
              <option value="cf_worker_ai">cf_worker_ai</option>
              <option value="third_party_free">third_party_free</option>
            </select>
          </label>
          <label>Base URL<input v-model="providerForm.base_url" class="input" placeholder="https://api.example.com/v1" /></label>
          <label>模型<input v-model="providerForm.model_name" class="input" placeholder="glm-4 / deepseek-chat / sensenova..." /></label>
          <label>
            API Key
            <input
              v-model="providerForm.api_key"
              class="input"
              type="password"
              :placeholder="editingProviderId ? '留空保留原 Key' : 'sk-...'"
            />
          </label>
          <div class="form-row-2">
            <label>优先级<input v-model.number="providerForm.priority" class="input" type="number" min="1" /></label>
            <label>
              能力
              <select v-model="providerForm.capability" class="input">
                <option value="strong">strong（可用作主力）</option>
                <option value="weak">weak（仅作降级）</option>
              </select>
            </label>
          </div>
        </div>
        <div class="btn-row">
          <button class="btn primary" type="button" @click="saveProvider">{{ editingProviderId ? '保存修改' : '添加' }}</button>
          <button v-if="editingProviderId" class="btn ghost" type="button" @click="cancelProviderEdit">取消</button>
        </div>
      </div>
    </template>

    <template v-if="tab === 'index'">
      <div class="card">
        <h2>科目代码索引</h2>
        <p class="small muted">抓取 sitemap 建立代码索引（只建索引，不抓内容，不抓真题）。</p>
        <div class="btn-row">
          <button class="btn primary" type="button" @click="buildIndex">开始建索引</button>
        </div>
      </div>
    </template>
  </section>
</template>
