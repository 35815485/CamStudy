<template>
  <div class="games-page">
    <n-page-header title="🎮 互动游戏" subtitle="用短小的互动游戏练习知识点" />

    <div class="tabs interact-tabs">
      <button
        class="tab"
        :class="{ active: activeTab === 'list' }"
        type="button"
        @click="activeTab = 'list'; selected = null"
      >现有内容</button>
      <button
        v-if="isAdmin"
        class="tab"
        :class="{ active: activeTab === 'new' }"
        type="button"
        @click="activeTab = 'new'; selected = null"
      >新增</button>
    </div>

    <!-- 管理端：自己填内容，调用已配置的 LLM 生成单文件 HTML 游戏 -->
    <n-card v-if="isAdmin && !selected && activeTab === 'new'" class="form-card" title="生成新游戏（管理员）">
      <p class="muted small">
        填写游戏需求。系统调用管理后台「LLM 配置」里已启用的 strong 模型（用途含 score）生成单文件 HTML，
        生成后直接保存并出现在列表里。生成通常需要 10–60 秒。
        <RouterLink class="inline-link" to="/admin?tab=llm">去管理后台 LLM 配置 →</RouterLink>
      </p>
      <p v-if="llmLoaded && llmUsable.length === 0" class="llm-warn">
        还没有可用的 strong 模型。请先到「LLM 配置」添加并启用一个 strong 且用途含 score 的 provider。
      </p>
      <p v-else-if="llmUsable.length > 0" class="llm-ok">
        当前将使用：{{ llmUsable.map((p) => `${p.name}（${p.model_name}）`).join('、') }}
      </p>
      <div class="mode-tabs">
        <button class="tab" :class="{ active: form.mode === 'llm' }" type="button" @click="form.mode = 'llm'">LLM 生成</button>
        <button class="tab" :class="{ active: form.mode === 'html' }" type="button" @click="form.mode = 'html'">导入已有 HTML（如 Game-Anything 产物）</button>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>游戏标题</span>
          <input v-model="form.title" class="input" maxlength="120" placeholder="例如：二次函数开口方向闯关" />
        </label>
        <label class="field">
          <span>科目</span>
          <select v-model="form.subject_code" class="input">
            <option value="">通用</option>
            <option v-for="item in subjects" :key="item.code" :value="item.code">
              {{ item.code }}{{ item.name_en ? ' · ' + item.name_en : item.name_zh ? ' · ' + item.name_zh : '' }}
            </option>
          </select>
        </label>
      </div>
      <template v-if="form.mode === 'llm'">
        <label class="field block">
          <span>游戏需求（玩法、要练的知识点、目标与计分方式）</span>
          <textarea
            v-model="form.prompt"
            class="input textarea"
            rows="5"
            maxlength="4000"
            placeholder="例如：做一个小游戏，屏幕上给出二次函数 y=ax²+bx+c 的解析式，让学生点击选择开口向上还是向下，再选择顶点在第几象限。答对加分，答错显示解析，共 8 题。"
          />
        </label>
      </template>
      <template v-else>
        <label class="field block">
          <span>选择单文件 HTML（或直接粘贴到下面）</span>
          <input class="input" type="file" accept=".html,.htm,text/html" @change="readHtmlFile" />
        </label>
        <label class="field block">
          <span>HTML 内容</span>
          <textarea
            v-model="form.html"
            class="input textarea"
            rows="6"
            placeholder="粘贴完整的 <!DOCTYPE html> ... </html>"
          />
        </label>
      </template>
      <div class="btn-row">
        <button
          class="btn primary"
          type="button"
          :disabled="generating || !canSubmit"
          @click="form.mode === 'llm' ? generate() : importHtml()"
        >
          {{ generating ? '处理中，请稍候…' : form.mode === 'llm' ? '生成游戏' : '保存到互动游戏' }}
        </button>
        <span v-if="genError" class="error-text">{{ genError }}</span>
      </div>
    </n-card>

    <!-- 列表 -->
    <div v-if="!selected && activeTab === 'list'" class="list-wrap">
      <n-card class="filter-card" size="small">
        <n-select
          v-model:value="filterSubject"
          :options="subjectFilterOptions"
          placeholder="全部科目"
          clearable
        />
      </n-card>

      <n-spin :show="loading">
        <n-empty v-if="!loading && games.length === 0" description="还没有互动游戏。管理员可以点右上角「生成新游戏」。" />
        <div v-else class="game-grid">
          <n-card v-for="game in games" :key="game.id" class="game-card" hoverable @click="selected = game">
            <div class="game-card-top">
              <n-tag size="small" :type="game.status === 'approved' ? 'success' : 'warning'">
                {{ statusLabel(game.status) }}
              </n-tag>
              <n-tag v-if="game.subject_code" size="small" :bordered="false">{{ game.subject_code }}</n-tag>
            </div>
            <h3 class="game-title">{{ game.title }}</h3>
            <p class="game-prompt">{{ game.prompt }}</p>
            <div class="game-meta">
              <span>{{ formatTime(game.created_at) }}</span>
              <span v-if="isAdmin" class="admin-actions">
                <button class="btn ghost small-btn" type="button" @click.stop="toggleStatus(game)">
                  {{ game.status === 'approved' ? '下架' : '上架' }}
                </button>
                <button class="btn ghost danger small-btn" type="button" @click.stop="removeGame(game)">删除</button>
              </span>
            </div>
          </n-card>
        </div>
      </n-spin>
    </div>

    <!-- 游戏播放 -->
    <div v-if="selected" class="player-wrap">
      <div class="player-bar">
        <button class="btn ghost" type="button" @click="selected = null">← 返回列表</button>
        <strong>{{ selected.title }}</strong>
        <span class="spacer" />
        <button class="btn ghost" type="button" @click="fullscreen = !fullscreen">
          {{ fullscreen ? '退出全屏' : '全屏' }}
        </button>
      </div>
      <p v-if="isAdmin && selected.status !== 'approved'" class="muted small">
        该游戏当前状态为「{{ statusLabel(selected.status) }}」，学生看不到。可在列表里点「上架」。
      </p>
      <div class="player-frame" :class="{ 'player-frame-fs': fullscreen }">
        <iframe
          :key="selected.id + selected.updated_at"
          :src="`/api/v1/games/${selected.id}/raw`"
          sandbox="allow-scripts"
          referrerpolicy="no-referrer"
          :title="selected.title"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { NPageHeader, NCard, NSelect, NSpin, NEmpty, NTag, NButton } from 'naive-ui';
