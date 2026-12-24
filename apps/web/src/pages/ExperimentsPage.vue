<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { currentUser } from '../lib/session';

interface Step {
  step_no: number;
  title_en: string;
  title_zh: string;
  detail_en: string;
  detail_zh: string;
  equipment_en?: string;
  equipment_zh?: string;
}
interface RubricItem {
  skill_en: string;
  skill_zh: string;
  max_marks: number;
  descriptors_en: string[];
  descriptors_zh: string[];
}
interface Experiment {
  id: string;
  subject_id: string;
  paper_id?: string | null;
  title_en: string;
  title_zh: string;
  description_en?: string | null;
  description_zh?: string | null;
  steps: Step[];
  rubric: RubricItem[];
  total_marks: number;
  duration_min?: number | null;
  status: 'draft' | 'published';
}

interface SubjectOption {
  id: string;
  code: string;
  name_en: string | null;
  name_zh?: string | null;
}

const isAdmin = computed(() => currentUser.value?.role === 'admin');
const loading = ref(false);
const error = ref('');
const items = ref<Experiment[]>([]);
const subjects = ref<SubjectOption[]>([]);
const activeTab = ref<'list' | 'new'>('list');
const filterSubjectId = ref('');

const filteredItems = computed(() => {
  if (!filterSubjectId.value) return items.value;
  return items.value.filter((exp) => exp.subject_id === filterSubjectId.value);
});

function subjectLabel(subjectId: string): string {
  const hit = subjects.value.find((s) => s.id === subjectId || s.code === subjectId);
  return hit ? `${hit.code}${hit.name_en || hit.name_zh ? ' · ' + (hit.name_en || hit.name_zh) : ''}` : subjectId;
}

async function loadSubjects(): Promise<void> {
  try {
    const data = await api<{ subjects: SubjectOption[] }>('/subjects');
    subjects.value = data.subjects ?? [];
  } catch {
    subjects.value = [];
  }
}
const detail = ref<Experiment | null>(null);
const viewingDetail = ref<string | null>(null);
const saveMsg = ref('');

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ items: Experiment[] }>('/experiments');
    items.value = data.items ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function viewDetail(id: string): Promise<void> {
  viewingDetail.value = id;
  error.value = '';
  try {
    const wrapped = await api<{ item: Experiment }>(`/experiments/${id}`);
    detail.value = wrapped.item;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载详情失败';
    viewingDetail.value = null;
  }
}

function closeDetail(): void {
  viewingDetail.value = null;
  detail.value = null;
}

onMounted(() => {
  void load();
  void loadSubjects();
});

// ===== admin 创建 / 编辑 =====
const editing = ref<Experiment | null>(null);
const showForm = ref(false);
const form = ref({
  subject_id: '',
  paper_id: '',
  title_en: '',
  title_zh: '',
  description_en: '',
  description_zh: '',
  duration_min: 45,
  status: 'published' as 'draft' | 'published',
  steps: [{ step_no: 1, title_en: '', title_zh: '', detail_en: '', detail_zh: '', equipment_en: '', equipment_zh: '' }] as Step[],
  rubric: [{ skill_en: '', skill_zh: '', max_marks: 4, descriptors_en: ['', '', '', ''], descriptors_zh: ['', '', '', ''] }] as RubricItem[],
});

function openCreate(): void {
  editing.value = null;
  showForm.value = true;
  activeTab.value = 'new';
  form.value = {
    subject_id: '',
    paper_id: '',
    title_en: '',
    title_zh: '',
    description_en: '',
    description_zh: '',
    duration_min: 45,
    status: 'published',
    steps: [{ step_no: 1, title_en: '', title_zh: '', detail_en: '', detail_zh: '', equipment_en: '', equipment_zh: '' }],
    rubric: [{ skill_en: '', skill_zh: '', max_marks: 4, descriptors_en: ['', '', '', ''], descriptors_zh: ['', '', '', ''] }],
  };
}

function openEdit(exp: Experiment): void {
  editing.value = exp;
  showForm.value = true;
  activeTab.value = 'new';
  form.value = {
    subject_id: exp.subject_id,
    paper_id: exp.paper_id ?? '',
    title_en: exp.title_en,
    title_zh: exp.title_zh,
    description_en: exp.description_en ?? '',
    description_zh: exp.description_zh ?? '',
    duration_min: exp.duration_min ?? 45,
    status: exp.status,
    steps: exp.steps.map((s) => ({ ...s })),
    rubric: exp.rubric.map((r) => ({
      ...r,
      descriptors_en: [...r.descriptors_en],
      descriptors_zh: [...r.descriptors_zh],
    })),
  };
}

