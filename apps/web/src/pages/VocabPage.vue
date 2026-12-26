<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { langMode, showEn, showZh } from '../lib/i18n';
import { currentUser } from '../lib/session';
import { downloadCsv } from '../lib/csv';
import PlayButton from '../components/PlayButton.vue';
import VocabCardModal from '../components/VocabCardModal.vue';

interface VocabSource {
  id: string;
  source_type: string; // 'question' | 'lo' | 'manual'
  source_id: string | null;
  excerpt_en: string;
  excerpt_zh: string | null;
}

interface VocabTerm {
  id: string;
  term_en: string;
  term_zh: string | null;
  ipa: string | null;
  pos: string | null;
  definition_en: string | null;
  definition_zh: string | null;
  subject_code: string | null;
  category?: string | null;
  translation_status: string;
  status: string;
  audio_status: string;
  audio_url: string | null;
}

const terms = ref<VocabTerm[]>([]);
const subjectCode = ref('');
/** 查找单词输入框内容（空表示全部） */
const keyword = ref('');
/** 点「查询」后才生效的查找词 */
const appliedKeyword = ref('');
const subjects = ref<Array<{ code: string; name_en: string | null }>>([]);
/** 自定义分类（如 Form4科学），值以 cat: 开头 */
const categories = ref<string[]>([]);
const loading = ref(false);
const error = ref('');
const message = ref('');

/** 卡片讲解弹窗当前词条 */
const cardTerm = ref<VocabTerm | null>(null);

/** 词条展开 sources */
const expandedId = ref<string | null>(null);

/** 左侧分组 tab：当前选中的分组（科目代号 / 自定义分类 / 未分类） */
const activeGroup = ref<string>('');

/** 管理员给「未分类」词条命名分类 */
const uncategorizedName = ref('');
const uncategorizedBusy = ref(false);
async function renameUncategorized(): Promise<void> {
  const next = uncategorizedName.value.trim();
  if (!next || uncategorizedBusy.value) return;
  uncategorizedBusy.value = true;
  try {
    const res = await api<{ updated: number }>('/admin/vocab/categories/rename', {
      method: 'PATCH',
      json: { uncategorized: true, to: next },
    });
    activeGroup.value = next;
    uncategorizedName.value = '';
    await load();
    showToast(`已把未分类词条改名为「${next}」，更新 ${res.updated ?? 0} 条`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : '改名失败', 'error');
  } finally {
    uncategorizedBusy.value = false;
  }
}

/** 当前查询结果：按已生效的科目与查找词过滤 */
const filteredTerms = computed(() => {
  const kw = appliedKeyword.value.trim().toLowerCase();
  return terms.value.filter((term) => {
    if (subjectCode.value.startsWith('cat:')) {
      const cat = subjectCode.value.slice(4);
      if (cat === '未分类') {
        if (term.category || term.subject_code) return false;
      } else if (term.category !== cat) return false;
    } else if (subjectCode.value && term.subject_code !== subjectCode.value) return false;
    if (!kw) return true;
    return [term.term_en, term.term_zh, term.definition_en, term.definition_zh]
      .some((text) => (text ?? '').toLowerCase().includes(kw));
  });
});

/** 按科目代号或自定义分类分组，供左侧垂直 tabs 使用 */
const groupedTerms = computed(() => {
  const map = new Map<string, VocabTerm[]>();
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
  const groups = groupedTerms.value;
  return groups.find((g) => g.code === activeGroup.value) ?? groups[0] ?? null;
});
const sourcesCache = ref<Record<string, VocabSource[]>>({});
const sourcesLoadingId = ref<string | null>(null);

/** 已提交删除申请、等待管理员审核的词条 id 集合 */
const pendingDeleteIds = ref<Set<string>>(new Set());

/** 已在生词本里的词条 id 集合 */
const bookmarkedIds = ref<Set<string>>(new Set());

async function loadBookmarked(): Promise<void> {
  try {
    const data = await api<{ vocab: Array<{ id: string }> }>('/vocab/bookmarks');
    bookmarkedIds.value = new Set((data.vocab ?? []).map((item) => item.id));
  } catch {
    // 忽略：不影响词汇表显示
  }
}

/** 轻量 toast：底部浮出提示，不弹 confirm/msgbox */
const toast = ref<{ text: string; kind: 'ok' | 'error' } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | null = null;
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
  try {
    const data = await api<{ categories: string[] }>('/vocab/categories');
    categories.value = data.categories ?? [];
  } catch {
    categories.value = [];
  }
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams();
    query.set('limit', '2000');
    if (subjectCode.value.startsWith('cat:')) {
      const cat = subjectCode.value.slice(4);
      if (cat !== '未分类') query.set('category', cat);
    } else if (subjectCode.value) {
      query.set('subject_code', subjectCode.value);
    }
    if (appliedKeyword.value.trim()) query.set('q', appliedKeyword.value.trim());
    const data = await api<{ vocab: VocabTerm[] }>(`/vocab?${query.toString()}`);
    terms.value = data.vocab ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function submitQuery(): void {
  appliedKeyword.value = keyword.value.trim();
  void load();
}

