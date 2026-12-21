<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { api } from '../api';

interface SubjectDto {
  id: string;
  code: string;
  name_en: string;
  name_zh: string | null;
}

interface WordItem {
  id: string;
  term_en: string;
  term_zh: string | null;
  definition_en: string | null;
  definition_zh: string | null;
  subject_code: string | null;
}

type Method = 'match' | 'card';

const subjects = ref<SubjectDto[]>([]);
const subjectCode = ref('');
const method = ref<Method>('card');
const words = ref<WordItem[]>([]);
const loading = ref(false);
const error = ref('');

const MIN_WORDS = 4;
const MEMORY_PAIRS = 6;
const CARD_ROUND = 10;

function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function zhOf(word: WordItem): string {
  return (word.term_zh || word.definition_zh || '').trim();
}

/** 英文发音：浏览器自带朗读，不可用时静默跳过 */
function speak(text: string): void {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
  } catch {
    // 忽略发音失败
  }
}

/* ================= 方式 1：翻牌配对 ================= */
interface MemCard {
  key: string;
  termId: string;
  kind: 'en' | 'zh';
  text: string;
  open: boolean;
  done: boolean;
}

const memCards = ref<MemCard[]>([]);
const memOpen = ref<number[]>([]);
const memMoves = ref(0);
const memPairsTotal = ref(0);
const memPairsDone = ref(0);
const memSeconds = ref(0);
const memWon = ref(false);
let memLock = false;
let memTimer: number | undefined;

function stopMemTimer(): void {
  if (memTimer !== undefined) {
    window.clearInterval(memTimer);
    memTimer = undefined;
  }
}

function startMemory(): void {
  stopMemTimer();
  memLock = false;
  if (words.value.length < MIN_WORDS) {
    error.value = `该科目可用词汇不足（至少需要 ${MIN_WORDS} 个带中文释义的词条）`;
    return;
  }
  error.value = '';
  const picked = shuffle(words.value).slice(0, Math.min(MEMORY_PAIRS, words.value.length));
  const cards: MemCard[] = [];
  for (const word of picked) {
    cards.push({ key: `${word.id}-en`, termId: word.id, kind: 'en', text: word.term_en, open: false, done: false });
    cards.push({ key: `${word.id}-zh`, termId: word.id, kind: 'zh', text: zhOf(word), open: false, done: false });
  }
  memCards.value = shuffle(cards);
  memOpen.value = [];
  memMoves.value = 0;
  memPairsTotal.value = picked.length;
  memPairsDone.value = 0;
  memSeconds.value = 0;
  memWon.value = false;
  memTimer = window.setInterval(() => {
    memSeconds.value += 1;
  }, 1000);
}

function flipCard(index: number): void {
  if (memLock || memWon.value) return;
  const card = memCards.value[index];
  if (!card || card.done || card.open) return;
  if (card.kind === 'en') speak(card.text);
  const next = memCards.value.map((item, i) => (i === index ? { ...item, open: true } : item));
  memCards.value = next;
  const opened = [...memOpen.value, index];
  memOpen.value = opened;
  if (opened.length < 2) return;
  memMoves.value += 1;
  const [firstIndex, secondIndex] = opened as [number, number];
  const first = next[firstIndex]!;
  const second = next[secondIndex]!;
  if (first.termId === second.termId) {
    memCards.value = next.map((item, i) =>
      i === firstIndex || i === secondIndex ? { ...item, open: true, done: true } : item,
    );
    memOpen.value = [];
    memPairsDone.value += 1;
    if (memPairsDone.value >= memPairsTotal.value) {
      memWon.value = true;
      stopMemTimer();
    }
    return;
  }
  memLock = true;
  window.setTimeout(() => {
    memCards.value = memCards.value.map((item, i) =>
      i === firstIndex || i === secondIndex ? { ...item, open: false } : item,
    );
    memOpen.value = [];
    memLock = false;
  }, 750);
}