async function save(): Promise<void> {
  saveMsg.value = '';
  error.value = '';
  if (!form.value.title_en.trim() || !form.value.subject_id.trim()) {
    error.value = '科目 + 标题必填';
    return;
  }
  const payload = { ...form.value };
  try {
    if (editing.value) {
      await api<{ item: Experiment }>(`/admin/experiments/${editing.value.id}`, {
        method: 'PATCH',
        json: payload,
      });
      saveMsg.value = '✅ 已更新';
    } else {
      await api<{ item: Experiment }>('/admin/experiments', { method: 'POST', json: payload });
      saveMsg.value = '✅ 已创建';
    }
    showForm.value = false;
    editing.value = null;
    activeTab.value = 'list';
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  }
}

async function del(id: string): Promise<void> {
  if (!confirm('确定删除该实验？关联的打分记录会一起删除。')) return;
  try {
    await api<{ removed: true }>(`/admin/experiments/${id}`, { method: 'DELETE' });
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败';
  }
}

function addStep(): void {
  const last = form.value.steps[form.value.steps.length - 1];
  form.value.steps.push({
    step_no: (last?.step_no ?? 0) + 1,
    title_en: '', title_zh: '', detail_en: '', detail_zh: '',
    equipment_en: '', equipment_zh: '',
  });
}
function addRubric(): void {
  form.value.rubric.push({
    skill_en: '', skill_zh: '', max_marks: 4,
    descriptors_en: ['', '', '', ''], descriptors_zh: ['', '', '', ''],
  });
}
function delStep(i: number): void { form.value.steps.splice(i, 1); form.value.steps.forEach((s, idx) => (s.step_no = idx + 1)); }
function delRubric(i: number): void { form.value.rubric.splice(i, 1); }
function totalPreview(): number { return form.value.rubric.reduce((s, r) => s + Number(r.max_marks || 0), 0); }
</script>

