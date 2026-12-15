<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { ensureVocab, vocabTerms, type VocabTerm } from '../lib/vocabStore';
import { langMode, showEn, showZh } from '../lib/i18n';
import { api } from '../api';
import PlayButton from './PlayButton.vue';
import SayTextButton from './SayTextButton.vue';

// Vue 会把缺省的 boolean 类型 prop 转成 false，必须显式给默认值，否则 hot 永远为 false
const props = withDefaults(
  defineProps<{
    /** 只传英文原文：中文段落不做划词（AGENT_NOTES 5.4） */
    text: string;
    /** 是否允许划词高亮；管理端等场景可关掉 */
    hot?: boolean;
  }>(),
  { hot: true },
);

interface Segment {
  text: string;
  term?: VocabTerm;
}

const ready = ref(false);
const active = ref<{ term: VocabTerm; x: number; y: number } | null>(null);
const bookmarkMsg = ref('');

onMounted(async () => {
  await ensureVocab();
  ready.value = true;
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const termIndex = computed(() => {
  const map = new Map<string, VocabTerm>();
  for (const term of vocabTerms.value) {
    if (term.status !== 'approved') continue;
    map.set(term.term_en.toLowerCase(), term);
  }
  return map;
});

/** 只匹配词汇表内已审核术语，普通单词不高亮，避免长文本 DOM 膨胀 */
const segments = computed<Segment[]>(() => {
  const text = props.text ?? '';
  if (!text) return [];
  if (!props.hot || !ready.value || termIndex.value.size === 0) return [{ text }];

  const terms = [...termIndex.value.values()].sort((a, b) => b.term_en.length - a.term_en.length);
  const pattern = terms.map((term) => escapeRegExp(term.term_en).replace(/\\?\s+/g, '\\s+')).join('|');
  let matcher: RegExp;
  try {
    matcher = new RegExp(`\\b(${pattern})\\b`, 'gi');
  } catch {
    return [{ text }];
  }

  const result: Segment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(matcher)) {
    const index = match.index ?? 0;
    if (index > lastIndex) result.push({ text: text.slice(lastIndex, index) });
    const term = termIndex.value.get(match[0].toLowerCase());
    result.push({ text: match[0], term });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < text.length) result.push({ text: text.slice(lastIndex) });
  return result;
});

function openCard(event: MouseEvent, term: VocabTerm): void {
  event.stopPropagation();
  bookmarkMsg.value = '';
  const x = Math.min(event.clientX, window.innerWidth - 320);
  const y = Math.min(event.clientY + 12, window.innerHeight - 220);
  active.value = { term, x: Math.max(12, x), y: Math.max(12, y) };
}

function closeCard(): void {
  active.value = null;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') closeCard();
}

/** 中文行是否渲染：中文/双语模式都显示；英文模式仅当没有英文释义时回退显示中文，
 *  否则划词条目（只有 term_zh，无 definition_en）在英文模式下词卡会一片空白。 */
function showZhLine(term: VocabTerm): boolean {
  if (!term.term_zh && !term.definition_zh) return false;
  if (showZh()) return true;
  return !term.definition_en;
}

async function bookmark(): Promise<void> {
  if (!active.value) return;
  try {
    await api(`/vocab/${active.value.term.id}/bookmark`, { method: 'POST' });
    bookmarkMsg.value = '已加入生词本';
  } catch (error) {
    bookmarkMsg.value = error instanceof Error ? error.message : '加入失败';
  }
}
</script>

<template>
  <span class="term-text">
    <template v-for="(segment, index) in segments" :key="index">
      <button v-if="segment.term" type="button" class="term" @click="openCard($event, segment.term)">
        {{ segment.text }}
      </button>
      <template v-else>{{ segment.text }}</template>
    </template>
  </span>

  <Teleport to="body">
    <div v-if="active" class="term-mask" @click="closeCard">
      <div class="term-card" :style="{ left: `${active.x}px`, top: `${active.y}px` }" @click.stop>
        <div class="term-card-head">
          <strong>{{ active.term.term_en }}</strong>
          <span v-if="active.term.ipa" class="ipa">{{ active.term.ipa }}</span>
          <button class="term-close" type="button" aria-label="关闭" @click="closeCard">×</button>
        </div>
        <div v-if="active.term.pos" class="muted small">{{ active.term.pos }}</div>
        <p v-if="showEn(langMode) && active.term.definition_en" class="term-def">{{ active.term.definition_en }}</p>
        <p v-if="showZhLine(active.term)" class="term-def zh">
          {{ active.term.term_zh }}<span v-if="active.term.definition_zh"> · {{ active.term.definition_zh }}</span>
        </p>
        <div class="btn-row">
          <SayTextButton v-if="active.term.definition_en" :text="active.term.definition_en" label="读释义" />
          <SayTextButton :text="active.term.term_en" label="读单词" />
          <PlayButton :text="active.term.term_en" :audio-url="active.term.audio_url" />
          <button class="btn ghost" type="button" @click="bookmark">加入生词本</button>
          <span v-if="bookmarkMsg" class="muted small">{{ bookmarkMsg }}</span>
        </div>
      </div>
    </div>
  </Teleport>
</template>