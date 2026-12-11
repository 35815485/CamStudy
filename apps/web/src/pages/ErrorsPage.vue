<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { langMode, showEn, showZh } from '../lib/i18n';
import { downloadCsv } from '../lib/csv';

interface ErrorRecord {
  id: string;
  question_id: string;
  first_wrong_at: string | null;
  due_at: string | null;
  is_mastered: boolean;
  fsrs_stability: number | null;
  fsrs_difficulty: number | null;
  fsrs_reps: number | null;
  fsrs_lapses: number | null;
  error_tags: string[];
  lo_codes: string[];
  question: { stem_en: string; stem_zh: string; subject_id: string; question_type: string; marks_max: number } | null;
}

const records = ref<ErrorRecord[]>([]);
const filter = ref<'all' | 'today' | 'unmastered'>('unmastered');
const loading = ref(false);
const error = ref('');

/** 本地统计：不额外调后端端点，基于 records 数组 */
const stats = computed(() => {
  const now = new Date();
  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - 7);
  let dueToday = 0;
  let newThisWeek = 0;
  let mastered = 0;
  for (const r of records.value) {
    if (r.is_mastered) { mastered++; continue; }
    if (r.due_at && new Date(r.due_at) <= now) dueToday++;
    if (r.first_wrong_at && new Date(r.first_wrong_at) >= startOfWeek) newThisWeek++;
  }
  return { dueToday, newThisWeek, mastered, total: records.value.length };
});

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams();
    if (filter.value === 'today') query.set('due', 'today');
    if (filter.value === 'unmastered') query.set('is_mastered', '0');
    const data = await api<{ errors: ErrorRecord[] }>(`/errors?${query.toString()}`);
    records.value = data.errors ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败（需先登录）';
  } finally {
    loading.value = false;
  }
}

const reviewingId = ref<string | null>(null);

async function markMastered(record: ErrorRecord): Promise<void> {
  try {
    await api(`/errors/${record.id}`, { method: 'PATCH', json: { is_mastered: true } });
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败';
  }
}

async function review(record: ErrorRecord, rating: 'again' | 'hard' | 'good'): Promise<void> {
  reviewingId.value = record.id;
  error.value = '';
  try {
    await api(`/errors/${record.id}/review`, { method: 'POST', json: { rating } });
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败';
  } finally {
    reviewingId.value = null;
  }
}

function exportCsv(): void {
  downloadCsv(`wrong-answers-${new Date().toISOString().slice(0, 10)}.csv`, [
    ['question_id', 'stem_en', 'stem_zh', 'lo_codes', 'error_tags', 'due_at', 'is_mastered'],
    ...records.value.map((record) => [
      record.question_id,
      record.question?.stem_en ?? '',
      record.question?.stem_zh ?? '',
      record.lo_codes.join('|'),
      record.error_tags.join('|'),
      record.due_at,
      record.is_mastered ? '1' : '0',
    ]),
  ]);
}

onMounted(() => {
  void load();
});
</script>

<template>
  <section class="page">
    <h1>错题本</h1>
    <p class="muted small">答错自动入库，复习到期时间由 ts-fsrs 计算。</p>

    <!-- 统计条 -->
    <div class="card stats-row">
      <div class="stat-item">
        <div class="stat-num">{{ stats.dueToday }}</div>
        <div class="stat-label">📌 今日到期</div>
      </div>
      <div class="stat-item">
        <div class="stat-num">{{ stats.total - stats.mastered }}</div>
        <div class="stat-label">📚 待复习</div>
      </div>
      <div class="stat-item">
        <div class="stat-num">{{ stats.mastered }}</div>
        <div class="stat-label">✅ 已掌握</div>
      </div>
      <div class="stat-item">
        <div class="stat-num">{{ stats.newThisWeek }}</div>
        <div class="stat-label">🆕 本周新增</div>
      </div>
      <RouterLink
        v-if="stats.dueToday > 0"
        class="btn primary"
        :to="`/practice?due_errors=1`"
      >
        ▶ 一键重练今日错题
      </RouterLink>
    </div>

    <div class="card">
      <div class="btn-row">
        <button class="btn" :class="{ primary: filter === 'unmastered' }" type="button" @click="filter = 'unmastered'; load()">未掌握</button>
        <button class="btn" :class="{ primary: filter === 'today' }" type="button" @click="filter = 'today'; load()">今日到期</button>
        <button class="btn" :class="{ primary: filter === 'all' }" type="button" @click="filter = 'all'; load()">全部</button>
        <button class="btn ghost" type="button" :disabled="records.length === 0" @click="exportCsv">导出 CSV</button>
        <span v-if="loading" class="muted small">加载中…</span>
      </div>
      <p v-if="error" class="badge bad">{{ error }}</p>
    </div>

    <p class="small muted">共 {{ records.length }} 条</p>
    <div v-for="record in records" :key="record.id" class="card highlight-zone">
      <div class="small muted">
        到期：{{ record.due_at ?? '—' }} · 首次答错：{{ record.first_wrong_at ?? '—' }}
        <span v-if="record.is_mastered" class="badge ok">已掌握</span>
        <span v-for="tag in record.error_tags" :key="tag" class="chip small">{{ tag }}</span>
        <span v-for="code in record.lo_codes" :key="code" class="chip small">{{ code }}</span>
      </div>
      <template v-if="record.question">
        <p v-if="showEn(langMode)" class="stem">{{ record.question.stem_en }}</p>
        <p v-if="showZh(langMode)" class="stem muted">{{ record.question.stem_zh }}</p>
        <p class="small muted">
          {{ record.question.question_type }} · {{ record.question.marks_max }} 分 ·
          FSRS stability {{ record.fsrs_stability ?? '—' }} / difficulty {{ record.fsrs_difficulty ?? '—' }} / reps {{ record.fsrs_reps ?? 0 }}
        </p>
      </template>
      <div class="btn-row">
        <button v-if="!record.is_mastered" class="btn" type="button" :disabled="reviewingId === record.id" @click="review(record, 'again')">忘了</button>
        <button v-if="!record.is_mastered" class="btn" type="button" :disabled="reviewingId === record.id" @click="review(record, 'hard')">模糊</button>
        <button v-if="!record.is_mastered" class="btn" type="button" :disabled="reviewingId === record.id" @click="review(record, 'good')">记住了</button>
        <button v-if="!record.is_mastered" class="btn ghost" type="button" @click="markMastered(record)">标记已掌握</button>
        <RouterLink class="btn ghost" to="/practice">去练习同类题</RouterLink>
      </div>
    </div>
    <p v-if="records.length === 0 && !loading" class="muted small">暂无记录。先去做一组练习并答错几题。</p>
  </section>
</template>