async function toggleSources(termId: string): Promise<void> {
  if (expandedId.value === termId) {
    expandedId.value = null;
    return;
  }
  expandedId.value = termId;
  if (sourcesCache.value[termId]) return;
  sourcesLoadingId.value = termId;
  try {
    const data = await api<{ vocab: { sources: VocabSource[] } }>(`/vocab/${termId}`);
    sourcesCache.value[termId] = data.vocab?.sources ?? [];
  } catch {
    sourcesCache.value[termId] = [];
  } finally {
    sourcesLoadingId.value = null;
  }
}

function sourcesFor(id: string): VocabSource[] {
  return sourcesCache.value[id] ?? [];
}

/** 中文行是否渲染：中文/双语模式都显示；英文模式仅当词条没有英文释义时回退显示中文，
 *  否则划词自动生成的词条（只有 term_zh，无 definition_en）在英文模式下卡片会一片空白。 */
function showZhLine(term: VocabTerm): boolean {
  if (!term.term_zh && !term.definition_zh) return false;
  if (showZh()) return true;
  return !term.definition_en;
}

function bookmark(term: VocabTerm): Promise<void> {
  return api(`/vocab/${term.id}/bookmark`, { method: 'POST' })
    .then(() => {
      bookmarkedIds.value = new Set(bookmarkedIds.value).add(term.id);
      showToast(`已加入生词本：${term.term_en}（在「生词本」查看）`);
    })
    .catch((e) => { showToast(e instanceof Error ? e.message : '加入失败', 'error'); });
}

/** 只有 admin 看到删除按钮（删除审核也只在管理后台） */
const isAdmin = computed(() => currentUser.value?.role === 'admin');

/** 点删除不真删：提交删除申请，词条只标记待删，由 admin 在词汇校对里审核（删除或驳回）。
 *  这里只弹 toast，不弹 confirm 弹框。 */
async function requestDeleteTerm(term: VocabTerm): Promise<void> {
  if (pendingDeleteIds.value.has(term.id)) {
    showToast('该词条已在等待删除审核', 'ok');
    return;
  }
  try {
    await api(`/admin/vocab/${term.id}/delete-request`, { method: 'POST' });
    pendingDeleteIds.value = new Set(pendingDeleteIds.value).add(term.id);
    showToast(`已提交删除申请：${term.term_en}（等待管理员审核）`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : '提交删除申请失败', 'error');
  }
}

