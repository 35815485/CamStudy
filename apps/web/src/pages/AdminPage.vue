<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { currentUser, refreshSession } from '../lib/session';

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

type Tab = 'questions' | 'import' | 'vocab' | 'llm' | 'index';
const tab = ref<Tab>('questions');
const error = ref('');
const message = ref('');

const subjects = ref<SubjectDto[]>([]);
const pendingQuestions = ref<AdminQuestion[]>([]);
const drafts = ref<DraftItem[]>([]);
const pendingVocab = ref<VocabItem[]>([]);
const providers = ref<ProviderItem[]>([]);
const logs = ref<Array<Record<string, unknown>>>([]);

const importText = ref('');
const importTarget = ref<'question' | 'lo'>('question');
const importSubject = ref('');
const uploadJobId = ref('');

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
  base_url: 'https://api.example.com/v1',
  model_name: '',
  api_key: '',
  priority: 1,
  capability: 'strong' as 'strong' | 'weak',
});

const isAdmin = computed(() => currentUser.value?.role === 'admin');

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
  await Promise.all([loadQuestions(), loadDrafts(), loadVocab(), loadProviders()]);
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

async function uploadFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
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
    const data = await api<{ vocab: VocabItem[] }>('/vocab?status=pending');
    pendingVocab.value = data.vocab ?? [];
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
    const data = await api<Record<string, unknown>>(`/admin/llm/providers/${provider.id}/test`, { method: 'POST' });
    message.value = `连通性测试：${JSON.stringify(data)}`;
    await loadProviders();
  });
}

async function removeProvider(provider: ProviderItem): Promise<void> {
  await guard(async () => {
    await api(`/admin/llm/providers/${provider.id}`, { method: 'DELETE' });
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
      <button class="tab" :class="{ active: tab === 'vocab' }" type="button" @click="tab = 'vocab'">词汇校对</button>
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
        </div>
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

    <template v-if="tab === 'vocab'">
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
          <p v-if="provider.last_error" class="small badge bad">{{ provider.last_error }}</p>
          <div class="btn-row">
            <button class="btn" type="button" @click="toggleProvider(provider)">{{ provider.enabled ? '停用' : '启用' }}</button>
            <button class="btn ghost" type="button" @click="testProvider(provider)">连通性测试</button>
            <button class="btn ghost" type="button" @click="removeProvider(provider)">删除</button>
          </div>
        </div>
      </div>

      <div class="card">
        <h2>新增 provider</h2>
        <div class="form-grid">
          <label>名称<input v-model="providerForm.name" class="input" /></label>
          <label>
            类型
            <select v-model="providerForm.type" class="input">
              <option value="user_own">user_own</option>
              <option value="cf_worker_ai">cf_worker_ai</option>
              <option value="third_party_free">third_party_free</option>
            </select>
          </label>
          <label>Base URL<input v-model="providerForm.base_url" class="input" /></label>
          <label>模型<input v-model="providerForm.model_name" class="input" /></label>
          <label>API Key<input v-model="providerForm.api_key" class="input" type="password" /></label>
          <label>优先级<input v-model.number="providerForm.priority" class="input" type="number" min="1" /></label>
          <label>
            能力
            <select v-model="providerForm.capability" class="input">
              <option value="strong">strong</option>
              <option value="weak">weak</option>
            </select>
          </label>
        </div>
        <div class="btn-row">
          <button class="btn primary" type="button" @click="addProvider">添加</button>
          <button class="btn ghost" type="button" @click="loadLogs">查看调用日志</button>
        </div>
        <pre v-if="logs.length" class="payload">{{ JSON.stringify(logs.slice(0, 10), null, 2) }}</pre>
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
