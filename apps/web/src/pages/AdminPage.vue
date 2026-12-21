<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api as rawApi, type ApiRequestInit } from '../api';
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
  source_type: string | null;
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
  category?: string | null;
  status: string;
  translation_status: string;
  sources?: Array<{ source_type: string; source_id: string; excerpt_en: string | null }>;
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
  units: Array<{
    key: string;
    title_en: string;
    title_zh?: string;
    order_index: number;
    los: Array<{ code: string; title_en: string; title_zh?: string; tier_scope?: string | null; content_stage?: string | null; content_en?: string | null }>;
  }>;
  papers: Array<{ paper_type: string; duration_min: number | null; marks: number | null; qtype: string | null }>;
  paper_combos: Array<{ qualification: string; papers: string[]; weights?: Record<string, number> | null }>;
}

interface EditableUnit {
  key: string;
  title_en: string;
  title_zh: string;
  order_index: number;
  los: Array<{ code: string; title_en: string; title_zh: string; tier_scope: string | null; content_stage: string | null; content_en: string }>;
}

interface OutlineLo {
  id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  tier_scope: string | null;
  content_stage: string | null;
  content_en: string | null;
  content_zh: string | null;
  status: string;
}

interface OutlineUnit {
  id: string;
  title_en: string;
  title_zh: string | null;
  order_index: number;
  los: OutlineLo[];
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

type Tab = 'questions' | 'vocab' | 'llm' | 'build' | 'ai';
const tab = ref<Tab>('build');
const error = ref('');

const message = ref('');

/** 卡片折叠：所有区块默认折叠 */
const expandedSections = ref<Record<string, boolean>>({});
function toggleSection(key: string): void {
  expandedSections.value = { ...expandedSections.value, [key]: !expandedSections.value[key] };
}

/** 轻量 toast：底部浮出提示，不弹 confirm/msgbox */
const toast = ref<{ text: string; kind: 'ok' | 'error' } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | null = null;
function showToast(text: string, kind: 'ok' | 'error' = 'ok'): void {
  toast.value = { text, kind };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.value = null; }, 3200);
}

const pendingRequests = ref(0);
const pendingOps = ref(0);
const isRunning = computed(() => pendingRequests.value > 0 || pendingOps.value > 0);
async function api<T>(path: string, init?: ApiRequestInit): Promise<T> {
  pendingRequests.value += 1;
  try {
    return await rawApi<T>(path, init);
  } finally {
    pendingRequests.value -= 1;
  }
}

interface IndexedSubjectCode {
  code: string;
  title_en: string;
  site_section: string;
  status: string;
}

const subjects = ref<SubjectDto[]>([]);
/** 代码索引里的全部科目代码 */
const indexedCodes = ref<IndexedSubjectCode[]>([]);
/** 科目代码下拉选项：已索引代码 + 科目表已有代码 */
const subjectCodeOptions = computed(() => {
  const map = new Map<string, string>();
  for (const s of subjects.value) map.set(s.code, s.name_en ?? '');
  for (const c of indexedCodes.value) if (!map.has(c.code)) map.set(c.code, c.title_en ?? '');
  return [...map.entries()]
    .map(([code, label]) => ({ code, label }))
    .sort((a, b) => a.code.localeCompare(b.code));
});
/** 科目代码下拉选项：确保当前已选值也在列表里（未建索引时也能显示） */
function subjectOptionsWith(current: string): Array<{ code: string; label: string }> {
  if (current && !subjectCodeOptions.value.some((o) => o.code === current)) {
    return [{ code: current, label: '' }, ...subjectCodeOptions.value];
  }
  return subjectCodeOptions.value;
}
const pendingQuestions = ref<AdminQuestion[]>([]);
const drafts = ref<DraftItem[]>([]);
const pendingVocab = ref<VocabItem[]>([]);
/** 待删除词条（学生/管理员申请删除，admin 审核：真删或驳回） */
const pendingDeleteRequests = ref<Array<{
  proposal_id: string;
  vocab_id: string;
  term_en: string;
  term_zh: string | null;
  subject_code: string | null;
  proposer_name: string | null;
  created_at: string;
}>>([]);
const providers = ref<ProviderItem[]>([]);
const logs = ref<Array<Record<string, unknown>>>([]);

const importText = ref('');
const importUrl = ref('');
const importSubject = ref('');
/** 导入题目分类：练习题 / 真题 */
const importKind = ref<'practice' | 'past_paper'>('practice');
/** 导入题库子页签：PDF / 图片 OCR / Excel / 网址解析 / 待发布草稿 */
const importMode = ref<'pdf' | 'ocr' | 'excel' | 'url' | 'drafts'>('pdf');
//** 待发布题目多选 */
const questionSelected = ref<Record<string, boolean>>({});
const uploadJobId = ref('');
const ocrBusy = ref(false);
const ocrStatus = ref('');
const ocrConfidence = ref<number | null>(null);

