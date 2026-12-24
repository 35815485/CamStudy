<template>
  <div class="h5p-page">
    <n-page-header @back="goHome" title="🎯 H5P 互动课堂" subtitle="通过互动组件加深对知识点的理解" />

    <div class="tabs interact-tabs">
      <button class="tab" :class="{ active: activeTab === 'list' }" type="button" @click="activeTab = 'list'; selectedContent = null">现有内容</button>
      <button
        v-if="isAdmin"
        class="tab"
        :class="{ active: activeTab === 'new' }"
        type="button"
        @click="activeTab = 'new'; selectedContent = null"
      >新增</button>
    </div>

    <!-- 筛选栏 -->
    <n-card v-if="activeTab === 'list' && !selectedContent" class="filter-card" size="small">
      <n-grid :cols="3" :x-gap="12" :y-gap="12">
        <n-grid-item>
          <n-select
            v-model:value="filter.subject_code"
            :options="subjectOptions"
            placeholder="全部科目"
            clearable
          />
        </n-grid-item>
        <n-grid-item>
          <n-select
            v-model:value="filter.library"
            :options="libraryOptions"
            placeholder="全部组件类型"
            clearable
          />
        </n-grid-item>
        <n-grid-item>
          <n-select
            v-model:value="filter.difficulty"
            :options="difficultyOptions"
            placeholder="全部难度"
            clearable
          />
        </n-grid-item>
      </n-grid>
    </n-card>

    <!-- 新增（管理员） -->
    <n-card v-if="isAdmin && activeTab === 'new' && !selectedContent" class="form-card" title="新增 H5P 互动内容（管理员）">
      <p class="muted small">创建后状态为「待审核」，在管理后台审核通过后学生可见。</p>
      <div class="new-form">
        <label>科目
          <n-select v-model:value="newForm.subject_id" :options="subjectOptions" placeholder="选择科目" filterable />
        </label>
        <label>组件类型
          <n-select v-model:value="newForm.library" :options="libraryOptions" placeholder="选择组件类型" />
        </label>
        <label>难度
          <n-select v-model:value="newForm.difficulty" :options="difficultyOptions" />
        </label>
        <label>标题（中文）
          <input v-model="newForm.title_zh" class="input" maxlength="200" placeholder="例如：二次函数开口方向" />
        </label>
        <label>标题（英文）
          <input v-model="newForm.title_en" class="input" maxlength="200" placeholder="e.g. Quadratic Opening Direction" />
        </label>
        <label class="block">描述（中文，可选）
          <textarea v-model="newForm.description_zh" class="input textarea" rows="2" maxlength="2000" />
        </label>
        <label class="block">content.json（组件配置 JSON）
          <textarea v-model="newForm.content_json" class="input textarea mono" rows="8" placeholder='{"intro":"...","question":{...}}' />
        </label>
      </div>
      <div class="form-actions">
        <n-button type="primary" :loading="creating" :disabled="!canCreate" @click="createContent">保存</n-button>
        <span v-if="formError" class="form-error">{{ formError }}</span>
        <span v-if="formMsg" class="form-msg">{{ formMsg }}</span>
      </div>
    </n-card>

    <!-- 内容列表 -->
    <div v-if="activeTab === 'list' && !selectedContent" class="content-list">
      <n-spin :show="loading">
        <n-empty v-if="!loading && items.length === 0" description="暂无 H5P 互动内容" />

        <div v-else class="card-grid">
          <n-card
            v-for="item in items"
            :key="item.id"
            class="content-card"
            hoverable
            @click="selectContent(item)"
          >
            <div class="card-header">
              <n-tag :type="libraryTagType(item.library)" size="small">
                {{ libraryShortName(item.library) }}
              </n-tag>
              <n-tag size="small" :type="difficultyTagType(item.difficulty)">
                {{ difficultyLabel(item.difficulty) }}
              </n-tag>
            </div>
            <h3 class="card-title">{{ item.title_zh }}</h3>
            <p class="card-title-en">{{ item.title_en }}</p>
            <p v-if="item.description_zh" class="card-desc">{{ item.description_zh }}</p>
            <div v-if="item.tags?.length" class="card-tags">
              <n-tag v-for="tag in item.tags" :key="tag" size="tiny" :bordered="false">
                #{{ tag }}
              </n-tag>
            </div>
          </n-card>
        </div>
      </n-spin>
    </div>

    <!-- 互动详情 -->
    <div v-if="selectedContent" class="content-detail">
      <n-button class="mb-3" @click="selectedContent = null">← 返回列表</n-button>

      <n-card>
        <template #header>
          <div class="detail-header">
            <div>
              <h2>{{ selectedContent.title_zh }}</h2>
              <p class="muted">{{ selectedContent.title_en }}</p>
            </div>
            <n-space>
              <n-tag :type="libraryTagType(selectedContent.library)">
                {{ libraryShortName(selectedContent.library) }}
              </n-tag>
              <n-tag :type="difficultyTagType(selectedContent.difficulty)">
                {{ difficultyLabel(selectedContent.difficulty) }}
              </n-tag>
            </n-space>
          </div>
          <p v-if="selectedContent.description_zh">{{ selectedContent.description_zh }}</p>
        </template>

        <!-- H5P 渲染 -->
        <H5pRenderer
          :content-id="selectedContent.id"
          @completed="handleCompleted"
          @score="handleScore"
        />

        <!-- 统计 -->
        <div v-if="stats" class="detail-stats">
          <div class="stat-item">
            <div class="stat-label">总尝试</div>
            <div class="stat-value">{{ stats.totalAttempts }}</div>
          </div>
          <div class="stat-item">
            <div class="stat-label">已完成</div>
            <div class="stat-value">{{ stats.completedCount }}</div>
          </div>
          <div v-if="stats.bestScore !== null" class="stat-item">
            <div class="stat-label">历史最高分</div>
            <div class="stat-value">{{ stats.bestScore }}</div>
          </div>
          <div v-if="stats.avgScore !== null" class="stat-item">
            <div class="stat-label">平均得分率</div>
            <div class="stat-value">{{ stats.avgScore.toFixed(1) }}%</div>
          </div>
        </div>
      </n-card>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue';