import { api } from '../api';
import { currentUser } from '../lib/session';

interface GameItem {
  id: string;
  subject_code: string | null;
  title: string;
  prompt: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  updated_at: string;
}

const isAdmin = computed(() => currentUser.value?.role === 'admin');

const loading = ref(false);
const games = ref<GameItem[]>([]);
const selected = ref<GameItem | null>(null);
const filterSubject = ref<string | null>(null);
const fullscreen = ref(false);
const subjects = ref<Array<{ code: string; name_en?: string | null; name_zh: string | null }>>([]);
const llmProviders = ref<Array<{ id: string; name: string; model_name: string; enabled: boolean; capability: string; allowed_use?: string[] }>>([]);
const llmLoaded = ref(false);
const llmUsable = computed(() =>
  llmProviders.value.filter(
    (p) => p.enabled && p.capability === 'strong' && (!p.allowed_use || p.allowed_use.includes('score')),
  ),
);

const activeTab = ref<'list' | 'new'>('list');
const generating = ref(false);
const genError = ref('');
const form = ref({ mode: 'llm' as 'llm' | 'html', title: '', subject_code: '', prompt: '', html: '' });
const canSubmit = computed(() => {
  if (form.value.title.trim().length === 0) return false;
  if (form.value.mode === 'llm') return form.value.prompt.trim().length >= 5;
  return form.value.html.trim().length >= 50;
});

const subjectFilterOptions = computed(() => [
  { label: '全部科目', value: '' },
  ...subjects.value.map((s) => ({
    label: `${s.code}${s.name_en || s.name_zh ? ' · ' + (s.name_en || s.name_zh) : ''}`,
    value: s.code,
  })),
]);

function statusLabel(status: string): string {
  if (status === 'approved') return '已上架';
  if (status === 'pending') return '待校对';
  return '已下架';
}

function formatTime(value: string): string {
  if (!value) return '';
  const d = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

async function loadSubjects(): Promise<void> {
  try {
    const data = await api<{ subjects?: Array<{ code: string; name_en?: string | null; name_zh: string | null }> } | Array<{ code: string; name_en?: string | null; name_zh: string | null }>>('/subjects');
    subjects.value = Array.isArray(data) ? data : (data.subjects ?? []);
  } catch {
    subjects.value = [];
  }
}

async function loadLlmProviders(): Promise<void> {
  if (!isAdmin.value) return;
  try {
    const data = await api<{ providers: typeof llmProviders.value }>('/admin/llm/providers');
    llmProviders.value = data.providers ?? [];
  } catch {
    llmProviders.value = [];
  } finally {
    llmLoaded.value = true;
  }
}

async function loadGames(): Promise<void> {
  loading.value = true;
  try {
    const params = new URLSearchParams();
    if (filterSubject.value) params.set('subject_code', filterSubject.value);
    const data = await api<{ games: GameItem[] }>(`/games?${params.toString()}`);
    games.value = data.games ?? [];
  } catch (e) {
    genError.value = e instanceof Error ? e.message : '加载失败';
    games.value = [];
  } finally {
    loading.value = false;
  }
}

function readHtmlFile(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    form.value.html = typeof reader.result === 'string' ? reader.result : '';
  };
  reader.readAsText(file);
  input.value = '';
}

