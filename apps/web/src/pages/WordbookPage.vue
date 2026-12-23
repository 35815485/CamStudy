<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { downloadCsv } from '../lib/csv';
import PlayButton from '../components/PlayButton.vue';

interface BookmarkTerm {
  id: string;
  term_en: string;
  term_zh: string | null;
  ipa: string | null;
  definition_en: string | null;
  definition_zh: string | null;
  subject_code: string | null;
  category?: string | null;
  audio_url: string | null;
  due_at: string | null;
  created_at: string;
}

const terms = ref<BookmarkTerm[]>([]);
const subjects = ref<Array<{ code: string; name_en: string | null }>>([]);
const subjectCode = ref('');
/** 点「查询」后才生效的科目筛选 */
const appliedCode = ref('');
/** 查找单词输入框内容（空表示全部） */
const keyword = ref('');
const appliedKeyword = ref('');
const loading = ref(false);
const error = ref('');
const toast = ref<{ text: string; kind: 'ok' | 'error' } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | null = null;
const removedIds = ref<Set<string>>(new Set());

function showToast(text: string, kind: 'ok' | 'error' = 'ok'): void {
  toast.value = { text, kind };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.value = null; }, 3200);
}

async function loadSubjects(): Promise<void> {
  try {
    const data = await api<{ subjects: Array<{ code: string; name_en: string | null }> }>('/subjects');
    subjects.value = (data.subjects ?? []).map((item) => ({ code: item.code, name_en: item.name_en ?? null }));
  } catch {
    subjects.value = [];
  }
}

function submitQuery(): void {
  appliedCode.value = subjectCode.value;
  appliedKeyword.value = keyword.value.trim();
}

const filteredTerms = computed(() => {
  const kw = appliedKeyword.value.toLowerCase();
  return terms.value.filter((term) => {
    if (appliedCode.value && term.subject_code !== appliedCode.value) return false;
    if (!kw) return true;
    return [term.term_en, term.term_zh, term.definition_en, term.definition_zh]
      .some((text) => (text ?? '').toLowerCase().includes(kw));
  });
});

function exportCsv(): void {
  downloadCsv(`wordbook-${new Date().toISOString().slice(0, 10)}.csv`, [
    ['term_en', 'term_zh', 'ipa', 'definition_en', 'definition_zh', 'subject_code'],
    ...filteredTerms.value.map((term) => [
      term.term_en,
      term.term_zh,
      term.ipa,
      term.definition_en,
      term.definition_zh,
      term.subject_code,
    ]),
  ]);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ vocab: BookmarkTerm[] }>('/vocab/bookmarks');
    terms.value = data.vocab ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function removeTerm(term: BookmarkTerm): Promise<void> {
  if (removedIds.value.has(term.id)) return;
  try {
    await api(`/vocab/${term.id}/bookmark`, { method: 'DELETE' });
    removedIds.value = new Set(removedIds.value).add(term.id);
    terms.value = terms.value.filter((item) => item.id !== term.id);
    showToast(`已移出生词本：${term.term_en}`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : '移除失败', 'error');
  }
}

/** 左侧分组 tab：当前选中的分组（科目代号 / 自定义分类 / 未分类） */
const activeGroup = ref<string>('');

const groups = computed(() => {
  const map = new Map<string, BookmarkTerm[]>();
  for (const term of filteredTerms.value) {
    const key = term.subject_code || term.category || '未分类';
    const list = map.get(key);
    if (list) list.push(term);
    else map.set(key, [term]);
  }
  return Array.from(map.entries())
    .map(([code, items]) => ({ code, items }))
    .sort((a, b) => {
      if (a.code === '未分类') return 1;
      if (b.code === '未分类') return -1;
      return a.code.localeCompare(b.code);
    });
});
/** 当前生效的分组：选中分组不存在时回退到第一个分组 */
const currentGroup = computed(() => {
  const list = groups.value;
  return list.find((g) => g.code === activeGroup.value) ?? list[0] ?? null;
});

function showZhLine(term: BookmarkTerm): boolean {
  return Boolean(term.term_zh || term.definition_zh);
}

onMounted(() => {
  void loadSubjects();
  void load();
});
</script>

