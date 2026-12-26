<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api as rawApi, type ApiRequestInit } from '../api';
import AdminKnowledgeMappingsPage from './AdminKnowledgeMappingsPage.vue';
import { currentUser, refreshSession } from '../lib/session';
import { extractPdfText } from '../lib/pdfText';
import { recognizeImage } from '../lib/ocr';
import { parseVocabImportText, type VocabImportItem } from '../lib/vocabImportParse';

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
  ipa?: string | null;
  pos?: string | null;
  definition_en?: string | null;
  definition_zh?: string | null;
  subject_code: string | null;
  source_type?: string | null;
  category?: string | null;
  status: string;
  translation_status: string;
  /** 数据库插入顺序（rowid），用于「按单词顺序」排序待审核词条 */
  seq?: number | null;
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

type Tab = 'questions' | 'vocab' | 'llm' | 'build' | 'ai' | 'knowledge';
const tab = ref<Tab>('build');
const route = useRoute();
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
const approvedQuestions = ref<AdminQuestion[]>([]);
const manageSelected = ref<Record<string, boolean>>({});
const drafts = ref<DraftItem[]>([]);
/** 管理后台「词汇管理」下的子页签 */
const vocabTab = ref<'extract' | 'import' | 'review' | 'all' | 'delete' | 'tts'>('review');
const allVocab = ref<VocabItem[]>([]);
const pendingVocab = computed(() => allVocab.value.filter((item) => item.status === 'pending'));
/** 待删除词条（学生/管理员申请删除，admin 审核：真删或驳回） */
const pendingDeleteRequests = ref<Array<{
  proposal_id: string;
  vocab_id: string;
  term_en: string;
  term_zh: string | null;
  subject_code: string | null;
  source_type?: string | null;
  category?: string | null;
  proposer_name: string | null;
  created_at: string;
}>>([]);
const providers = ref<ProviderItem[]>([]);
const logs = ref<Array<Record<string, unknown>>>([]);
const llmStatus = ref<Record<string, { text: string; class: string }>>({});
const llmStatusClass = (key: string): string => llmStatus.value[key]?.class ?? 'llm-alert-empty';
const llmStatusText = (key: string): string => llmStatus.value[key]?.text ?? '';

const importText = ref('');
const importUrl = ref('');
const importSubject = ref('');
/** 导入题目分类：练习题 / 真题 */
const importKind = ref<'practice' | 'past_paper'>('practice');
/** 导入题库子页签：PDF / 图片 OCR / Excel / 网址解析 / 待发布草稿 */
const importMode = ref<'pdf' | 'ocr' | 'excel' | 'url' | 'drafts'>('pdf');
//** 题库管理子页签：new/import/paper/review */
const questionTab = ref<string>('review');
const isQuestionTab = (v: string): boolean => (questionTab.value as any) === v;














































































































































































































































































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
/** 是否显示修改 provider 的弹出框 */
const showProviderModal = ref(false);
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
  { key: 'draft' as const, label: '待审核清单' },
  { key: 'combos' as const, label: '待发布卷组' },
];
/** 科目建档子页签：大纲知识点提取 / 补充知识点提取 / 管理知识点 */
const buildMode = ref<'index' | 'main' | 'import' | 'outline'>('main');
/** 补充知识点提取的子标签：知识点提取 / 待审核清单 */
const importLoView = ref<'extract' | 'drafts'>('extract');
const buildUnits = ref<EditableUnit[]>([]);
/** 大纲知识点清单：单元默认折叠；点击行选中后，用公共按钮编辑/删除 */
const buildUnitOpen = ref<Record<number, boolean>>({});
const buildSelected = ref<{ unitIndex: number; loIndex: number | null } | null>(null);
/** 解析草稿多选删除：已勾选的草稿知识点（键：单元下标:知识点下标） */
const buildCheckedLos = ref<Record<string, boolean>>({});
const buildEditing = ref<{ unitIndex: number; loIndex: number | null } | null>(null);
const outlineCode = ref('0580');
const outlineUnits = ref<OutlineUnit[]>([]);
/** 已展开的单元 id（默认折叠） */
const outlineOpenUnit = ref<Record<string, boolean>>({});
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
/** 批量驳回进度：done 已处理条数，total 总条数；total=0 表示当前没有在删除 */
const loRejectProgress = ref<{ done: number; total: number }>({ done: 0, total: 0 });
/** 待发布清单：可修改的 JSON 文本（按草稿 id） */
const loPayloadEdit = ref<Record<string, string>>({});