async function generate(): Promise<void> {
  if (!canSubmit.value || generating.value) return;
  generating.value = true;
  genError.value = '';
  try {
    const data = await api<{ game: GameItem }>('/admin/games/generate', {
      method: 'POST',
      json: {
        title: form.value.title.trim(),
        subject_code: form.value.subject_code || undefined,
        prompt: form.value.prompt.trim(),
      },
    });
    form.value = { mode: 'llm', title: '', subject_code: '', prompt: '', html: '' };
    activeTab.value = 'list';
    await loadGames();
    if (data.game) selected.value = data.game;
  } catch (e) {
    genError.value = e instanceof Error ? e.message : '生成失败';
  } finally {
    generating.value = false;
  }
}

async function importHtml(): Promise<void> {
  if (!canSubmit.value || generating.value) return;
  generating.value = true;
  genError.value = '';
  try {
    const data = await api<{ game: GameItem }>('/admin/games', {
      method: 'POST',
      json: {
        title: form.value.title.trim(),
        subject_code: form.value.subject_code || undefined,
        prompt: form.value.prompt.trim() || '手动导入的 HTML 游戏',
        html: form.value.html,
      },
    });
    form.value = { mode: 'html', title: '', subject_code: '', prompt: '', html: '' };
    activeTab.value = 'list';
    await loadGames();
    if (data.game) selected.value = data.game;
  } catch (e) {
    genError.value = e instanceof Error ? e.message : '导入失败';
  } finally {
    generating.value = false;
  }
}

async function toggleStatus(game: GameItem): Promise<void> {
  const next = game.status === 'approved' ? 'rejected' : 'approved';
  try {
    await api(`/admin/games/${game.id}`, { method: 'PATCH', json: { status: next } });
    await loadGames();
  } catch (e) {
    genError.value = e instanceof Error ? e.message : '操作失败';
  }
}

async function removeGame(game: GameItem): Promise<void> {
  if (!window.confirm(`删除游戏「${game.title}」？删除后不能恢复。`)) return;
  try {
    await api(`/admin/games/${game.id}`, { method: 'DELETE' });
    if (selected.value?.id === game.id) selected.value = null;
    await loadGames();
  } catch (e) {
    genError.value = e instanceof Error ? e.message : '删除失败';
  }
}

watch(filterSubject, loadGames);

onMounted(async () => {
  await Promise.all([loadSubjects(), loadGames(), loadLlmProviders()]);
});
</script>

<style scoped>
.games-page {
  max-width: 1200px;
  margin: 0 auto;
  padding: 16px;
}
.games-page :deep(.n-page-header__title) {
  white-space: nowrap;
}
.games-page :deep(.n-page-header__main) {
  flex-wrap: wrap;
  row-gap: 4px;
}
.form-card {
  margin: 12px 0 16px;
}
.interact-tabs {
  margin: 4px 0 12px;
}
.mode-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}
.mode-tabs .tab {
  border: 1px solid #d9d9d9;
  background: #fafafa;
  border-radius: 6px;
  padding: 6px 12px;
  cursor: pointer;
  font-size: 13px;
}
.mode-tabs .tab.active {
  background: #2263d4;
  border-color: #2263d4;
  color: #fff;
}
.form-grid {
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 12px;
}
@media (max-width: 720px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: #333;
}
.field.block {
  margin-top: 12px;
}
.input {
  border: 1px solid #d9d9d9;
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 14px;
  background: #fff;
}
.textarea {
  resize: vertical;
  font-family: inherit;
}
.btn-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}
.error-text {
  color: #d03050;
  font-size: 13px;
}
.muted {
  color: #888;
}
.inline-link {
  color: #2263d4;
  text-decoration: none;
  font-weight: 600;
}
.inline-link:hover {
  text-decoration: underline;
}
.llm-warn {
  margin: 6px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fff4e5;
  color: #8a4b00;
  font-size: 13px;
}
.llm-ok {
  margin: 6px 0 0;
  font-size: 13px;
  color: #146c3a;
}
.small {
  font-size: 13px;
}
.filter-card {
  margin-bottom: 16px;
}
.game-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 16px;
}
.game-card {
  cursor: pointer;
}
.game-card-top {
  display: flex;
  gap: 6px;
  align-items: center;
  margin-bottom: 8px;
}
.game-title {
  margin: 4px 0 8px;
  font-size: 16px;
}
.game-prompt {
  color: #555;
  font-size: 13px;
  line-height: 1.5;
  max-height: 66px;
  overflow: hidden;
  margin: 0 0 10px;
  white-space: pre-wrap;
}
.game-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  color: #999;
  font-size: 12px;
}
.admin-actions {
  display: inline-flex;
  gap: 6px;
}
.player-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}
.spacer {
  flex: 1;
}
.player-frame {
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  overflow: hidden;
  height: 70vh;
  min-height: 480px;
  background: #111;
}
.player-frame-fs {
  position: fixed;
  inset: 0;
  z-index: 1000;
  height: 100vh;
  border-radius: 0;
}
.player-frame iframe {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}
</style>