const newQuestion = ref({
  subject_id: '',
  qualification: '',
  tier: '' as '' | 'CORE' | 'EXTENDED',
  question_kind: 'practice' as 'practice' | 'past_paper',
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

const buildIndexUrl = ref('https://www.cambridgeinternational.org/sitemap_seo.xml');
const buildCode = ref('9709');
const buildHomepage = ref('');
const buildSyllabus = ref('');
const buildJob = ref<BuildJob | null>(null);
const buildVersion = ref('');
const buildExamYears = ref('2026,2027,2028');
const buildCombos = ref<Array<{ qualification: string; papers: string }>>([]);
const buildText = ref('');
const buildBusy = ref('');
/** 建档任务卡片内的子标签：任务状态 / 待发布清单 / 待发布卷组 */
const buildTab = ref<'status' | 'draft' | 'combos'>('status');
const buildTabs = [
  { key: 'status' as const, label: '任务状态' },
  { key: 'draft' as const, label: '待发布清单' },
  { key: 'combos' as const, label: '待发布卷组' },
];
/** 科目建档子页签：大纲知识点提取 / 补充知识点提取 / 待发布清单 / 管理知识点 */
const buildMode = ref<'main' | 'import' | 'drafts' | 'outline'>('main');
const buildUnits = ref<EditableUnit[]>([]);
/** 大纲知识点清单：单元默认折叠；点击行选中后，用公共按钮编辑/删除 */
const buildUnitOpen = ref<Record<number, boolean>>({});
const buildSelected = ref<{ unitIndex: number; loIndex: number | null } | null>(null);
const buildEditing = ref<{ unitIndex: number; loIndex: number | null } | null>(null);
const outlineCode = ref('0580');
const outlineUnits = ref<OutlineUnit[]>([]);
/** 已展开正文的 LO id */
const outlineOpenLo = ref<Record<string, boolean>>({});
/** 正在编辑的 LO id；null 表示没有 */
const outlineEditingId = ref<string | null>(null);
const outlineEdit = ref({ code: '', title_en: '', title_zh: '', content_en: '', content_zh: '' });
/** 多选删除：已勾选的知识点 id */
const outlineSelected = ref<Record<string, boolean>>({});
/** 多选删除：已勾选的单元 id */
const outlineSelectedUnits = ref<Record<string, boolean>>({});
const importUnits = ref<Array<{ id: string; title_en: string }>>([]);
const loReview = ref<Record<string, { unit_id: string; code: string }>>({});
/** 待发布清单：勾选多选 */
const loSelected = ref<Record<string, boolean>>({});
/** 待发布清单：按 job 分组的折叠状态（默认折叠） */
const loGroupOpen = ref<Record<string, boolean>>({});
/** 待发布清单：可修改的 JSON 文本（按草稿 id） */
const loPayloadEdit = ref<Record<string, string>>({});

/** 页面打开时，先加载 0580 已发布大纲的顺序和状态 */
onMounted(() => {
  void loadOutline();
});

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

const cardState = reactive({
  busy: {} as Record<string, string>,
  result: {} as Record<string, string>,
  /** 结果色调：'ok' 成功（绿）/ 'error' 失败（红） */
  tone: {} as Record<string, 'ok' | 'error'>,
});

/** 当前卡片的执行文案；空字符串表示没有正在执行 */
function busyFor(key: string): string {
  return cardState.busy[key] ?? '';
}

/** 当前卡片的最后一条结果（成功或失败） */
function lastResult(key: string): string {
  return cardState.result[key] ?? '';
}

/** 结果是否成功（true 绿色 / false 红色） */
function resultIsOk(key: string): boolean {
  return cardState.tone[key] !== 'error';
}

/** 标注某次操作：开始时显示「执行中」，结束时显示结果（成功或失败） */
function runCard(key: string, busyText: string, action: () => Promise<unknown>): Promise<void> {
  cardState.busy[key] = busyText;
  cardState.result[key] = '';
  cardState.tone[key] = 'ok';
  return action().then(
    (value) => {
      cardState.result[key] = typeof value === 'string' ? value : '完成';
      cardState.tone[key] = 'ok';
    },
    (e: unknown) => {
      cardState.result[key] = `失败：${e instanceof Error ? e.message : '未知错误'}`;
      cardState.tone[key] = 'error';
    },
  ).finally(() => {
    cardState.busy[key] = '';
  });
}

/** 按钮级进行中状态：key → 是否正在执行（例如删除中） */
const actionBusy = reactive<Record<string, boolean>>({});
function isActionBusy(key: string): boolean {
  return !!actionBusy[key];
}
async function withActionBusy(key: string, action: () => Promise<unknown>): Promise<void> {
  if (actionBusy[key]) return;
  actionBusy[key] = true;
  try {
    await action();
  } finally {
    actionBusy[key] = false;
  }
}

async function guard<T>(action: () => Promise<T>): Promise<T | null> {
  error.value = '';
  message.value = '';
  pendingOps.value += 1;
  try {
    return await action();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败';
    return null;
  } finally {
    pendingOps.value -= 1;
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
    try {
      await ensureIndexCodes();
    } catch {
      // 非管理员或建索引失败时忽略，仍可用科目表代码
    }
    if (!vocabExtractCode.value && subjectCodeOptions.value.length > 0) {
      vocabExtractCode.value = importSubject.value || subjectCodeOptions.value[0].code;
    }
  });
  await Promise.all([loadQuestions(), loadDrafts(), loadVocab(), loadProviders(), loadImportUnits()]);
}

/** 保证科目代码下拉里有全部考试大纲代码：索引为空时先建一次索引再读取 */
async function ensureIndexCodes(): Promise<void> {
  let indexData = await api<{ codes: IndexedSubjectCode[] }>('/admin/subjects/index');
  if ((indexData.codes ?? []).length === 0) {
    await api('/admin/subjects/index', { method: 'POST' });
    indexData = await api<{ codes: IndexedSubjectCode[] }>('/admin/subjects/index');
  }
  indexedCodes.value = indexData.codes ?? [];
}

async function loadImportUnits(): Promise<void> {
  if (!importSubject.value) return;
  await guard(async () => {
    const data = await api<{ units: OutlineUnit[] }>(`/subjects/${encodeURIComponent(importSubject.value)}/syllabus`);
    importUnits.value = (data.units ?? []).map((unit) => ({ id: unit.id, title_en: unit.title_en }));
  });
}

async function loadQuestions(): Promise<void> {
  await guard(async () => {
    const data = await api<{ questions: AdminQuestion[] }>('/questions?status=pending&limit=100');
    pendingQuestions.value = data.questions ?? [];
    // 只保留仍在列表里的勾选
    const alive: Record<string, boolean> = {};
    for (const q of pendingQuestions.value) if (questionSelected.value[q.id]) alive[q.id] = true;
    questionSelected.value = alive;
  });
}

function toggleQuestionSelect(id: string): void {
  questionSelected.value = { ...questionSelected.value, [id]: !questionSelected.value[id] };
}

const questionSelectedIds = computed(() =>
  Object.entries(questionSelected.value)
    .filter(([, checked]) => checked)
    .map(([id]) => id),
);

const questionAllSelected = computed(() =>
  pendingQuestions.value.length > 0 && pendingQuestions.value.every((q) => questionSelected.value[q.id]),
);

function toggleQuestionSelectAll(): void {
  if (questionAllSelected.value) {
    questionSelected.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const q of pendingQuestions.value) next[q.id] = true;
  questionSelected.value = next;
}

/** 待发布题目按科目分组（默认折叠） */
const pendingSubjectExpanded = ref<Record<string, boolean>>({});
function togglePendingSubject(subjectId: string): void {
  pendingSubjectExpanded.value = { ...pendingSubjectExpanded.value, [subjectId]: !pendingSubjectExpanded.value[subjectId] };
}

/** 单个科目内的多选 */
function subjectAllSelected(questions: AdminQuestion[]): boolean {
  return questions.length > 0 && questions.every((q) => questionSelected.value[q.id]);
}
function subjectSelectedCount(questions: AdminQuestion[]): number {
  return questions.filter((q) => questionSelected.value[q.id]).length;
}
function toggleSubjectSelectAll(questions: AdminQuestion[]): void {
  const next = { ...questionSelected.value };
  const all = subjectAllSelected(questions);
  for (const q of questions) {
    if (all) delete next[q.id];
    else next[q.id] = true;
  }
  questionSelected.value = next;
}

const pendingQuestionsBySubject = computed(() => {
  const map = new Map<string, { subjectId: string; code: string; questions: AdminQuestion[] }>();
  for (const q of pendingQuestions.value) {
    const subject = subjects.value.find((s) => s.id === q.subject_id);
    const key = q.subject_id;
    if (!map.has(key)) map.set(key, { subjectId: key, code: subject?.code ?? key, questions: [] });
    map.get(key)!.questions.push(q);
  }
  return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
});

/** 批量通过/驳回：逐个调状态接口，结果用 toast 提示 */
async function reviewSelectedQuestions(status: 'approved' | 'rejected'): Promise<void> {
  const ids = questionSelectedIds.value;
  if (ids.length === 0) return;
  const key = status === 'approved' ? 'q-approve' : 'q-reject';
  await withActionBusy(key, async () => {
    error.value = '';
    let done = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await api(`/admin/questions/${id}/status`, { method: 'PATCH', json: { status } });
        done += 1;
      } catch {
        failed += 1;
      }
    }
    questionSelected.value = {};
    await loadQuestions();
    const verb = status === 'approved' ? '通过' : '驳回';
    if (failed > 0) showToast(`已${verb} ${done} 题，${failed} 题失败。`, 'error');
    else showToast(`已${verb} ${done} 题。`);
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
      source_type: newQuestion.value.question_kind === 'past_paper' ? 'past_paper' : 'original',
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

async function submitText(target: 'question' | 'lo' = 'question'): Promise<void> {
  await runCard(target === 'lo' ? 'build-import-lo' : 'q-import', '正在解析文本…', async () => {
    const data = await api<{ job_id: string; drafts: DraftItem[] }>('/import/text', {
      method: 'POST',
      json: {
        text: importText.value,
        target,
        subject_code: importSubject.value,
        source_type: 'text',
        job_id: uploadJobId.value || undefined,
        question_kind: importKind.value,
      },
    });
    message.value = `解析出 ${data.drafts.length} 条草稿（job ${data.job_id}）`;
    await loadDrafts();
    return `解析出 ${data.drafts.length} 条草稿（job ${data.job_id}）`;
  });
}

/** 网页解析：只把网页正文填入文本框，不生成草稿 */
async function fetchImportUrl(): Promise<void> {
  await runCard('build-import-lo', '正在解析网页…', async () => {
    const data = await api<{ text: string }>('/import/page-text', {
      method: 'POST',
      json: { url: importUrl.value.trim(), target: 'lo' },
    });
    importText.value = data.text;
    message.value = `已获取网页文本（${data.text.length} 字），请核对后点「生成草稿」`;
    return `已获取网页文本（${data.text.length} 字）。`;
  });
}

/** 网页 URL 导入：服务端抓 HTML 转文本后解析为待发布草稿 */
async function submitUrl(target: 'question' | 'lo' = 'question'): Promise<void> {
  await runCard('q-import', '正在解析网页…', async () => {
    const data = await api<{ job_id: string; drafts: DraftItem[] }>('/import/url', {
      method: 'POST',
      json: { url: importUrl.value.trim(), subject_code: importSubject.value, target, question_kind: importKind.value },
    });
    importUrl.value = '';
    await loadDrafts();
    return `从网页解析出 ${data.drafts.length} 条草稿（job ${data.job_id}）`;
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
    for (const draft of drafts.value) {
      if (draft.draft_type !== 'lo') continue;
      if (!loReview.value[draft.id]) loReview.value[draft.id] = { unit_id: '', code: '' };
      loPayloadEdit.value[draft.id] = JSON.stringify(draft.payload ?? {}, null, 2);
    }
  });
}

const questionDrafts = computed(() => drafts.value.filter((draft) => draft.draft_type === 'question'));
const loDrafts = computed(() => drafts.value.filter((draft) => draft.draft_type === 'lo'));

/** 待发布清单按 job 分组，默认折叠 */
const loDraftGroups = computed(() => {
  const map = new Map<string, DraftItem[]>();
  for (const draft of loDrafts.value) {
    const key = draft.job_id || `d_${draft.id}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(draft);
  }
  return [...map.entries()].map(([key, items]) => ({ key, drafts: items }));
});

const loSelectedIds = computed(() => loDrafts.value.filter((d) => loSelected.value[d.id]).map((d) => d.id));
const loAllSelected = computed(() => loDrafts.value.length > 0 && loDrafts.value.every((d) => loSelected.value[d.id]));

function toggleLoGroup(key: string): void {
  loGroupOpen.value = { ...loGroupOpen.value, [key]: !loGroupOpen.value[key] };
}

function toggleLoSelect(id: string): void {
  loSelected.value = { ...loSelected.value, [id]: !loSelected.value[id] };
}

function toggleLoSelectAll(): void {
  if (loAllSelected.value) loSelected.value = {};
  else {
    const all: Record<string, boolean> = {};
    for (const d of loDrafts.value) all[d.id] = true;
    loSelected.value = all;
  }
}

/** 审核若干条 lo 草稿：勾选后共用「通过/驳回」；编辑过的 JSON 随 payload_patch 一并提交 */
async function reviewLoDrafts(ids: string[], action: 'approve' | 'reject'): Promise<void> {
  if (ids.length === 0) return;
  await withActionBusy(action === 'approve' ? 'lo-approve' : 'lo-reject', () => guard(async () => {
    let done = 0;
    for (const id of ids) {
      const draft = drafts.value.find((d) => d.id === id);
      if (!draft || draft.draft_type !== 'lo') continue;
      const body: Record<string, unknown> = { action };
      if (action === 'approve') {
        const review = loReview.value[id];
        if (!review?.unit_id) throw new Error(`草稿 ${id}：请选择知识点所属单元`);
        if (!review.code.trim()) throw new Error(`草稿 ${id}：请填写知识点编号，例如 0580.1.4`);
        body.unit_id = review.unit_id;
        body.code = review.code.trim();
        const edit = loPayloadEdit.value[id];
        if (edit !== undefined) {
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(edit);
          } catch {
            throw new Error(`草稿 ${id}：JSON 内容格式错误，请修正后再通过`);
          }
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error(`草稿 ${id}：JSON 内容必须是对象，例如 { "title_en": "..." }`);
          }
          body.payload_patch = parsed;
        }
      }
      await api(`/admin/import-drafts/${id}`, { method: 'PATCH', json: body });
      done += 1;
    }
    message.value = `已${action === 'approve' ? '通过入库' : '驳回'} ${done} 条草稿`;
    await loadDrafts();
  }));
}

async function reviewDraft(draft: DraftItem, action: 'approve' | 'reject'): Promise<void> {
  if (draft.draft_type === 'lo') return reviewLoDrafts([draft.id], action);
  await guard(async () => {
    await api(`/admin/import-drafts/${draft.id}`, { method: 'PATCH', json: { action } });
    message.value = `草稿 ${draft.id} 已${action === 'approve' ? '通过入库' : '驳回'}`;
    await loadDrafts();
  });
}

async function loadVocab(): Promise<void> {
  void loadVocabCategories();
  await guard(async () => {
    const [pending, requests] = await Promise.all([
      api<{ vocab: VocabItem[] }>('/vocab?status=pending'),
      api<{ requests: typeof pendingDeleteRequests.value }>('/admin/vocab/delete-requests'),
    ]);
    pendingVocab.value = pending.vocab ?? [];
    pendingDeleteRequests.value = requests.requests ?? [];
  });
}

/* ================= 自定义导入词汇（TXT / CSV / PDF / 图片 OCR） ================= */
const vocabCategories = ref<string[]>([]);
const vocabImportCategory = ref('');
const vocabImportSubject = ref('');
const vocabImportText = ref('');
const vocabImportStatus = ref<'pending' | 'approved'>('pending');
const vocabImportBusy = ref(false);
const vocabImportResult = ref('');

/** 拉取已有分类（未执行 0019 迁移时忽略） */
async function loadVocabCategories(): Promise<void> {
  try {
    const data = await api<{ categories: string[] }>('/admin/vocab/categories');
    vocabCategories.value = data.categories ?? [];
  } catch {
    vocabCategories.value = [];
  }
}

/** 解析一行：支持逗号 / Tab / 中文逗号 / 竖线分隔，支持双引号包住含逗号的字段 */
function splitVocabLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',' || ch === '\t' || ch === '，' || ch === '|') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

type VocabImportItem = { term_en: string; term_zh?: string; definition_en?: string; definition_zh?: string; ipa?: string };

/** 把文本框内容解析成词条：若首行是表头（含 term_en / word / 英文）则按表头列映射 */
function parseVocabImportText(text: string): VocabImportItem[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const header = splitVocabLine(lines[0]!).map((cell) => cell.toLowerCase());
  const hasHeader = header.some((cell) => ['term_en', 'word', 'english', '英文', '单词'].includes(cell));
  const col = { en: 0, zh: 1, defEn: -1, defZh: -1, ipa: -1 };
  let start = 0;
  if (hasHeader) {
    start = 1;
    col.en = header.findIndex((h) => ['term_en', 'word', 'english', '英文', '单词'].includes(h));
    col.zh = header.findIndex((h) => ['term_zh', 'meaning', 'translation', '中文', '释义'].includes(h));
    col.defEn = header.findIndex((h) => ['definition_en', 'definition'].includes(h));
    col.defZh = header.findIndex((h) => ['definition_zh', 'definition_cn'].includes(h));
    col.ipa = header.findIndex((h) => h === 'ipa');
    if (col.en < 0) col.en = 0;
  }
  const items: VocabImportItem[] = [];
  for (let i = start; i < lines.length; i += 1) {
    const cells = splitVocabLine(lines[i]!);
    const en = cells[col.en]?.trim() ?? '';
    if (!en) continue;
    const item: VocabImportItem = { term_en: en };
    const zh = col.zh >= 0 ? cells[col.zh]?.trim() : '';
    if (zh) item.term_zh = zh;
    if (col.defEn >= 0 && cells[col.defEn]?.trim()) item.definition_en = cells[col.defEn]!.trim();
    if (col.defZh >= 0 && cells[col.defZh]?.trim()) item.definition_zh = cells[col.defZh]!.trim();
    if (col.ipa >= 0 && cells[col.ipa]?.trim()) item.ipa = cells[col.ipa]!.trim();
    items.push(item);
  }
  return items;
}

async function onVocabImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  vocabImportBusy.value = true;
  vocabImportResult.value = '';
  try {
    const name = file.name.toLowerCase();
    if (name.endsWith('.pdf') || file.type === 'application/pdf') {
      const text = await extractPdfText(await file.arrayBuffer());
      vocabImportText.value = text;
      vocabImportResult.value = `PDF 已提取文本（${text.length} 字），请检查后再导入。`;
    } else if (file.type.startsWith('image/')) {
      const result = await recognizeImage(file, () => undefined);
      vocabImportText.value = result.text;
      vocabImportResult.value = `图片 OCR 完成（置信度 ${Math.round(result.confidence)}%），请检查后再导入。`;
    } else {
      const text = await file.text();
      vocabImportText.value = text;
      vocabImportResult.value = `已读取文件（${text.length} 字），请检查后再导入。`;
    }
  } catch (e) {
    vocabImportResult.value = `文件解析失败：${e instanceof Error ? e.message : '未知错误'}`;
  } finally {
    vocabImportBusy.value = false;
    input.value = '';
  }
}

async function importVocab(): Promise<void> {
  const category = vocabImportCategory.value.trim();
  if (!category) {
    vocabImportResult.value = '导入失败：请填写或选择导入分类。';
    return;
  }
  const items = parseVocabImportText(vocabImportText.value);
  if (items.length === 0) {
    vocabImportResult.value = '导入失败：没有解析到词条，请检查文本格式（每行：英文,中文释义）。';
    return;
  }
  vocabImportBusy.value = true;
  vocabImportResult.value = '';
  try {
    const data = await api<{ created: number; skipped_existing: number; skipped_invalid: number }>('/admin/vocab/import', {
      method: 'POST',
      json: {
        category,
        subject_code: vocabImportSubject.value || undefined,
        status: vocabImportStatus.value,
        items,
      },
    });
    vocabImportResult.value = `导入完成：新增 ${data.created} 条，已存在跳过 ${data.skipped_existing} 条，无效跳过 ${data.skipped_invalid} 条。`;
    if (!vocabCategories.value.includes(category)) vocabCategories.value = [...vocabCategories.value, category].sort();
    if (data.created > 0) vocabImportText.value = '';
    await loadVocab();
  } catch (e) {
    vocabImportResult.value = `导入失败：${e instanceof Error ? e.message : '未知错误'}`;
  } finally {
    vocabImportBusy.value = false;
  }
}

type DeleteRequest = { proposal_id: string; vocab_id: string; term_en: string };

/** 审核通过：真删词条（硬删，级联清复习记录、例句来源与申请关联） */
async function approveDeleteRequest(request: DeleteRequest): Promise<void> {
  await withActionBusy(`request-del-${request.vocab_id}`, async () => {
    try {
      await api(`/admin/vocab/${request.vocab_id}`, { method: 'DELETE' });
      await loadVocab();
      showToast(`已删除词条：${request.term_en}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败', 'error');
    }
  });
}

/** 驳回删除申请：词条保留，申请记录置 rejected */
async function rejectDeleteRequest(request: DeleteRequest): Promise<void> {
  try {
    await api(`/admin/vocab/${request.vocab_id}/delete-reject`, { method: 'POST' });
    await loadVocab();
    showToast(`已驳回删除申请：${request.term_en}`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : '操作失败', 'error');
  }
}

/** 待校对词条多选 */
const vocabSelected = ref<Record<string, boolean>>({});
function toggleVocabSelect(id: string): void {
  vocabSelected.value = { ...vocabSelected.value, [id]: !vocabSelected.value[id] };
}
const vocabSelectedIds = computed(() =>
  Object.keys(vocabSelected.value).filter((id) => vocabSelected.value[id]),
);
const vocabAllSelected = computed(
  () => pendingVocab.value.length > 0 && pendingVocab.value.every((item) => vocabSelected.value[item.id]),
);
function toggleVocabSelectAll(): void {
  if (vocabAllSelected.value) {
    vocabSelected.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const item of pendingVocab.value) next[item.id] = true;
  vocabSelected.value = next;
}

/** 批量通过待校对词条：逐个调状态接口，结果用 toast 提示 */
async function approveSelectedVocab(): Promise<void> {
  const ids = vocabSelectedIds.value;
  if (ids.length === 0) return;
  await withActionBusy('vocab-approve-selected', async () => {
    let done = 0;
    let failed = 0;
    let firstError = '';
    for (const id of ids) {
      try {
        await api(`/admin/vocab/${id}/status`, { method: 'PATCH', json: { status: 'approved', translation_status: 'human' } });
        done += 1;
      } catch (e) {
        failed += 1;
        if (!firstError) firstError = e instanceof Error ? e.message : '通过失败';
      }
    }
    vocabSelected.value = {};
    await loadVocab();
    if (failed > 0) showToast(`已通过 ${done} 个词条，${failed} 个失败${firstError ? `：${firstError}` : ''}。`, 'error');
    else showToast(`已通过 ${done} 个词条。`);
  });
}

/** 批量删除待校对词条：逐个调用删除接口，结果用 toast 提示 */
async function deleteSelectedVocab(): Promise<void> {
  const ids = vocabSelectedIds.value;
  if (ids.length === 0) return;
  await withActionBusy('vocab-delete-selected', async () => {
    let done = 0;
    let failed = 0;
    let firstError = '';
    for (const id of ids) {
      try {
        await api(`/admin/vocab/${id}`, { method: 'DELETE' });
        done += 1;
      } catch (e) {
        failed += 1;
        if (!firstError) firstError = e instanceof Error ? e.message : '删除失败';
      }
    }
    vocabSelected.value = {};
    await loadVocab();
    if (failed > 0) showToast(`已删除 ${done} 个词条，${failed} 个失败${firstError ? `：${firstError}` : ''}。`, 'error');
    else showToast(`已删除 ${done} 个词条。`);
  });
}

/** 待删除词条多选（按 vocab_id） */
const deleteRequestSelected = ref<Record<string, boolean>>({});
function toggleDeleteRequestSelect(vocabId: string): void {
  deleteRequestSelected.value = {
    ...deleteRequestSelected.value,
    [vocabId]: !deleteRequestSelected.value[vocabId],
  };
}
const deleteRequestSelectedIds = computed(() =>
  Object.keys(deleteRequestSelected.value).filter((id) => deleteRequestSelected.value[id]),
);
const deleteRequestAllSelected = computed(
  () =>
    pendingDeleteRequests.value.length > 0 &&
    pendingDeleteRequests.value.every((request) => deleteRequestSelected.value[request.vocab_id]),
);
function toggleDeleteRequestSelectAll(): void {
  if (deleteRequestAllSelected.value) {
    deleteRequestSelected.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const request of pendingDeleteRequests.value) next[request.vocab_id] = true;
  deleteRequestSelected.value = next;
}

/** 批量删除待删除词条：逐个硬删，结果用 toast 提示 */
async function deleteSelectedDeleteRequests(): Promise<void> {
  const ids = deleteRequestSelectedIds.value;
  if (ids.length === 0) return;
  await withActionBusy('request-delete-selected', async () => {
    let done = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await api(`/admin/vocab/${id}`, { method: 'DELETE' });
        done += 1;
      } catch {
        failed += 1;
      }
    }
    deleteRequestSelected.value = {};
    await loadVocab();
    if (failed > 0) showToast(`已删除 ${done} 个词条，${failed} 个失败。`, 'error');
    else showToast(`已删除 ${done} 个词条。`);
  });
}