/** 页面打开时，先加载 0580 已发布大纲的顺序和状态，并恢复该科目最近的建档任务 */
onMounted(() => {
  void loadOutline();
  void restoreBuildJob(true);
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
    const [pendingData, approvedData] = await Promise.all([
      api<{ questions: AdminQuestion[] }>('/questions?status=pending&limit=100'),
      api<{ questions: AdminQuestion[] }>('/questions?status=approved&limit=500'),
    ]);
    pendingQuestions.value = pendingData.questions ?? [];
    approvedQuestions.value = approvedData.questions ?? [];
    // 只保留仍在列表里的勾选
    const alive: Record<string, boolean> = {};
    for (const q of pendingQuestions.value) if (questionSelected.value[q.id]) alive[q.id] = true;
    questionSelected.value = alive;
    const aliveManage: Record<string, boolean> = {};
    for (const q of approvedQuestions.value) if (manageSelected.value[q.id]) aliveManage[q.id] = true;
    manageSelected.value = aliveManage;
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

/** 审核管理当前选中的学科（'all' 表示全部） */
const questionSubjectTab = ref<string>('all');
function questionSubjectFor(): string {
  return questionSubjectTab.value;
}
function questionsForTab(): AdminQuestion[] {
  if (questionSubjectTab.value === 'all') return pendingQuestions.value;
  return pendingQuestions.value.filter((q) => q.subject_id === questionSubjectTab.value);
}
function toggleQuestionSubjectSelectAll(): void {
  const list = questionsForTab();
  if (list.length === 0) return;
  const all = list.every((q) => questionSelected.value[q.id]);
  const next = { ...questionSelected.value };
  for (const q of list) {
    if (all) delete next[q.id];
    else next[q.id] = true;
  }
  questionSelected.value = next;
}
function questionSubjectAllSelected(): boolean {
  const list = questionsForTab();
  return list.length > 0 && list.every((q) => questionSelected.value[q.id]);
}
function questionSubjectSelectedCount(): number {
  return questionsForTab().filter((q) => questionSelected.value[q.id]).length;
}
function questionSubjectTotal(): number {
  return questionsForTab().length;
}

/** 编辑题目（PATCH /questions/:id） */
const editingQuestionId = ref<string | null>(null);
const editQuestion = ref({
  qualification: '',
  tier: '' as '' | 'CORE' | 'EXTENDED',
  paper_type: '',
  question_type: '',
  stem_en: '',
  stem_zh: '',
  options: '',
  correct_answer: '',
  marks_max: 1,
  grading_mode: 'mark_points' as 'mark_points' | 'rubric',
  rubric_key: '',
  mark_scheme: '',
});
function startEditQuestion(question: AdminQuestion): void {
  const opts = (question as unknown as { options_en_json?: string[] }).options_en_json;
  const ms = (question as unknown as { mark_scheme_en_json?: Array<{ point_en: string }> }).mark_scheme_en_json;
  editingQuestionId.value = question.id;
  editQuestion.value = {
    qualification: question.qualification,
    tier: (question.tier as '' | 'CORE' | 'EXTENDED') || '',
    paper_type: question.paper_type ?? '',
    question_type: question.question_type,
    stem_en: question.stem_en,
    stem_zh: question.stem_zh,
    options: (opts ?? []).join('\n'),
    correct_answer: (question as unknown as { correct_answer?: string }).correct_answer ?? '',
    marks_max: question.marks_max,
    grading_mode: (question.grading_mode as 'mark_points' | 'rubric') || 'mark_points',
    rubric_key: (question as unknown as { rubric_key?: string }).rubric_key ?? '',
    mark_scheme: (ms ?? []).map((p) => p.point_en).join('\n'),
  };
}
function cancelEditQuestion(): void {
  editingQuestionId.value = null;
}
async function saveEditQuestion(question: AdminQuestion): Promise<void> {
  await guard(async () => {
    const subject = subjects.value.find((item) => item.id === question.subject_id);
    const options = splitLines(editQuestion.value.options);
    const markScheme = splitLines(editQuestion.value.mark_scheme).map((point) => ({ point_en: point, point_zh: point, marks: 1 }));
    const payload: Record<string, unknown> = {
      qualification: editQuestion.value.qualification,
      tier: subject?.has_tier ? editQuestion.value.tier || 'EXTENDED' : null,
      paper_type: editQuestion.value.paper_type,
      question_type: editQuestion.value.question_type,
      stem_en: editQuestion.value.stem_en,
      stem_zh: editQuestion.value.stem_zh || editQuestion.value.stem_en,
      marks_max: Number(editQuestion.value.marks_max),
      grading_mode: editQuestion.value.grading_mode,
    };
    if (editQuestion.value.grading_mode === 'rubric') {
      payload.rubric_key = editQuestion.value.rubric_key;
    } else {
      payload.mark_scheme_en_json = markScheme;
      payload.mark_scheme_zh_json = markScheme;
    }
    if (options.length > 0) {
      payload.options_en_json = options;
      payload.options_zh_json = options;
      payload.correct_answer = editQuestion.value.correct_answer;
    }
    await api(`/questions/${question.id}`, { method: 'PATCH', json: payload });
    editingQuestionId.value = null;
    message.value = `题目 ${question.id} 已保存`;
    await loadQuestions();
  });
}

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

/** 题库管理：当前选中的科目（'all' 或 subject_id） */
const manageQuestionSubjectTab = ref<string>('all');
/** 科目下拉选项：全部科目 + 各科目（审核题库与题库管理共用） */
const questionSubjectOptions = computed(() => {
  const map = new Map<string, string>();
  map.set('all', '全部科目');
  for (const s of subjects.value) map.set(s.id, `${s.code}${s.name_en ? ' · ' + s.name_en : ''}`);
  for (const q of [...pendingQuestions.value, ...approvedQuestions.value]) {
    if (!map.has(q.subject_id)) map.set(q.subject_id, q.subject_id);
  }
  return [...map.entries()].map(([value, label]) => ({ value, label }));
});
function manageQuestionsFiltered(): AdminQuestion[] {
  if (manageQuestionSubjectTab.value === 'all') return approvedQuestions.value;
  return approvedQuestions.value.filter((q) => q.subject_id === manageQuestionSubjectTab.value);
}
function toggleManageQuestionSelect(id: string): void {
  manageSelected.value = { ...manageSelected.value, [id]: !manageSelected.value[id] };
}
function manageQuestionAllSelected(): boolean {
  const list = manageQuestionsFiltered();
  return list.length > 0 && list.every((q) => manageSelected.value[q.id]);
}
function toggleManageQuestionSelectAll(): void {
  const list = manageQuestionsFiltered();
  const all = manageQuestionAllSelected();
  const next = { ...manageSelected.value };
  for (const q of list) {
    if (all) delete next[q.id];
    else next[q.id] = true;
  }
  manageSelected.value = next;
}
function manageQuestionSelectedCount(): number {
  return manageQuestionsFiltered().filter((q) => manageSelected.value[q.id]).length;
}
/** 公共「编辑」按钮：只选中 1 道题时进入编辑 */
function editSelectedManageQuestion(): void {
  const list = manageQuestionsFiltered().filter((q) => manageSelected.value[q.id]);
  if (list.length !== 1) return;
  startEditQuestion(list[0]);
}
async function removeQuestion(id: string): Promise<void> {
  await withActionBusy(`q-del-${id}`, async () => {
    error.value = '';
    try {
      await api(`/admin/questions/${id}`, { method: 'DELETE' });
      if (editingQuestionId.value === id) editingQuestionId.value = null;
      await loadQuestions();
      showToast(`已删除题目 ${id}。`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败', 'error');
    }
  });
}
async function removeSelectedQuestions(): Promise<void> {
  const ids = manageQuestionsFiltered().filter((q) => manageSelected.value[q.id]).map((q) => q.id);
  if (ids.length === 0) return;
  await withActionBusy('q-delete-selected', async () => {
    error.value = '';
    let done = 0;
    let failed = ids.length;
    try {
      const res = await api<{ deleted: number }>('/admin/questions/batch-delete', {
        method: 'POST',
        json: { ids },
      });
      done = res.deleted ?? 0;
      failed = ids.length - done;
    } catch {
      failed = ids.length;
    }
    manageSelected.value = {};
    await loadQuestions();
    if (failed > 0) showToast(`已删除 ${done} 题，${failed} 题失败。`, 'error');
    else showToast(`已删除 ${done} 题。`);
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
    // 解析完直接切到草稿列表，避免看到旧的「0」计数
    if (data.drafts.length > 0) {
      if (target === 'lo') importLoView.value = 'drafts';
      else importMode.value = 'drafts';
    }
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
    if (data.drafts.length > 0) {
      if (target === 'lo') importLoView.value = 'drafts';
      else importMode.value = 'drafts';
    }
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
    if (action === 'reject') {
      // 批量驳回：每批 50 条，完成后清空勾选并刷新清单
      let rejected = 0;
      loRejectProgress.value = { done: 0, total: ids.length };
      try {
        for (let i = 0; i < ids.length; i += 50) {
          const chunk = ids.slice(i, i + 50);
          const res = await api<{ rejected: number }>('/admin/import-drafts/batch-reject', {
            method: 'POST',
            json: { ids: chunk },
          });
          rejected += res.rejected ?? 0;
          loRejectProgress.value = { done: Math.min(i + chunk.length, ids.length), total: ids.length };
        }
      } finally {
        loRejectProgress.value = { done: 0, total: 0 };
      }
      loSelected.value = {};
      await loadDrafts();
      message.value = `已驳回 ${rejected} 条草稿，清单已刷新`;
      return;
    }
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
    loSelected.value = {};
    message.value = `已通过入库 ${done} 条草稿`;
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
    // 待审核词条单独按状态拉取，避免总词条超过 2000 时按导入顺序被截断
    const [pendingData, approvedData, requests] = await Promise.all([
      api<{ vocab: VocabItem[] }>('/vocab?limit=2000&include_pending=1&status=pending'),
      api<{ vocab: VocabItem[] }>('/vocab?limit=2000'),
      api<{ requests: typeof pendingDeleteRequests.value }>('/admin/vocab/delete-requests'),
    ]);
    const merged = new Map<string, VocabItem>();
    for (const item of [...(pendingData.vocab ?? []), ...(approvedData.vocab ?? [])]) merged.set(item.id, item);
    allVocab.value = [...merged.values()];
    pendingDeleteRequests.value = requests.requests ?? [];
  });
}

/* ================= 审核管理（术语与词汇合并） ================= */
const manageGroups = computed(() => [
  {
    key: 'review' as const,
    label: '词条',
    // 管理词条只显示已通过（approved）；待审核词条只在「待审核词条」里显示
    items: allVocab.value.filter((item) => item.status === 'approved'),
    pending: allVocab.value.filter((item) => item.status === 'pending'),
    requests: pendingDeleteRequests.value,
  },
]);

const vocabSearch = ref('');
function filteredVocab(items: VocabItem[]): VocabItem[] {
  const tokens = vocabSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (tokens.length === 0) return true;
    const hay = [
      item.subject_code ?? '',
      item.term_en,
      item.term_zh ?? '',
      item.category ?? '',
      item.definition_zh ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}
/** 科目代码显示名：代码 + 英文名（有索引/科目表时） */
function vocabSubjectLabel(code: string): string {
  if (!code) return '未绑定科目';
  const hit = subjectCodeOptions.value.find((o) => o.code === code);
  return hit?.label ? `${code} · ${hit.label}` : code;
}
/** 按科目代码分组显示（只显示筛选后的前 200 条） */
function vocabGroups(items: VocabItem[]): Array<{ code: string; label: string; items: VocabItem[] }> {
  const map = new Map<string, VocabItem[]>();
  for (const item of filteredVocab(items).slice(0, 200)) {
    const code = item.subject_code ?? '';
    const list = map.get(code);
    if (list) list.push(item);
    else map.set(code, [item]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a || 'zzzz').localeCompare(b || 'zzzz'))
    .map(([code, list]) => ({ code, label: vocabSubjectLabel(code), items: list }));
}
/** 「全部」卡片当前可见的词条（与展示一致：搜索 + 学科页签 + 前 200 条） */
function visibleVocab(items: VocabItem[], groupKey: string): VocabItem[] {
  return filterByVocabSubject(filteredVocab(items), groupKey).slice(0, 200);
}
function setVocabTab(next: 'extract' | 'import' | 'review' | 'all' | 'delete' | 'tts'): void {
  vocabTab.value = next;
  vocabSelected.value = {};
  vocabSubjectTab.value = { review: 'all', all: 'all', delete: 'all' };
  deleteRequestSelected.value = {};
  editingVocabId.value = null;
  vocabSearch.value = '';
  if (next === 'tts') void loadTtsSettings();
}

/* ================= 词汇发音：音色设置 + 批量生成 ================= */
const ttsSettings = ref<{ voice: string; voices: Array<{ id: string; label: string }> }>({ voice: '', voices: [] });
const ttsVoiceDraft = ref('');
const ttsRegenerate = ref(true);
const ttsStats = ref<Record<string, number>>({});
const ttsBusy = ref(false);
const ttsMessage = ref('');
/** 词汇发音页签选择的科目代码，空字符串表示全部科目 */
const ttsSubject = ref('');
const ttsPendingCount = computed(() => ttsStats.value.none ?? 0);

function ttsVoiceLabel(id: string): string {
  return ttsSettings.value.voices.find((item) => item.id === id)?.label ?? id;
}

async function refreshTtsStats(): Promise<void> {
  const query = ttsSubject.value ? `?subject_code=${encodeURIComponent(ttsSubject.value)}` : '';
  const stats = await api<{ stats: Array<{ audio_status: string; count: number }> }>(`/admin/tts/stats${query}`);
  const map: Record<string, number> = {};
  for (const row of stats.stats ?? []) map[row.audio_status] = Number(row.count);
  ttsStats.value = map;
}

async function loadTtsSettings(): Promise<void> {
  try {
    const data = await api<{ voice: string; voices: Array<{ id: string; label: string }> }>('/admin/tts/settings');
    ttsSettings.value = data;
    ttsVoiceDraft.value = data.voice;
    await refreshTtsStats();
  } catch (e) {
    ttsMessage.value = `发音设置加载失败：${e instanceof Error ? e.message : '未知错误'}`;
  }
}

async function saveTtsVoice(): Promise<void> {
  if (ttsBusy.value || !ttsVoiceDraft.value) return;
  ttsBusy.value = true;
  ttsMessage.value = '保存中…';
  try {
    const res = await api<{ voice: string; reset: number }>('/admin/tts/settings', {
      method: 'PUT',
      json: { voice: ttsVoiceDraft.value, regenerate: ttsRegenerate.value },
    });
    ttsSettings.value = { ...ttsSettings.value, voice: res.voice };
    await refreshTtsStats();
    ttsMessage.value = `已保存音色：${ttsVoiceLabel(res.voice)}${res.reset > 0 ? `；已重置 ${res.reset} 条发音，点「批量生成发音」按新音色重新生成` : ''}`;
  } catch (e) {
    ttsMessage.value = `保存失败：${e instanceof Error ? e.message : '未知错误'}`;
  } finally {
    ttsBusy.value = false;
  }
}

async function generateAllTts(): Promise<void> {
  if (ttsBusy.value) return;
  ttsBusy.value = true;
  ttsMessage.value = '准备生成…';
  let generated = 0;
  let failed = 0;
  try {
    // 每次最多 10 条，循环直到没有待生成的词条（最多 300 轮，即 3000 条）
    for (let i = 0; i < 300; i += 1) {
      const res = await api<{ queued: number; generated: number; failed: number; released: number }>(
        '/admin/tts/vocab/batch',
        { method: 'POST', json: ttsSubject.value ? { limit: 10, subject_code: ttsSubject.value } : { limit: 10 } },
      );
      generated += res.generated;
      failed += res.failed;
      if (res.queued === 0) break;
      ttsMessage.value = `生成中… 已生成 ${generated} 条，失败 ${failed} 条`;
      if (res.generated === 0 && res.released > 0) {
        ttsMessage.value = `生成中止：TTS 暂时不可用（已生成 ${generated} 条）。`;
        return;
      }
      if (res.generated === 0 && res.failed > 0) {
        ttsMessage.value = `生成中止：本批全部失败（已生成 ${generated} 条）。`;
        return;
      }
      if (res.generated === 0) break;
    }
    ttsMessage.value = `批量生成完成：新生成 ${generated} 条，失败 ${failed} 条。`;
  } catch (e) {
    ttsMessage.value = `批量生成中断（已生成 ${generated} 条）：${e instanceof Error ? e.message : '未知错误'}`;
  } finally {
    ttsBusy.value = false;
    try {
      await refreshTtsStats();
    } catch {
      // 忽略统计刷新失败
    }
  }
}

/* ================= 自定义导入词汇（TXT / CSV / PDF / 图片 OCR） ================= */
const vocabCategories = ref<string[]>([]);
const vocabUncategorizedCount = ref(0);
const uncategorizedRenameDraft = ref('');
const categoryRenameDraft = ref<Record<string, string>>({});
const vocabImportCategory = ref('');
const vocabImportSubject = ref('');
const vocabImportText = ref('');
/** 字段分隔符：英文词 / 英文释义 / 中文释义之间 */
const vocabImportFieldSep = ref('@');
/** 每条词条结尾的分隔符 */
const vocabImportRecordSep = ref('<br>');
const vocabImportStatus = ref<'pending' | 'approved'>('pending');
const vocabImportBusy = ref(false);
const vocabImportResult = ref('');

/** 拉取已有分类（未执行 0019 迁移时忽略） */
async function loadVocabCategories(): Promise<void> {
  try {
    const data = await api<{ categories: string[]; uncategorized_count?: number }>('/admin/vocab/categories');
    vocabCategories.value = data.categories ?? [];
    vocabUncategorizedCount.value = data.uncategorized_count ?? 0;
    const draft: Record<string, string> = {};
    for (const cat of vocabCategories.value) draft[cat] = cat;
    categoryRenameDraft.value = draft;
  } catch {
    vocabCategories.value = [];
    vocabUncategorizedCount.value = 0;
    categoryRenameDraft.value = {};
  }
}

/** 给「未分类」词条命名分类（只影响既无科目代号也无自定义分类的词条） */
async function renameUncategorizedVocabCategory(): Promise<void> {
  const next = uncategorizedRenameDraft.value.trim();
  if (!next) {
    showToast('新分类名不能为空。', 'error');
    return;
  }
  await withActionBusy('vocab-cat-uncategorized', async () => {
    try {
      const res = await api<{ updated: number }>('/admin/vocab/categories/rename', {
        method: 'PATCH',
        json: { uncategorized: true, to: next },
      });
      uncategorizedRenameDraft.value = '';
      await loadVocabCategories();
      await loadVocab();
      showToast(`未分类词条已改名为「${next}」，更新 ${res.updated ?? 0} 条。`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '改名失败', 'error');
    }
  });
}

/** 分类改名：该分类下全部词条一起改成新名称 */
async function renameVocabCategory(oldName: string): Promise<void> {
  const next = (categoryRenameDraft.value[oldName] ?? '').trim();
  if (!next) {
    showToast('新分类名不能为空。', 'error');
    return;
  }
  if (next === oldName) return;
  await withActionBusy(`vocab-cat-${oldName}`, async () => {
    try {
      const res = await api<{ updated: number }>('/admin/vocab/categories/rename', {
        method: 'PATCH',
        json: { from: oldName, to: next },
      });
      if (vocabImportCategory.value === oldName) vocabImportCategory.value = next;
      await loadVocab();
      showToast(`分类已改名为「${next}」，更新 ${res.updated ?? 0} 条词条。`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '改名失败', 'error');
    }
  });
}

/** 每批最多发送的条数（后端单次上限是 2000，这里分批发送，总条数不受限） */
const VOCAB_IMPORT_BATCH = 200;
const vocabImportItems = computed(() =>
  parseVocabImportText(vocabImportText.value, {
    fieldSep: vocabImportFieldSep.value,
    recordSep: vocabImportRecordSep.value,
  }),
);
/** 解析结果可手工修改；文本框或文件变化时重新解析生成 */
const vocabImportEdits = ref<VocabImportItem[]>([]);
watch(
  vocabImportItems,
  (items) => {
    vocabImportEdits.value = items.map((item) => ({
      ...item,
      term_zh: item.term_zh ?? '',
      definition_en: item.definition_en ?? '',
      definition_zh: item.definition_zh ?? '',
    }));
  },
  { flush: 'sync' },
);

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
      vocabImportResult.value = `PDF 已提取文本（${text.length} 字），解析到 ${vocabImportItems.value.length} 条，请核对下方预览后再导入。`;
    } else if (file.type.startsWith('image/')) {
      const result = await recognizeImage(file, () => undefined);
      vocabImportText.value = result.text;
      vocabImportResult.value = `图片 OCR 完成（置信度 ${Math.round(result.confidence)}%），解析到 ${vocabImportItems.value.length} 条，请核对下方预览后再导入。`;
    } else {
      const text = await file.text();
      vocabImportText.value = text;
      vocabImportResult.value = `已读取文件（${text.length} 字），解析到 ${vocabImportItems.value.length} 条，请核对下方预览后再导入。`;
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
  const items = vocabImportEdits.value
    .map((item) => ({ ...item, term_en: item.term_en.trim() }))
    .filter((item) => item.term_en);
  if (items.length === 0) {
    vocabImportResult.value = '导入失败：没有解析到词条，请检查文本格式（单词@英文释义@中文释义，或 英文,中文释义）。';
    return;
  }
  vocabImportBusy.value = true;
  vocabImportResult.value = '';
  let created = 0;
  let updated = 0;
  let skippedInvalid = 0;
  try {
    // 分批发送，总条数不受后端单次上限限制；同名词条由后端覆盖更新，不调 LLM
    for (let i = 0; i < items.length; i += VOCAB_IMPORT_BATCH) {
      const chunk = items.slice(i, i + VOCAB_IMPORT_BATCH);
      vocabImportResult.value = `导入中… 第 ${i + 1}–${i + chunk.length} 条 / 共 ${items.length} 条`;
      const data = await api<{ created: number; updated?: number; skipped_invalid: number }>('/admin/vocab/import', {
        method: 'POST',
        json: {
          category,
          subject_code: vocabImportSubject.value || undefined,
          status: vocabImportStatus.value,
          items: chunk,
        },
      });
      created += data.created;
      updated += data.updated ?? 0;
      skippedInvalid += data.skipped_invalid;
    }
    vocabImportResult.value = `导入完成：新增 ${created} 条，覆盖 ${updated} 条，无效跳过 ${skippedInvalid} 条。`;
    if (!vocabCategories.value.includes(category)) vocabCategories.value = [...vocabCategories.value, category].sort();
    if (created + updated > 0) vocabImportText.value = '';
    await loadVocab();
    if (vocabImportStatus.value === 'pending' && created + updated > 0) {
      setVocabTab('review');
      showToast(`已导入 ${created + updated} 条，已进入待审核列表`);
    }
  } catch (e) {
    vocabImportResult.value = `导入失败（已处理 ${created + updated} 条）：${e instanceof Error ? e.message : '未知错误'}`;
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
function vocabSelectedIdsFor(list: VocabItem[]): string[] {
  return list.filter((item) => vocabSelected.value[item.id]).map((item) => item.id);
}
function vocabAllSelectedFor(list: VocabItem[]): boolean {
  return list.length > 0 && list.every((item) => vocabSelected.value[item.id]);
}
function toggleVocabSelectAll(list: VocabItem[]): void {
  if (vocabAllSelectedFor(list)) {
    vocabSelected.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const item of list) next[item.id] = true;
  vocabSelected.value = next;
}
/** 公共「编辑」按钮：只选中 1 个词条时进入编辑 */
function editSelectedVocab(list: VocabItem[]): void {
  const ids = vocabSelectedIdsFor(list);
  if (ids.length !== 1) return;
  const item = list.find((it) => it.id === ids[0]);
  if (item) startEditVocab(item);
}

/** 词汇管理各卡片的筛选值：'all' / 'subject:代码' / 'category:分类名' */
const vocabSubjectTab = ref<Record<string, string>>({ review: 'all', all: 'all', delete: 'all' });
/** 取某卡片当前选中的筛选值（缺省全部） */
function vocabSubjectFor(groupKey: string): string {
  return vocabSubjectTab.value[groupKey] ?? 'all';
}
/** 下拉框选项：全部科目 + 各科目代码 + 已导入的自定义分类 */
const vocabFilterOptions = computed(() => {
  const options = [{ value: 'all', label: '全部科目' }];
  for (const opt of subjectCodeOptions.value) {
    options.push({ value: `subject:${opt.code}`, label: opt.label ? `${opt.code} · ${opt.label}` : opt.code });
  }
  for (const cat of vocabCategories.value) {
    options.push({ value: `category:${cat}`, label: `分类：${cat}` });
  }
  return options;
});
/** 按下拉框的值判断是否命中 */
function matchesVocabFilter(item: { subject_code: string | null; category?: string | null }, value: string): boolean {
  if (!value || value === 'all') return true;
  if (value.startsWith('subject:')) return (item.subject_code ?? '') === value.slice('subject:'.length);
  if (value.startsWith('category:')) return (item.category ?? '') === value.slice('category:'.length);
  return true;
}
/** 待审核词条的审核保存顺序：word=按单词顺序（导入/添加的先后），alpha=按字母顺序 */
const vocabReviewOrder = ref<'word' | 'alpha'>('word');
/** 按选择的审核顺序排序待审核词条 */
function sortReviewVocab(items: VocabItem[]): VocabItem[] {
  const arr = [...items];
  if (vocabReviewOrder.value === 'alpha') {
    arr.sort((a, b) => a.term_en.toLowerCase().localeCompare(b.term_en.toLowerCase()));
  } else {
    arr.sort((a, b) => {
      const sa = typeof a.seq === 'number' ? a.seq : null;
      const sb = typeof b.seq === 'number' ? b.seq : null;
      if (sa !== null && sb !== null) return sa - sb;
      if (sa !== null) return -1;
      if (sb !== null) return 1;
      return 0;
    });
  }
  return arr;
}
/** 按当前下拉筛选值过滤列表 */
function filterByVocabSubject(list: VocabItem[], groupKey: string): VocabItem[] {
  const value = vocabSubjectFor(groupKey);
  const filtered = list.filter((item) => matchesVocabFilter(item, value));
  // 待审核词条按选择的审核顺序排序；批量审核保存也按这个顺序提交
  if (groupKey === 'review') return sortReviewVocab(filtered);
  return filtered;
}
/** 按当前下拉筛选值过滤删除申请列表 */
function filterRequestsBySubject(
  list: typeof pendingDeleteRequests.value,
  groupKey: string,
): typeof pendingDeleteRequests.value {
  const value = vocabSubjectFor(groupKey);
  return list.filter((request) => matchesVocabFilter(request, value));
}
/** 当前学科下全选/取消全选（词条） */
function toggleSubjectVocabSelectAll(list: VocabItem[], groupKey: string): void {
  const subList = filterByVocabSubject(list, groupKey);
  if (subList.length === 0) return;
  const allSelected = subList.every((item) => vocabSelected.value[item.id]);
  if (allSelected) {
    vocabSelected.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const item of subList) next[item.id] = true;
  vocabSelected.value = next;
}
/** 当前学科下全选/取消全选（删除申请） */
function toggleSubjectDeleteRequestSelectAll(
  list: typeof pendingDeleteRequests.value,
  groupKey: string,
): void {
  const subList = filterRequestsBySubject(list, groupKey);
  if (subList.length === 0) return;
  const allSelected = subList.every((request) => deleteRequestSelected.value[request.vocab_id]);
  if (allSelected) {
    deleteRequestSelected.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const request of subList) next[request.vocab_id] = true;
  deleteRequestSelected.value = next;
}

/** 批量接口每次最多带的词条数（后端按 50 条一段写库） */
const VOCAB_BATCH_CALL = 200;

/** 批量通过待校对词条：走批量接口一次处理一批，结果用 toast 提示 */
async function approveSelectedVocab(list: VocabItem[]): Promise<void> {
  const ids = vocabSelectedIdsFor(list);
  if (ids.length === 0) return;
  await withActionBusy('vocab-approve-selected', async () => {
    let done = 0;
    let firstError = '';
    try {
      for (let i = 0; i < ids.length; i += VOCAB_BATCH_CALL) {
        const res = await api<{ updated: number }>('/admin/vocab/batch-status', {
          method: 'POST',
          json: { ids: ids.slice(i, i + VOCAB_BATCH_CALL), status: 'approved', translation_status: 'human' },
        });
        done += res.updated ?? 0;
      }
    } catch (e) {
      firstError = e instanceof Error ? e.message : '通过失败';
    }
    vocabSelected.value = {};
    await loadVocab();
    if (firstError) showToast(`已通过 ${done} 个词条，其余失败：${firstError}`, 'error');
    else showToast(`已通过 ${done} 个词条。`);
  });
}

/** 批量删除待校对词条：走批量删除接口一次处理一批，结果用 toast 提示 */
async function deleteSelectedVocab(list: VocabItem[]): Promise<void> {
  const ids = vocabSelectedIdsFor(list);
  if (ids.length === 0) return;
  await withActionBusy('vocab-delete-selected', async () => {
    let done = 0;
    let firstError = '';
    try {
      for (let i = 0; i < ids.length; i += VOCAB_BATCH_CALL) {
        const res = await api<{ deleted: number }>('/admin/vocab/batch-delete', {
          method: 'POST',
          json: { ids: ids.slice(i, i + VOCAB_BATCH_CALL) },
        });
        done += res.deleted ?? 0;
      }
    } catch (e) {
      firstError = e instanceof Error ? e.message : '删除失败';
    }
    vocabSelected.value = {};
    await loadVocab();
    if (firstError) showToast(`已删除 ${done} 个词条，其余失败：${firstError}`, 'error');
    else showToast(`已删除 ${done} 个词条。`);
  });
}

/** 批量 LLM 补全每次最多发送的条数（每次补全会调 LLM，分批小一点避免单次请求外部调用过多） */
const VOCAB_COMPLETE_BATCH = 10;
/** 批量调用 LLM 补全所选词条缺失的释义（已有内容不改写） */
async function completeSelectedVocab(list: VocabItem[]): Promise<void> {
  const ids = vocabSelectedIdsFor(list);
  if (ids.length === 0) return;
  await withActionBusy('vocab-complete-selected', async () => {
    let completed = 0;
    let skipped = 0;
    let failed = 0;
    let firstError = '';
    try {
      for (let i = 0; i < ids.length; i += VOCAB_COMPLETE_BATCH) {
        const res = await api<{ completed: number; skipped: number; failed: number; error?: string }>(
          '/admin/vocab/batch-complete',
          { method: 'POST', json: { ids: ids.slice(i, i + VOCAB_COMPLETE_BATCH) } },
        );
        completed += res.completed ?? 0;
        skipped += res.skipped ?? 0;
        failed += res.failed ?? 0;
        if (res.error && !firstError) firstError = res.error;
      }
    } catch (e) {
      firstError = e instanceof Error ? e.message : '补全失败';
    }
    vocabSelected.value = {};
    await loadVocab();
    if (firstError) showToast(`已补全 ${completed} 条，跳过 ${skipped} 条，失败 ${failed} 条：${firstError}`, 'error');
    else showToast(`已补全 ${completed} 条，跳过 ${skipped} 条（无需补全），失败 ${failed} 条。`);
  });
}

/** 单条通过 / 退回待校对 */
async function setVocabStatus(item: VocabItem, status: 'approved' | 'pending'): Promise<void> {
  await withActionBusy(`vocab-status-${item.id}`, async () => {
    try {
      await api('/admin/vocab/batch-status', {
        method: 'POST',
        json: { ids: [item.id], status, translation_status: status === 'approved' ? 'human' : undefined },
      });
      await loadVocab();
      showToast(status === 'approved' ? `已通过词条：${item.term_en}` : `已退回待校对：${item.term_en}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '操作失败', 'error');
    }
  });
}

/** 单条删除词条 */
async function deleteVocabItem(item: VocabItem): Promise<void> {
  await withActionBusy(`vocab-del-${item.id}`, async () => {
    try {
      await api(`/admin/vocab/${item.id}`, { method: 'DELETE' });
      await loadVocab();
      showToast(`已删除词条：${item.term_en}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败', 'error');
    }
  });
}

/** 编辑词条 */
const editingVocabId = ref<string | null>(null);
const vocabEdit = reactive({
  term_en: '',
  term_zh: '',
  ipa: '',
  pos: '',
  definition_en: '',
  definition_zh: '',
  subject_code: '',
  category: '',
  status: 'pending',
});
function startEditVocab(item: VocabItem): void {
  editingVocabId.value = item.id;
  Object.assign(vocabEdit, {
    term_en: item.term_en ?? '',
    term_zh: item.term_zh ?? '',
    ipa: item.ipa ?? '',
    pos: item.pos ?? '',
    definition_en: item.definition_en ?? '',
    definition_zh: item.definition_zh ?? '',
    subject_code: item.subject_code ?? '',
    category: item.category ?? '',
    status: item.status,
  });
}
function cancelEditVocab(): void {
  editingVocabId.value = null;
}
async function saveEditVocab(item: VocabItem): Promise<void> {
  if (!vocabEdit.term_en.trim()) {
    showToast('英文词不能为空。', 'error');
    return;
  }
  await withActionBusy(`vocab-edit-${item.id}`, async () => {
    try {
      await api(`/admin/vocab/${item.id}`, { method: 'PATCH', json: { ...vocabEdit } });
      editingVocabId.value = null;
      await loadVocab();
      showToast(`已保存词条：${vocabEdit.term_en}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败', 'error');
    }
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
function deleteRequestSelectedIdsFor(list: typeof pendingDeleteRequests.value): string[] {
  return list
    .filter((request) => deleteRequestSelected.value[request.vocab_id])
    .map((request) => request.vocab_id);
}
function deleteRequestAllSelectedFor(list: typeof pendingDeleteRequests.value): boolean {
  return (
    list.length > 0 && list.every((request) => deleteRequestSelected.value[request.vocab_id])
  );
}
function toggleDeleteRequestSelectAll(list: typeof pendingDeleteRequests.value): void {
  if (deleteRequestAllSelectedFor(list)) {
    deleteRequestSelected.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const request of list) next[request.vocab_id] = true;
  deleteRequestSelected.value = next;
}

/** 批量删除待删除词条：走批量删除接口硬删，结果用 toast 提示 */
async function deleteSelectedDeleteRequests(list: typeof pendingDeleteRequests.value): Promise<void> {
  const ids = deleteRequestSelectedIdsFor(list);
  if (ids.length === 0) return;
  await withActionBusy('request-delete-selected', async () => {
    let done = 0;
    let firstError = '';
    try {
      for (let i = 0; i < ids.length; i += VOCAB_BATCH_CALL) {
        const res = await api<{ deleted: number }>('/admin/vocab/batch-delete', {
          method: 'POST',
          json: { ids: ids.slice(i, i + VOCAB_BATCH_CALL) },
        });
        done += res.deleted ?? 0;
      }
    } catch (e) {
      firstError = e instanceof Error ? e.message : '删除失败';
    }
    deleteRequestSelected.value = {};
    await loadVocab();
    if (firstError) showToast(`已删除 ${done} 个词条，其余失败：${firstError}`, 'error');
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
    const link = vocabExtractUrl.value.trim();
    if (link) {
      payload.url = link;
      // 链接是 PDF 时：浏览器 pdf.js 提取文本（Worker 不做 PDF 解析），文本随请求带给服务端
      if (/\/.*\.pdf(\?|#|$)/i.test(link)) {
        const res = await fetch(link, { credentials: 'include' });
        if (!res.ok) throw new Error(`抓取 PDF 失败（HTTP ${res.status}）`);
        payload.extra_text = await extractPdfText(await res.arrayBuffer());
      }
    }
    const data = await api<{
      created: number;
      skipped_existing: number;
      sources_added?: number;
      texts_scanned?: number;
      note?: string;
      notes?: string[];
      created_terms?: string[];
      llm_used?: boolean;
    }>('/admin/vocab/extract', { method: 'POST', json: payload });
    await loadVocab();
    const createdList = data.created_terms?.length ? `。新增词条：${data.created_terms.join('、')}` : '';
    const notesText = data.notes?.length ? `。${data.notes.join('；')}` : '';
    const sourcesText = data.sources_added !== undefined ? `,新增出处 ${data.sources_added} 条` : '';
    const note = (data.note ?? `提取完成：扫描 ${data.texts_scanned ?? 0} 段文本，新增 ${data.created} 条（待审核），已存在 ${data.skipped_existing} 条${sourcesText}${createdList}`) + notesText;
    const llmNote = data.llm_used
      ? '已调用 LLM 提取术语，产出仍需人工校对（新词条为 pending）。'
      : '未调用 LLM：LLM 不可用或文本不足，已只用科目术语表。';
    llmStatus.value['v-extract'] = { text: llmNote, class: 'llm-alert' };
    return note;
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

/** 进入编辑模式：把 provider 数据填入表单，并打开弹出框 */
function editProvider(provider: ProviderItem): void {
  editingProviderId.value = provider.id;
  showProviderModal.value = true;
  providerForm.value = {
    name: provider.name,
    type: provider.type as typeof providerForm.value.type,
    base_url: provider.base_url,
    model_name: provider.model_name,
    api_key: '', // 出于安全，编辑态不回填旧 key；如果不填则后端保留原值
    priority: provider.priority,
    capability: provider.capability as typeof providerForm.value.capability,
  };
}

/** 取消编辑 */
function cancelProviderEdit(): void {
  editingProviderId.value = null;
  showProviderModal.value = false;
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
  buildCheckedLos.value = {};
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

/**
 * 恢复建档任务（刷新页面后仍可进入任务状态/待审核清单/待发布卷组）。
 * preferPending=true 时（刚进入页面）优先恢复还没发布的（未审核）任务，不管科目代码是什么。
 */
async function restoreBuildJob(preferPending = false): Promise<void> {
  const code = buildCode.value.trim();
  buildJob.value = null;
  buildUnits.value = [];
  buildCheckedLos.value = {};
  buildCombos.value = [];
  buildText.value = '';
  buildUnitOpen.value = {};
  buildSelected.value = null;
  buildEditing.value = null;
  try {
    let job: BuildJob | undefined;
    if (preferPending) {
      const data = await api<{ jobs: BuildJob[] }>('/admin/subjects/build');
      job = (data.jobs ?? []).find((item) => item.status !== 'published');
      if (!job) return;
    } else {
      if (!code) return;
      const data = await api<{ jobs: BuildJob[] }>(`/admin/subjects/build?code=${encodeURIComponent(code)}`);
      job = data.jobs?.[0];
      if (!job) return;
    }
    buildCode.value = job.subject_code;
    syncBuildForm(job);
    buildTab.value = 'status';
    outlineCode.value = job.subject_code;
    await loadOutline();
  } catch {
    // 恢复失败不影响新提取
  }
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
  buildCheckedLos.value = {};
}

function buildLosCheckedKey(unitIndex: number, loIndex: number): string {
  return `${unitIndex}:${loIndex}`;
}

const buildTotalLoCount = computed(() => buildUnits.value.reduce((sum, unit) => sum + unit.los.length, 0));
const buildCheckedLoCount = computed(() => {
  let count = 0;
  buildUnits.value.forEach((unit, unitIndex) => {
    unit.los.forEach((_, loIndex) => {
      if (buildCheckedLos.value[buildLosCheckedKey(unitIndex, loIndex)]) count += 1;
    });
  });
  return count;
});
const buildAllLosChecked = computed(() => buildTotalLoCount.value > 0 && buildCheckedLoCount.value === buildTotalLoCount.value);

function toggleBuildLoCheck(unitIndex: number, loIndex: number): void {
  const key = buildLosCheckedKey(unitIndex, loIndex);
  buildCheckedLos.value = { ...buildCheckedLos.value, [key]: !buildCheckedLos.value[key] };
}

/** 某单元下是否全部知识点都已勾选 */
function buildUnitAllChecked(unitIndex: number): boolean {
  const unit = buildUnits.value[unitIndex];
  if (!unit || unit.los.length === 0) return false;
  return unit.los.every((_, loIndex) => !!buildCheckedLos.value[buildLosCheckedKey(unitIndex, loIndex)]);
}

/** 单元前的多选框：整单元勾选 / 取消勾选 */
function toggleBuildUnitCheck(unitIndex: number): void {
  const unit = buildUnits.value[unitIndex];
  if (!unit) return;
  const next = { ...buildCheckedLos.value };
  const check = !buildUnitAllChecked(unitIndex);
  unit.los.forEach((_, loIndex) => {
    const key = buildLosCheckedKey(unitIndex, loIndex);
    if (check) next[key] = true;
    else delete next[key];
  });
  buildCheckedLos.value = next;
}

function toggleBuildLosSelectAll(): void {
  if (buildAllLosChecked.value) {
    buildCheckedLos.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  buildUnits.value.forEach((unit, unitIndex) => {
    unit.los.forEach((_, loIndex) => {
      next[buildLosCheckedKey(unitIndex, loIndex)] = true;
    });
  });
  buildCheckedLos.value = next;
}

/** 从解析草稿里移除勾选的知识点（保存并发布时才写入后端） */
function deleteCheckedBuildLos(): void {
  if (buildCheckedLoCount.value === 0) return;
  let removed = 0;
  buildUnits.value = buildUnits.value.map((unit, unitIndex) => ({
    ...unit,
    los: unit.los.filter((_, loIndex) => {
      const keep = !buildCheckedLos.value[buildLosCheckedKey(unitIndex, loIndex)];
      if (!keep) removed += 1;
      return keep;
    }),
  }));
  buildCheckedLos.value = {};
  buildSelected.value = null;
  buildEditing.value = null;
  showToast(`已从草稿移除 ${removed} 个知识点`);
}

/** 通过所选：先保存并发布草稿，再把勾选的知识点设为通过（学生可见） */
async function approveSelectedBuildLos(): Promise<void> {
  const job = buildJob.value;
  if (!job || buildCheckedLoCount.value === 0) return;
  const codes: string[] = [];
  buildUnits.value.forEach((unit, unitIndex) => {
    unit.los.forEach((lo, loIndex) => {
      if (buildCheckedLos.value[buildLosCheckedKey(unitIndex, loIndex)] && lo.code.trim()) {
        codes.push(lo.code.trim());
      }
    });
  });
  if (codes.length === 0) {
    showToast('勾选的知识点缺少编号，不能通过。', 'error');
    return;
  }
  await withActionBusy('build-approve-selected', async () => {
    try {
      await api(`/admin/subjects/build/${job.id}`, { method: 'PATCH', json: buildDraftPayload() });
      await api(`/admin/subjects/build/${job.id}/publish`, { method: 'POST' });
      let done = 0;
      let failed = 0;
      for (const code of codes) {
        const id = `lo_${job.subject_code}_${code.replace(/[^0-9a-zA-Z]/g, '_')}`;
        try {
          await api(`/admin/los/${id}/status`, { method: 'PATCH', json: { status: 'approved' } });
          done += 1;
        } catch {
          failed += 1;
        }
      }
      const detail = await api<{ job: BuildJob }>(`/admin/subjects/build/${job.id}`);
      syncBuildForm(detail.job);
      outlineCode.value = detail.job.subject_code;
      await reloadOutline();
      if (failed > 0) showToast(`已保存发布，通过 ${done} 个知识点，${failed} 个失败。`, 'error');
      else showToast(`已保存发布，并通过 ${done} 个知识点。`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '通过失败', 'error');
    }
  });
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
  // 待审核知识点勾选也只保留仍存在的
  const alivePending: Record<string, boolean> = {};
  for (const unit of outlineUnits.value) {
    for (const lo of unit.los) {
      if (lo.status !== 'approved' && outlinePendingSelected.value[lo.id]) alivePending[lo.id] = true;
    }
  }
  outlinePendingSelected.value = alivePending;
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
  await withActionBusy(`lo-approve-${id}`, async () => {
    await api(`/admin/los/${id}/status`, { method: 'PATCH', json: { status: 'approved' } });
    await reloadOutline();
    message.value = '知识点已通过，学生现在可以看到。';
  });
}

async function approveAllPendingLo(): Promise<void> {
  const code = outlineCode.value.trim();
  if (!code) return;
  await withActionBusy('outline-approve-all', async () => {
    await api(`/admin/subjects/${encodeURIComponent(code)}/approve-los`, { method: 'POST' });
    await reloadOutline();
    message.value = '全部待审核知识点已通过，学生现在可以看到。';
  });
}

function toggleOutlineLo(id: string): void {
  outlineOpenLo.value = { ...outlineOpenLo.value, [id]: !outlineOpenLo.value[id] };
}

function toggleOutlineUnit(id: string): void {
  outlineOpenUnit.value = { ...outlineOpenUnit.value, [id]: !outlineOpenUnit.value[id] };
}

/** 公共「编辑」按钮：只选中 1 个知识点时，展开其单元并进入编辑 */
function editSelectedOutline(): void {
  if (outlineSelectedIds.value.length !== 1) return;
  const targetId = outlineSelectedIds.value[0];
  for (const unit of outlineUnits.value) {
    const lo = unit.los.find((item) => item.id === targetId);
    if (!lo) continue;
    outlineOpenUnit.value = { ...outlineOpenUnit.value, [unit.id]: true };
    startEditLo(lo);
    return;
  }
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

const outlinePendingUnits = computed(() => {
  return outlineUnits.value
    .map((unit) => ({ ...unit, los: unit.los.filter((lo) => lo.status !== 'approved') }))
    .filter((unit) => unit.los.length > 0);
});
const outlinePendingCount = computed(() => outlinePendingUnits.value.reduce((sum, unit) => sum + unit.los.length, 0));
const outlineApprovedUnits = computed(() =>
  outlineUnits.value.map((unit) => ({ ...unit, los: unit.los.filter((lo) => lo.status === 'approved') })),
);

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

/** 待审核知识点勾选（与「管理知识点」的勾选分开） */
const outlinePendingSelected = ref<Record<string, boolean>>({});
function toggleOutlinePendingSelect(id: string): void {
  outlinePendingSelected.value = { ...outlinePendingSelected.value, [id]: !outlinePendingSelected.value[id] };
}
const outlinePendingSelectedIds = computed(() =>
  outlinePendingUnits.value.flatMap((u) => u.los).filter((lo) => outlinePendingSelected.value[lo.id]).map((lo) => lo.id),
);
const outlinePendingAllSelected = computed(() =>
  outlinePendingCount.value > 0 && outlinePendingSelectedIds.value.length === outlinePendingCount.value,
);
function toggleOutlinePendingSelectAll(): void {
  if (outlinePendingAllSelected.value) {
    outlinePendingSelected.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const u of outlinePendingUnits.value) for (const lo of u.los) next[lo.id] = true;
  outlinePendingSelected.value = next;
}
async function approveSelectedPendingLo(): Promise<void> {
  const ids = outlinePendingSelectedIds.value;
  if (ids.length === 0) return;
  await withActionBusy('outline-approve-selected', async () => {
    let done = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await api(`/admin/los/${id}/status`, { method: 'PATCH', json: { status: 'approved' } });
        done += 1;
      } catch {
        failed += 1;
      }
    }
    outlinePendingSelected.value = {};
    await reloadOutline();
    if (failed > 0) showToast(`已通过 ${done} 个知识点，${failed} 个失败。`, 'error');
    else showToast(`已通过 ${done} 个知识点。`);
  });
}
async function deleteSelectedPendingLo(): Promise<void> {
  const ids = outlinePendingSelectedIds.value;
  if (ids.length === 0) return;
  await withActionBusy('outline-pending-delete-selected', async () => {
    let done = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await api(`/admin/los/${id}`, { method: 'DELETE' });
        done += 1;
      } catch {
        failed += 1;
      }
    }
    outlinePendingSelected.value = {};
    await reloadOutline();
    if (failed > 0) showToast(`已删除 ${done} 个，${failed} 个删除失败。`, 'error');
    else showToast(`已删除 ${done} 个。`);
  });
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
  llmStatus.value['ai-drafts'] = { text: 'AI 建议分会调用 LLM（只有配置了可用 LLM 时才生效），产出仍需人工确认。', class: 'llm-alert' };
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
  const wanted = typeof route.query.tab === 'string' ? route.query.tab : '';
  const allowed: Tab[] = ['questions', 'vocab', 'llm', 'build', 'ai', 'knowledge'];
  if (allowed.includes(wanted as Tab)) tab.value = wanted as Tab;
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
      <button class="tab" :class="{ active: tab === 'vocab' }" type="button" @click="tab = 'vocab'; loadVocab(); loadTtsSettings()">词汇管理</button>
      <button class="tab" :class="{ active: tab === 'questions' }" type="button" @click="tab = 'questions'">题库管理</button>
      <button class="tab" :class="{ active: tab === 'ai' }" type="button" @click="tab = 'ai'; loadAiDrafts()">AI 批改</button>
      <button class="tab" :class="{ active: tab === 'llm' }" type="button" @click="tab = 'llm'">LLM 配置</button>
      <button class="tab" :class="{ active: tab === 'knowledge' }" type="button" @click="tab = 'knowledge'">知识点映射校对</button>
    </div>

    <p v-if="error" class="badge bad">{{ error }}</p>

    <template v-if="tab === 'questions'">
      <div class="admin-sub-layout">
      <nav class="tabs question-tabs admin-sub-tabs" aria-label="题库管理子页签">
        <button class="tab" :class="{ active: questionTab === 'new' }" type="button" @click="questionTab = 'new'">新建题目</button>
        <button class="tab" :class="{ active: questionTab === 'import' }" type="button" @click="questionTab = 'import'">导入题库</button>
        <button class="tab" :class="{ active: questionTab === 'paper' }" type="button" @click="questionTab = 'paper'">真题抓取</button>
        <button class="tab" :class="{ active: questionTab === 'review' }" type="button" @click="questionTab = 'review'">审核题库（{{ pendingQuestions.length }}）</button>
        <button class="tab" :class="{ active: questionTab === 'manage' }" type="button" @click="questionTab = 'manage'">题库管理（{{ approvedQuestions.length }}）</button>
      </nav>
      <div class="admin-sub-body">

      <div v-if="isQuestionTab('new')">
      <div class="card">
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
      </div>
      </div>

      <!-- 新建题目 TAB 结束 -->

      <div v-if="isQuestionTab('import')">
      <div class="card">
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
            <button class="tab" :class="{ active: importMode === 'drafts' }" type="button" @click="importMode = 'drafts'; loadDrafts()">待发布题目草稿（{{ questionDrafts.length }}）</button>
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
      </div>
      </div>

      <!-- 导入题库 TAB 结束 -->

      <div v-if="isQuestionTab('paper')">
      <div class="card">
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

      <!-- 抓取留痕 TAB 结束 -->
      </div>

      <!-- 审核题库 TAB 开始 -->
      <div v-if="isQuestionTab('review')">
      <div class="card">
          <div class="manage-toolbar">
            <label class="manage-subject-field">
              科目代码
              <select v-model="questionSubjectTab" class="input">
                <option v-for="opt in questionSubjectOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </label>
            <button class="btn ghost" type="button" @click="loadQuestions">刷新</button>
            <div class="toolbar-break" aria-hidden="true"></div>
            <button class="btn" type="button" :disabled="questionSubjectTotal() === 0" @click="toggleQuestionSubjectSelectAll">
              {{ questionSubjectAllSelected() ? '取消全选' : '全选' }}
            </button>
            <button class="btn primary" type="button" :disabled="questionSubjectSelectedCount() === 0" @click="reviewSelectedQuestions('approved')">
              通过所选（{{ questionSubjectSelectedCount() }}）
            </button>
            <button class="btn ghost" type="button" :disabled="questionSubjectSelectedCount() === 0 || isActionBusy('q-reject')" @click="reviewSelectedQuestions('rejected')">
              {{ isActionBusy('q-reject') ? '删除中…' : `删除所选（${questionSubjectSelectedCount()}）` }}
            </button>
          </div>
          <p v-if="questionSubjectTotal() === 0" class="muted small">没有待审核题目。</p>
          <template v-else>
          <div v-for="group in pendingQuestionsBySubject.filter((g) => questionSubjectFor() === 'all' || g.subjectId === questionSubjectFor())" :key="group.subjectId" class="card" style="margin-top: 0.5rem;">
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
              </div>
            </template>
          </div>
          </template>
      </div>
      <!-- 审核题库 TAB 结束 -->
      </div>

      <!-- 题库管理 TAB 开始 -->
      <div v-if="isQuestionTab('manage')">
      <div class="card">
        <div class="manage-toolbar">
          <label class="manage-subject-field">
            科目代码
            <select v-model="manageQuestionSubjectTab" class="input">
              <option v-for="opt in questionSubjectOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </label>
          <button class="btn ghost" type="button" @click="loadQuestions">刷新</button>
          <div class="toolbar-break" aria-hidden="true"></div>
          <button class="btn" type="button" :disabled="manageQuestionsFiltered().length === 0" @click="toggleManageQuestionSelectAll">
            {{ manageQuestionAllSelected() ? '取消全选' : '全选' }}
          </button>
          <button class="btn" type="button" :disabled="manageQuestionSelectedCount() !== 1" title="勾选 1 道题后可编辑" @click="editSelectedManageQuestion">编辑所选</button>
          <button class="btn ghost danger" type="button" :disabled="manageQuestionSelectedCount() === 0 || isActionBusy('q-delete-selected')" @click="removeSelectedQuestions">
            {{ isActionBusy('q-delete-selected') ? '删除中…' : `删除所选（${manageQuestionSelectedCount()}）` }}
          </button>
        </div>
        <p v-if="manageQuestionsFiltered().length === 0" class="muted small">没有已通过的题目。</p>
        <div v-for="question in manageQuestionsFiltered()" :key="question.id" class="draft-item">
          <div class="small muted">
            <input
              type="checkbox"
              :checked="!!manageSelected[question.id]"
              :aria-label="`选择题目 ${question.id}`"
              @change="toggleManageQuestionSelect(question.id)"
            />
            {{ question.id }} · {{ question.subject_id }} · {{ question.source_type === 'past_paper' ? '真题' : '练习题' }} · {{ question.question_type }} · {{ question.marks_max }} 分 · {{ question.paper_type }}
          </div>
          <p class="small">{{ question.stem_en }}</p>
          <p class="small muted">{{ question.stem_zh }}</p>
          <div v-if="editingQuestionId === question.id" class="card vocab-edit">
            <div class="form-grid">
              <label>资格<input v-model="editQuestion.qualification" class="input" /></label>
              <label>Tier
                <select v-model="editQuestion.tier" class="input">
                  <option value="">无 / 默认</option>
                  <option value="CORE">Core</option>
                  <option value="EXTENDED">Extended</option>
                </select>
              </label>
              <label>试卷<input v-model="editQuestion.paper_type" class="input" /></label>
              <label>题型<input v-model="editQuestion.question_type" class="input" /></label>
              <label>满分<input v-model.number="editQuestion.marks_max" class="input" type="number" min="1" /></label>
              <label>判分方式
                <select v-model="editQuestion.grading_mode" class="input">
                  <option value="mark_points">得分点</option>
                  <option value="rubric">Rubric</option>
                </select>
              </label>
              <label v-if="editQuestion.grading_mode === 'rubric'">Rubric Key<input v-model="editQuestion.rubric_key" class="input" /></label>
              <label>正确答案<input v-model="editQuestion.correct_answer" class="input" placeholder="如 B" /></label>
            </div>
            <label class="block">英文题干<textarea v-model="editQuestion.stem_en" class="input textarea" /></label>
            <label class="block">中文题干<textarea v-model="editQuestion.stem_zh" class="input textarea" /></label>
            <label class="block">选项（每行一个）<textarea v-model="editQuestion.options" class="input textarea" placeholder="A. ...&#10;B. ..." /></label>
            <label v-if="editQuestion.grading_mode !== 'rubric'" class="block">得分点（每行一个）<textarea v-model="editQuestion.mark_scheme" class="input textarea" /></label>
            <div class="btn-row">
              <button class="btn primary" type="button" @click="saveEditQuestion(question)">保存</button>
              <button class="btn ghost" type="button" @click="cancelEditQuestion">取消</button>
            </div>
          </div>
        </div>
      </div>
      <!-- 题库管理 TAB 结束 -->
      </div>
      </div></div>
    </template>

    <template v-if="tab === 'build'">
      <div class="admin-sub-layout">
      <nav class="tabs build-tabs admin-sub-tabs" aria-label="科目建档子页签">
        <button class="tab" :class="{ active: buildMode === 'index' }" type="button" @click="buildMode = 'index'">代码索引</button>
        <button class="tab" :class="{ active: buildMode === 'main' }" type="button" @click="buildMode = 'main'">大纲知识点提取</button>
        <button class="tab" :class="{ active: buildMode === 'import' }" type="button" @click="buildMode = 'import'">补充知识点提取</button>
        <button class="tab" :class="{ active: buildMode === 'outline' }" type="button" @click="buildMode = 'outline'">管理知识点</button>
      </nav>
      <div class="admin-sub-body">
      <div class="card">
        <template v-if="buildMode === 'index'">
          <p class="small muted">抓取 sitemap 建立代码索引（只建索引，不抓内容，不抓真题）。</p>
          <div class="btn-row">
            <input v-model="buildIndexUrl" class="input flex-1" type="url" aria-label="sitemap URL" placeholder="https://www.cambridgeinternational.org/sitemap_seo.xml" />
            <button class="btn primary" type="button" :disabled="isRunning || !buildIndexUrl.trim()" @click="buildIndex">开始建索引</button>
          </div>
          <p v-if="busyFor('build-index')" class="small card-busy" role="status">{{ busyFor('build-index') }}</p>
          <p v-if="lastResult('build-index')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('build-index') }">{{ lastResult('build-index') }}</p>
        </template>
        <template v-if="buildMode === 'main'">
        <p class="small muted">
          输入代码 → 索引命中 → 抓主页 → 取 syllabus PDF（只存 R2，不搬运正文）→ 浏览器 pdf.js 按版面坐标解析 → 生成草稿 →
          待审核卷组 → 发布。支持剑桥新版 C1.1 / E1.1 编号与 Paper 表格；新知识点默认 pending，审核后才对学生可见。
        </p>
        <div class="build-main-row">
          <label class="build-combo-field">
            科目代码
            <select v-model="buildCode" class="input" @change="restoreBuildJob()">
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
          <h3>待审核清单</h3>
          <p class="small muted">解析结果可以直接增删改；标题留空的单元或知识点会在保存时忽略。已存在的同顺序单元和同编号知识点会更新，不会重复创建。点击单元行或知识点行选中，再点上方「编辑」修改；勾选知识点前的框可多选，勾选单元前的框可整单元勾选，再点「全选」「删除所选」或「通过所选」（通过所选会先保存并发布草稿，再把勾选的知识点设为通过）。</p>
          <div class="btn-row">
            <button class="btn" type="button" @click="addBuildUnit">新增单元</button>
            <button class="btn" type="button" :disabled="!buildSelected" @click="addBuildLo">新增知识点</button>
            <button class="btn" type="button" :disabled="!buildSelected" @click="editBuildSelected">编辑</button>
            <button class="btn" type="button" :disabled="buildTotalLoCount === 0" @click="toggleBuildLosSelectAll">{{ buildAllLosChecked ? '取消全选' : '全选' }}</button>
            <button class="btn ghost danger" type="button" :disabled="buildCheckedLoCount === 0" @click="deleteCheckedBuildLos">删除所选（{{ buildCheckedLoCount }}）</button>
            <button class="btn primary" type="button" :disabled="buildCheckedLoCount === 0 || isActionBusy('build-approve-selected')" @click="approveSelectedBuildLos">
              {{ isActionBusy('build-approve-selected') ? '通过中…' : `通过所选（${buildCheckedLoCount}）` }}
            </button>
          </div>
          <p v-if="busyFor('build-outline')" class="small card-busy" role="status">{{ busyFor('build-outline') }}</p>
          <p v-if="lastResult('build-outline')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('build-outline') }">{{ lastResult('build-outline') }}</p>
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
              <input
                type="checkbox"
                :checked="buildUnitAllChecked(unitIndex)"
                :aria-label="`选择单元 ${unit.title_en || unit.order_index}`"
                @click.stop
                @change="toggleBuildUnitCheck(unitIndex)"
              />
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
                    <th aria-label="选择"></th>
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
                    <td @click.stop>
                      <input
                        type="checkbox"
                        :checked="!!buildCheckedLos[buildLosCheckedKey(unitIndex, loIndex)]"
                        :aria-label="`选择草稿知识点 ${lo.code || lo.title_en}`"
                        @change="toggleBuildLoCheck(unitIndex, loIndex)"
                      />
                    </td>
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
                    <td colspan="5" class="small muted">暂无知识点</td>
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
          <div class="tabs">
            <button class="tab" :class="{ active: importLoView === 'extract' }" type="button" @click="importLoView = 'extract'">知识点提取</button>
            <button class="tab" :class="{ active: importLoView === 'drafts' }" type="button" @click="importLoView = 'drafts'; loadDrafts(); loadImportUnits()">待审核清单（{{ loDrafts.length }}）</button>
          </div>
          <template v-if="importLoView === 'extract'">
          <p class="small muted">
            用来零散补充或修订科目大纲里的单个知识点（LO），不用于整份大纲建档。流程：选科目 → 填网页 URL 点「网页解析」把网页正文填入文本框，或直接粘贴文本（每块之间空一行）→ 点「生成草稿」：每块生成一条待审核草稿，第一行当作英文标题，整块内容当作正文。在下方「待审核清单」标签里给每条草稿选「所属单元」、填「知识点编号」（如 0580.1.4），点「通过入库」才会写入科目大纲，「驳回」则丢弃。新写入的知识点默认是 pending，学生看不到，要到「管理知识点」里点「通过」才对页面上线。注意：网页解析只抓网页，不解析 PDF；整份 0580 大纲请用上面的「大纲知识点提取」。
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

          <template v-if="importLoView === 'drafts'">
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
                {{
                  isActionBusy('lo-reject')
                    ? loRejectProgress.total > 0
                      ? `删除中… ${loRejectProgress.done}/${loRejectProgress.total}`
                      : '删除中…'
                    : `删除所选（${loSelectedIds.length}）`
                }}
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
        </template>

        <template v-if="buildMode === 'outline'">
        <p v-if="busyFor('build-outline')" class="small card-busy" role="status">{{ busyFor('build-outline') }}</p>
        <p v-if="lastResult('build-outline')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('build-outline') }">{{ lastResult('build-outline') }}</p>
        <p class="small muted">
          只显示已通过（approved）的知识点；待审核知识点请在「大纲知识点提取 → 待审核清单」里通过。
        </p>
        <div class="build-outline-row">
          <div class="outline-top">
            <label class="build-combo-field">
              科目代码
              <select v-model="outlineCode" class="input">
                <option v-for="item in subjectOptionsWith(outlineCode)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
              </select>
            </label>
            <button class="btn" type="button" @click="loadOutline">刷新大纲</button>
          </div>
          <div class="btn-row outline-actions">
            <button class="btn" type="button" :disabled="outlineUnits.length === 0" @click="toggleOutlineSelectAll">
              {{ outlineAllSelected ? '取消全选' : '全选' }}
            </button>
            <button
              class="btn"
              type="button"
              :disabled="outlineSelectedIds.length !== 1"
              :title="outlineSelectedIds.length !== 1 ? '勾选 1 个知识点后可编辑' : '编辑所选知识点'"
              @click="editSelectedOutline"
            >编辑</button>
            <button class="btn ghost danger" type="button" :disabled="outlineSelectedCount === 0 || isActionBusy('outline-delete-selected')" @click="deleteSelectedOutline">
              {{ isActionBusy('outline-delete-selected') ? '删除中…' : `删除所选（${outlineSelectedCount}）` }}
            </button>
          </div>
        </div>
        <p v-if="outlineUnits.length === 0" class="muted small">输入科目代码并点「刷新大纲」。</p>
        <div v-for="unit in outlineApprovedUnits" :key="unit.id" class="draft-item">
          <div class="btn-row outline-unit-head">
            <input
              type="checkbox"
              :checked="!!outlineSelectedUnits[unit.id]"
              :aria-label="`选择单元 ${unit.title_en}`"
              @change="toggleOutlineSelectUnit(unit.id)"
            />
            <button
              class="outline-arrow"
              type="button"
              :aria-expanded="!!outlineOpenUnit[unit.id]"
              :title="outlineOpenUnit[unit.id] ? '收起单元' : '展开单元'"
              @click="toggleOutlineUnit(unit.id)"
            >{{ outlineOpenUnit[unit.id] ? '▾' : '▸' }}</button>
            <strong class="outline-unit-title" @click="toggleOutlineUnit(unit.id)">
              {{ unit.title_en }}<span v-if="unit.title_zh" class="outline-unit-zh"> · {{ unit.title_zh }}</span>
            </strong>
            <span class="small muted">（{{ unit.los.length }} 个知识点）</span>
          </div>
          <template v-if="outlineOpenUnit[unit.id]">
          <p v-if="unit.los.length === 0" class="small muted">该单元暂无知识点。</p>
          <div v-for="lo in unit.los" :key="lo.id" class="draft-item">
            <div class="btn-row">
              <input
                type="checkbox"
                :checked="!!outlineSelected[lo.id]"
                :aria-label="`选择知识点 ${lo.code}`"
                @change="toggleOutlineSelect(lo.id)"
              />
              <button class="outline-arrow" type="button" :title="outlineOpenLo[lo.id] ? '收起正文' : '展开正文'" @click="toggleOutlineLo(lo.id)">
                {{ outlineOpenLo[lo.id] ? '▾' : '▸' }}
              </button>
              <span class="small">
                {{ lo.code }} · {{ lo.title_en }}
                <span v-if="lo.title_zh" class="muted"> / {{ lo.title_zh }}</span>
                <span v-if="lo.status !== 'approved'" class="badge warn">{{ lo.status }}</span>
              </span>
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
          </template>
        </div>
        </template>
      </div>
      </div></div>
    </template>

    <template v-if="tab === 'ai'">
      <div class="card">
        <button class="card-toggle" type="button" @click="toggleSection('a-drafts')">
          <span>{{ expandedSections['a-drafts'] ? '▾' : '▸' }}</span>
          <span class="card-toggle-title">AI 批改（{{ aiDrafts.length }}）</span>
        </button>
        <template v-if="expandedSections['a-drafts']">
        <p class="small muted">AI 只产出待发布草稿（ai_score_drafts）；只有人工点「确认写入」才会写 attempt_answers.marks_gained。
          弱模型不参与主观评分（AI_SCORE_UNAVAILABLE）。
        </p>
        <p class="small llm-alert">⚠️ 本操作使用 LLM：点「刷新人工确认」或「确认写入」前，AI 建议分由 LLM 模型生成，未配置可用 LLM 时不生效。</p>
        <p v-if="llmStatusText('ai-drafts')" class="small" :class="llmStatusClass('ai-drafts')">{{ llmStatusText('ai-drafts') }}</p>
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
      <div class="admin-sub-layout">
      <nav class="tabs vocab-tabs admin-sub-tabs" aria-label="词汇管理子页签">
        <button class="tab" :class="{ active: vocabTab === 'extract' }" type="button" @click="setVocabTab('extract')">导入术语</button>
        <button class="tab" :class="{ active: vocabTab === 'import' }" type="button" @click="setVocabTab('import')">导入词汇</button>
        <button class="tab" :class="{ active: vocabTab === 'review' }" type="button" @click="setVocabTab('review')">待审核词条（{{ pendingVocab.length }}）</button>
        <button class="tab" :class="{ active: vocabTab === 'delete' }" type="button" @click="setVocabTab('delete')">待删除词条（{{ pendingDeleteRequests.length }}）</button>
        <button class="tab" :class="{ active: vocabTab === 'all' }" type="button" @click="setVocabTab('all')">管理词条（{{ allVocab.filter((item) => item.status === 'approved').length }}）</button>
        <button class="tab" :class="{ active: vocabTab === 'tts' }" type="button" @click="setVocabTab('tts')">词汇发音</button>
      </nav>
      <div class="admin-sub-body">

      <template v-if="vocabTab === 'extract'">
      <div class="card">
        <strong>提取术语</strong>
        <div class="build-import-row">
          <label class="build-combo-field">
            科目代码
            <select v-model="vocabExtractCode" class="input">
              <option v-for="item in subjectOptionsWith(vocabExtractCode)" :key="item.code" :value="item.code">{{ item.code }}{{ item.label ? ' · ' + item.label : '' }}</option>
            </select>
          </label>
          <label class="build-combo-field">
            链接地址（可空，填网页地址，或者 PDF 链接地址）
            <input v-model="vocabExtractUrl" class="input" placeholder="可空，例如 https://.../某词表页面" />
          </label>
          <button class="btn primary build-row-btn" type="button" :disabled="!!busyFor('v-extract')" @click="extractVocab">提取术语</button>
        </div>
        <p class="small muted">按科目代码提取该科目的大纲（learning outcomes）和题目里的术语；链接地址可不填，填了会额外抓取该网页一起提取（不要填网站首页）。提取使用科目术语表 + LLM，未配置 LLM 或调用失败时只用术语表。新增词条是 pending，需要到「待审核词条」点「审核所选」才对页面上线；新增出处挂在对应词条的出处里。</p>
        <p class="small llm-alert">⚠️ 本操作使用 LLM：点「提取术语」时会调用 LLM 从大纲和题目里提取术语，LLM 不可用时只用科目术语表。</p>
        <p v-if="llmStatusText('v-extract')" class="small" :class="llmStatusClass('v-extract')">{{ llmStatusText('v-extract') }}</p>
        <p v-if="busyFor('v-extract')" class="small card-busy" role="status">{{ busyFor('v-extract') }}</p>
        <p v-if="lastResult('v-extract')" class="small card-result" :class="{ 'card-result-error': !resultIsOk('v-extract') }">{{ lastResult('v-extract') }}</p>
      </div>
      </template>

      <template v-if="vocabTab === 'import'">
      <div class="card">
        <strong>自定义导入词汇</strong>
          <p class="small muted">支持 TXT / CSV / PDF / 图片 OCR。支持四种写法：① 用 @ 分隔：单词@英文释义@中文释义（如 inert@Does not react easily@惰性的；不活泼的）；② 词表释义：英文：英文释义/中文释义；多条用 ； 分隔（如 transistor：a semiconductor device/晶体管；）。导入的英文释义和中文释义按原文保存，不会自动翻译；同名词条再次导入会覆盖更新，缺少的释义留空，可稍后在词条管理里点「LLM 补全所选」补全。③ 每行一条：英文,中文释义（或 Tab 分隔；CSV 可带表头 term_en,term_zh,definition_en,definition_zh,ipa）；④ PDF 词表：英文 中文 或 英文 / 中文，多对用 / 隔开（如 base / collector / 基极 / 集电极 会拆成两条）；中文后面的英文解释会存为英文释义。页码、页眉、纯英文段落会自动跳过。导入会分批发送，不限总条数。导入分类可直接输入新名称。</p>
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
                <option value="pending">进入待审核（pending）</option>
                <option value="approved">直接通过（approved，学生可见）</option>
              </select>
            </label>
            <label>
              字段分隔符（英文词 / 英文释义 / 中文释义之间）
              <input v-model="vocabImportFieldSep" class="input" placeholder="@" aria-label="字段分隔符" />
            </label>
            <label>
              每条结尾分隔符
              <input v-model="vocabImportRecordSep" class="input" placeholder="<br>" aria-label="每条结尾分隔符" />
            </label>
          </div>
          <div v-if="vocabCategories.length > 0 || vocabUncategorizedCount > 0" class="vocab-category-manage">
            <p class="small muted">已有分类（可改名，改名后该分类下全部词条同步更新）：</p>
            <div v-if="vocabUncategorizedCount > 0" class="btn-row">
              <input
                v-model="uncategorizedRenameDraft"
                class="input inline"
                placeholder="给未分类词条命名分类"
                aria-label="未分类词条的新分类名"
              />
              <button
                class="btn ghost small-btn"
                type="button"
                :disabled="isActionBusy('vocab-cat-uncategorized') || !uncategorizedRenameDraft.trim()"
                @click="renameUncategorizedVocabCategory"
              >{{ isActionBusy('vocab-cat-uncategorized') ? '改名中…' : `给未分类（${vocabUncategorizedCount} 词）改名` }}</button>
            </div>
            <div v-for="cat in vocabCategories" :key="cat" class="btn-row">
              <input
                v-model="categoryRenameDraft[cat]"
                class="input inline"
                :aria-label="`分类 ${cat} 的新名称`"
              />
              <button
                class="btn ghost small-btn"
                type="button"
                :disabled="isActionBusy(`vocab-cat-${cat}`) || !(categoryRenameDraft[cat] ?? '').trim() || (categoryRenameDraft[cat] ?? '').trim() === cat"
                @click="renameVocabCategory(cat)"
              >{{ isActionBusy(`vocab-cat-${cat}`) ? '改名中…' : '改名' }}</button>
            </div>
          </div>
          <label class="block">
            词条文本（每条用「每条结尾分隔符」分开，默认 &lt;br&gt; 或换行；每条内用「字段分隔符」分开，默认 @：英文词@英文释义@中文释义；也兼容 英文：英文释义/中文释义；或 英文,中文释义）
            <textarea v-model="vocabImportText" class="input textarea big" placeholder="inert@Does not react easily@惰性的；不活泼的<br>transistor@a semiconductor device used to amplify signals@晶体管<br>abiotic factor,非生物因素" />
          </label>
          <div v-if="vocabImportEdits.length > 0" class="vocab-import-preview">
            <p class="small">
              解析结果：<strong>{{ vocabImportEdits.length }}</strong> 条（全部列出，可直接修改；英文词、英文释义、中文释义一一对应）
            </p>
            <div class="vocab-import-rows">
              <div v-for="(item, i) in vocabImportEdits" :key="i" class="vocab-import-row">
                <input v-model="item.term_en" class="input" placeholder="英文词" :aria-label="`第 ${i + 1} 条英文词`" />
                <input v-model="item.definition_en" class="input" placeholder="英文释义（可空）" :aria-label="`第 ${i + 1} 条英文释义`" />
                <input v-model="item.term_zh" class="input" placeholder="中文释义（可空）" :aria-label="`第 ${i + 1} 条中文释义`" />
              </div>
            </div>
          </div>
          <div class="btn-row">
            <button class="btn primary" type="button" :disabled="vocabImportBusy" @click="importVocab">{{ vocabImportBusy ? '导入中…' : '导入词汇' }}</button>
          </div>
          <p v-if="vocabImportResult" class="small" :class="vocabImportResult.includes('失败') ? 'card-result-error' : 'card-result'">{{ vocabImportResult }}</p>
      </div>
      </template>

      <template v-for="group in manageGroups" :key="group.key">
        <template v-if="vocabTab === 'review' || vocabTab === 'all' || vocabTab === 'delete'">
        <div v-if="vocabTab === 'review'" class="card">
          <div class="manage-head">
            <strong>审核 · 待审核{{ group.label }}（{{ filterByVocabSubject(group.pending, vocabTab).length }}）</strong>
          </div>
          <div class="manage-toolbar">
            <label class="manage-subject-field">
              科目代码
              <select v-model="vocabSubjectTab[vocabTab]" class="input">
                <option v-for="opt in vocabFilterOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </label>
            <label class="manage-subject-field manage-review-order-field">
              审核顺序
              <select v-model="vocabReviewOrder" class="input" aria-label="审核保存顺序">
                <option value="word">按单词顺序</option>
                <option value="alpha">按字母顺序</option>
              </select>
            </label>
            <button class="btn ghost" type="button" @click="loadVocab">刷新</button>
            <div class="toolbar-break" aria-hidden="true"></div>
            <button class="btn" type="button" :disabled="filterByVocabSubject(group.pending, vocabTab).length === 0" @click="toggleSubjectVocabSelectAll(group.pending, vocabTab)">
              {{ filterByVocabSubject(group.pending, vocabTab).length > 0 && filterByVocabSubject(group.pending, vocabTab).every((it) => vocabSelected[it.id]) ? '取消全选' : '全选' }}
            </button>
            <button class="btn" type="button" :disabled="vocabSelectedIdsFor(filterByVocabSubject(group.pending, vocabTab)).length !== 1" title="勾选 1 个词条后可编辑" @click="editSelectedVocab(filterByVocabSubject(group.pending, vocabTab))">编辑所选</button>
            <button class="btn primary" type="button" :disabled="vocabSelectedIdsFor(filterByVocabSubject(group.pending, vocabTab)).length === 0 || isActionBusy('vocab-approve-selected')" @click="approveSelectedVocab(filterByVocabSubject(group.pending, vocabTab))">
              {{ isActionBusy('vocab-approve-selected') ? '审核中…' : `审核所选（${vocabSelectedIdsFor(filterByVocabSubject(group.pending, vocabTab)).length}）` }}
            </button>
            <button class="btn" type="button" title="调用 LLM 只补全缺少的中文释义、英文释义和中文解释，已有内容不改写" :disabled="vocabSelectedIdsFor(filterByVocabSubject(group.pending, vocabTab)).length === 0 || isActionBusy('vocab-complete-selected')" @click="completeSelectedVocab(filterByVocabSubject(group.pending, vocabTab))">
              {{ isActionBusy('vocab-complete-selected') ? '补全中…' : `LLM 补全所选（${vocabSelectedIdsFor(filterByVocabSubject(group.pending, vocabTab)).length}）` }}
            </button>
            <button class="btn ghost danger" type="button" :disabled="vocabSelectedIdsFor(filterByVocabSubject(group.pending, vocabTab)).length === 0 || isActionBusy('vocab-delete-selected')" @click="deleteSelectedVocab(filterByVocabSubject(group.pending, vocabTab))">
              {{ isActionBusy('vocab-delete-selected') ? '删除中…' : `删除所选（${vocabSelectedIdsFor(filterByVocabSubject(group.pending, vocabTab)).length}）` }}
            </button>
          </div>
          <p v-if="filterByVocabSubject(group.pending, vocabTab).length === 0" class="muted small">没有待审核{{ group.label }}。</p>
          <template v-else>
            <div v-for="item in filterByVocabSubject(group.pending, vocabTab)" :key="item.id" class="draft-item">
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
              <div v-if="editingVocabId === item.id" class="card vocab-edit">
                <div class="form-grid">
                  <label>英文词<input v-model="vocabEdit.term_en" class="input" /></label>
                  <label>中文释义<input v-model="vocabEdit.term_zh" class="input" /></label>
                  <label>音标<input v-model="vocabEdit.ipa" class="input" /></label>
                  <label>词性<input v-model="vocabEdit.pos" class="input" /></label>
                  <label>科目代码<input v-model="vocabEdit.subject_code" class="input" /></label>
                  <label>分类<input v-model="vocabEdit.category" class="input" /></label>
                </div>
                <label class="block">英文解释<textarea v-model="vocabEdit.definition_en" class="input textarea" /></label>
                <label class="block">中文解释<textarea v-model="vocabEdit.definition_zh" class="input textarea" /></label>
                <div class="btn-row">
                  <button class="btn primary" type="button" :disabled="isActionBusy(`vocab-edit-${item.id}`)" @click="saveEditVocab(item)">
                    {{ isActionBusy(`vocab-edit-${item.id}`) ? '保存中…' : '保存' }}
                  </button>
                  <button class="btn ghost" type="button" @click="cancelEditVocab">取消</button>
                </div>
              </div>
            </div>
          </template>
        </div>

        <div v-if="vocabTab === 'all'" class="card">
          <div class="manage-head">
            <strong>管理{{ group.label }}（{{ group.items.length }}）</strong>
          </div>
          <div class="manage-toolbar">
            <label class="manage-subject-field">
              科目代码
              <select v-model="vocabSubjectTab[vocabTab]" class="input">
                <option v-for="opt in vocabFilterOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </label>
            <button class="btn ghost" type="button" @click="loadVocab">刷新</button>
            <div class="toolbar-break" aria-hidden="true"></div>
            <button class="btn" type="button" :disabled="visibleVocab(group.items, vocabTab).length === 0" @click="toggleVocabSelectAll(visibleVocab(group.items, vocabTab))">
              {{ vocabAllSelectedFor(visibleVocab(group.items, vocabTab)) ? '取消全选' : '全选' }}
            </button>
            <button class="btn" type="button" :disabled="vocabSelectedIdsFor(filterByVocabSubject(group.items, vocabTab)).length !== 1" title="勾选 1 个词条后可编辑" @click="editSelectedVocab(filterByVocabSubject(group.items, vocabTab))">编辑所选</button>
            <button class="btn" type="button" title="调用 LLM 只补全缺少的中文释义、英文释义和中文解释，已有内容不改写" :disabled="vocabSelectedIdsFor(visibleVocab(group.items, vocabTab)).length === 0 || isActionBusy('vocab-complete-selected')" @click="completeSelectedVocab(visibleVocab(group.items, vocabTab))">
              {{ isActionBusy('vocab-complete-selected') ? '补全中…' : `LLM 补全所选（${vocabSelectedIdsFor(visibleVocab(group.items, vocabTab)).length}）` }}
            </button>
            <button
              class="btn ghost danger"
              type="button"
              :disabled="vocabSelectedIdsFor(visibleVocab(group.items, vocabTab)).length === 0 || isActionBusy('vocab-delete-selected')"
              @click="deleteSelectedVocab(visibleVocab(group.items, vocabTab))"
            >{{ isActionBusy('vocab-delete-selected') ? '删除中…' : `删除所选（${vocabSelectedIdsFor(visibleVocab(group.items, vocabTab)).length}）` }}</button>
          </div>
          <p v-if="filteredVocab(group.items).length === 0" class="muted small">没有匹配的{{ group.label }}。</p>
          <template v-else>
            <p class="small muted">
              共 {{ filteredVocab(group.items).length }} 条，显示前 {{ Math.min(200, filteredVocab(group.items).length) }} 条（可用「科目代码」筛选缩小范围）。
            </p>
          </template>
          <template v-for="sg in vocabGroups(filterByVocabSubject(group.items, vocabTab))" :key="sg.code || 'none'">
            <div v-for="item in sg.items" :key="item.id" class="draft-item">
              <div class="small muted">
                <input
                  type="checkbox"
                  :checked="!!vocabSelected[item.id]"
                  :aria-label="`选择词条 ${item.id}`"
                  @change="toggleVocabSelect(item.id)"
                />
                {{ item.id }} · {{ item.subject_code ?? '—' }} · {{ item.category ?? '未分类' }} ·
                <span class="badge" :class="item.status === 'approved' ? 'ok' : 'warn'">{{ item.status }}</span>
              </div>
              <p class="small">
                <strong>{{ item.term_en }}</strong> · {{ item.term_zh ?? '（无中文）' }}
                <span v-if="item.definition_zh" class="muted"> · {{ item.definition_zh }}</span>
              </p>
              <div v-if="editingVocabId === item.id && item.status !== 'pending'" class="card vocab-edit">
                <div class="form-grid">
                  <label>英文词<input v-model="vocabEdit.term_en" class="input" /></label>
                  <label>中文释义<input v-model="vocabEdit.term_zh" class="input" /></label>
                  <label>音标<input v-model="vocabEdit.ipa" class="input" /></label>
                  <label>词性<input v-model="vocabEdit.pos" class="input" /></label>
                  <label>科目代码<input v-model="vocabEdit.subject_code" class="input" /></label>
                  <label>分类<input v-model="vocabEdit.category" class="input" /></label>
                </div>
                <label class="block">英文解释<textarea v-model="vocabEdit.definition_en" class="input textarea" /></label>
                <label class="block">中文解释<textarea v-model="vocabEdit.definition_zh" class="input textarea" /></label>
                <div class="btn-row">
                  <button class="btn primary" type="button" :disabled="isActionBusy(`vocab-edit-${item.id}`)" @click="saveEditVocab(item)">
                    {{ isActionBusy(`vocab-edit-${item.id}`) ? '保存中…' : '保存' }}
                  </button>
                  <button class="btn ghost" type="button" @click="cancelEditVocab">取消</button>
                </div>
              </div>
            </div>
          </template>
        </div>

        <div v-if="vocabTab === 'delete'" class="card">
          <div class="manage-head">
            <strong>待删除{{ group.label }}（{{ group.requests.length }}）</strong>
          </div>
          <p class="small muted">学生在词汇表点删除后先进这里，不真的删。点「删除」才会硬删（一并清理复习记录、例句来源与申请关联），点「驳回」则词条保留。</p>
          <div class="manage-toolbar">
            <label class="manage-subject-field">
              科目代码
              <select v-model="vocabSubjectTab[vocabTab]" class="input">
                <option v-for="opt in vocabFilterOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </label>
            <button class="btn ghost" type="button" @click="loadVocab">刷新</button>
            <div class="toolbar-break" aria-hidden="true"></div>
            <button class="btn" type="button" :disabled="filterRequestsBySubject(group.requests, vocabTab).length === 0" @click="toggleSubjectDeleteRequestSelectAll(group.requests, vocabTab)">
              {{ deleteRequestAllSelectedFor(filterRequestsBySubject(group.requests, vocabTab)) ? '取消全选' : '全选' }}
            </button>
            <button class="btn ghost danger" type="button" :disabled="deleteRequestSelectedIdsFor(filterRequestsBySubject(group.requests, vocabTab)).length === 0 || isActionBusy('request-delete-selected')" @click="deleteSelectedDeleteRequests(filterRequestsBySubject(group.requests, vocabTab))">
              {{ isActionBusy('request-delete-selected') ? '删除中…' : `删除所选（${deleteRequestSelectedIdsFor(filterRequestsBySubject(group.requests, vocabTab)).length}）` }}
            </button>
          </div>
          <p v-if="filterRequestsBySubject(group.requests, vocabTab).length === 0" class="muted small">没有待删除{{ group.label }}。</p>
          <template v-else>
            <div v-for="request in filterRequestsBySubject(group.requests, vocabTab)" :key="request.proposal_id" class="draft-item">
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
      </template>

        <div v-if="vocabTab === 'tts'" class="card">
          <div class="manage-head">
            <strong>词汇发音（音色设置 + 批量生成）</strong>
          </div>
          <p class="small muted">
            词条发音用微软 Edge 在线朗读的神经语音（英式 / 美式，女声 / 男声，接近真人）。同一时间只保存一套 mp3：换音色后重置并重新生成会覆盖旧音频，不需要做两套；没生成 mp3 的词条会临时用浏览器朗读。
            批量生成会自动跳过已经有发音的词条，只生成还没生成过（none）的词条；可以在下拉里选一个科目，只生成该科目。
          </p>
          <div class="manage-toolbar">
            <label class="manage-subject-field">
              科目
              <select v-model="ttsSubject" class="input" :disabled="ttsBusy" @change="loadTtsSettings">
                <option value="">全部科目</option>
                <option v-for="opt in subjectCodeOptions" :key="opt.code" :value="opt.code">{{ opt.label ? `${opt.code} · ${opt.label}` : opt.code }}</option>
              </select>
            </label>
            <button class="btn ghost" type="button" :disabled="ttsBusy" @click="loadTtsSettings">刷新统计</button>
          </div>
          <p class="small muted">
            当前范围：{{ ttsSubject || '全部科目' }} · 待生成 {{ ttsPendingCount }} 条，已生成 {{ ttsStats.ready ?? 0 }} 条，生成中 {{ ttsStats.generating ?? 0 }} 条，失败 {{ ttsStats.failed ?? 0 }} 条。
          </p>
          <div class="form-grid">
            <label>
              发音音色
              <select v-model="ttsVoiceDraft" class="input" :disabled="ttsBusy">
                <option v-for="voice in ttsSettings.voices" :key="voice.id" :value="voice.id">{{ voice.label }}</option>
              </select>
            </label>
            <label>
              &nbsp;
              <span class="small"><input v-model="ttsRegenerate" type="checkbox" :disabled="ttsBusy" /> 保存后重置全部已有发音（所有科目），按新音色重新生成</span>
            </label>
            <label>
              &nbsp;
              <button class="btn" type="button" :disabled="ttsBusy || !ttsVoiceDraft" @click="saveTtsVoice">保存音色</button>
            </label>
          </div>
          <div class="btn-row">
            <button class="btn primary" type="button" :disabled="ttsBusy" @click="generateAllTts">
              {{ ttsBusy ? '生成中…' : `批量生成发音（${ttsSubject || '全部科目'}，待生成 ${ttsPendingCount}，已生成 ${ttsStats.ready ?? 0}）` }}
            </button>
          </div>
          <p v-if="ttsMessage" class="small">{{ ttsMessage }}</p>
        </div>
      </div></div>
    </template>

    <template v-if="tab === 'knowledge'">
      <AdminKnowledgeMappingsPage embedded />
    </template>

    <template v-if="tab === 'llm'">
      <div class="card">
        <p class="small llm-alert">⚠️ 本页管理 LLM：这些 Provider 会被词汇补齐、术语提取、AI 建议分等操作调用。新增/编辑/测试/日志都会影响 LLM 是否可用，改动后请用「测试」验证连通性。</p>
        <div class="llm-toolbar">
          <p class="small muted">调度：priority 升序，先试启用的 user_own；全部失败后按 LLM_ALLOW_3P_FALLBACK 决定是否降级第三方。</p>
          <button class="btn primary" type="button" @click="toggleSection('l-form')">{{ expandedSections['l-form'] ? '收起' : '新增' }}</button>
        </div>
        <div v-if="expandedSections['l-form']" class="provider-add-form">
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
              <input v-model="providerForm.api_key" class="input" type="password" placeholder="sk-..." />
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
            <button class="btn primary" type="button" @click="saveProvider">添加</button>
          </div>
        </div>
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
        <p v-if="!providers.length" class="small muted">还没有配置 provider。</p>
        <pre v-if="logs.length" class="payload">{{ JSON.stringify(logs.slice(0, 10), null, 2) }}</pre>
      </div>

      <div v-if="showProviderModal" class="provider-modal">
        <div class="provider-modal-panel" role="dialog" aria-modal="true" aria-label="修改 provider">
          <div class="provider-modal-head">
            <h3 class="provider-modal-title">修改 provider</h3>
            <button class="btn ghost" type="button" @click="cancelProviderEdit">关闭</button>
          </div>
          <p class="small muted">编辑时 API Key 留空 → 保留原值；填写则更新。</p>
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
              <input v-model="providerForm.api_key" class="input" type="password" placeholder="留空保留原 Key" />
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
            <button class="btn primary" type="button" @click="saveProvider">保存修改</button>
            <button class="btn ghost" type="button" @click="cancelProviderEdit">取消</button>
          </div>
        </div>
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

.llm-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.llm-toolbar p {
  margin: 0;
}

.provider-add-form {
  padding: 10px 12px;
  margin-bottom: 12px;
  background: #f8fafc;
  border-radius: 10px;
}

.provider-modal {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1001;
  padding: 16px;
}

.provider-modal-panel {
  background: #fff;
  border-radius: 12px;
  padding: 20px;
  width: 92vw;
  max-width: 720px;
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.2);
}

.provider-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.provider-modal-title {
  margin: 0;
  font-size: 1.1rem;
}

.vocab-tabs {
  margin: 10px 0 12px;
  flex-wrap: wrap;
}

/* 第二层页签：竖直排列在左侧 */
.admin-sub-layout {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  margin-top: 12px;
}

.admin-sub-tabs {
  flex-direction: column;
  flex-wrap: nowrap;
  flex: 0 0 190px;
  width: 190px;
  margin: 0;
  position: sticky;
  top: 12px;
}

.admin-sub-tabs .tab {
  border-radius: 8px;
  text-align: left;
  padding: 0.5rem 0.9rem;
  white-space: normal;
}

.admin-sub-body {
  flex: 1 1 auto;
  min-width: 0;
}

.admin-sub-body > .card:first-child,
.admin-sub-body > div:first-child > .card:first-child {
  margin-top: 0;
}

@media (max-width: 720px) {
  .admin-sub-layout {
    flex-direction: column;
  }
  .admin-sub-tabs {
    flex-direction: row;
    flex-wrap: wrap;
    flex-basis: auto;
    position: static;
    width: 100%;
  }
}

.manage-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

/* 科目下拉 + 刷新/全选/批量按钮：同一行，高度一致，居中对齐 */
.manage-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 10px 0;
}

.manage-subject-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 240px;
  min-width: 180px;
  max-width: 420px;
  font-size: 0.85rem;
  color: var(--text-secondary, #666);
  white-space: nowrap;
}

.manage-subject-field .input {
  flex: 1 1 auto;
  min-width: 0;
  width: auto;
  height: 36px;
  box-sizing: border-box;
}

/* 待审核词条的「审核顺序」下拉框：按内容宽度，不抢占第一行剩余空间 */
.manage-review-order-field {
  flex: 0 0 auto;
  min-width: 0;
  max-width: none;
}

.manage-toolbar .btn {
  height: 36px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
}

/* 强制换行：下拉框 + 刷新按钮留在第一行，其余批量按钮换到下一行 */
.toolbar-break {
  flex-basis: 100%;
  height: 0;
  margin: -8px 0 0;
}

.manage-status {
  width: 140px;
  flex: 0 0 auto;
}

.vocab-edit {
  margin-top: 8px;
  padding: 10px 12px;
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
  border: 1px solid #e5e7eb;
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
  background: #eff6ff;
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
  border: 1px solid #e5e7eb;
  padding: 6px 8px;
  text-align: left;
  vertical-align: top;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.build-lo-table th {
  background: #f9fafb;
  font-weight: 600;
}

.build-lo-table tbody tr {
  cursor: pointer;
}

.build-lo-table tbody tr.selected td {
  background: #eff6ff;
}

.build-lo-table th:nth-child(1) { width: 36px; }
.build-lo-table th:nth-child(2) { width: 13%; }
.build-lo-table th:nth-child(3) { width: 18%; }
.build-lo-table th:nth-child(4) { width: 15%; }
.build-lo-table th:nth-child(5) { width: auto; }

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
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  margin: 10px 0;
}

/* 科目下拉 + 刷新大纲按钮在第一行 */
.outline-top {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  flex-wrap: wrap;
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

/* LLM 提醒：突出显示，提醒用户操作涉及 LLM */
.llm-alert {
  background: #fef3c7;
  border: 1px solid #f59e0b;
  color: #92400e;
  padding: 0.45rem 0.7rem;
  border-radius: 6px;
  font-weight: 600;
  margin-top: 0.5rem;
}

.llm-alert-empty {
  color: #6b7280;
}

.busy-indicator {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  background: var(--brand);
  color: #fff;
  padding: 0.4rem 0.85rem;
  border-radius: 999px;
  font-size: 0.8rem;
  white-space: nowrap;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.18);
  z-index: 65;
}

.vocab-import-preview {
  margin: 8px 0 10px;
  padding: 8px 12px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  background: #f8fafc;
  max-height: 360px;
  overflow: auto;
}

.vocab-import-preview p {
  margin: 0 0 6px;
}

.vocab-import-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.vocab-import-row {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(160px, 1.4fr) minmax(160px, 1.4fr);
  gap: 8px;
}

.outline-unit-head {
  align-items: center;
}

.outline-unit-title {
  color: #111827;
  font-weight: 700;
  cursor: pointer;
}

.outline-unit-zh {
  font-weight: 600;
}

.outline-arrow {
  background: none;
  border: none;
  padding: 0 4px;
  color: #111827;
  font-size: 0.95rem;
  line-height: 1;
  cursor: pointer;
}

.outline-arrow:hover {
  color: var(--brand);
}
</style>