import { currentUser } from '../lib/session';
import {
  NPageHeader, NCard, NGrid, NGridItem, NSelect, NButton, NTag,
  NSpace, NSpin, NEmpty,
} from 'naive-ui';
import { useRouter } from 'vue-router';
import H5pRenderer from '../components/H5pRenderer.vue';
import { api } from '../api';

const router = useRouter();

interface H5pItem {
  id: string;
  subject_id: string;
  lo_id: string | null;
  title_en: string;
  title_zh: string;
  description_en: string | null;
  description_zh: string | null;
  library: string;
  content_json: string;
  difficulty: string;
  tags: string[];
  vocab_ids: string[];
  status: string;
  created_at: string;
  updated_at: string;
}

const isAdmin = computed(() => currentUser.value?.role === 'admin');
const activeTab = ref<'list' | 'new'>('list');
const loading = ref(false);
const items = ref<H5pItem[]>([]);
const selectedContent = ref<H5pItem | null>(null);
const stats = ref<{ totalAttempts: number; completedCount: number; avgScore: number | null; bestScore: number | null } | null>(null);

const filter = ref({
  subject_code: '' as string,
  library: '' as string,
  difficulty: '' as string,
});

const subjectOptions = ref<{ label: string; value: string }[]>([]);

const libraryOptions = [
  { label: '📷 图片热点 (Image Hotspot)', value: 'H5P.ImageHotspotQuestion' },
  { label: '✍️ 拖放文本 (Drag Text)', value: 'H5P.DragText' },
  { label: '📊 图表 (Chart)', value: 'H5P.Chart' },
  { label: '🔀 多选 (MultiChoice)', value: 'H5P.MultiChoice' },
  { label: '🔢 单选组 (SingleChoiceSet)', value: 'H5P.SingleChoiceSet' },
  { label: '🗺️ 分支场景 (Branching Scenario)', value: 'H5P.BranchingScenario' },
  { label: '📑 演示 (Course Presentation)', value: 'H5P.CoursePresentation' },
  { label: '🧠 记忆游戏 (Memory Game)', value: 'H5P.MemoryGame' },
  { label: '🃏 闪卡 (Flashcards)', value: 'H5P.Flashcards' },
];

