<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { currentUser } from '../lib/session';

interface StudentOverview {
  student_id: string;
  name_zh?: string | null;
  email: string;
  total_attempts: number;
  submitted_attempts: number;
  avg_score_percent?: number | null;
  total_errors: number;
  active_errors: number; // 遗忘风险高
  last_activity_at?: string | null;
}
interface Attempt { id: string; exam_id: string; started_at: string; submitted_at?: string | null; score?: number | null; max_score?: number | null }
interface ErrorItem { id: string; question_id: string; lo_ids: string[]; error_tags: string[]; last_seen_at: string; reps: number }
interface StudentDetail {
  overview: StudentOverview;
  recentAttempts: Attempt[];
  topErrors: ErrorItem[];
}

const isAdmin = computed(() => currentUser.value?.role === 'admin');
const isTutor = computed(() => currentUser.value?.role === 'tutor' || currentUser.value?.role === 'admin');

const loading = ref(false);
const error = ref('');
const students = ref<StudentOverview[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<StudentDetail | null>(null);

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ items: StudentOverview[] }>('/tutor/students');
    students.value = data.items ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function select(id: string): Promise<void> {
  selectedId.value = id;
  error.value = '';
  try {
    detail.value = await api<StudentDetail>(`/tutor/students/${id}`);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载详情失败';
    selectedId.value = null;
  }
}

onMounted(() => {
  if (isTutor.value) void load();
});

// ===== admin 管理绑定 =====
const adminTutorId = ref('');
const adminStudentId = ref('');
const bindError = ref('');
const bindMsg = ref('');
const bindLoading = ref(false);

async function doBind(): Promise<void> {
  if (!adminTutorId.value || !adminStudentId.value) { bindError.value = '两个 ID 都必填'; return; }
  bindLoading.value = true; bindError.value = ''; bindMsg.value = '';
  try {
    await api<{ bound: true }>('/admin/user-links', { method: 'POST', json: { tutor_id: adminTutorId.value, student_id: adminStudentId.value } });
    bindMsg.value = '✅ 已绑定';
  } catch (e) {
    bindError.value = e instanceof Error ? e.message : '绑定失败';
  } finally { bindLoading.value = false; }
}
async function doUnbind(): Promise<void> {
  if (!adminTutorId.value || !adminStudentId.value) { bindError.value = '两个 ID 都必填'; return; }
  bindLoading.value = true; bindError.value = ''; bindMsg.value = '';
  try {
    await api<{ unbound: true }>(`/admin/user-links?tutor_id=${encodeURIComponent(adminTutorId.value)}&student_id=${encodeURIComponent(adminStudentId.value)}`, { method: 'DELETE' });
    bindMsg.value = '✅ 已解绑';
  } catch (e) {
    bindError.value = e instanceof Error ? e.message : '解绑失败';
  } finally { bindLoading.value = false; }
}

function fmtTime(s?: string | null): string {
  if (!s) return '—';
  return s.slice(0, 16).replace('T', ' ');
}
function fmtPct(n?: number | null): string {
  if (n === null || n === undefined) return '—';
  return `${n.toFixed(1)}%`;
}
function attemptPct(a: Attempt): string {
  if (a.score === null || a.score === undefined || !a.max_score) return '—';
  return ((a.score / a.max_score) * 100).toFixed(0);
}
function scoreColor(avg?: number | null): string {
  if (!avg) return '';
  if (avg >= 70) return 'ok';
  if (avg >= 50) return 'mid';
  return 'low';
}
</script>