const vocabExtractCode = ref('');
const vocabExtractUrl = ref('');

async function extractVocab(): Promise<void> {
  const code = vocabExtractCode.value.trim() || importSubject.value;
  if (!code) {
    showToast('请先选择科目代码。', 'error');
    return;
  }
  await runCard('v-extract', '正在提取术语…', async () => {
    const payload: Record<string, unknown> = { code, scope: 'all' };
    if (vocabExtractUrl.value.trim()) payload.url = vocabExtractUrl.value.trim();
    const data = await api<{
      created: number;
      skipped_existing: number;
      sources_added?: number;
      note?: string;
      created_terms?: string[];
    }>('/admin/vocab/extract', { method: 'POST', json: payload });
    await loadVocab();
    const createdList = data.created_terms?.length ? `。新增词条：${data.created_terms.join('、')}` : '';
    return (
      data.note ??
      `提取完成：新增 ${data.created}，已存在 ${data.skipped_existing}${data.sources_added !== undefined ? `，新增例句 ${data.sources_added}` : ''}${createdList}`
    );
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
  await withActionBusy(`provider-del-${provider.id}`, async () => {
    await guard(async () => {
      await api(`/admin/llm/providers/${provider.id}`, { method: 'DELETE' });
      // 删的是正在编辑的那条 → 退出编辑态
      if (editingProviderId.value === provider.id) cancelProviderEdit();
      await loadProviders();
    });
  });
}

/** 进入编辑模式：把 provider 数据填入表单 */
function editProvider(provider: ProviderItem): void {
  editingProviderId.value = provider.id;
  expandedSections.value = { ...expandedSections.value, 'l-form': true };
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
  await runCard('build-index', '正在建立索引…', async () => {
    const data = await api<Record<string, unknown>>(
      `/admin/subjects/index?source=${encodeURIComponent(buildIndexUrl.value.trim())}`,
      { method: 'POST' },
    );
    return `索引构建完成：${JSON.stringify(data)}`;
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
  buildUnits.value = (draft?.units ?? []).map((unit) => ({
    key: unit.key,
    title_en: unit.title_en,
    title_zh: unit.title_zh ?? '',
    order_index: unit.order_index,
    los: (unit.los ?? []).map((lo) => ({
      code: lo.code,
      title_en: lo.title_en,
      title_zh: lo.title_zh ?? '',
      tier_scope: lo.tier_scope ?? null,
      content_stage: lo.content_stage ?? null,
      content_en: lo.content_en ?? '',
    })),
  }));
  buildUnitOpen.value = {};
  buildSelected.value = null;
  buildEditing.value = null;
}

function sameBuildRow(
  a: { unitIndex: number; loIndex: number | null } | null,
  unitIndex: number,
  loIndex: number | null,
): boolean {
  return Boolean(a) && a!.unitIndex === unitIndex && a!.loIndex === loIndex;
}

function isBuildSelected(unitIndex: number, loIndex: number | null = null): boolean {
  return sameBuildRow(buildSelected.value, unitIndex, loIndex);
}

function isBuildEditing(unitIndex: number, loIndex: number | null = null): boolean {
  return sameBuildRow(buildEditing.value, unitIndex, loIndex);
}

function selectBuildRow(unitIndex: number, loIndex: number | null = null): void {
  buildSelected.value = { unitIndex, loIndex };
  if (buildEditing.value && !sameBuildRow(buildEditing.value, unitIndex, loIndex)) buildEditing.value = null;
}

function toggleBuildUnit(unitIndex: number): void {
  buildUnitOpen.value = { ...buildUnitOpen.value, [unitIndex]: !buildUnitOpen.value[unitIndex] };
  selectBuildRow(unitIndex, null);
}

function editBuildSelected(): void {
  const selected = buildSelected.value;
  if (!selected) return;
  buildEditing.value = { ...selected };
  if (selected.loIndex !== null) buildUnitOpen.value = { ...buildUnitOpen.value, [selected.unitIndex]: true };
}

function deleteBuildSelected(): void {
  const selected = buildSelected.value;
  if (!selected) return;
  const unit = buildUnits.value[selected.unitIndex];
  if (!unit) return;
  if (selected.loIndex === null) {
    buildUnits.value.splice(selected.unitIndex, 1);
    showToast(`已删除单元：${unit.title_en || '（未命名单元）'}`);
  } else {
    const [removed] = unit.los.splice(selected.loIndex, 1);
    showToast(`已删除知识点：${removed?.code || removed?.title_en || '（未填写编号）'}`);
  }
  buildSelected.value = null;
  buildEditing.value = null;
  buildUnitOpen.value = {};
}

function addBuildUnit(): void {
  const nextOrder = buildUnits.value.reduce((max, unit) => Math.max(max, unit.order_index ?? 0), 0) + 1;
  buildUnits.value.push({
    key: String(nextOrder),
    title_en: `Unit ${nextOrder}`,
    title_zh: '',
    order_index: nextOrder,
    los: [],
  });
  const unitIndex = buildUnits.value.length - 1;
  buildUnitOpen.value = { ...buildUnitOpen.value, [unitIndex]: true };
  buildSelected.value = { unitIndex, loIndex: null };
  buildEditing.value = { unitIndex, loIndex: null };
}

function addBuildLo(): void {
  const selected = buildSelected.value;
  if (!selected) return;
  const unitIndex = selected.unitIndex;
  const unit = buildUnits.value[unitIndex];
  if (!unit) return;
  unit.los.push({ code: '', title_en: '', title_zh: '', tier_scope: null, content_stage: null, content_en: '' });
  const loIndex = unit.los.length - 1;
  buildUnitOpen.value = { ...buildUnitOpen.value, [unitIndex]: true };
  buildSelected.value = { unitIndex, loIndex };
  buildEditing.value = { unitIndex, loIndex };
}

async function reloadOutline(): Promise<void> {
  // 管理员用新接口：返回已发布的 unit.order_index，并包含 status
  const data = await api<{ units: OutlineUnit[] }>(`/admin/subjects/${encodeURIComponent(outlineCode.value.trim())}/syllabus`);
  outlineUnits.value = data.units ?? [];
  // 只保留仍存在的勾选，避免切换科目后残留
  const alive: Record<string, boolean> = {};
  for (const unit of outlineUnits.value) {
    for (const lo of unit.los) if (outlineSelected.value[lo.id]) alive[lo.id] = true;
  }
  outlineSelected.value = alive;
}

async function loadOutline(): Promise<void> {
  const code = outlineCode.value.trim();
  if (!code) return;
  error.value = '';
  await runCard('build-outline', '正在加载大纲…', async () => {
    await reloadOutline();
    const pending = outlineUnits.value.reduce((sum, unit) => sum + unit.los.filter((lo) => lo.status !== 'approved').length, 0);
    return `已加载 ${code} 大纲：${outlineUnits.value.length} 个单元，待审核知识点 ${pending} 个。`;
  });
}

async function approveLo(id: string): Promise<void> {
  await guard(async () => {
    await api(`/admin/los/${id}/status`, { method: 'PATCH', json: { status: 'approved' } });
    await reloadOutline();
    message.value = '知识点已通过，学生现在可以看到。';
  });
}

async function approveAllLos(): Promise<void> {
  if (!outlineCode.value.trim()) return;
  await guard(async () => {
    const data = await api<{ approved: number }>(`/admin/subjects/${encodeURIComponent(outlineCode.value.trim())}/approve-los`, {
      method: 'POST',
    });
    await reloadOutline();
    message.value = `已通过 ${data.approved} 个待发布知识点。`;
  });
}

function toggleOutlineLo(id: string): void {
  outlineOpenLo.value = { ...outlineOpenLo.value, [id]: !outlineOpenLo.value[id] };
}

function startEditLo(lo: OutlineLo): void {
  outlineEditingId.value = lo.id;
  outlineEdit.value = {
    code: lo.code,
    title_en: lo.title_en,
    title_zh: lo.title_zh ?? '',
    content_en: lo.content_en ?? '',
    content_zh: lo.content_zh ?? '',
  };
}

function cancelEditLo(): void {
  outlineEditingId.value = null;
}

/** 审核后保存：标题与正文直接写回，状态不变 */
async function saveEditLo(id: string): Promise<void> {
  await guard(async () => {
    if (!outlineEdit.value.code.trim()) throw new Error('知识点编号不能为空');
    if (!outlineEdit.value.title_en.trim()) throw new Error('英文标题不能为空');
    await api(`/admin/los/${id}`, {
      method: 'PATCH',
      json: {
        code: outlineEdit.value.code.trim(),
        title_en: outlineEdit.value.title_en.trim(),
        title_zh: outlineEdit.value.title_zh.trim() || null,
        content_en: outlineEdit.value.content_en.trim() || null,
        content_zh: outlineEdit.value.content_zh.trim() || null,
      },
    });
    outlineEditingId.value = null;
    await reloadOutline();
    message.value = '知识点已保存。';
  });
}

function toggleOutlineSelect(id: string): void {
  outlineSelected.value = { ...outlineSelected.value, [id]: !outlineSelected.value[id] };
}

function toggleOutlineSelectUnit(id: string): void {
  outlineSelectedUnits.value = { ...outlineSelectedUnits.value, [id]: !outlineSelectedUnits.value[id] };
}

const outlineSelectedIds = computed(() =>
  Object.entries(outlineSelected.value)
    .filter(([, checked]) => checked)
    .map(([id]) => id),
);

const outlineSelectedUnitIds = computed(() =>
  Object.entries(outlineSelectedUnits.value)
    .filter(([, checked]) => checked)
    .map(([id]) => id),
);

const outlineSelectedCount = computed(() => outlineSelectedIds.value.length + outlineSelectedUnitIds.value.length);

const outlineAllSelected = computed(() => {
  const loIds = outlineUnits.value.flatMap((unit) => unit.los.map((lo) => lo.id));
  const unitIds = outlineUnits.value.map((unit) => unit.id);
  if (loIds.length + unitIds.length === 0) return false;
  return (
    unitIds.every((id) => outlineSelectedUnits.value[id]) &&
    loIds.every((id) => outlineSelected.value[id])
  );
});

function toggleOutlineSelectAll(): void {
  if (outlineAllSelected.value) {
    outlineSelected.value = {};
    outlineSelectedUnits.value = {};
    return;
  }
  const nextLo: Record<string, boolean> = {};
  for (const unit of outlineUnits.value) for (const lo of unit.los) nextLo[lo.id] = true;
  const nextUnit: Record<string, boolean> = {};
  for (const unit of outlineUnits.value) nextUnit[unit.id] = true;
  outlineSelected.value = nextLo;
  outlineSelectedUnits.value = nextUnit;
}

/** 多选删除：逐个删除勾选的单元（连同其下知识点）和知识点，不弹 msgbox，结果用 toast 提示 */
async function deleteSelectedOutline(): Promise<void> {
  const unitIds = outlineSelectedUnitIds.value;
  const loIds = outlineSelectedIds.value;
  if (unitIds.length + loIds.length === 0) return;
  await withActionBusy('outline-delete-selected', async () => {
    error.value = '';
    let done = 0;
    let failed = 0;
    for (const id of unitIds) {
      try {
        await api(`/admin/units/${id}`, { method: 'DELETE' });
        done += 1;
      } catch {
        failed += 1;
      }
    }
    for (const id of loIds) {
      try {
        await api(`/admin/los/${id}`, { method: 'DELETE' });
        done += 1;
        if (outlineEditingId.value === id) outlineEditingId.value = null;
      } catch {
        failed += 1;
      }
    }
    outlineSelected.value = {};
    outlineSelectedUnits.value = {};
    await reloadOutline();
    if (failed > 0) showToast(`已删除 ${done} 个，${failed} 个删除失败。`, 'error');
    else showToast(`已删除 ${done} 项。`);
  });
}

/** 删除一个知识点：不弹 msgbox，结果用 toast 提示 */
async function deleteLo(lo: OutlineLo): Promise<void> {
  await withActionBusy(`lo-del-${lo.id}`, async () => {
    error.value = '';
    try {
      await api(`/admin/los/${lo.id}`, { method: 'DELETE' });
      if (outlineEditingId.value === lo.id) outlineEditingId.value = null;
      const next = { ...outlineSelected.value };
      delete next[lo.id];
      outlineSelected.value = next;
      await reloadOutline();
      showToast(`已删除知识点 ${lo.code}。`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败', 'error');
    }
  });
}

/** M13 第一步：代码命中索引 → 抓主页 → 取 syllabus PDF → 存 R2 */
async function startBuild(): Promise<void> {
  await runCard('build-main', '正在抓取主页与 syllabus PDF…', async () => {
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
    buildTab.value = 'status';
    return '建档任务已创建，PDF 已存 R2。';
  });
  buildBusy.value = '';
}

/** M13 第二步：浏览器 pdf.js 解析 PDF 文本，只填入文本框，不生成草稿 */
async function parseBuildPdf(): Promise<void> {
  if (!buildJob.value) return;
  await runCard('build-main', '浏览器正在解析 PDF…', async () => {
    buildBusy.value = '浏览器正在解析 PDF…';
    const response = await fetch(`/api/v1/admin/subjects/build/${buildJob.value?.id}/file`, { credentials: 'include' });
    if (!response.ok) throw new Error(`取回 PDF 失败（HTTP ${response.status}）`);
    const text = await extractPdfText(await response.arrayBuffer());
    buildText.value = text;
    message.value = 'PDF 已解析为文本，请检查或手工修正后点「生成草稿」。';
    return 'PDF 已解析为文本，请检查后点「生成草稿」。';
  });
  buildBusy.value = '';
}

/** 手工修正文本后点「生成草稿」（pdf.js 不可用时的退路） */
async function submitBuildText(): Promise<void> {
  if (!buildJob.value) return;
  await runCard('build-main', '服务端提取结构化字段…', async () => {
    buildBusy.value = '服务端提取结构化字段…';
    const data = await api<{ draft: BuildDraft; counts: Record<string, number> }>(
      `/admin/subjects/build/${buildJob.value?.id}/draft`,
      { method: 'POST', json: { text: buildText.value } },
    );
    const detail = await api<{ job: BuildJob }>(`/admin/subjects/build/${buildJob.value?.id}`);
    syncBuildForm(detail.job);
    message.value = `草稿已生成：单元 ${data.counts.units}，知识点 ${data.counts.los}，试卷 ${data.counts.papers}，卷组 ${data.counts.paper_combos}。请核对待发布清单后发布。`;
    return `已生成草稿：单元 ${data.counts.units}、知识点 ${data.counts.los}、试卷 ${data.counts.papers}、卷组 ${data.counts.paper_combos}。`;
  });
  buildBusy.value = '';
}

function addBuildCombo(): void {
  buildCombos.value.push({ qualification: 'AS', papers: 'P1,P2' });
}

function removeBuildCombo(index: number): void {
  buildCombos.value.splice(index, 1);
}

function buildDraftPayload() {
  const paperCombos = buildCombos.value
    .map((combo) => ({
      qualification: combo.qualification,
      papers: combo.papers
        .split(',')
        .map((paper) => paper.trim().toUpperCase())
        .filter(Boolean),
    }))
    .filter((combo) => combo.papers.length > 0);
  const units = buildUnits.value
    .map((unit, index) => ({
      key: unit.key.trim() || String(index + 1),
      title_en: unit.title_en.trim(),
      title_zh: unit.title_zh.trim() || undefined,
      order_index: Number(unit.order_index ?? index + 1),
      los: unit.los
        .filter((lo) => lo.code.trim() && lo.title_en.trim())
        .map((lo) => ({
          code: lo.code.trim(),
          title_en: lo.title_en.trim(),
          title_zh: lo.title_zh.trim() || undefined,
          ...(lo.tier_scope ? { tier_scope: lo.tier_scope } : {}),
          ...(lo.content_stage ? { content_stage: lo.content_stage } : {}),
          ...(lo.content_en ? { content_en: lo.content_en } : {}),
        })),
    }))
    .filter((unit) => unit.title_en);
  return {
    syllabus_version: buildVersion.value.trim()
      ? {
          version: buildVersion.value.trim(),
          exam_years: buildExamYears.value
            .split(',')
            .map((year) => year.trim())
            .filter(Boolean),
        }
      : undefined,
    units,
    paper_combos: paperCombos,
  };
}

/** 保存并发布：先保存当前修改到草稿，再写入正式表（新 LO 仍是 pending） */
async function publishBuild(): Promise<void> {
  const job = buildJob.value;
  if (!job) return;
  await guard(async () => {
    await api<{ draft: BuildDraft }>(`/admin/subjects/build/${job.id}`, {
      method: 'PATCH',
      json: buildDraftPayload(),
    });
    const data = await api<Record<string, unknown>>(`/admin/subjects/build/${job.id}/publish`, {
      method: 'POST',
    });
    message.value = `已发布：${JSON.stringify(data)}`;
    const detail = await api<{ job: BuildJob }>(`/admin/subjects/build/${job.id}`);
    syncBuildForm(detail.job);
    outlineCode.value = detail.job.subject_code;
    await reloadOutline();
    message.value = `${message.value} 可在下方「管理知识点」中把新知识点设为通过。`;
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
  await withActionBusy(`paper-del-${id}`, async () => {
    await guard(async () => {
      const data = await api<{ drafts_deleted: number }>(`/papers/${id}`, { method: 'DELETE' });
      message.value = `已删除快照与派生草稿（草稿 ${data.drafts_deleted} 条）。`;
      await loadPapers();
    });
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
    <div class="admin-head">
      <h1>管理后台</h1>
    </div>
    <p v-if="!currentUser" class="muted small">未登录。请在右上角登录管理员账号。</p>
    <p v-else-if="!isAdmin" class="badge bad">当前角色 {{ currentUser.role }} 无管理权限（仅 admin 可操作）。</p>

    <div class="tabs">
      <button class="tab" :class="{ active: tab === 'build' }" type="button" @click="tab = 'build'">科目建档</button>
      <button class="tab" :class="{ active: tab === 'vocab' }" type="button" @click="tab = 'vocab'; loadVocab()">词汇管理</button>
      <button class="tab" :class="{ active: tab === 'questions' }" type="button" @click="tab = 'questions'">题库管理</button>
      <button class="tab" :class="{ active: tab === 'ai' }" type="button" @click="tab = 'ai'; loadAiDrafts()">AI 批改</button>
      <button class="tab" :class="{ active: tab === 'llm' }" type="button" @click="tab = 'llm'">LLM 配置</button>
    </div>

    <p v-if="error" class="badge bad">{{ error }}</p>

    <template v-if="tab === 'questions'">
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('q-new')">
          <span>{{ expandedSections['q-new'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">新建题目</span>
        </button>
        <template v-if="expandedSections['q-new']">
        <div class="form-grid">
          <label>
            科目
            <select v-model="newQuestion.subject_id" class="input">
              <option v-for="subject in subjects" :key="subject.id" :value="subject.id">{{ subject.code }}{{ subject.name_en ? ' · ' + subject.name_en : '' }}</option>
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
            题目分类
            <select v-model="newQuestion.question_kind" class="input">
              <option value="practice">练习题</option>
              <option value="past_paper">真题</option>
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
        </template>
      </div>

      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('q-import')">
          <span>{{ expandedSections['q-import'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">导入题库</span>
        </button>
        <template v-if="expandedSections['q-import']">
        <p class="small muted">
          四种入口：导入 PDF、导入图片 OCR、导入 Excel、导入网址解析。所有入口只产出待发布草稿，审核通过才进题库。
        </p>
          <div class="form-grid">
            <label>
              科目
              <select v-model="importSubject" class="input" @change="loadImportUnits">
                <option v-for="item in subjectOptionsWith(importSubject)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
              </select>
            </label>
            <label>
              题目分类
              <select v-model="importKind" class="input">
                <option value="practice">练习题</option>
                <option value="past_paper">真题</option>
              </select>
            </label>
          </div>
          <div class="tabs">
            <button class="tab" :class="{ active: importMode === 'pdf' }" type="button" @click="importMode = 'pdf'">导入 PDF</button>
            <button class="tab" :class="{ active: importMode === 'ocr' }" type="button" @click="importMode = 'ocr'">导入图片 OCR</button>
            <button class="tab" :class="{ active: importMode === 'excel' }" type="button" @click="importMode = 'excel'">导入 Excel</button>
            <button class="tab" :class="{ active: importMode === 'url' }" type="button" @click="importMode = 'url'">导入网址解析</button>
            <button class="tab" :class="{ active: importMode === 'drafts' }" type="button" @click="importMode = 'drafts'">待发布题目草稿（{{ questionDrafts.length }}）</button>
          </div>

          <label v-if="importMode === 'pdf'" class="block">
            PDF（≤5MB，只留存原始文件到 R2）
            <input class="input" type="file" accept="application/pdf" @change="uploadFile" />
          </label>
          <p v-if="importMode === 'pdf' && uploadJobId" class="small muted">已上传 job：{{ uploadJobId }}。PDF 文本请在本地/浏览器提取后粘贴到下方文本框，再点「解析为草稿」。</p>

          <label v-if="importMode === 'ocr'" class="block">
            图片 OCR（浏览器本地识别英文，需联网加载引擎）
            <input class="input" type="file" accept="image/*" :disabled="ocrBusy" @change="runOcr" />
          </label>
          <p v-if="importMode === 'ocr' && ocrBusy" class="small muted">识别中：{{ ocrStatus }}</p>
          <p v-else-if="importMode === 'ocr' && ocrConfidence !== null" class="small muted">上次 OCR 置信度：{{ ocrConfidence }}%</p>

          <div v-if="importMode === 'url'" class="btn-row">
            <input v-model="importUrl" class="input" placeholder="网页 URL（如校长/题库页面）" />
            <button class="btn" type="button" :disabled="!importUrl.trim()" @click="submitUrl('question')">从网页解析为草稿</button>
          </div>
          <template v-if="importMode === 'pdf' || importMode === 'ocr'">
            <label class="block">
              文本内容
              <textarea v-model="importText" class="input textarea big" placeholder="题干 / 选项 / Answer / Mark scheme / (2 marks)" />
            </label>
            <div class="btn-row">
              <button class="btn primary" type="button" :disabled="!importText.trim()" @click="submitText('question')">解析为草稿</button>
            </div>
          </template>

          <template v-if="importMode === 'excel'">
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
          </template>

          <p v-if="busyFor('q-import')" class="small card-busy" role="status">{{ busyFor('q-import') }}</p>
          <p v-if="lastResult('q-import')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('q-import') }">{{ lastResult('q-import') }}</p>

          <template v-if="importMode === 'drafts'">
            <div class="btn-row">
              <button class="btn ghost" type="button" @click="loadDrafts">刷新草稿</button>
            </div>
            <p v-if="questionDrafts.length === 0" class="muted small">暂无待发布草稿。</p>
            <div v-for="draft in questionDrafts" :key="draft.id" class="draft-item">
              <div class="small muted">{{ draft.id }} · {{ draft.draft_type }} · {{ draft.payload?.source_type === 'past_paper' ? '真题' : '练习题' }} · job {{ draft.job_id }}</div>
              <pre class="payload">{{ JSON.stringify(draft.payload, null, 2) }}</pre>
              <div class="btn-row">
                <button class="btn primary" type="button" @click="reviewDraft(draft, 'approve')">通过入库</button>
                <button class="btn ghost" type="button" @click="reviewDraft(draft, 'reject')">驳回</button>
              </div>
            </div>
          </template>
        </template>
      </div>

      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('p-fetch')">
          <span>{{ expandedSections['p-fetch'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">真题抓取</span>
        </button>
        <template v-if="expandedSections['p-fetch']">
        <p class="small muted">
          版权红线：禁止自动批量抓取。这里只支持管理员逐份手动触发；必须勾选合规声明；每次抓取写入
          paper_fetch_jobs（操作人 / 时间 / URL / R2 key / hash / 声明），原文仅管理员可取，可一键删除。
        </p>
        <div class="form-grid">
          <label>科目代码
            <select v-model="paperSubject" class="input">
              <option v-for="item in subjectOptionsWith(paperSubject)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
            </select>
          </label>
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
        </template>
      </div>

      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('p-jobs')">
          <span>{{ expandedSections['p-jobs'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">抓取留痕（{{ paperJobs.length }}）</span>
        </button>
        <template v-if="expandedSections['p-jobs']">
        <p v-if="paperJobs.length === 0" class="muted small">暂无抓取记录。</p>
        <div v-for="job in paperJobs" :key="job.id" class="draft-item">
          <div class="small muted">
            {{ job.id }} · {{ job.subject_code }} · {{ job.created_at }} · {{ job.size_bytes ?? 0 }} bytes
          </div>
          <p class="small">{{ job.file_name ?? job.source_url }}</p>
          <div class="btn-row">
            <a class="btn ghost" :href="`/api/v1/papers/${job.id}/file`" target="_blank" rel="noreferrer">管理员查看</a>
            <button class="btn ghost" type="button" :disabled="isActionBusy(`paper-del-${job.id}`)" @click="deletePaper(job.id)">
              {{ isActionBusy(`paper-del-${job.id}`) ? '删除中…' : '删除快照' }}
            </button>
          </div>
        </div>
        </template>
      </div>

      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('q-pending')">
          <span>{{ expandedSections['q-pending'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">审核题目（{{ pendingQuestions.length }}）</span>
        </button>
        <template v-if="expandedSections['q-pending']">
          <p v-if="pendingQuestions.length === 0" class="muted small">没有待审核题目。</p>
          <div v-else class="btn-row">
            <button class="btn" type="button" @click="toggleQuestionSelectAll">
              {{ questionAllSelected ? '取消全选' : '全选' }}
            </button>
            <button class="btn primary" type="button" :disabled="questionSelectedIds.length === 0" @click="reviewSelectedQuestions('approved')">
              通过所选（{{ questionSelectedIds.length }}）
            </button>
            <button class="btn ghost" type="button" :disabled="questionSelectedIds.length === 0 || isActionBusy('q-reject')" @click="reviewSelectedQuestions('rejected')">
              {{ isActionBusy('q-reject') ? '删除中…' : `删除所选（${questionSelectedIds.length}）` }}
            </button>
          </div>
          <div v-for="group in pendingQuestionsBySubject" :key="group.subjectId" class="card" style="margin-top: 0.5rem;">
            <button class="card-toggle" type="button" @click="togglePendingSubject(group.subjectId)">
              <span>{{ pendingSubjectExpanded[group.subjectId] ? '▾' : '▸' }}</span>
              <span class="card-toggle-title">{{ group.code }}（{{ group.questions.length }}）</span>
            </button>
            <template v-if="pendingSubjectExpanded[group.subjectId]">
              <label class="small" style="display: inline-flex; align-items: center; gap: 4px; margin: 4px 0;">
                <input
                  type="checkbox"
                  :checked="subjectAllSelected(group.questions)"
                  @change="toggleSubjectSelectAll(group.questions)"
                />
                全选本科目（{{ subjectSelectedCount(group.questions) }}/{{ group.questions.length }}）
              </label>
              <div v-for="question in group.questions" :key="question.id" class="draft-item">
                <div class="small muted">
                  <input
                    type="checkbox"
                    :checked="!!questionSelected[question.id]"
                    :aria-label="`选择题目 ${question.id}`"
                    @change="toggleQuestionSelect(question.id)"
                  />
                  {{ question.id }} · {{ question.source_type === 'past_paper' ? '真题' : '练习题' }} · {{ question.question_type }} · {{ question.marks_max }} 分 · {{ question.paper_type }}
                </div>
                <p class="small">{{ question.stem_en }}</p>
                <p class="small muted">{{ question.stem_zh }}</p>
                <div class="btn-row">
                  <button class="btn primary" type="button" @click="reviewQuestion(question.id, 'approved')">通过</button>
                  <button class="btn ghost" type="button" @click="reviewQuestion(question.id, 'rejected')">驳回</button>
                </div>
              </div>
            </template>
          </div>
        </template>
      </div>
    </template>

    <template v-if="tab === 'build'">
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('build-index')">
          <span>{{ expandedSections['build-index'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">代码索引</span>
        </button>
        <template v-if="expandedSections['build-index']">
          <p class="small muted">抓取 sitemap 建立代码索引（只建索引，不抓内容，不抓真题）。</p>
          <div class="btn-row">
            <input v-model="buildIndexUrl" class="input flex-1" type="url" aria-label="sitemap URL" placeholder="https://www.cambridgeinternational.org/sitemap_seo.xml" />
            <button class="btn primary" type="button" :disabled="isRunning || !buildIndexUrl.trim()" @click="buildIndex">开始建索引</button>
          </div>
          <p v-if="busyFor('build-index')" class="small card-busy" role="status">{{ busyFor('build-index') }}</p>
          <p v-if="lastResult('build-index')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('build-index') }">{{ lastResult('build-index') }}</p>
        </template>
      </div>

      <div class="tabs">
        <button class="tab" :class="{ active: buildMode === 'main' }" type="button" @click="buildMode = 'main'">大纲知识点提取</button>
        <button class="tab" :class="{ active: buildMode === 'import' }" type="button" @click="buildMode = 'import'">补充知识点提取</button>
        <button class="tab" :class="{ active: buildMode === 'drafts' }" type="button" @click="buildMode = 'drafts'">待发布清单（{{ loDrafts.length }}）</button>
        <button class="tab" :class="{ active: buildMode === 'outline' }" type="button" @click="buildMode = 'outline'">管理知识点</button>
      </div>
      <div class="card">
        <template v-if="buildMode === 'main'">
        <p class="small muted">
          输入代码 → 索引命中 → 抓主页 → 取 syllabus PDF（只存 R2，不搬运正文）→ 浏览器 pdf.js 按版面坐标解析 → 生成草稿 →
          待审核卷组 → 发布。支持剑桥新版 C1.1 / E1.1 编号与 Paper 表格；新知识点默认 pending，审核后才对学生可见。
        </p>
        <div class="build-main-row">
          <label class="build-combo-field">
            科目代码
            <select v-model="buildCode" class="input">
              <option v-for="item in subjectOptionsWith(buildCode)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
            </select>
          </label>
          <label class="build-combo-field">主页 URL（可空）<input v-model="buildHomepage" class="input" placeholder="索引无 canonical_url 时填写" /></label>
          <label class="build-combo-field">Syllabus PDF URL（可空）<input v-model="buildSyllabus" class="input" placeholder="主页找不到 PDF 时直接给地址" /></label>
          <label class="build-combo-field">版本号（可空）<input v-model="buildVersion" class="input" placeholder="2026-2028" /></label>
          <button class="btn primary build-row-btn" type="button" :disabled="isRunning" @click="startBuild">开始提取</button>
        </div>
        <p v-if="busyFor('build-main')" class="small card-busy" role="status">{{ busyFor('build-main') }}</p>
        <p v-if="lastResult('build-main')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('build-main') }">{{ lastResult('build-main') }}</p>

        <template v-if="buildJob">
        <div class="tabs">
          <button
            v-for="item in buildTabs"
            :key="item.key"
            class="tab"
            :class="{ active: buildTab === item.key }"
            type="button"
            @click="buildTab = item.key"
          >
            {{ item.label }}
          </button>
        </div>

        <template v-if="buildTab === 'status'">
        <p class="small muted">任务 {{ buildJob.subject_code }} · 状态 {{ buildJob.status }}</p>
        <p class="small muted">{{ buildJob.syllabus_url }}</p>
        <p class="small muted">下一步：点「解析 PDF」→ 检查文本 → 点「生成草稿」。</p>
        <div class="btn-row">
          <button class="btn" type="button" :disabled="!!buildBusy" @click="parseBuildPdf">解析PDF</button>
          <button class="btn" type="button" :disabled="!buildText.trim() || !!buildBusy" @click="submitBuildText">
            生成草稿
          </button>
          <a v-if="buildJob.syllabus_url" class="btn ghost" :href="buildJob.syllabus_url" target="_blank" rel="noreferrer">查看 PDF</a>
        </div>
        <label class="block">
          解析文本（可手工修正后重新生成）
          <textarea v-model="buildText" class="input textarea big" placeholder="pdf.js 抽取的文本" />
        </label>
        </template>

        <template v-if="buildTab === 'draft'">
          <template v-if="buildJob.confirmed || buildJob.draft">
          <div class="form-grid">
            <label>版本号<input v-model="buildVersion" class="input" /></label>
            <label>考试年份（逗号分隔）<input v-model="buildExamYears" class="input" /></label>
          </div>
          <h3>待发布清单</h3>
          <p class="small muted">解析结果可以直接增删改；标题留空的单元或知识点会在保存时忽略。已存在的同顺序单元和同编号知识点会更新，不会重复创建。点击单元行或知识点行选中，再用上方按钮编辑或删除。</p>
          <div class="btn-row">
            <button class="btn" type="button" @click="addBuildUnit">新增单元</button>
            <button class="btn" type="button" :disabled="!buildSelected" @click="addBuildLo">新增知识点</button>
            <button class="btn" type="button" :disabled="!buildSelected" @click="editBuildSelected">编辑</button>
            <button class="btn ghost danger" type="button" :disabled="!buildSelected" @click="deleteBuildSelected">删除</button>
          </div>
          <p v-if="buildUnits.length === 0" class="small muted">暂无单元，点「新增单元」添加。</p>
          <div v-for="(unit, unitIndex) in buildUnits" :key="unitIndex" class="build-unit">
            <div
              class="build-unit-head"
              :class="{ selected: isBuildSelected(unitIndex) }"
              role="button"
              tabindex="0"
              @click="toggleBuildUnit(unitIndex)"
              @keydown.enter="toggleBuildUnit(unitIndex)"
            >
              <span>{{ buildUnitOpen[unitIndex] ? '▾' : '▸' }}</span>
              <strong>Unit {{ unit.order_index }} · {{ unit.title_en || '（未命名单元）' }}</strong>
              <span class="small muted">（{{ unit.los.length }} 个知识点）</span>
            </div>
            <div v-if="isBuildEditing(unitIndex)" class="form-grid build-unit-edit">
              <label>单元顺序<input v-model.number="unit.order_index" class="input" type="number" min="0" /></label>
              <label>单元标题（英文）<input v-model="unit.title_en" class="input" /></label>
              <label>单元标题（中文，可空）<input v-model="unit.title_zh" class="input" /></label>
            </div>
            <div v-if="buildUnitOpen[unitIndex]" class="build-table-wrap">
              <table class="build-lo-table">
                <thead>
                  <tr>
                    <th>知识点编号</th>
                    <th>标题（英文）</th>
                    <th>标题（中文）</th>
                    <th>内容（Notes and examples）</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(lo, loIndex) in unit.los"
                    :key="loIndex"
                    :class="{ selected: isBuildSelected(unitIndex, loIndex) }"
                    @click="selectBuildRow(unitIndex, loIndex)"
                  >
                    <template v-if="isBuildEditing(unitIndex, loIndex)">
                      <td><input v-model="lo.code" class="input" :placeholder="`${buildJob.subject_code}.1.1`" /></td>
                      <td><input v-model="lo.title_en" class="input" /></td>
                      <td><input v-model="lo.title_zh" class="input" /></td>
                      <td><textarea v-model="lo.content_en" class="input build-content-edit" placeholder="Notes and examples" /></td>
                    </template>
                    <template v-else>
                      <td class="build-col-code">{{ lo.code }}</td>
                      <td>{{ lo.title_en }}</td>
                      <td>{{ lo.title_zh || '—' }}</td>
                      <td class="build-lo-content">{{ lo.content_en || '—' }}</td>
                    </template>
                  </tr>
                  <tr v-if="unit.los.length === 0">
                    <td colspan="4" class="small muted">暂无知识点</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          </template>
          <p v-else class="small muted">还没有草稿。在「任务状态」里点「解析 PDF」，再点「生成草稿」。</p>
        </template>

        <template v-if="buildTab === 'combos'">
          <h3>待发布卷组</h3>
          <p class="small muted">卷组 = 某个资格（IGCSE / AS / A_LEVEL）考哪些试卷的组合，例如「AS：P1,P2」。不是每个科目都需要卷组：不需要可以全部删除（留空）。解析生成草稿时会自动带出索引里已有的卷组，可在这里修改、新增或删除；发布时按资格整体替换卷组。A2 不是独立资格，不能出现在卷组里；卷组引用的试卷必须先在试卷表存在。</p>
          <div class="btn-row">
            <button class="btn ghost" type="button" @click="addBuildCombo">新增卷组</button>
          </div>
          <div v-for="(combo, index) in buildCombos" :key="index" class="build-combo-row">
            <label class="build-combo-field">
              资格
              <select v-model="combo.qualification" class="input">
                <option value="IGCSE">IGCSE</option>
                <option value="AS">AS</option>
                <option value="A_LEVEL">A_LEVEL</option>
                <option value="O_LEVEL">O_LEVEL</option>
              </select>
            </label>
            <label class="build-combo-field">试卷（逗号分隔）<input v-model="combo.papers" class="input" placeholder="P1,P2" /></label>
            <button class="btn ghost" type="button" @click="removeBuildCombo(index)">删除</button>
          </div>
          <div class="btn-row">
            <button
              class="btn primary"
              type="button"
              :disabled="!!buildBusy || buildJob.status === 'published'"
              @click="publishBuild"
            >
              保存并发布
            </button>
          </div>
        </template>
        </template>
        </template>

        <template v-if="buildMode === 'import'">
          <p class="small muted">
            用来零散补充或修订科目大纲里的单个知识点（LO），不用于整份大纲建档。流程：选科目 → 填网页 URL 点「网页解析」把网页正文填入文本框，或直接粘贴文本（每块之间空一行）→ 点「生成草稿」：每块生成一条待审核草稿，第一行当作英文标题，整块内容当作正文。在「待发布清单」里给每条草稿选「所属单元」、填「知识点编号」（如 0580.1.4），点「通过入库」才会写入科目大纲，「驳回」则丢弃。新写入的知识点默认是 pending，学生看不到，要到「管理知识点」里点「通过」或「通过审核」才对页面上线。注意：网页解析只抓网页，不解析 PDF；整份 0580 大纲请用上面的「大纲知识点提取」。
          </p>
          <div class="build-import-row">
            <label class="build-combo-field">
              科目
              <select v-model="importSubject" class="input" @change="loadImportUnits">
                <option v-for="item in subjectOptionsWith(importSubject)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
              </select>
            </label>
            <label class="build-combo-field">
              网页 URL（含知识点/大纲）
              <input v-model="importUrl" class="input" placeholder="https://..." />
            </label>
            <button class="btn" type="button" :disabled="!importUrl.trim() || isRunning" @click="fetchImportUrl">网页解析</button>
            <button class="btn primary" type="button" :disabled="!importText.trim() || isRunning" @click="submitText('lo')">生成草稿</button>
          </div>
          <p v-if="busyFor('build-import-lo')" class="small card-busy" role="status">{{ busyFor('build-import-lo') }}</p>
          <p v-if="lastResult('build-import-lo')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('build-import-lo') }">{{ lastResult('build-import-lo') }}</p>
          <label class="block">
            文本内容
            <textarea v-model="importText" class="input textarea big" placeholder="知识点编号 / 标题 / 正文" />
          </label>
        </template>

        <template v-if="buildMode === 'drafts'">
          <p v-if="loDrafts.length === 0" class="muted small">暂无待发布草稿。</p>
          <template v-else>
            <p class="small muted">按 job 分组，默认折叠；点组标题展开后，勾选前面的框多选，再点「通过所选」或「删除所选」。</p>
            <div class="btn-row">
              <button class="btn" type="button" @click="toggleLoSelectAll">{{ loAllSelected ? '取消全选' : '全选' }}</button>
              <button
                class="btn primary"
                type="button"
                :disabled="loSelectedIds.length === 0 || isRunning"
                @click="reviewLoDrafts(loSelectedIds, 'approve')"
              >
                通过所选（{{ loSelectedIds.length }}）
              </button>
              <button
                class="btn ghost"
                type="button"
                :disabled="loSelectedIds.length === 0 || isRunning || isActionBusy('lo-reject')"
                @click="reviewLoDrafts(loSelectedIds, 'reject')"
              >
                {{ isActionBusy('lo-reject') ? '删除中…' : `删除所选（${loSelectedIds.length}）` }}
              </button>
            </div>
            <div v-for="group in loDraftGroups" :key="group.key" class="draft-item">
              <div
                class="build-unit-head"
                role="button"
                tabindex="0"
                @click="toggleLoGroup(group.key)"
                @keydown.enter="toggleLoGroup(group.key)"
              >
                <span>{{ loGroupOpen[group.key] ? '▾' : '▸' }}</span>
                <strong>job {{ group.key }}</strong>
                <span class="small muted">（{{ group.drafts.length }} 条）</span>
              </div>
              <template v-if="loGroupOpen[group.key]">
                <div v-for="draft in group.drafts" :key="draft.id" class="draft-item">
                  <div class="btn-row" style="margin-top: 0;">
                    <input
                      type="checkbox"
                      :checked="!!loSelected[draft.id]"
                      :aria-label="`选择草稿 ${draft.id}`"
                      @change="toggleLoSelect(draft.id)"
                    />
                    <span class="small muted">{{ draft.id }} · {{ draft.draft_type }} · {{ draft.payload?.source_type === 'past_paper' ? '真题' : '练习题' }} · job {{ draft.job_id }}</span>
                  </div>
                  <label class="block">
                    JSON 内容（可修改）
                    <textarea v-model="loPayloadEdit[draft.id]" class="input textarea" spellcheck="false" />
                  </label>
                  <div v-if="draft.draft_type === 'lo' && loReview[draft.id]" class="form-grid">
                    <label>
                      所属单元
                      <select v-model="loReview[draft.id].unit_id" class="input">
                        <option value="">请选择单元</option>
                        <option v-for="unit in importUnits" :key="unit.id" :value="unit.id">{{ unit.title_en }}</option>
                      </select>
                    </label>
                    <label>
                      知识点编号
                      <input v-model="loReview[draft.id].code" class="input" :placeholder="`${importSubject}.1.4`" />
                    </label>
                  </div>
                </div>
              </template>
            </div>
          </template>
        </template>

        <template v-if="buildMode === 'outline'">
        <p v-if="busyFor('build-outline')" class="small card-busy" role="status">{{ busyFor('build-outline') }}</p>
        <p v-if="lastResult('build-outline')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('build-outline') }">{{ lastResult('build-outline') }}</p>
        <p class="small muted">
          发布后的新知识点默认 pending，学生看不到。在这里查看科目大纲，逐个点「通过」，或点「通过审核」一次通过全部待审核知识点。
        </p>
        <div class="build-outline-row">
          <label class="build-combo-field">
            科目代码
            <select v-model="outlineCode" class="input">
              <option v-for="item in subjectOptionsWith(outlineCode)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
            </select>
          </label>
          <div class="btn-row outline-actions">
            <button class="btn" type="button" @click="loadOutline">刷新大纲</button>
            <button class="btn" type="button" :disabled="!outlineCode.trim()" @click="approveAllLos">通过审核</button>
            <button class="btn" type="button" :disabled="outlineUnits.length === 0" @click="toggleOutlineSelectAll">
              {{ outlineAllSelected ? '取消全选' : '全选' }}
            </button>
            <button class="btn ghost danger" type="button" :disabled="outlineSelectedCount === 0 || isActionBusy('outline-delete-selected')" @click="deleteSelectedOutline">
              {{ isActionBusy('outline-delete-selected') ? '删除中…' : `删除所选（${outlineSelectedCount}）` }}
            </button>
          </div>
        </div>
        <p v-if="outlineUnits.length === 0" class="muted small">输入科目代码并点「刷新大纲」。</p>
        <div v-for="unit in outlineUnits" :key="unit.id" class="draft-item">
          <div class="btn-row">
            <input
              type="checkbox"
              :checked="!!outlineSelectedUnits[unit.id]"
              :aria-label="`选择单元 ${unit.title_en}`"
              @change="toggleOutlineSelectUnit(unit.id)"
            />
            <span class="small muted">
              {{ unit.title_en }}<span v-if="unit.title_zh"> · {{ unit.title_zh }}</span>
              （{{ unit.los.length }} 个知识点）
            </span>
          </div>
          <p v-if="unit.los.length === 0" class="small muted">该单元暂无知识点。</p>
          <div v-for="lo in unit.los" :key="lo.id" class="draft-item">
            <div class="btn-row">
              <input
                type="checkbox"
                :checked="!!outlineSelected[lo.id]"
                :aria-label="`选择知识点 ${lo.code}`"
                @change="toggleOutlineSelect(lo.id)"
              />
              <button class="btn ghost" type="button" :title="outlineOpenLo[lo.id] ? '收起正文' : '展开正文'" @click="toggleOutlineLo(lo.id)">
                {{ outlineOpenLo[lo.id] ? '▾' : '▸' }}
              </button>
              <span class="small">
                {{ lo.code }} · {{ lo.title_en }}
                <span v-if="lo.title_zh" class="muted"> / {{ lo.title_zh }}</span>
                <span v-if="lo.status !== 'approved'" class="badge warn">{{ lo.status }}</span>
              </span>
              <button v-if="lo.status !== 'approved'" class="btn primary" type="button" @click="approveLo(lo.id)">通过</button>
              <button class="btn ghost" type="button" @click="startEditLo(lo)">编辑</button>
              <button class="btn ghost danger" type="button" :disabled="isActionBusy(`lo-del-${lo.id}`)" @click="deleteLo(lo)">
                {{ isActionBusy(`lo-del-${lo.id}`) ? '删除中…' : '删除' }}
              </button>
            </div>
            <div v-if="outlineEditingId === lo.id" class="card">
              <div class="form-grid">
                <label>知识点编号<input v-model="outlineEdit.code" class="input" /></label>
                <label>标题（英文）<input v-model="outlineEdit.title_en" class="input" /></label>
                <label>标题（中文）<input v-model="outlineEdit.title_zh" class="input" /></label>
              </div>
              <label class="block">
                正文（英文）
                <textarea v-model="outlineEdit.content_en" class="input textarea big" />
              </label>
              <label class="block">
                正文（中文，可空）
                <textarea v-model="outlineEdit.content_zh" class="input textarea" />
              </label>
              <div class="btn-row">
                <button class="btn primary" type="button" @click="saveEditLo(lo.id)">保存</button>
                <button class="btn ghost" type="button" @click="cancelEditLo">取消</button>
              </div>
            </div>
            <div v-else-if="outlineOpenLo[lo.id]" class="card">
              <pre v-if="lo.content_en" class="payload">{{ lo.content_en }}</pre>
              <p v-else class="small muted">暂无正文。</p>
              <p v-if="lo.content_zh" class="small">{{ lo.content_zh }}</p>
            </div>
          </div>
        </div>
        </template>
      </div>
    </template>

    <template v-if="tab === 'ai'">
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('a-drafts')">
          <span>{{ expandedSections['a-drafts'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">AI 批改（{{ aiDrafts.length }}）</span>
        </button>
        <template v-if="expandedSections['a-drafts']">
        <p class="small muted">
          AI 只产出待发布草稿（ai_score_drafts）；只有人工点「确认写入」才会写 attempt_answers.marks_gained。
          弱模型不参与主观评分（AI_SCORE_UNAVAILABLE）。
        </p>
        <div class="btn-row">
          <button class="btn ghost" type="button" @click="loadAiDrafts">刷新人工确认</button>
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
        </template>
      </div>
    </template>

    <template v-if="tab === 'vocab'">
      <!-- 提取术语 + 待校对词条 -->
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('v-extract')">
          <span>{{ expandedSections['v-extract'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">提取术语</span>
        </button>
        <template v-if="expandedSections['v-extract']">
        <div class="build-import-row">
          <label class="build-combo-field">
            科目代码
            <select v-model="vocabExtractCode" class="input">
              <option v-for="item in subjectOptionsWith(vocabExtractCode)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
            </select>
          </label>
          <label class="build-combo-field">
            链接地址（可空，填网页地址，不是 PDF）
            <input v-model="vocabExtractUrl" class="input" placeholder="https://..." />
          </label>
          <button class="btn primary build-row-btn" type="button" :disabled="!!busyFor('v-extract')" @click="extractVocab">提取术语</button>
        </div>
        <p class="small muted">填 HTML 页面地址，不是 PDF。填了只抓取该网页文本抽取术语；留空则扫描该科目的大纲与题目。</p>
        <p v-if="busyFor('v-extract')" class="small card-busy" role="status">{{ busyFor('v-extract') }}</p>
        <p v-if="lastResult('v-extract')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('v-extract') }">{{ lastResult('v-extract') }}</p>
        <p class="small muted">新增词条是 pending，需要到下方「待校对词条」点「通过」才对页面上线；新增例句挂在对应词条的出处里。</p>
        </template>
      </div>
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('v-import')">
          <span>{{ expandedSections['v-import'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">自定义导入词汇</span>
        </button>
        <template v-if="expandedSections['v-import']">
          <p class="small muted">
            支持 TXT / CSV / PDF / 图片 OCR。每行一个词条：英文,中文释义（也支持 Tab 分隔；CSV 可带表头 term_en,term_zh,definition_en,definition_zh,ipa）。导入分类可直接输入新名称。
          </p>
          <div class="form-grid">
            <label>
              导入分类（可新建）
              <input v-model="vocabImportCategory" class="input" list="vocab-category-list" placeholder="例如：雅思核心词 / 0460 地理术语" />
              <datalist id="vocab-category-list">
                <option v-for="cat in vocabCategories" :key="cat" :value="cat" />
              </datalist>
            </label>
            <label>
              绑定科目代码（可空）
              <select v-model="vocabImportSubject" class="input">
                <option value="">不绑定科目</option>
                <option v-for="item in subjectOptionsWith(vocabImportSubject)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
              </select>
            </label>
            <label>
              选择文件（TXT / CSV / PDF / 图片 OCR）
              <input class="input" type="file" accept=".txt,.csv,.pdf,image/*" :disabled="vocabImportBusy" @change="onVocabImportFile" />
            </label>
            <label>
              导入后状态
              <select v-model="vocabImportStatus" class="input">
                <option value="pending">进入待校对（pending）</option>
                <option value="approved">直接通过（approved，学生可见）</option>
              </select>
            </label>
          </div>
          <p v-if="vocabCategories.length > 0" class="small muted">已有分类：{{ vocabCategories.join('、') }}</p>
          <label class="block">
            词条文本（每行：英文,中文释义）
            <textarea v-model="vocabImportText" class="input textarea big" placeholder="abiotic factor,非生物因素&#10;biodiversity,生物多样性" />
          </label>
          <div class="btn-row">
            <button class="btn primary" type="button" :disabled="vocabImportBusy" @click="importVocab">{{ vocabImportBusy ? '导入中…' : '导入词汇' }}</button>
          </div>
          <p v-if="vocabImportResult" class="small" :class="vocabImportResult.includes('失败') ? 'card-result-error' : 'card-result'">{{ vocabImportResult }}</p>
        </template>
      </div>
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('v-pending')">
          <span>{{ expandedSections['v-pending'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">待校对词条（{{ pendingVocab.length }}）</span>
        </button>
        <template v-if="expandedSections['v-pending']">
        <p v-if="pendingVocab.length === 0" class="muted small">没有待校对词条。</p>
        <div v-else class="btn-row">
          <button class="btn" type="button" @click="toggleVocabSelectAll">
            {{ vocabAllSelected ? '取消全选' : '全选' }}
          </button>
          <button class="btn primary" type="button" :disabled="vocabSelectedIds.length === 0 || isActionBusy('vocab-approve-selected')" @click="approveSelectedVocab">
            {{ isActionBusy('vocab-approve-selected') ? '通过中…' : `通过所选（${vocabSelectedIds.length}）` }}
          </button>
          <button class="btn ghost danger" type="button" :disabled="vocabSelectedIds.length === 0 || isActionBusy('vocab-delete-selected')" @click="deleteSelectedVocab">
            {{ isActionBusy('vocab-delete-selected') ? '删除中…' : `删除所选（${vocabSelectedIds.length}）` }}
          </button>
        </div>
        <div v-for="item in pendingVocab" :key="item.id" class="draft-item">
          <div class="small muted">
            <input
              type="checkbox"
              :checked="!!vocabSelected[item.id]"
              :aria-label="`选择词条 ${item.id}`"
              @change="toggleVocabSelect(item.id)"
            />
            {{ item.id }} · {{ item.subject_code ?? '—' }} · {{ item.translation_status }}<span v-if="item.category"> · {{ item.category }}</span>
          </div>
          <p class="small"><strong>{{ item.term_en }}</strong> · {{ item.term_zh }}</p>
          <ul v-if="item.sources?.length" class="small muted vocab-examples">
            <li v-for="(src, i) in item.sources" :key="i">〔{{ src.source_type }}〕{{ src.excerpt_en }}</li>
          </ul>
        </div>
        </template>
      </div>

      <!-- 待删除词条：来自词汇表的删除申请，由 admin 审核 -->
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('v-delete')">
          <span>{{ expandedSections['v-delete'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">待删除词条（{{ pendingDeleteRequests.length }}）</span>
        </button>
        <template v-if="expandedSections['v-delete']">
        <p class="small muted">学生在词汇表点删除后先进这里，不真的删。点「删除」才会硬删（一并清理复习记录、例句来源与申请关联），点「驳回」则词条保留。</p>
        <p v-if="pendingDeleteRequests.length === 0" class="muted small">没有待删除词条。</p>
        <div v-else class="btn-row">
          <button class="btn" type="button" @click="toggleDeleteRequestSelectAll">
            {{ deleteRequestAllSelected ? '取消全选' : '全选' }}
          </button>
          <button class="btn ghost danger" type="button" :disabled="deleteRequestSelectedIds.length === 0 || isActionBusy('request-delete-selected')" @click="deleteSelectedDeleteRequests">
            {{ isActionBusy('request-delete-selected') ? '删除中…' : `删除所选（${deleteRequestSelectedIds.length}）` }}
          </button>
        </div>
        <div v-for="request in pendingDeleteRequests" :key="request.proposal_id" class="draft-item">
          <div class="small muted">
            <input
              type="checkbox"
              :checked="!!deleteRequestSelected[request.vocab_id]"
              :aria-label="`选择词条 ${request.vocab_id}`"
              @change="toggleDeleteRequestSelect(request.vocab_id)"
            />
            {{ request.vocab_id }} · {{ request.subject_code ?? '—' }} · 申请于 {{ request.created_at }}
            <span v-if="request.proposer_name"> · {{ request.proposer_name }}</span>
          </div>
          <p class="small"><strong>{{ request.term_en }}</strong> · {{ request.term_zh ?? '—' }}</p>
          <div class="btn-row">
            <button class="btn ghost danger" type="button" :disabled="isActionBusy(`request-del-${request.vocab_id}`)" @click="approveDeleteRequest(request)">
              {{ isActionBusy(`request-del-${request.vocab_id}`) ? '删除中…' : '删除' }}
            </button>
            <button class="btn ghost" type="button" @click="rejectDeleteRequest(request)">驳回</button>
          </div>
        </div>
        </template>
      </div>
    </template>

    <template v-if="tab === 'llm'">
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('l-list')">
          <span>{{ expandedSections['l-list'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">已配置 provider（{{ providers.length }}）</span>
        </button>
        <template v-if="expandedSections['l-list']">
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
              :disabled="provider.enabled || isActionBusy(`provider-del-${provider.id}`)"
              :title="provider.enabled ? '请先停用再删除' : '删除此 provider'"
              @click="removeProvider(provider)"
            >{{ isActionBusy(`provider-del-${provider.id}`) ? '删除中…' : '删除' }}</button>
            <button class="btn ghost" type="button" :disabled="testingIds.includes(provider.id)" @click="testProvider(provider)">
              {{ testingIds.includes(provider.id) ? '测试中…' : '测试' }}
            </button>
            <button class="btn ghost" type="button" @click="loadLogs">日志</button>
          </div>
        </div>
        <pre v-if="logs.length" class="payload">{{ JSON.stringify(logs.slice(0, 10), null, 2) }}</pre>
        </template>
      </div>

      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('l-form')">
          <span>{{ expandedSections['l-form'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">{{ editingProviderId ? '修改 provider' : '新增 provider' }}</span>
        </button>
        <template v-if="expandedSections['l-form']">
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
        </template>
      </div>
    </template>

    <!-- ============ toast ============ -->
    <div v-if="toast" class="toast" :class="{ error: toast.kind === 'error' }" role="status">{{ toast.text }}</div>
  </section>
</template>

<style scoped>
.card-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  border: none;
  background: none;
  font: inherit;
  font-size: 1.05rem;
  font-weight: 600;
  text-align: left;
  color: inherit;
  cursor: pointer;
  padding: 0;
}

.card-toggle-title {
  display: inline;
}

.vocab-examples {
  list-style: none;
  margin: 2px 0 0;
  padding: 0;
}

.vocab-examples li {
  overflow-wrap: anywhere;
  line-height: 1.5;
}

.build-unit {
  border: 1px solid #d9e2e8;
  border-radius: 6px;
  margin-top: 0.5rem;
}

.build-unit-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  cursor: pointer;
  user-select: none;
}

.build-unit-head.selected {
  background: #e6f2f4;
}

.build-unit-edit {
  padding: 0 10px 10px;
}

.build-table-wrap {
  overflow-x: auto;
  padding: 0 10px 10px;
}

.build-lo-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 0.9rem;
}

.build-lo-table th,
.build-lo-table td {
  border: 1px solid #d9e2e8;
  padding: 6px 8px;
  text-align: left;
  vertical-align: top;
  word-break: break-word;
}

.build-lo-table th {
  background: #f4f7f9;
  font-weight: 600;
}

.build-lo-table tbody tr {
  cursor: pointer;
}

.build-lo-table tbody tr.selected td {
  background: #e6f2f4;
}

.build-lo-table th:nth-child(1) { width: 14%; }
.build-lo-table th:nth-child(2) { width: 20%; }
.build-lo-table th:nth-child(3) { width: 16%; }
.build-lo-table th:nth-child(4) { width: 50%; }

.build-col-code {
  white-space: nowrap;
}

.build-lo-content {
  white-space: pre-wrap;
}

.build-content-edit {
  min-height: 120px;
  width: 100%;
  box-sizing: border-box;
  font: inherit;
  resize: vertical;
}

.build-combo-row {
  display: grid;
  grid-template-columns: 1fr 2fr auto;
  gap: 10px;
  align-items: end;
  margin-top: 0.75rem;
}

.build-combo-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
  color: var(--text-secondary, #666);
}

.build-main-row {
  display: grid;
  grid-template-columns: minmax(110px, 0.7fr) minmax(160px, 1.2fr) minmax(200px, 1.5fr) minmax(110px, 0.8fr) auto;
  gap: 10px;
  align-items: end;
  margin: 10px 0;
}

.build-import-row {
  display: grid;
  grid-template-columns: minmax(110px, 1fr) minmax(200px, 2fr) auto auto;
  gap: 10px;
  align-items: end;
  margin: 10px 0;
}

.build-row-btn {
  height: 36px;
}

.build-outline-row {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  flex-wrap: wrap;
  margin: 10px 0;
}

.build-outline-row .build-combo-field {
  width: 180px;
}

.outline-actions {
  margin-top: 0;
}

.admin-head {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 2.1rem;
  margin-bottom: 0.35rem;
}

.admin-head h1 {
  margin: 0;
}

/* 卡片内的执行状态（红）与结果（绿；失败时红） */
.card-busy {
  color: #b91c1c;
  font-weight: 600;
}

.card-result {
  color: #166534;
  font-weight: 600;
}

.card-result-error {
  color: #b91c1c;
}

.busy-indicator {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  background: #0f766e;
  color: #fff;
  padding: 0.4rem 0.85rem;
  border-radius: 999px;
  font-size: 0.8rem;
  white-space: nowrap;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.18);
  z-index: 65;
}
</style>
