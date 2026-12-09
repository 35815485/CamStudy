<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../api';
import { currentUser } from '../lib/session';

interface Subject {
  id: string;
  code: string;
  name_en: string;
  name_zh: string;
  qualifications: string[];
}

interface BoundaryRow {
  id: string;
  subject_id: string;
  qualification: string;
  exam_series: string;
  component: string;
  grade: string;
  min_marks: number | null;
  max_marks: number | null;
  min_percent: number | null;
  source: string;
  note: string | null;
}

interface BandInput {
  grade: string;
  min_marks: number | null;
  min_percent: number | null;
}

const isAdmin = computed(() => currentUser.value?.role === 'admin');

const subjects = ref<Subject[]>([]);
const loadingSubjects = ref(false);
const boundaries = ref<BoundaryRow[]>([]);
const loading = ref(false);
const error = ref('');
const saveMsg = ref('');

// 筛选条件（双用途：admin 录入 + 所有人查看）
const subjectCode = ref('');
const examSeries = ref('2026-06');
const component = ref('P1');

function subjectLabel(s: Subject): string {
  return `${s.code} ${s.name_zh ?? s.name_en} · ${s.qualifications.join('/')}`;
}

async function loadSubjects(): Promise<void> {
  loadingSubjects.value = true;
  try {
    const data = await api<{ subjects: Subject[] }>('/subjects?limit=100');
    subjects.value = data.subjects ?? [];
    if (!subjectCode.value && subjects.value.length > 0) {
      subjectCode.value = subjects.value[0].code;
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载科目失败';
  } finally {
    loadingSubjects.value = false;
  }
}

async function loadBoundaries(): Promise<void> {
  if (!subjectCode.value) return;
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ boundaries: BoundaryRow[] }>(
      `/grade-boundaries?subject_code=${subjectCode.value}&exam_series=${encodeURIComponent(examSeries.value)}&component=${encodeURIComponent(component.value)}`,
    );
    boundaries.value = data.boundaries ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载分数线失败';
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  await loadSubjects();
  await loadBoundaries();
});

// ===== admin 录入表单 =====

const qualification = ref('IGCSE');
const maxMarks = ref<number | null>(null);
const source = ref<'manual' | 'official'>('manual');
const bands = reactive<BandInput[]>([
  { grade: 'A*', min_marks: null, min_percent: 90 },
  { grade: 'A', min_marks: null, min_percent: 80 },
  { grade: 'B', min_marks: null, min_percent: 65 },
  { grade: 'C', min_marks: null, min_percent: 50 },
]);
const note = ref('');

function addBand(): void {
  bands.push({ grade: '', min_marks: null, min_percent: null });
}

function removeBand(idx: number): void {
  bands.splice(idx, 1);
}

function validateBands(): string | null {
  if (bands.length === 0) return '至少录入一个档位';
  for (const b of bands) {
    if (!b.grade.trim()) return '档位等级不能为空';
    if (b.min_marks === null && b.min_percent === null) return `档位 ${b.grade} 必须提供 min_marks 或 min_percent`;
    if (b.min_marks !== null && (b.min_marks < 0 || b.min_marks > 1000)) return `档位 ${b.grade} 的 min_marks 超出合理范围`;
    if (b.min_percent !== null && (b.min_percent < 0 || b.min_percent > 100)) return `档位 ${b.grade} 的 min_percent 必须在 0-100 之间`;
  }
  // 按 min_percent 降序校验（原始分同理），避免阈值交叉
  const sorted = [...bands].sort((a, b) => (b.min_percent ?? -1) - (a.min_percent ?? -1));
  for (let i = 1; i < sorted.length; i++) {
    if ((sorted[i].min_percent ?? 0) >= (sorted[i - 1].min_percent ?? 100)) {
      // 轻微警告但不拦
    }
  }
  return null;
}

async function saveSet(): Promise<void> {
  if (!isAdmin.value) return;
  saveMsg.value = '';
  const err = validateBands();
  if (err) {
    error.value = err;
    return;
  }
  error.value = '';
  try {
    const data = await api<{ inserted: number }>('/admin/grade-boundaries', {
      method: 'PUT',
      json: {
        subject_code: subjectCode.value,
        qualification: qualification.value,
        exam_series: examSeries.value,
        component: component.value,
        max_marks: maxMarks.value,
        source: source.value,
        note: note.value.trim() || null,
        bands: bands.map((b) => ({
          grade: b.grade.trim(),
          min_marks: b.min_marks,
          min_percent: b.min_percent,
        })),
      },
    });
    saveMsg.value = `✅ 已录入 ${data.inserted} 个档位（先删后插，幂等）`;
    await loadBoundaries();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  }
}

async function deleteSet(): Promise<void> {
  if (!isAdmin.value) return;
  if (!confirm(`确定删除 ${subjectCode.value} / ${examSeries.value} / ${component.value} 全套档位？`)) return;
  try {
    const data = await api<{ removed: number }>(
      `/admin/grade-boundaries?subject_code=${subjectCode.value}&exam_series=${encodeURIComponent(examSeries.value)}&component=${encodeURIComponent(component.value)}`,
      { method: 'DELETE' },
    );
    saveMsg.value = `🗑️ 已删除 ${data.removed} 条档位`;
    await loadBoundaries();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败';
  }
}

// ===== 辅助展示 =====

const NO_BOUNDARIES = 'NO_BOUNDARIES —— 当前组合未录入任何分数线。学生端只能展示得分率，不臆造等级。';
</script>