const difficultyOptions = [
  { label: '入门', value: 'beginner' },
  { label: '进阶', value: 'intermediate' },
  { label: '挑战', value: 'advanced' },
];

function libraryShortName(lib: string): string {
  const map: Record<string, string> = {
    'H5P.ImageHotspotQuestion': '图片热点',
    'H5P.DragText': '拖放文本',
    'H5P.Chart': '图表',
    'H5P.MultiChoice': '多选',
    'H5P.SingleChoiceSet': '单选组',
    'H5P.BranchingScenario': '分支场景',
    'H5P.CoursePresentation': '演示',
    'H5P.MemoryGame': '记忆游戏',
    'H5P.Flashcards': '闪卡',
  };
  return map[lib] || lib.replace('H5P.', '');
}

function libraryTagType(lib: string): 'success' | 'info' | 'warning' | 'error' | 'default' {
  const map: Record<string, 'success' | 'info' | 'warning' | 'error'> = {
    'H5P.ImageHotspotQuestion': 'success',
    'H5P.DragText': 'info',
    'H5P.Chart': 'warning',
    'H5P.MultiChoice': 'error',
    'H5P.SingleChoiceSet': 'info',
    'H5P.BranchingScenario': 'warning',
    'H5P.CoursePresentation': 'info',
    'H5P.MemoryGame': 'success',
    'H5P.Flashcards': 'warning',
  };
  return map[lib] ?? 'default';
}

function difficultyLabel(d: string): string {
  const map: Record<string, string> = { beginner: '入门', intermediate: '进阶', advanced: '挑战' };
  return map[d] || d;
}

function difficultyTagType(d: string): 'success' | 'warning' | 'error' | 'default' {
  const map: Record<string, 'success' | 'warning' | 'error'> = {
    beginner: 'success',
    intermediate: 'warning',
    advanced: 'error',
  };
  return map[d] ?? 'default';
}

async function loadSubjects() {
  try {
    const data = await api<{ subjects?: Array<{ code: string; name_zh?: string | null; name_en?: string | null }> } | Array<{ code: string; name_zh?: string | null; name_en?: string | null }>>('/subjects');
    const list = Array.isArray(data) ? data : (data.subjects ?? []);
    subjectOptions.value = list.map((s) => ({
      label: `${s.code}${s.name_en || s.name_zh ? ' · ' + (s.name_en || s.name_zh) : ''}`,
      value: s.code,
    }));
  } catch {
    // ignore
  }
}

/* ===== 新增 H5P（管理员） ===== */
const newForm = ref({
  subject_id: '',
  library: '',
  difficulty: 'intermediate',
  title_zh: '',
  title_en: '',
  description_zh: '',
  content_json: '',
});
const creating = ref(false);
const formError = ref('');
const formMsg = ref('');
const canCreate = computed(() =>
  !!newForm.value.subject_id &&
  !!newForm.value.library &&
  newForm.value.title_zh.trim().length > 0 &&
  newForm.value.title_en.trim().length > 0 &&
  newForm.value.content_json.trim().length >= 10,
);