<template>
  <section class="page">
    <h1>👩‍🏫 导师多学生面板</h1>
    <p class="muted small">
      @camstudy.org Stage 5 · P5-MM — tutor 查看名下学生练习进度、错题、得分；admin 额外可管理绑定关系。
    </p>

    <p v-if="error" class="badge bad">{{ error }}</p>
    <div v-if="!isTutor" class="empty-state">
      <p class="badge warn">当前账号无权限访问导师面板（需 tutor 或 admin 角色）</p>
    </div>

    <template v-if="isTutor">
      <!-- Admin 绑定管理 -->
      <div v-if="isAdmin" class="card admin-manage">
        <h3>🔗 管理 tutor ↔ student 绑定</h3>
        <div class="bind-row">
          <label>Tutor ID<input class="input" v-model="adminTutorId" placeholder="如 usr_xxx" /></label>
          <label>Student ID<input class="input" v-model="adminStudentId" placeholder="如 usr_xxx" /></label>
          <button class="btn primary" type="button" :disabled="bindLoading" @click="doBind">➕ 绑定</button>
          <button class="btn" type="button" :disabled="bindLoading" @click="doUnbind">➖ 解绑</button>
        </div>
        <p v-if="bindError" class="badge bad small">{{ bindError }}</p>
        <p v-if="bindMsg" class="badge small">{{ bindMsg }}</p>
      </div>

      <!-- 学生列表 -->
      <div class="student-grid">
        <div class="student-list">
          <h3>👥 我的学生（{{ students.length }}）</h3>
          <div v-if="loading" class="small muted">加载中…</div>
          <div v-if="students.length === 0 && !loading" class="empty">暂无绑定学生（联系 admin 绑定 tutor ↔ student）</div>
          <div
            v-for="s in students"
            :key="s.student_id"
            class="student-card"
            :class="{ selected: selectedId === s.student_id }"
            @click="select(s.student_id)"
          >
            <div class="stu-name">{{ s.name_zh || s.email }}</div>
            <div class="stu-id small muted">{{ s.student_id }}</div>
            <div class="stu-meta">
              <span class="chip small">📝 {{ s.total_attempts }} 次</span>
              <span class="chip small mark-chip" :class="scoreColor(s.avg_score_percent)">📊 {{ fmtPct(s.avg_score_percent) }}</span>
              <span class="chip small bad-chip" v-if="s.active_errors > 0">⚠️ {{ s.active_errors }} 遗忘</span>
            </div>
            <div class="small muted" v-if="s.last_activity_at">最近活动：{{ fmtTime(s.last_activity_at) }}</div>
          </div>
        </div>

        <!-- 详情 -->
        <div class="student-detail" v-if="selectedId">
          <template v-if="detail">
            <h3>{{ detail.overview.name_zh || detail.overview.email }}</h3>
            <div class="ov-row">
              <div class="ov-box"><div class="ov-num">{{ detail.overview.submitted_attempts }}</div><div class="small muted">已提交练习</div></div>
              <div class="ov-box"><div class="ov-num" :class="scoreColor(detail.overview.avg_score_percent)">{{ fmtPct(detail.overview.avg_score_percent) }}</div><div class="small muted">平均分</div></div>
              <div class="ov-box"><div class="ov-num bad" v-if="detail.overview.active_errors">{{ detail.overview.active_errors }}</div><div class="ov-num" v-else>0</div><div class="small muted">遗忘风险错题</div></div>
              <div class="ov-box"><div class="ov-num">{{ detail.overview.total_errors }}</div><div class="small muted">累计错题</div></div>
            </div>

            <h4>📋 最近 attempts（最多 10 条）</h4>
            <table class="data-table" v-if="detail.recentAttempts.length">
              <thead><tr><th>开始时间</th><th>交卷时间</th><th>分数</th><th>Status</th></tr></thead>
              <tbody>
                <tr v-for="a in detail.recentAttempts" :key="a.id">
                  <td>{{ fmtTime(a.started_at) }}</td>
                  <td>{{ fmtTime(a.submitted_at) }}</td>
                  <td>
                    <template v-if="a.score !== null && a.score !== undefined && a.max_score">
                      <b class="mark-chip">{{ a.score }}/{{ a.max_score }}</b>
                      <span class="small muted">（{{ attemptPct(a) }}%）</span>
                    </template>
                    <span v-else class="small muted">未提交</span>
                  </td>
                  <td><span class="chip small">{{ a.submitted_at ? '已交卷' : '进行中' }}</span></td>
                </tr>
              </tbody>
            </table>
            <p v-else class="small muted">该学生暂无练习记录</p>

            <h4>⚠️ Top Errors（reps 排序前 10）</h4>
            <table class="data-table" v-if="detail.topErrors.length">
              <thead><tr><th>错题 ID</th><th>Reps</th><th>错误标签</th><th>LO 关联</th><th>首次错题</th></tr></thead>
              <tbody>
                <tr v-for="e in detail.topErrors" :key="e.id">
                  <td class="small code">{{ e.question_id }}</td>
                  <td class="mark-chip">{{ e.reps }}</td>
                  <td><span v-for="t in e.error_tags" :key="t" class="chip small bad-chip">{{ t }}</span></td>
                  <td class="small">{{ (e.lo_ids || []).join(', ') || '—' }}</td>
                  <td class="small muted">{{ fmtTime(e.last_seen_at) }}</td>
                </tr>
              </tbody>
            </table>
            <p v-else class="small muted">该学生暂无错题记录</p>
          </template>
          <p v-else class="small muted">加载中…</p>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.admin-manage { margin-bottom: 16px; }