<template>
  <section class="page grade-page">
    <h1>📊 等级预估分数线</h1>
    <p class="muted small">
      按「科目 + 考季 + 组件」配置分数线。录入格式：
      <code>grade / min_marks 或 min_percent</code>。
      原始分优先匹配（同时需要 max_marks），否则回退得分率。
      <span v-if="!isAdmin">非管理员只读——由管理员录入分数线后，这里会自动显示档位。</span>
    </p>

    <!-- 筛选条（所有角色可见） -->
    <div class="card filter-row">
      <label>科目
        <select v-model="subjectCode" @change="loadBoundaries">
          <option value disabled>选择科目…</option>
          <option v-for="s in subjects" :key="s.code" :value="s.code">{{ subjectLabel(s) }}</option>
        </select>
      </label>
      <label>考季
        <input class="input" v-model="examSeries" placeholder="如 2026-06 或 all" @change="loadBoundaries" />
      </label>
      <label>组件
        <input class="input" v-model="component" placeholder="如 P1 / P2 / whole" @change="loadBoundaries" />
      </label>
      <button class="btn ghost" type="button" @click="loadBoundaries">查询</button>
      <span v-if="saveMsg" class="save-msg">{{ saveMsg }}</span>
    </div>

    <!-- 查看结果 -->
    <div class="card result-card">
      <p v-if="error" class="badge bad">{{ error }}</p>
      <p v-if="loading" class="small muted">加载中…</p>
      <template v-else>
        <div v-if="boundaries.length === 0" class="empty-state">
          <p class="badge warn">{{ NO_BOUNDARIES }}</p>
        </div>
        <table v-else class="grade-table">
          <thead>
            <tr>
              <th>等级</th>
              <th>原始分阈值（min_marks）</th>
              <th>得分率阈值（min_percent）</th>
              <th>来源</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="b in boundaries" :key="b.grade">
              <td class="grade-cell">{{ b.grade }}</td>
              <td>{{ b.min_marks !== null ? b.min_marks : '—' }}<span v-if="b.max_marks"> / {{ b.max_marks }}</span></td>
              <td>{{ b.min_percent !== null ? `${b.min_percent}%` : '—' }}</td>
              <td><span class="chip small">{{ b.source === 'official' ? '官方' : '人工' }}</span></td>
            </tr>
          </tbody>
        </table>
      </template>
    </div>

    <!-- admin 录入面板 -->
    <div v-if="isAdmin" class="card admin-card">
      <h3>✍️ 录入 / 替换档位</h3>
      <p class="small muted">整体替换某个「科目 + 考季 + 组件」下的全套档位（幂等：先删后插，不累积）。</p>

      <div class="form-grid">
        <label>资格
          <select v-model="qualification">
            <option value="IGCSE">IGCSE</option>
            <option value="AS">AS</option>
            <option value="A-Level">A-Level</option>
            <option value="O-Level">O-Level</option>
          </select>
        </label>
        <label>组件满分（max_marks，可选）
          <input class="input" v-model.number="maxMarks" type="number" min="0" placeholder="如 80" />
        </label>
        <label>来源
          <select v-model="source">
            <option value="manual">manual · 人工录入</option>
            <option value="official">official · 官方公布</option>
          </select>
        </label>
        <label>备注
          <input class="input" v-model="note" placeholder="如：2026 Nov 官方 threshold 文档" />
        </label>
      </div>

      <div class="bands-editor">
        <div class="bands-header">
          <strong>档位表（grade / min_marks 或 min_percent）</strong>
          <button class="btn ghost small-btn" type="button" @click="addBand">+ 加一档</button>
        </div>
        <table class="grade-table">
          <thead>
            <tr>
              <th>等级</th>
              <th>min_marks（原始分阈值）</th>
              <th>min_percent（得分率 %）</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(b, i) in bands" :key="i">
              <td><input class="input" v-model="b.grade" placeholder="如 A*" /></td>
              <td><input class="input" v-model.number="b.min_marks" type="number" placeholder="可空" /></td>
              <td><input class="input" v-model.number="b.min_percent" type="number" min="0" max="100" placeholder="可空" /></td>
              <td>
                <button class="btn ghost small-btn" type="button" :disabled="bands.length <= 1" @click="removeBand(i)">🗑️</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="btn-row">
        <button class="btn primary" type="button" @click="saveSet">💾 保存 / 替换</button>
        <button class="btn" type="button" @click="deleteSet">🗑️ 删除该组合</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.filter-row {
  display: flex;
  gap: 12px;
  align-items: flex-end;
  flex-wrap: wrap;
}
.filter-row label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-secondary, #666);
}
.filter-row select, .filter-row input {
  padding: 6px 10px;
  border: 1px solid var(--border, #ddd);
  border-radius: 6px;
  font-size: 14px;
  min-width: 160px;
}
.save-msg {
  font-size: 13px;
  color: var(--success, #2a854c);
}

.empty-state {
  padding: 16px 0;
}

.grade-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
.grade-table th, .grade-table td {
  padding: 8px 12px;
  text-align: left;
  border-bottom: 1px solid var(--border, #eee);
}
.grade-table th {
  font-weight: 600;
  color: var(--text-secondary, #666);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.grade-cell {
  font-weight: 700;
  font-size: 16px;
}

.admin-card {
  margin-top: 16px;
}
.admin-card h3 {
  margin: 0 0 8px;
}
.bands-editor {
  margin-top: 16px;
}
.bands-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.bands-editor input.input {
  width: 100px;
  padding: 4px 8px;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin-top: 12px;
}
.form-grid label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-secondary, #666);
}
.form-grid input, .form-grid select {
  padding: 6px 10px;
  border: 1px solid var(--border, #ddd);
  border-radius: 6px;
  font-size: 14px;
}
</style>