async function createContent() {
  if (!canCreate.value || creating.value) return;
  creating.value = true;
  formError.value = '';
  formMsg.value = '';
  try {
    await api('/admin/h5p/content', {
      method: 'POST',
      json: {
        subject_id: newForm.value.subject_id,
        library: newForm.value.library,
        difficulty: newForm.value.difficulty,
        title_zh: newForm.value.title_zh.trim(),
        title_en: newForm.value.title_en.trim(),
        description_zh: newForm.value.description_zh.trim() || undefined,
        content_json: newForm.value.content_json.trim(),
        tags_json: [],
        vocab_ids_json: [],
      },
    });
    formMsg.value = '已创建（待审核）。审核通过后学生可见。';
    newForm.value = { subject_id: '', library: '', difficulty: 'intermediate', title_zh: '', title_en: '', description_zh: '', content_json: '' };
    await loadContent();
  } catch (e) {
    formError.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    creating.value = false;
  }
}

async function loadContent() {
  loading.value = true;
  try {
    const params = new URLSearchParams();
    if (filter.value.subject_code) {
      params.set('subject_code', filter.value.subject_code);
    }
    if (filter.value.library) params.set('library', filter.value.library);
    if (filter.value.difficulty) params.set('difficulty', filter.value.difficulty);

    const data = await api<{ items: H5pItem[] }>(`/h5p/content?${params.toString()}`);
    items.value = data.items || [];
  } catch {
    items.value = [];
  } finally {
    loading.value = false;
  }
}

async function selectContent(item: H5pItem) {
  selectedContent.value = item;
  try {
    stats.value = await api<any>(`/h5p/content/${item.id}/stats`);
  } catch {
    stats.value = null;
  }
}

function handleCompleted(_payload: { score?: number; maxScore?: number }) {
  loadStats();
}

function handleScore(_payload: { score: number; maxScore: number | null }) {
  // 可选：显示分数更新
}

async function loadStats() {
  if (!selectedContent.value) return;
  try {
    stats.value = await api<any>(`/h5p/content/${selectedContent.value.id}/stats`);
  } catch {
    stats.value = null;
  }
}

function goHome() {
  router.push('/');
}

watch(filter, loadContent, { deep: true });

onMounted(async () => {
  await Promise.all([loadSubjects(), loadContent()]);
});
</script>

<style scoped>
.h5p-page {
  max-width: 1200px;
  margin: 0 auto;
  padding: 16px;
}

.filter-card {
  margin-bottom: 16px;
}

.interact-tabs {
  margin: 4px 0 12px;
}

.new-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}

.new-form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #666;
}

.new-form label.block {
  grid-column: 1 / -1;
}

.input {
  padding: 6px 10px;
  border: 1px solid #d9d9d9;
  border-radius: 6px;
  font-size: 13px;
  font-family: inherit;
}

.textarea.mono {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
}

.form-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}

.form-error {
  color: #b91c1c;
  font-size: 13px;
}

.form-msg {
  color: #166534;
  font-size: 13px;
}

.content-list {
  min-height: 200px;
}

.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 16px;
}

.content-card {
  cursor: pointer;
  transition: transform 0.2s;
}

.content-card:hover {
  transform: translateY(-2px);
}

.card-header {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
}

.card-title {
  margin: 4px 0;
  font-size: 16px;
  color: #111;
}

.card-title-en {
  margin: 0 0 8px;
  font-size: 13px;
  color: #666;
}

.card-desc {
  color: #444;
  font-size: 14px;
  margin-bottom: 8px;
}

.card-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.content-detail {
  min-height: 400px;
}

.detail-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}

.detail-header h2 {
  margin: 0;
}

.muted {
  color: #888;
  margin: 4px 0 0;
  font-size: 14px;
}

.detail-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 16px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid #eee;
}

.stat-item {
  text-align: center;
}

.stat-label {
  font-size: 12px;
  color: #888;
}

.stat-value {
  font-size: 24px;
  font-weight: bold;
  color: #2263d4;
}
</style>
