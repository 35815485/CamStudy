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

interface TranslateResult {
  text: string;
  is_word: boolean;
  from_vocab?: boolean;
  vocab_id?: string | null;
  term_zh?: string | null;
  definition_en?: string | null;
  definition_zh?: string | null;
  translation_zh: string | null;
  error?: string;
}

/** 把选区文本拆成单词 + 相邻多词短语（最长 4 词），用于 lookup */
function extractCandidates(text: string): string[] {
  const cleaned = text.replace(/[^a-zA-Z'’\-\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const tokens = cleaned.split(/\s+/);
  const candidates = new Set<string>();
  for (const t of tokens) if (t.length >= 2) candidates.add(t.toLowerCase());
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
  const matched = matches.filter((m) => m.vocab_id);
  if (matched.length > 0) {
    return matched.reduce((best, m) => (m.word.length > best.word.length ? m : best));
  }
  return matches.find((m) => m.word === selection.trim().toLowerCase()) ?? null;
}

const popover = ref<{ x: number; y: number; show: boolean }>({ x: 0, y: 0, show: false });
const loading = ref(false);
const match = ref<LookupMatch | null>(null);
const translation = ref<TranslateResult | null>(null);
const bookmarkState = ref(false);
const saveState = ref<'idle' | 'saving' | 'saved'>('idle');
const saveMsg = ref('');
const selText = ref('');
const translateLoading = ref(false);

let debounceTimer: number | null = null;
let requestSeq = 0;
const popoverEl = ref<HTMLElement | null>(null);

const isWordSelection = computed(() => {
  const text = selText.value.trim();
  return text.length > 0 && text.length <= 60 && text.split(/\s+/).length <= 5;
});

function hidePopover(): void {
  popover.value.show = false;
  match.value = null;
  translation.value = null;
  saveState.value = 'idle';
  saveMsg.value = '';
  translateLoading.value = false;
}

function updateFromSelection(): void {
  if (debounceTimer) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(async () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const text = sel.toString().trim().replace(/\s+/g, ' ');
    if (!text || text.length < 2 || text.length > 300) return;
    if (!/[A-Za-z]{2,}/.test(text)) return;

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    popover.value.x = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - 300));
    popover.value.y = Math.max(12, rect.bottom + window.scrollY + 8);
    popover.value.show = true;

    const seq = ++requestSeq;
    loading.value = true;
    match.value = null;
    translation.value = null;
    bookmarkState.value = false;
    saveState.value = 'idle';
    saveMsg.value = '';
    selText.value = text;
    translateLoading.value = false;

    try {
      const candidates = extractCandidates(text);
      let best: LookupMatch | null = null;
      if (candidates.length > 0) {
        try {
          const data = await api<{ matches: LookupMatch[] }>('/vocab/lookup', {
            method: 'POST',
            json: { words: candidates.slice(0, 30) },
          });
          if (seq !== requestSeq) return;
          best = pickBest(data.matches ?? [], text);
        } catch {
          best = null;
        }
      }
      if (seq !== requestSeq) return;
      if (best && best.vocab_id) {
        match.value = best;
        bookmarkState.value = best.is_bookmarked;
        loading.value = false;
        return;
      }
      // 未收录：调翻译/释义接口
      loading.value = false;
      translateLoading.value = true;
      try {
        const res = await api<TranslateResult>('/vocab/translate', {
          method: 'POST',
          json: { text },
        });
        if (seq !== requestSeq) return;
        translation.value = res;
      } catch (error) {
        if (seq !== requestSeq) return;
        translation.value = {
          text,
          is_word: isWordSelection.value,
          translation_zh: null,
          error: error instanceof Error ? error.message : '翻译失败',
        };
      } finally {
        if (seq === requestSeq) translateLoading.value = false;
      }
    } catch {
      if (seq === requestSeq) hidePopover();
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

/** 未收录词：自动生成释义并存入词汇表，同时加入自己的生词本 */
async function doSave(): Promise<void> {
  if (saveState.value !== 'idle') return;
  const word = selText.value.trim();
  if (word.length < 2 || word.length > 60) return;
  saveState.value = 'saving';
  saveMsg.value = '';
  try {
    const res = await api<{ target_vocab_id?: string | null }>('/vocab/proposals', {
      method: 'POST',
      json: { word, context: word },
    });
    if (res.target_vocab_id) {
      await api(`/vocab/${res.target_vocab_id}/bookmark`, { method: 'POST' });
    }
    saveState.value = 'saved';
    bookmarkState.value = true;
  } catch (error) {
    saveState.value = 'idle';
    saveMsg.value = error instanceof Error ? error.message : '保存失败';
  }
}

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
          <PlayButton :text="match.word" :audio-url="audioUrl" />
          <SayTextButton v-if="match.definition_en" :text="match.definition_en" label="读释义" />
          <span v-if="match.subject_code" class="chip small">{{ match.subject_code }}</span>
        </div>
        <div v-if="match.term_zh" class="popover-zh">{{ match.term_zh }}</div>
        <div v-if="match.definition_en" class="popover-def small">{{ match.definition_en }}</div>
        <div v-if="match.definition_zh" class="popover-def muted small">{{ match.definition_zh }}</div>
        <div class="popover-actions">
          <button
            v-if="!bookmarkState"
            class="btn ghost small-btn"
            type="button"
            @click="doBookmark"
          >📖 加入生词本</button>
          <span v-else class="badge good">✅ 已加入生词本</span>
        </div>
      </template>

      <!-- 未收录：单词/短语显示释义，句子显示翻译；都能朗读 -->
      <template v-else>
        <div class="popover-head">
          <strong class="popover-sel">{{ selText }}</strong>
          <SayTextButton :text="selText" :label="isWordSelection ? '读单词' : '朗读整句'" />
        </div>
        <p v-if="translateLoading" class="muted small">翻译中…</p>
        <template v-else-if="translation">
          <div v-if="translation.translation_zh" class="popover-zh">{{ translation.translation_zh }}</div>
          <div v-if="translation.definition_en" class="popover-def small">{{ translation.definition_en }}</div>
          <div v-if="translation.definition_zh" class="popover-def muted small">{{ translation.definition_zh }}</div>
          <p v-if="!translation.translation_zh && !translation.definition_en" class="muted small">
            {{ translation.error ? `暂时无法翻译：${translation.error}` : '没有查到翻译' }}
          </p>
        </template>
        <div v-if="isWordSelection" class="popover-actions">
          <button
            v-if="saveState !== 'saved'"
            class="btn primary small-btn"
            type="button"
            :disabled="saveState === 'saving'"
            @click="doSave"
          >{{ saveState === 'saving' ? '保存中…' : '📖 保存到词汇表' }}</button>
          <span v-else class="badge good">✅ 已存入词汇表</span>
        </div>
        <p v-if="saveMsg" class="muted small">{{ saveMsg }}</p>
      </template>

      <button class="popover-close" type="button" @click="hidePopover">✕</button>
    </div>
  </Teleport>
</template>
