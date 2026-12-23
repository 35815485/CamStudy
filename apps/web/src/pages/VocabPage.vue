<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { langMode, showEn, showZh } from '../lib/i18n';
import { currentUser } from '../lib/session';
import { downloadCsv } from '../lib/csv';
import PlayButton from '../components/PlayButton.vue';
import VocabReviewMode from '../components/VocabReviewMode.vue';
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
const keyword = ref('');
const subjectCode = ref('');
const codes = ref<string[]>([]);
const loading = ref(false);
const error = ref('');
const message = ref('');

/** 今日复习 */
const dueCount = ref<number | null>(null); // null = 还没查
const reviewOpen = ref(false);
const reviewMode = ref<'listen' | 'spell' | 'flashcard'>('flashcard');

/** 卡片讲解弹窗当前词条 */
const cardTerm = ref<VocabTerm | null>(null);

/** 词条展开 sources */
const expandedId = ref<string | null>(null);

/** 按科目代号分组，默认折叠 */
const expandedGroups = ref<Record<string, boolean>>({});
function toggleGroup(code: string): void {
  expandedGroups.value = { ...expandedGroups.value, [code]: !expandedGroups.value[code] };
}
const groupedTerms = computed(() => {
  const map = new Map<string, VocabTerm[]>();
  for (const term of terms.value) {
    const key = term.subject_code || term.category || '未分类';
    const list = map.get(key);
    if (list) list.push(term);
    else map.set(key, [term]);
  }
  return Array.from(map.entries())
    .map(([code, items]) => ({ code, items }))
    .sort((a, b) => a.code.localeCompare(b.code));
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
  const data = await api<{ subjects: Array<{ code: string }> }>('/subjects');
  codes.value = (data.subjects ?? []).map((item) => item.code);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams();
    if (keyword.value.trim()) query.set('q', keyword.value.trim());
    if (subjectCode.value) query.set('subject_code', subjectCode.value);
    const data = await api<{ vocab: VocabTerm[] }>(`/vocab?${query.toString()}`);
    terms.value = data.vocab ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function loadDueCount(): Promise<void> {
  try {
    const data = await api<{ due: unknown[] }>('/vocab/reviews/due?limit=1');
    // 查 1 条只是为了知道有没有；真正数量靠 list 所有
    const all = await api<{ due: unknown[] }>('/vocab/reviews/due?limit=200');
    dueCount.value = (all.due ?? []).length;
  } catch {
    dueCount.value = 0;
  }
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
    ...terms.value.map((term) => [
      term.term_en,
      term.term_zh,
      term.ipa,
      term.definition_en,
      term.definition_zh,
      term.subject_code,
    ]),
  ]);
}

function openReview(mode: 'listen' | 'spell' | 'flashcard'): void {
  reviewMode.value = mode;
  reviewOpen.value = true;
}

onMounted(() => {
  void loadSubjects();
  void load();
  void loadDueCount();
  void loadBookmarked();
});
</script>

<template>
  <section class="page">
    <h1>词汇表</h1>
    <p class="muted small">点击词条展开查看例句与出处；「加入生词本」把词收进生词本并进 FSRS 复习队列（复习到期由 ts-fsrs 自动调度）。</p>

    <!-- ============ 今日复习入口卡片 ============ -->
    <div v-if="dueCount !== null" class="card due-card">
      <div class="due-left">
        <div class="due-num">{{ dueCount }}</div>
        <div class="due-label">📌 今日待复习词汇</div>
      </div>
      <div class="due-btns">
        <button
          v-if="dueCount > 0"
          class="btn"
          type="button"
          @click="openReview('flashcard')"
        >📖 快速认词</button>
        <button
          v-if="dueCount > 0"
          class="btn"
          type="button"
          @click="openReview('spell')"
        >✏️ 中译英拼写</button>
        <button
          v-if="dueCount > 0"
          class="btn"
          type="button"
          @click="openReview('listen')"
        >🔊 听音辨义</button>
        <span v-else class="muted small">🎉 今天没有到期复习！继续保持～</span>
      </div>
    </div>

    <!-- ============ 筛选 ============ -->
    <div class="card">
      <div class="form-grid">
        <label>
          搜索
          <input v-model="keyword" class="input" type="search" placeholder="英文或中文" @keyup.enter="load" />
        </label>
        <label>
          科目
          <select v-model="subjectCode" class="input" @change="load">
            <option value="">全部</option>
            <option v-for="code in codes" :key="code" :value="code">{{ code }}</option>
          </select>
        </label>
        <label>
          &nbsp;
          <button class="btn" type="button" :disabled="loading" @click="load">{{ loading ? '加载中…' : '查询' }}</button>
          <button class="btn ghost" type="button" :disabled="terms.length === 0" @click="exportCsv">导出 CSV</button>
          <RouterLink class="btn ghost" to="/wordbook">🔖 查看生词本</RouterLink>
        </label>
      </div>
      <p v-if="error" class="badge bad">{{ error }}</p>
      <p v-if="message" class="small muted">{{ message }}</p>
    </div>

    <!-- ============ 词汇列表 ============ -->
    <p class="small muted">共 {{ terms.length }} 个词条，按科目代号或自定义分类分组</p>
    <div v-for="group in groupedTerms" :key="group.code" class="card">
      <button class="vocab-group-toggle" type="button" @click="toggleGroup(group.code)">
        <span>{{ expandedGroups[group.code] ? '▾' : '▸' }}</span>
        <span>{{ group.code }}（{{ group.items.length }}）</span>
      </button>
      <div v-if="expandedGroups[group.code]" class="vocab-grid">
        <div v-for="(term, index) in group.items" :key="term.id" class="card vocab-card">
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

    <!-- ============ 卡片讲解弹窗 ============ -->
    <VocabCardModal v-if="cardTerm" :term="cardTerm" @close="cardTerm = null" />

    <!-- ============ Review Mode 弹窗 ============ -->
    <VocabReviewMode
      v-if="reviewOpen"
      :mode="reviewMode"
      :limit="30"
      @close="reviewOpen = false; void loadDueCount();"
    />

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
</style>