<template>
  <section class="page">
    <h1>🧪 实验技能专项</h1>
    <p class="muted small">
      @camstudy.org Stage 5 · P5-EX — 实验操作步骤 + Rubric 评分。学生只读已发布内容；
      admin 可创建/编辑/打分。
      <span v-if="!isAdmin">当前为学生视图，仅能看到已发布实验。</span>
    </p>

    <p v-if="error" class="badge bad">{{ error }}</p>
    <p v-if="saveMsg" class="badge">{{ saveMsg }}</p>

    <div class="tabs interact-tabs">
      <button class="tab" :class="{ active: activeTab === 'list' }" type="button" @click="activeTab = 'list'">现有内容</button>
      <button
        v-if="isAdmin"
        class="tab"
        :class="{ active: activeTab === 'new' }"
        type="button"
        @click="openCreate()"
      >新增</button>
    </div>

    <!-- 列表 -->
    <div v-if="activeTab === 'list'" class="list-wrap">
      <div class="filter-row">
        <label class="filter-field">
          按科目筛选
          <select v-model="filterSubjectId" class="input">
            <option value="">全部科目</option>
            <option v-for="s in subjects" :key="s.id" :value="s.id">
              {{ s.code }}{{ s.name_en || s.name_zh ? ' · ' + (s.name_en || s.name_zh) : '' }}
            </option>
          </select>
        </label>
      </div>
    <div class="exp-grid">
      <div v-for="exp in filteredItems" :key="exp.id" class="exp-card highlight-zone" :class="{ draft: exp.status === 'draft' }">
        <div class="exp-header">
          <span class="exp-status">{{ exp.status === 'published' ? '📢 已发布' : '📝 草稿' }}</span>
          <h3>{{ exp.title_zh }} <span class="exp-title-en">{{ exp.title_en }}</span></h3>
        </div>
        <div class="exp-meta">
          <span class="chip small">{{ subjectLabel(exp.subject_id) }}</span>
          <span v-if="exp.duration_min" class="chip small">⏱ {{ exp.duration_min }} min</span>
          <span class="chip small">✅ {{ exp.steps.length }} 步</span>
          <span class="chip small">📏 {{ exp.rubric.length }} 项</span>
          <span class="chip small mark-chip">🏆 {{ exp.total_marks }} 分</span>
        </div>
        <p v-if="exp.description_zh || exp.description_en" class="exp-desc small muted">
          {{ exp.description_zh || exp.description_en }}
        </p>
        <div class="exp-actions">
          <button class="btn" type="button" @click="viewDetail(exp.id)">查看详情</button>
          <template v-if="isAdmin">
            <button class="btn ghost" type="button" @click="openEdit(exp)">编辑</button>
            <button class="btn ghost bad-btn" type="button" @click="del(exp.id)">删除</button>
          </template>
        </div>
      </div>
    </div>
    <p v-if="filteredItems.length === 0 && !loading" class="empty">暂无实验（admin 创建后才会显示）</p>
    </div>

    <!-- 详情抽屉 -->
    <div v-if="viewingDetail && detail" class="detail-panel highlight-zone">
      <button class="close-btn" type="button" @click="closeDetail">✕ 关闭</button>
      <h2>{{ detail.title_zh }} · {{ detail.title_en }}</h2>
      <p class="small muted" v-if="detail.description_zh">{{ detail.description_zh }}</p>

      <h3>📋 操作步骤（{{ detail.steps.length }}）</h3>
      <div class="steps-list">
        <div v-for="s in detail.steps" :key="s.step_no" class="step-item">
          <div class="step-no">{{ s.step_no }}</div>
          <div class="step-body">
            <div class="step-title">{{ s.title_zh }} <span class="small muted">/ {{ s.title_en }}</span></div>
            <div class="step-detail small">{{ s.detail_zh }}</div>
            <div v-if="s.equipment_zh" class="step-equip small muted">🛠 {{ s.equipment_zh }}</div>
          </div>
        </div>
      </div>

      <h3>📏 Rubric 评分（共 {{ detail.total_marks }} 分）</h3>
      <table class="rubric-table">
        <thead><tr><th>维度</th><th>权重</th><th>描述词（英文）</th><th>描述词（中文）</th></tr></thead>
        <tbody>
          <tr v-for="(r, i) in detail.rubric" :key="i">
            <td><b>{{ r.skill_zh }}</b><div class="small muted">{{ r.skill_en }}</div></td>
            <td class="mark-chip">🏆 {{ r.max_marks }}</td>
            <td class="small">{{ r.descriptors_en.join(' → ') }}</td>
            <td class="small">{{ r.descriptors_zh.join(' → ') }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="viewingDetail && !detail" class="detail-panel empty">
      <p class="small muted">加载中…</p>
    </div>

    <!-- admin 创建/编辑表单 -->
    <div v-if="isAdmin && activeTab === 'new'" class="form-inline">
      <div class="form-panel">
        <h3>{{ editing ? '编辑实验' : '新建实验' }}</h3>
        <div class="form-grid">
          <label>科目
            <select class="input" v-model="form.subject_id">
              <option value="" disabled>请选择科目</option>
              <option v-for="s in subjects" :key="s.id" :value="s.id">
                {{ s.code }}{{ s.name_en || s.name_zh ? ' · ' + (s.name_en || s.name_zh) : '' }}
              </option>
            </select>
          </label>
          <label>Paper ID（可选）<input class="input" v-model="form.paper_id" placeholder="如 p_0625_P5" /></label>
          <label>标题（中文）<input class="input" v-model="form.title_zh" placeholder="单摆测重力加速度" /></label>
          <label>标题（英文）<input class="input" v-model="form.title_en" placeholder="Simple Pendulum: Finding g" /></label>
          <label>时长（分钟）<input class="input" v-model.number="form.duration_min" type="number" min="5" /></label>
          <label>状态
            <select class="input" v-model="form.status">
              <option value="published">published · 已发布</option>
              <option value="draft">draft · 草稿</option>
            </select>
          </label>
          <label class="col-span-2">描述（中文）
            <textarea class="input" v-model="form.description_zh" rows="2" />
          </label>
        </div>

        <div class="sub-section">
          <div class="sub-header">
            <h4>📋 步骤（自动编号）</h4>
            <button class="btn ghost small-btn" type="button" @click="addStep">+ 加一步</button>
          </div>
          <table class="steps-edit">
            <thead><tr><th>#</th><th>中文标题</th><th>英文标题</th><th>中文详情</th><th>中文器材</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="(s, i) in form.steps" :key="i">
                <td class="step-no">{{ s.step_no }}</td>
                <td><input class="input" v-model="s.title_zh" /></td>
                <td><input class="input" v-model="s.title_en" /></td>
                <td><textarea class="input" v-model="s.detail_zh" rows="2" /></td>
                <td><input class="input" v-model="s.equipment_zh" /></td>
                <td><button class="btn ghost small-btn" type="button" :disabled="form.steps.length <= 1" @click="delStep(i)">🗑</button></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="sub-section">
          <div class="sub-header">
            <h4>📏 Rubric（自动算总分：{{ totalPreview() }}）</h4>
            <button class="btn ghost small-btn" type="button" @click="addRubric">+ 加一项</button>
          </div>
          <table class="rubric-edit">
            <thead><tr><th>Skill 中</th><th>Skill EN</th><th>权重</th><th>4 档描述（中文，→ 分隔）</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="(r, i) in form.rubric" :key="i">
                <td><input class="input" v-model="r.skill_zh" /></td>
                <td><input class="input" v-model="r.skill_en" /></td>
                <td><input class="input" v-model.number="r.max_marks" type="number" min="1" /></td>
                <td>
                  <div v-for="(d, j) in r.descriptors_zh" :key="j" class="desc-line">
                    <input class="input" v-model="r.descriptors_zh[j]" :placeholder="`档 ${j+1}`" />
                  </div>
                </td>
                <td><button class="btn ghost small-btn" type="button" :disabled="form.rubric.length <= 1" @click="delRubric(i)">🗑</button></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="btn-row">
          <button class="btn primary" type="button" @click="save">💾 保存</button>
          <button class="btn" type="button" @click="activeTab = 'list'; showForm = false; editing = null;">取消</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.interact-tabs { margin: 4px 0 12px; }
.filter-row { margin-bottom: 12px; }
.filter-field { display: inline-flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--text-secondary, #666); min-width: 240px; }
.form-inline { background: var(--card-bg, #fff); border: 1px solid var(--border, #e5e5e5); border-radius: 12px; padding: 16px; }
.form-inline .form-panel { width: auto; max-width: none; max-height: none; padding: 0; border-radius: 0; background: transparent; overflow: visible; }
.exp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; }
.exp-card { border: 1px solid var(--border, #e5e5e5); border-radius: 10px; padding: 14px; background: var(--card-bg, #fff); transition: transform .15s; }
.exp-card:hover { transform: translateY(-1px); box-shadow: 0 2px 8px rgba(0,0,0,.06); }
.exp-card.draft { opacity: .85; border-style: dashed; }
.exp-header { display: flex; gap: 8px; align-items: flex-start; }
.exp-header h3 { margin: 2px 0; font-size: 16px; }
.exp-title-en { font-weight: normal; font-size: 12px; color: var(--text-secondary, #888); }
.exp-status { font-size: 11px; padding: 2px 6px; background: #f0f0f0; border-radius: 4px; white-space: nowrap; }
.exp-meta { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
.chip { display: inline-block; padding: 2px 8px; border-radius: 10px; background: #f3f4f6; font-size: 11px; color: var(--text-secondary, #888); }
.mark-chip { background: #fef3c7; color: #92400e; font-weight: 600; }
.exp-desc { margin: 4px 0; }
.exp-actions { display: flex; gap: 8px; margin-top: 8px; }
.exp-actions .btn { padding: 4px 10px; font-size: 12px; }

.detail-panel {
  position: fixed; top: 50%; left: 50%;
  transform: translate(-50%, -50%);
  background: #fff; border-radius: 12px; padding: 20px;
  max-width: 800px; width: 90vw; max-height: 85vh; overflow-y: auto;
  box-shadow: 0 8px 32px rgba(0,0,0,.2); z-index: 1000;
}
.close-btn { position: absolute; top: 10px; right: 12px; background: none; border: none; font-size: 18px; cursor: pointer; }

.steps-list { display: flex; flex-direction: column; gap: 10px; }
.step-item { display: flex; gap: 10px; padding: 8px 10px; border-radius: 8px; background: #fafafa; }
.step-no { flex: 0 0 28px; height: 28px; border-radius: 50%; background: #0ea5e9; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; }
.step-title { font-weight: 600; }
.step-detail { margin: 2px 0 4px; }

.rubric-table { width: 100%; border-collapse: collapse; margin-top: 8px; }
.rubric-table th, .rubric-table td { border: 1px solid var(--border, #ddd); padding: 8px; text-align: left; font-size: 13px; }
.rubric-table th { background: #f8f9fa; font-size: 11px; text-transform: uppercase; }

.form-modal { position: fixed; inset: 0; background: rgba(0,0,0,.5); display: flex; align-items: center; justify-content: center; z-index: 1001; }
.form-panel { background: #fff; border-radius: 12px; padding: 20px; width: 92vw; max-width: 1000px; max-height: 90vh; overflow-y: auto; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin: 10px 0; }
.form-grid label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--text-secondary, #666); }
.form-grid .col-span-2 { grid-column: 1 / -1; }
.input, textarea, select.input { padding: 6px 10px; border: 1px solid var(--border, #ddd); border-radius: 6px; font-size: 13px; font-family: inherit; }

.sub-section { margin-top: 16px; border-top: 1px solid var(--border, #eee); padding-top: 12px; }
.sub-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.sub-header h4 { margin: 0; font-size: 14px; }

.steps-edit, .rubric-edit { width: 100%; border-collapse: collapse; }
.steps-edit th, .rubric-edit th { background: #f8f9fa; font-size: 11px; text-transform: uppercase; padding: 4px; }
.steps-edit td, .rubric-edit td { padding: 4px; border-bottom: 1px solid var(--border, #eee); }
.steps-edit .input, .rubric-edit .input { width: 100%; padding: 4px 6px; font-size: 12px; }
.desc-line { display: flex; gap: 4px; margin: 2px 0; }
</style>