const memTimeLabel = computed(() => {
  const m = Math.floor(memSeconds.value / 60);
  const s = memSeconds.value % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

/* ================= 方式 2：卡片速记（翻卡） ================= */
const cardDeck = ref<WordItem[]>([]);
const cardIndex = ref(0);
const cardFlipped = ref(false);
const cardKnown = ref<WordItem[]>([]);
const cardUnknown = ref<WordItem[]>([]);
const cardDone = ref(false);

const currentCard = computed<WordItem | null>(() => cardDeck.value[cardIndex.value] ?? null);
const cardProgress = computed(() =>
  cardDeck.value.length === 0 ? 0 : Math.round((cardIndex.value / cardDeck.value.length) * 100),
);

function startCards(source?: WordItem[]): void {
  const pool = source && source.length > 0 ? source : words.value;
  if (pool.length === 0 && words.value.length < MIN_WORDS) {
    error.value = `该科目可用词汇不足（至少需要 ${MIN_WORDS} 个带中文释义的词条）`;
    return;
  }
  error.value = '';
  cardDeck.value = shuffle(pool).slice(0, source ? pool.length : Math.min(CARD_ROUND, pool.length));
  cardIndex.value = 0;
  cardFlipped.value = false;
  cardKnown.value = [];
  cardUnknown.value = [];
  cardDone.value = false;
}

function flipCard2(): void {
  if (!currentCard.value || cardDone.value) return;
  cardFlipped.value = !cardFlipped.value;
  if (cardFlipped.value) speak(currentCard.value.term_en);
}

function markCard(known: boolean): void {
  const card = currentCard.value;
  if (!card || cardDone.value) return;
  if (known) cardKnown.value = [...cardKnown.value, card];
  else cardUnknown.value = [...cardUnknown.value, card];
  if (cardIndex.value + 1 >= cardDeck.value.length) {
    cardDone.value = true;
    return;
  }
  cardIndex.value += 1;
  cardFlipped.value = false;
}

/* ================= 数据加载 ================= */
function resetGames(): void {
  stopMemTimer();
  memCards.value = [];
  memWon.value = false;
  memOpen.value = [];
  cardDeck.value = [];
  cardDone.value = false;
  cardFlipped.value = false;
  error.value = '';
}

async function loadTerms(): Promise<void> {
  resetGames();
  if (!subjectCode.value) {
    words.value = [];
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ vocab: WordItem[] }>(
      `/vocab?subject_code=${encodeURIComponent(subjectCode.value)}&limit=300`,
    );
    words.value = (data.vocab ?? []).filter((item) => item.term_en && zhOf(item));
  } catch (e) {
    words.value = [];
    error.value = e instanceof Error ? e.message : '词汇加载失败';
  } finally {
    loading.value = false;
  }
}

async function loadSubjects(): Promise<void> {
  try {
    const data = await api<{ subjects: SubjectDto[] }>('/subjects');
    subjects.value = data.subjects ?? [];
    if (!subjectCode.value && subjects.value.length > 0) subjectCode.value = subjects.value[0]!.code;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '科目加载失败';
  }
}

watch(subjectCode, () => {
  void loadTerms();
});

watch(method, () => {
  resetGames();
});

onMounted(() => {
  void loadSubjects().then(() => {
    if (words.value.length === 0 && subjectCode.value) void loadTerms();
  });
});

onUnmounted(() => {
  stopMemTimer();
});
</script>

<template>
  <section class="page word-memory">
    <h1>单词记忆</h1>
    <p class="muted small">
      选科目后开始记忆。卡片速记：先看英文回忆中文，点击卡片翻面看释义，再标记「记住了 / 没记住」。翻牌配对：把英文和中文配对消掉。
    </p>

    <div class="card">
      <div class="mem-bar">
        <label class="mem-field">
          科目
          <select v-model="subjectCode" class="input">
            <option v-if="subjects.length === 0" value="" disabled>暂无科目</option>
            <option v-for="subject in subjects" :key="subject.id" :value="subject.code">
              {{ subject.code }} · {{ subject.name_en }}
            </option>
          </select>
        </label>
        <div class="tabs mem-tabs">
          <button class="tab" :class="{ active: method === 'card' }" type="button" @click="method = 'card'">卡片速记</button>
          <button class="tab" :class="{ active: method === 'match' }" type="button" @click="method = 'match'">翻牌配对</button>
        </div>
        <button
          v-if="method === 'card'"
          class="btn primary"
          type="button"
          :disabled="loading || words.length < MIN_WORDS"
          @click="startCards()"
        >开始记忆</button>
        <button
          v-else
          class="btn primary"
          type="button"
          :disabled="loading || words.length < MIN_WORDS"
          @click="startMemory"
        >开始游戏</button>
      </div>
      <p v-if="loading" class="small muted">正在加载词汇…</p>
      <p v-else-if="subjectCode" class="small muted">本科目可用词条：{{ words.length }} 个（带中文释义）</p>
      <p v-if="error" class="badge bad">{{ error }}</p>
    </div>

    <!-- ================= 卡片速记 ================= -->
    <div v-if="method === 'card'" class="card">
      <template v-if="cardDeck.length > 0 && !cardDone && currentCard">
        <div class="mem-hud">
          <span>进度 <strong>{{ cardIndex + 1 }} / {{ cardDeck.length }}</strong></span>
          <span>记住了 <strong>{{ cardKnown.length }}</strong></span>
          <span>没记住 <strong>{{ cardUnknown.length }}</strong></span>
        </div>
        <div class="mem-progress"><div class="mem-progress-fill" :style="{ width: `${cardProgress}%` }" /></div>
        <div class="flip-wrap">
          <button class="flip-card" :class="{ flipped: cardFlipped }" type="button" @click="flipCard2">
            <span class="flip-face flip-front">
              <strong>{{ currentCard.term_en }}</strong>
              <em class="small">点击翻面看中文</em>
            </span>
            <span class="flip-face flip-back">
              <strong>{{ zhOf(currentCard) }}</strong>
              <em v-if="currentCard.definition_en" class="small">{{ currentCard.definition_en }}</em>
              <em v-else-if="currentCard.definition_zh" class="small">{{ currentCard.definition_zh }}</em>
            </span>
          </button>
        </div>
        <div class="mem-actions">
          <button class="btn ghost" type="button" @click="flipCard2">{{ cardFlipped ? '看英文' : '翻面看中文' }}</button>
          <button class="btn primary" type="button" @click="markCard(true)">记住了</button>
          <button class="btn ghost danger" type="button" @click="markCard(false)">没记住</button>
        </div>
        <p class="small muted">点卡片翻面会朗读英文；翻面后按「记住了」或「没记住」进入下一张。</p>
      </template>
      <template v-else-if="cardDone">
        <div class="mem-win">
          🎉 本轮完成：记住了 {{ cardKnown.length }} 个，没记住 {{ cardUnknown.length }} 个
        </div>
        <div v-if="cardUnknown.length > 0" class="card-review">
          <p class="small">需要再记的词：</p>
          <ul class="plain-list">
            <li v-for="item in cardUnknown" :key="item.id" class="small">
              <strong>{{ item.term_en }}</strong> — {{ zhOf(item) }}
            </li>
          </ul>
        </div>
        <div class="mem-actions">
          <button v-if="cardUnknown.length > 0" class="btn primary" type="button" @click="startCards(cardUnknown)">只练没记住的（{{ cardUnknown.length }}）</button>
          <button class="btn ghost" type="button" @click="startCards()">再来一轮</button>
        </div>
      </template>
      <p v-else class="muted small">选科目后点「开始记忆」：一张一张翻卡，记住就打勾。</p>
    </div>

    <!-- ================= 翻牌配对 ================= -->
    <div v-else class="card">
      <template v-if="memCards.length > 0">
        <div class="mem-hud">
          <span>步数 <strong>{{ memMoves }}</strong></span>
          <span>已配对 <strong>{{ memPairsDone }} / {{ memPairsTotal }}</strong></span>
          <span>用时 <strong>{{ memTimeLabel }}</strong></span>
        </div>
        <div v-if="memWon" class="mem-win">
          🎉 全部配对完成！步数 {{ memMoves }}，用时 {{ memTimeLabel }}
          <button class="btn ghost" type="button" @click="startMemory">再玩一局</button>
        </div>
        <div class="match-grid" :style="{ gridTemplateColumns: `repeat(${Math.min(4, memCards.length)}, minmax(0, 1fr))` }">
          <button
            v-for="(card, index) in memCards"
            :key="card.key"
            class="match-card"
            :class="{ open: card.open, done: card.done, en: card.kind === 'en' }"
            type="button"
            :disabled="memWon"
            @click="flipCard(index)"
          >
            <span v-if="card.open">{{ card.text }}</span>
            <span v-else class="match-back">?</span>
          </button>
        </div>
        <p class="small muted">点两张牌，英文和中文释义配对成功就保留；点英文牌会朗读该词。</p>
      </template>
      <p v-else class="muted small">选科目后点「开始游戏」开始翻牌配对。</p>
    </div>
  </section>
</template>

<style scoped>
.mem-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}