function exportCsv(): void {
  downloadCsv(`vocabulary-${new Date().toISOString().slice(0, 10)}.csv`, [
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

onMounted(() => {
  void loadSubjects();
  void load();
  void loadBookmarked();
});
</script>

<template>
  <section class="page">
    <h1>词汇表</h1>
    <p class="muted small">点击词条展开查看例句与出处；「加入生词本」把词收进生词本并进 FSRS 复习队列（复习到期由 ts-fsrs 自动调度）。</p>

    <!-- ============ 筛选 ============ -->
    <div class="card">
      <div class="form-grid">
        <label>
          科目代码 / 自定义分类
          <select v-model="subjectCode" class="input" @change="submitQuery">
            <option value="">全部</option>
            <optgroup v-if="subjects.length > 0" label="科目">
              <option v-for="subject in subjects" :key="subject.code" :value="subject.code">
                {{ subject.code }}{{ subject.name_en ? ' · ' + subject.name_en : '' }}
              </option>
            </optgroup>
            <optgroup v-if="categories.length > 0" label="自定义分类">
              <option v-for="cat in categories" :key="cat" :value="`cat:${cat}`">{{ cat }}</option>
            </optgroup>
          </select>
        </label>
        <label>
          查找单词
          <input
            v-model="keyword"
            class="input"
            type="search"
            placeholder="输入英文或中文，空为全部"
            @keyup.enter="submitQuery"
          />
        </label>
        <label>
          &nbsp;
          <button class="btn" type="button" :disabled="loading" @click="submitQuery">{{ loading ? '加载中…' : '查询' }}</button>
          <button class="btn ghost" type="button" :disabled="filteredTerms.length === 0" @click="exportCsv">导出 CSV</button>
        </label>
      </div>
      <p v-if="error" class="badge bad">{{ error }}</p>
      <p v-if="message" class="small muted">{{ message }}</p>
    </div>

    <!-- ============ 词汇列表：左侧分组垂直 tabs + 右侧词条 ============ -->
    <p class="small muted">共 {{ filteredTerms.length }} 个词条，按科目代号或自定义分类分组</p>
    <div v-if="groupedTerms.length > 0" class="vocab-layout">
      <nav class="vocab-side-tabs" aria-label="词汇分组">
        <button
          v-for="group in groupedTerms"
          :key="group.code"
          class="vocab-side-tab"
          type="button"
          :class="{ active: currentGroup?.code === group.code }"
          @click="activeGroup = group.code"
        >
          <span>{{ group.code }}</span>
          <span class="vocab-side-count">{{ group.items.length }}</span>
        </button>
      </nav>
      <div v-if="currentGroup" class="vocab-panel">
        <div v-if="isAdmin && currentGroup.code === '未分类'" class="uncat-rename">
          <span class="small">把「未分类」改名为：</span>
          <input
            v-model="uncategorizedName"
            class="input"
            maxlength="60"
            placeholder="新分类名，例如 核心词汇"
            @keyup.enter="renameUncategorized"
          />
          <button
            class="btn small-btn"
            type="button"
            :disabled="uncategorizedBusy || !uncategorizedName.trim()"
            @click="renameUncategorized"
          >{{ uncategorizedBusy ? '保存中…' : '改名' }}</button>
        </div>
        <div class="vocab-grid">
        <div v-for="(term, index) in currentGroup.items" :key="term.id" class="card vocab-card">
        <div class="vocab-head">
          <span class="vocab-index">{{ index + 1 }}.</span>
          <strong>{{ term.term_en }}</strong>
          <span v-if="term.ipa" class="ipa">{{ term.ipa }}</span>
          <span v-if="term.subject_code" class="chip small">{{ term.subject_code }}</span>
          <span v-if="term.category" class="chip small">{{ term.category }}</span>
          <span v-if="term.translation_status === 'machine'" class="badge warn">参考译文</span>
        </div>
        <p v-if="showEn(langMode) && term.definition_en" class="small">{{ term.definition_en }}</p>
        <p v-if="showZhLine(term)" class="small muted">
          {{ term.term_zh }}<span v-if="term.definition_zh"> · {{ term.definition_zh }}</span>
        </p>
        <div class="btn-row">
          <PlayButton :text="term.term_en" :audio-url="term.audio_url" />
          <button class="btn small-btn" type="button" @click="cardTerm = term">🃏 卡片讲解</button>
          <button
            class="btn ghost small-btn"
            type="button"
            :disabled="bookmarkedIds.has(term.id)"
            @click="bookmark(term)"
          >{{ bookmarkedIds.has(term.id) ? '✅ 已加入生词本' : '加入生词本' }}</button>
          <button
            class="btn ghost small-btn"
            type="button"
            @click="toggleSources(term.id)"
          >
            {{ expandedId === term.id ? '收起' : '📝 例句' }}
          </button>
          <button
            v-if="isAdmin"
            class="btn ghost danger small-btn"
            type="button"
            :disabled="pendingDeleteIds.has(term.id)"
            @click="requestDeleteTerm(term)"
          >{{ pendingDeleteIds.has(term.id) ? '⏳ 待删除审核' : '删除' }}</button>
        </div>

        <!-- ============ 展开：真题例句 ============ -->
        <div v-if="expandedId === term.id" class="vocab-sources">
          <p v-if="sourcesLoadingId === term.id" class="muted small">加载例句中…</p>
          <template v-else-if="sourcesFor(term.id).length > 0">
            <div
              v-for="src in sourcesFor(term.id)"
              :key="src.id"
              class="source-item"
            >
              <span class="source-tag">{{ src.source_type === 'question' ? '📝 真题例句' : src.source_type === 'lo' ? '📚 知识点' : '✏️ 手动' }}</span>
              <p class="source-en">{{ src.excerpt_en }}</p>
              <p v-if="src.excerpt_zh" class="source-zh muted small">{{ src.excerpt_zh }}</p>
            </div>
          </template>
          <p v-else class="muted small">暂无真题例句 —— 管理后台导入词汇时关联 question/lo 即可。</p>
          </div>
        </div>
        </div>
      </div>
    </div>

    <!-- ============ 卡片讲解弹窗 ============ -->
    <VocabCardModal v-if="cardTerm" :term="cardTerm" @close="cardTerm = null" />

    <!-- ============ toast ============ -->
    <div v-if="toast" class="toast" :class="{ error: toast.kind === 'error' }" role="status">{{ toast.text }}</div>
  </section>
</template>

<style scoped>
.vocab-index {
  color: var(--muted, #6b7280);
  font-weight: 600;
  margin-right: 2px;
}

.vocab-group-toggle {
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

.vocab-grid {
  margin-top: 12px;
}

.vocab-layout {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.vocab-side-tabs {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 0 0 160px;
  position: sticky;
  top: 12px;
}

.vocab-side-tab {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--border, #d1d5db);
  border-radius: 8px;
  background: #fff;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.vocab-side-tab:hover {
  background: var(--brand-soft, #e8f1f3);
}

.vocab-side-tab.active {
  background: var(--brand, #12324a);
  border-color: var(--brand, #12324a);
  color: #fff;
}

.vocab-side-count {
  font-size: 0.85em;
  opacity: 0.8;
}

.vocab-panel {
  flex: 1 1 auto;
  min-width: 0;
}

.uncat-rename {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  padding: 8px 10px;
  border: 1px dashed var(--border, #d1d5db);
  border-radius: 8px;
  background: #fafafa;
}

.uncat-rename .input {
  min-width: 220px;
}

@media (max-width: 720px) {
  .vocab-layout {
    flex-direction: column;
  }
  .vocab-side-tabs {
    flex-direction: row;
    flex-wrap: wrap;
    flex-basis: auto;
    position: static;
    width: 100%;
  }
}
</style>
