<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api } from '../api';
import PlayButton from './PlayButton.vue';
import SayTextButton from './SayTextButton.vue';

interface LookupMatch {
  word: string;
  vocab_id: string | null;
  term_zh: string | null;
  definition_zh: string | null;
  subject_code: string | null;
  audio_r2_key: string | null;
  audio_status: string;
  is_bookmarked: boolean;
  definition_en?: string | null;
}

/** 把选区文本拆成单词 + 相邻多词短语（最长 4 词），用于 lookup */
function extractCandidates(text: string): string[] {
  const cleaned = text.replace(/[^a-zA-Z'’\-\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const tokens = cleaned.split(/\s+/);
  const candidates = new Set<string>();
  // 单 token
  for (const t of tokens) if (t.length >= 2) candidates.add(t.toLowerCase());
  // 2-4 token 短语（最长匹配）
  for (let i = 0; i < tokens.length; i++) {
    for (let len = 2; len <= 4 && i + len <= tokens.length; len++) {
      const phrase = tokens.slice(i, i + len).join(' ');
      if (phrase.length >= 3) candidates.add(phrase.toLowerCase());
    }
  }
  return [...candidates];
}

/** 从 matches 选一个最佳候选：优先最长匹配 + 有 vocab_id 的 */
function pickBest(matches: LookupMatch[], selection: string): LookupMatch | null {
  if (matches.length === 0) return null;
  // 有 vocab_id 的里挑最长 word
  const matched = matches.filter((m) => m.vocab_id);
  if (matched.length > 0) {
    return matched.reduce((best, m) => (m.word.length > best.word.length ? m : best));
  }
  // 都没 vocab_id：返回原选区对应条目（vocab_id=null）
  return matches.find((m) => m.word === selection.trim().toLowerCase()) ?? null;
}

const popover = ref<{ x: number; y: number; show: boolean }>({ x: 0, y: 0, show: false });
const loading = ref(false);
const match = ref<LookupMatch | null>(null);
const bookmarkState = ref(false);
const proposalState = ref<'idle' | 'submitting' | 'done'>('idle');
const selText = ref('');

let debounceTimer: number | null = null;
const popoverEl = ref<HTMLElement | null>(null);

function hidePopover(): void {
  popover.value.show = false;
  match.value = null;
  proposalState.value = 'idle';
}

function updateFromSelection(): void {
  if (debounceTimer) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(async () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (!text || text.length < 2 || text.length > 120) return;

    // 选区必须在 .highlight-zone 内
    const range = sel.getRangeAt(0);
    const root = document.querySelector('.highlight-zone');
    if (!root || !root.contains(range.commonAncestorContainer)) return;

    // 定位 popover（选区矩形的底部中央）
    const rect = range.getBoundingClientRect();
    popover.value.x = Math.min(rect.right, window.innerWidth - 260);
    popover.value.y = rect.bottom + window.scrollY + 8;
    popover.value.show = true;
    loading.value = true;
    selText.value = text;
    proposalState.value = 'idle';

    try {
      const candidates = extractCandidates(text);
      if (candidates.length === 0) { hidePopover(); return; }
      const data = await api<{ matches: LookupMatch[] }>('/vocab/lookup', {
        method: 'POST',
        json: { words: candidates },
      });
      match.value = pickBest(data.matches ?? [], text);
      if (!match.value) hidePopover();
      else bookmarkState.value = match.value.is_bookmarked;
    } catch {
      hidePopover();
    } finally {
      loading.value = false;
    }
  }, 350);
}

async function doBookmark(): Promise<void> {
  if (!match.value || !match.value.vocab_id || bookmarkState.value) return;
  try {
    await api(`/vocab/${match.value.vocab_id}/bookmark`, { method: 'POST' });
    bookmarkState.value = true;
  } catch { /* 静默失败 */ }
}

async function doPropose(): Promise<void> {
  if (proposalState.value !== 'idle') return;
  const text = (match.value?.word ?? selText.value).trim();
  if (!text || text.length < 2) return;
  proposalState.value = 'submitting';
  try {
    await api('/vocab/proposals', {
      method: 'POST',
      json: { word: text, context: selText.value.slice(0, 200) },
    });
    proposalState.value = 'done';
  } catch {
    proposalState.value = 'idle';
  }
}

// 点击 popover 外部则关闭
function onDocMouseDown(e: MouseEvent): void {
  if (!popover.value.show) return;
  const target = e.target as Node;
  if (popoverEl.value && popoverEl.value.contains(target)) return;
  hidePopover();
}

onMounted(() => {
  document.addEventListener('selectionchange', updateFromSelection);
  document.addEventListener('mousedown', onDocMouseDown);
});
onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', updateFromSelection);
  document.removeEventListener('mousedown', onDocMouseDown);
  if (debounceTimer) window.clearTimeout(debounceTimer);
});

const audioUrl = computed(() => {
  if (!match.value) return null;
  if (match.value.audio_r2_key && match.value.audio_status === 'ready') {
    return `/api/v1/vocab/${match.value.vocab_id}/audio`;
  }
  return null;
});
</script>

<template>
  <!-- popover 挂载在 body 级别，用 fixed 定位 -->
  <Teleport to="body">
    <div
      v-if="popover.show"
      ref="popoverEl"
      class="word-popover"
      :style="{ left: `${popover.x}px`, top: `${popover.y}px` }"
      @mousedown.stop
    >
      <template v-if="loading">
        <p class="muted small">🔍 查词中…</p>
      </template>

      <!-- 匹配到 CamStudy 词汇表 -->
      <template v-else-if="match && match.vocab_id">
        <div class="popover-head">
          <strong>{{ match.word }}</strong>
          <PlayButton
            :text="match.word"
            :audio-url="audioUrl"
          />
          <SayTextButton v-if="match.definition_en" :text="match.definition_en" label="读释义" />
          <span v-if="match.subject_code" class="chip small">{{ match.subject_code }}</span>
        </div>
        <div v-if="match.term_zh" class="popover-zh">{{ match.term_zh }}</div>
        <div v-if="match.definition_zh" class="popover-def muted small">{{ match.definition_zh }}</div>
        <div class="popover-actions">
          <button
            v-if="!bookmarkState"
            class="btn ghost small-btn"
            type="button"
            @click="doBookmark"
          >📖 加入生词本</button>
          <span v-else class="badge good">✅ 已加入</span>
        </div>
      </template>

      <!-- 未匹配到 CamStudy 词汇表 -->
      <template v-else-if="match">
        <div class="popover-head">
          <strong>{{ match.word }}</strong>
        </div>
        <p v-if="proposalState === 'done'" class="muted small">✅ 已提交申请，管理员审核通过后会自动加入词汇表。</p>
        <template v-else>
          <p class="muted small">📝 不在 CamStudy 词汇表中。</p>
          <div class="popover-actions">
            <button
              v-if="proposalState === 'idle'"
              class="btn ghost small-btn"
              type="button"
              @click="doPropose"
            >📝 申请加入词汇表</button>
            <span v-else class="badge">提交中…</span>
          </div>
        </template>
      </template>

      <button class="popover-close" type="button" @click="hidePopover">✕</button>
    </div>
  </Teleport>
</template>