.mem-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
  min-width: 220px;
}

.mem-tabs {
  margin: 0;
}

.mem-hud {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 0.9rem;
  margin-bottom: 10px;
}

.mem-progress {
  height: 6px;
  border-radius: 3px;
  background: #e5e7eb;
  overflow: hidden;
  margin-bottom: 14px;
}

.mem-progress-fill {
  height: 100%;
  background: #2f9e8f;
  transition: width 0.2s ease;
}

.flip-wrap {
  perspective: 1000px;
  max-width: 560px;
  margin: 0 auto 14px;
}

.flip-card {
  position: relative;
  width: 100%;
  min-height: 190px;
  border: none;
  background: none;
  padding: 0;
  cursor: pointer;
  transform-style: preserve-3d;
  transition: transform 0.45s ease;
}

.flip-card.flipped {
  transform: rotateY(180deg);
}

.flip-face {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 16px;
  border-radius: 14px;
  backface-visibility: hidden;
  border: 2px solid var(--brand, #1f5f66);
}

.flip-front {
  background: var(--brand, #1f5f66);
  color: #fff;
}

.flip-front strong {
  font-size: 2rem;
}

.flip-back {
  background: #fff;
  color: var(--text, #222);
  transform: rotateY(180deg);
}

.flip-back strong {
  font-size: 1.5rem;
  color: var(--brand, #1f5f66);
}

.flip-face em {
  font-style: normal;
  opacity: 0.85;
  text-align: center;
}

.mem-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 10px;
}

.mem-win {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 10px;
  margin-bottom: 10px;
  border-radius: 8px;
  background: #e6f4f1;
  font-weight: 600;
}

.card-review {
  margin-bottom: 10px;
}

.match-grid {
  display: grid;
  gap: 10px;
  margin: 8px 0;
}

.match-card {
  min-height: 84px;
  padding: 8px;
  border-radius: 10px;
  border: 2px solid var(--border);
  background: var(--brand, #1f5f66);
  color: #fff;
  font: inherit;
  font-size: 0.95rem;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.12s ease, background 0.12s ease;
  word-break: break-word;
}

.match-card:hover:not(:disabled) {
  transform: translateY(-2px);
}

.match-card.open {
  background: #fff;
  color: var(--text, #222);
  border-color: var(--brand, #1f5f66);
}

.match-card.en.open {
  color: var(--brand, #1f5f66);
}

.match-card.done {
  background: #e6f4f1;
  border-color: #2f9e8f;
  cursor: default;
}

.match-back {
  font-size: 1.4rem;
  opacity: 0.85;
}
</style>