<template>
  <section class="page wordbook">
    <h1>生词本</h1>
    <p class="muted small">
      在「词汇表」点「加入生词本」的单词会出现在这里，同时进入今日复习队列（FSRS 自动安排复习时间）。
    </p>

    <div class="card">
      <div class="book-filter">
        <label class="book-field">
          科目代码
          <select v-model="subjectCode" class="input">
            <option value="">全部</option>
            <option v-for="subject in subjects" :key="subject.code" :value="subject.code">
              {{ subject.code }}{{ subject.name_en ? ' · ' + subject.name_en : '' }}
            </option>
          </select>
        </label>
        <label class="book-field book-keyword">
          查找单词
          <input
            v-model="keyword"
            class="input"
            type="search"
            placeholder="输入英文或中文，空为全部"
            @keyup.enter="submitQuery"
          />
        </label>
        <button class="btn" type="button" :disabled="loading" @click="submitQuery">{{ loading ? '加载中…' : '查询' }}</button>
        <button class="btn ghost" type="button" :disabled="filteredTerms.length === 0" @click="exportCsv">导出 CSV</button>
      </div>
      <div class="book-head">
        <span class="small muted">共 {{ filteredTerms.length }} 个生词</span>
      </div>
      <p v-if="loading" class="small muted">正在加载生词本…</p>
      <p v-if="error" class="badge bad">{{ error }}</p>
      <p v-if="!loading && !error && terms.length === 0" class="muted small">
        生词本还是空的。去词汇表点「加入生词本」把想记的词收进来。
      </p>
      <p v-else-if="!loading && !error && filteredTerms.length === 0" class="muted small">
        该科目下没有生词。
      </p>
    </div>

    <!-- 左侧学科垂直 tabs + 右侧生词卡片 -->
    <div v-if="groups.length > 0" class="book-layout">
      <nav class="book-side-tabs" aria-label="生词分组">
        <button
          v-for="group in groups"
          :key="group.code"
          class="book-side-tab"
          type="button"
          :class="{ active: currentGroup?.code === group.code }"
          @click="activeGroup = group.code"
        >
          <span>{{ group.code }}</span>
          <span class="book-side-count">{{ group.items.length }}</span>
        </button>
      </nav>
      <div v-if="currentGroup" class="book-panel">
      <div class="book-grid">
        <div v-for="term in currentGroup.items" :key="term.id" class="card book-card">
          <div class="book-term">
            <strong>{{ term.term_en }}</strong>
            <span v-if="term.ipa" class="ipa">{{ term.ipa }}</span>
            <span v-if="term.subject_code" class="chip small">{{ term.subject_code }}</span>
            <span v-if="term.category" class="chip small">{{ term.category }}</span>
          </div>
          <p v-if="term.definition_en" class="small">{{ term.definition_en }}</p>
          <p v-if="showZhLine(term)" class="small muted">
            {{ term.term_zh }}<span v-if="term.definition_zh"> · {{ term.definition_zh }}</span>
          </p>
          <div class="btn-row">
            <PlayButton :text="term.term_en" :audio-url="term.audio_url" />
            <button
              class="btn ghost small-btn"
              type="button"
              :disabled="removedIds.has(term.id)"
              @click="removeTerm(term)"
            >{{ removedIds.has(term.id) ? '移除中…' : '移出生词本' }}</button>
          </div>
        </div>
      </div>
      </div>
    </div>

    <div v-if="toast" class="toast" :class="{ error: toast.kind === 'error' }" role="status">{{ toast.text }}</div>
  </section>
</template>

<style scoped>
.book-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.book-filter {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
  margin-bottom: 10px;
}

.book-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
  min-width: 220px;
}

.book-keyword {
  min-width: 180px;
}

.book-layout {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.book-side-tabs {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 0 0 160px;
  position: sticky;
  top: 12px;
}

.book-side-tab {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--border, #d7e3e6);
  border-radius: 8px;
  background: #fff;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.book-side-tab:hover {
  background: var(--brand-soft, #e8f1f3);
}

.book-side-tab.active {
  background: var(--brand, #1f4e5f);
  border-color: var(--brand, #1f4e5f);
  color: #fff;
}

.book-side-count {
  font-size: 0.85em;
  opacity: 0.8;
}

.book-panel {
  flex: 1 1 auto;
  min-width: 0;
}

@media (max-width: 720px) {
  .book-layout {
    flex-direction: column;
  }
  .book-side-tabs {
    flex-direction: row;
    flex-wrap: wrap;
    flex-basis: auto;
    position: static;
    width: 100%;
  }
}

.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.book-card {
  margin: 0;
}

.book-term {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}
</style>