.admin-manage h3 { margin: 0 0 10px; }
.bind-row { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }
.bind-row label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--text-secondary, #666); }
.input { padding: 6px 10px; border: 1px solid var(--border, #ddd); border-radius: 6px; font-size: 13px; }

.student-grid { display: grid; grid-template-columns: 340px 1fr; gap: 16px; min-height: 400px; }
@media (max-width: 900px) { .student-grid { grid-template-columns: 1fr; } }

.student-list { border-right: 1px solid var(--border, #eee); padding-right: 12px; }
.student-list h3 { margin: 0 0 10px; font-size: 15px; }
.student-list .empty { padding: 16px; text-align: center; background: #fafafa; border-radius: 8px; font-size: 13px; color: var(--text-secondary, #888); }

.student-card { padding: 10px 12px; border-radius: 8px; cursor: pointer; border: 1px solid transparent; margin-bottom: 8px; transition: all .12s; }
.student-card:hover { background: #f9fafb; border-color: var(--border, #e5e5e5); }
.student-card.selected { background: #eff6ff; border-color: #3b82f6; }
.stu-name { font-weight: 600; font-size: 15px; }
.stu-id { margin-bottom: 6px; }
.stu-meta { display: flex; gap: 6px; flex-wrap: wrap; }

.chip { display: inline-block; padding: 2px 8px; border-radius: 10px; background: #f3f4f6; font-size: 11px; color: var(--text-secondary, #888); }
.mark-chip { background: #fef3c7; color: #92400e; font-weight: 600; padding: 2px 8px; border-radius: 10px; font-size: 11px; }
.bad-chip { background: #fee2e2; color: #991b1b; }
.chip.ok, .mark-chip.ok { background: #dcfce7; color: #166534; }
.chip.mid, .mark-chip.mid { background: #fef9c3; color: #854d0e; }
.chip.low, .mark-chip.low { background: #fee2e2; color: #991b1b; }

.student-detail h3 { margin: 0 0 12px; }
.ov-row { display: flex; gap: 12px; margin-bottom: 16px; }
.ov-box { flex: 1; padding: 12px; border-radius: 8px; background: #f9fafb; text-align: center; border: 1px solid var(--border, #eee); }
.ov-num { font-size: 22px; font-weight: 700; color: #111; }
.ov-num.ok { color: #166534; }
.ov-num.mid { color: #854d0e; }
.ov-num.low { color: #991b1b; }
.ov-num.bad { color: #dc2626; }

.data-table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 13px; }
.data-table th, .data-table td { border: 1px solid var(--border, #eee); padding: 6px 8px; text-align: left; }
.data-table th { background: #f8f9fa; font-size: 11px; text-transform: uppercase; }
.data-table .code { font-family: monospace; }

.empty-state { padding: 30px; text-align: center; }
</style>
