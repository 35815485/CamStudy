<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { api } from '../api';
import { speak } from '../lib/speech';
import PlayButton from '../components/PlayButton.vue';
import ZumaGame from '../components/ZumaGame.vue';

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
  ipa?: string | null;
  subject_code: string | null;
  category?: string | null;
  audio_url?: string | null;
}

type Method = 'card' | 'match' | 'zuma';

const subjects = ref<SubjectDto[]>([]);
const categories = ref<string[]>([]);
/** 当前范围：'code:科目代码' 或 'cat:分类名' */
const scope = ref('');
const scopeLabel = computed(() => {
  if (scope.value.startsWith('code:')) {
    const code = scope.value.slice(5);
    const hit = subjects.value.find((item) => item.code === code);
    return hit ? `${hit.code} · ${hit.name_en}` : code;
  }
  if (scope.value.startsWith('cat:')) return `分类 · ${scope.value.slice(4)}`;
  return '';
});
const method = ref<Method>('card');
const words = ref<WordItem[]>([]);
const loading = ref(false);
const error = ref('');

/** 单词序号范围（像单词考核一样，从第几个到第几个） */
const rangeStart = ref(1);
const rangeEnd = ref(10);
const rangeValid = computed(() =>
  rangeStart.value >= 1
  && rangeEnd.value >= rangeStart.value
  && rangeEnd.value <= words.value.length
  && words.value.length > 0,
);
const rangeCount = computed(() =>
  rangeValid.value ? rangeEnd.value - rangeStart.value + 1 : 0,
);
/** 当前范围实际参与游戏的词条 */
const activeWords = computed(() =>
  rangeValid.value ? words.value.slice(rangeStart.value - 1, rangeEnd.value) : words.value,
);
function resetRange(): void {
  rangeStart.value = 1;
  rangeEnd.value = Math.min(10, Math.max(1, words.value.length));
}

// 卡片速记控制
const cardRunning = ref(false);
// 消消乐控制
const matchRunning = ref(false);
const matchPaused = ref(false);

const MIN_WORDS = 4;
const MEMORY_PAIRS = 8;
const CARD_ROUND = 10;
const SPELL_OK_NEED = 3;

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

function pronounce(word: WordItem): void {
  void speak(word.term_en, word.audio_url ?? null, 0.95);
}

/* ================= 方式 1：卡片速记（翻卡 + 发音 + 拼写检查） ================= */
const cardDeck = ref<WordItem[]>([]);
const cardIndex = ref(0);
const cardFlipped = ref(false);
const cardKnown = ref<WordItem[]>([]);
const cardUnknown = ref<WordItem[]>([]);
const cardDone = ref(false);

const spellOpen = ref(false);
const spellInput = ref('');
const spellWrong = ref(false);
const spellOkCount = ref(0);
const spellInputEl = ref<HTMLInputElement | null>(null);

const currentCard = computed<WordItem | null>(() => cardDeck.value[cardIndex.value] ?? null);
const cardProgress = computed(() =>
  cardDeck.value.length === 0 ? 0 : Math.round((cardIndex.value / cardDeck.value.length) * 100),
);

function startCards(source?: WordItem[]): void {
  const pool = source && source.length > 0 ? source : activeWords.value;
  if (pool.length === 0 && activeWords.value.length < MIN_WORDS) {
    error.value = `该科目可用词汇不足（至少需要 ${MIN_WORDS} 个带中文释义的词条）`;
    return;
  }
  error.value = '';
  cardRunning.value = true;
  cardDeck.value = shuffle(pool).slice(0, source ? pool.length : Math.min(CARD_ROUND, pool.length));
  cardIndex.value = 0;
  cardFlipped.value = false;
  cardKnown.value = [];
  cardUnknown.value = [];
  cardDone.value = false;
  spellOpen.value = false;
  spellInput.value = '';
  spellWrong.value = false;
  spellOkCount.value = 0;
}

function pauseCards(): void {
  if (!cardRunning.value || cardDone.value) return;
  if (spellOpen.value) {
    spellOpen.value = false;
    spellInput.value = '';
    spellWrong.value = false;
    spellOkCount.value = 0;
  }
}

function endCards(): void {
  cardRunning.value = false;
  cardDeck.value = [];
  cardIndex.value = 0;
  cardFlipped.value = false;
  cardKnown.value = [];
  cardUnknown.value = [];
  cardDone.value = false;
  spellOpen.value = false;
  spellInput.value = '';
  spellWrong.value = false;
  spellOkCount.value = 0;
}

function flipCard2(): void {
  if (!currentCard.value || cardDone.value || spellOpen.value) return;
  cardFlipped.value = !cardFlipped.value;
}

function advanceCard(known: boolean): void {
  const card = currentCard.value;
  if (!card || cardDone.value || !cardRunning.value) return;
  if (known) cardKnown.value = [...cardKnown.value, card];
  else cardUnknown.value = [...cardUnknown.value, card];
  spellOpen.value = false;
  spellInput.value = '';
  spellWrong.value = false;
  spellOkCount.value = 0;
  if (cardIndex.value + 1 >= cardDeck.value.length) {
    cardDone.value = true;
    cardFlipped.value = false;
    return;
  }
  cardIndex.value += 1;
  cardFlipped.value = false;
}

async function openSpellCheck(): Promise<void> {
  if (!currentCard.value || cardDone.value || spellOpen.value || !cardRunning.value) return;
  cardFlipped.value = true;
  spellOpen.value = true;
  spellInput.value = '';
  spellWrong.value = false;
  spellOkCount.value = 0;
  await nextTick();
  spellInputEl.value?.focus();
}

function normSpell(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function submitSpell(): void {
  const card = currentCard.value;
  if (!card || !spellOpen.value || spellWrong.value || !cardRunning.value) return;
  if (spellInput.value.trim().length === 0) return;
  const ok = normSpell(spellInput.value) === normSpell(card.term_en);
  if (ok) {
    spellOkCount.value += 1;
    if (spellOkCount.value >= SPELL_OK_NEED) {
      advanceCard(true);
    } else {
      spellInput.value = '';
      spellWrong.value = false;
    }
    return;
  }
  spellWrong.value = true;
  spellOkCount.value = 0;
}

/* ================= 方式 2：消消乐配对（英文 + 中文配对消掉） ================= */
interface MemTile {
  key: string;
  termId: string;
  kind: 'en' | 'zh';
  text: string;
  word: WordItem;
  selected: boolean;
  wrong: boolean;
  gone: boolean;
  layer: number;
  slot: number;
}

const MATCH_SLOTS = 16; // 4 列 x 4 行，固定棋盘

const memTiles = ref<MemTile[]>([]);
const memFirst = ref<string | null>(null);
const memTries = ref(0);
const memPairsTotal = ref(0);
const memPairsDone = ref(0);
const memSeconds = ref(0);
const memWon = ref(false);
let memLock = false;
let memTimer: number | undefined;
let memAutoTimer: ReturnType<typeof setTimeout> | undefined;
const MATCH_NEW_MS = 7000;
const MATCH_MAX_LAYERS = 8;

function stopMemTimer(): void {
  if (memTimer !== undefined) {
    window.clearInterval(memTimer);
    memTimer = undefined;
  }
}

function clearMatchAutoTimer(): void {
  if (memAutoTimer) {
    clearTimeout(memAutoTimer);
    memAutoTimer = undefined;
  }
}

function freeMatchSlots(): number[] {
  const used = new Set(memTiles.value.filter((t) => !t.gone).map((t) => t.slot));
  const free: number[] = [];
  for (let i = 0; i < MATCH_SLOTS; i += 1) if (!used.has(i)) free.push(i);
  return shuffle(free);
}

function seedMatchBatch(layerIndex: number): void {
  // 清掉上一轮已经消掉的牌，只保留还在场上的牌（位置不变）
  memTiles.value = memTiles.value.filter((t) => !t.gone);
  const free = freeMatchSlots();
  const pairCount = Math.min(MEMORY_PAIRS, Math.floor(free.length / 2), activeWords.value.length);
  if (pairCount <= 0) return;
  const picked = shuffle(activeWords.value).slice(0, pairCount);
  const tiles: MemTile[] = [];
  let cursor = 0;
  for (const word of picked) {
    const enSlot = free[cursor++]!;
    const zhSlot = free[cursor++]!;
    tiles.push({
      key: `${word.id}-en-${Date.now()}-${layerIndex}`,
      termId: word.id, kind: 'en', text: word.term_en,
      word, selected: false, wrong: false, gone: false, layer: layerIndex, slot: enSlot,
    });
    tiles.push({
      key: `${word.id}-zh-${Date.now()}-${layerIndex}`,
      termId: word.id, kind: 'zh', text: zhOf(word),
      word, selected: false, wrong: false, gone: false, layer: layerIndex, slot: zhSlot,
    });
  }
  memTiles.value = [...memTiles.value, ...tiles];
  memPairsTotal.value += picked.length;
}

function refillMatch(): void {
  if (memWon.value) return;
  if (memLayer.value >= MATCH_MAX_LAYERS) {
    // 层数上限：不再新增，只保留已消除进度提示；不结束游戏
    return;
  }
  seedMatchBatch(memLayer.value + 1);
  memAutoTimer = setTimeout(() => {
    refillMatch();
  }, MATCH_NEW_MS);
}

function startMemory(): void {
  clearMatchAutoTimer();
  stopMemTimer();
  matchRunning.value = false;
  matchPaused.value = false;
  memLock = false;
  memTiles.value = [];
  memFirst.value = null;
  memTries.value = 0;
  memPairsTotal.value = 0;
  memPairsDone.value = 0;
  memSeconds.value = 0;
  memWon.value = false;
  if (activeWords.value.length < MIN_WORDS) {
    error.value = `当前范围可用词汇不足（至少需要 ${MIN_WORDS} 个带中文释义的词条）`;
    return;
  }
  error.value = '';
  matchRunning.value = true;
  matchPaused.value = false;
  memSeconds.value = 0;
  memTimer = window.setInterval(() => {
    memSeconds.value += 1;
  }, 1000);
  seedMatchBatch(1);
  memAutoTimer = setTimeout(() => {
    refillMatch();
  }, MATCH_NEW_MS);
}

function pauseMatch(): void {
  if (!matchRunning.value || memWon.value) return;
  matchPaused.value = true;
  clearMatchAutoTimer();
}

function resumeMatch(): void {
  if (!matchRunning.value || !matchPaused.value || memWon.value) return;
  matchPaused.value = false;
  memAutoTimer = setTimeout(() => {
    refillMatch();
  }, MATCH_NEW_MS);
}

function endMatch(): void {
  matchRunning.value = false;
  matchPaused.value = false;
  clearMatchAutoTimer();
  stopMemTimer();
  memTiles.value = [];
  memFirst.value = null;
  memWon.value = false;
}

function tileAtSlot(slot: number): MemTile | null {
  return memTiles.value.find((t) => t.slot === slot && !t.gone) ?? null;
}

function clickTile(slot: number): void {
  if (!matchRunning.value || memLock || memWon.value || matchPaused.value) return;
  const tile = tileAtSlot(slot);
  if (!tile) return;
  // 再次点击已选中的牌：取消选择
  if (tile.selected) {
    memTiles.value = memTiles.value.map((item) =>
      item.key === tile.key ? { ...item, selected: false } : item,
    );
    if (memFirst.value === tile.key) memFirst.value = null;
    return;
  }
  if (tile.kind === 'en') pronounce(tile.word);
  if (memFirst.value === null) {
    memTiles.value = memTiles.value.map((item) =>
      item.key === tile.key ? { ...item, selected: true } : item,
    );
    memFirst.value = tile.key;
    return;
  }
  const first = memTiles.value.find((t) => t.key === memFirst.value && !t.gone) ?? null;
  if (!first) {
    memFirst.value = null;
    return;
  }
  memTries.value += 1;
  if (first.termId === tile.termId && first.kind !== tile.kind) {
    // 配成一对：两张牌消掉，格子空出来
    const keys = new Set([first.key, tile.key]);
    memTiles.value = memTiles.value.map((item) =>
      keys.has(item.key) ? { ...item, selected: false, gone: true } : item,
    );
    memFirst.value = null;
    memPairsDone.value += 1;
    if (memPairsDone.value >= memPairsTotal.value) {
      memWon.value = true;
      clearMatchAutoTimer();
      stopMemTimer();
    }
    return;
  }
  // 配对失败：抖动提示后取消选择
  memLock = true;
  const wrongKeys = new Set([first.key, tile.key]);
  memTiles.value = memTiles.value.map((item) =>
    wrongKeys.has(item.key) ? { ...item, selected: false, wrong: true } : item,
  );
  window.setTimeout(() => {
    memTiles.value = memTiles.value.map((item) =>
      item.wrong ? { ...item, wrong: false } : item,
    );
    memFirst.value = null;
    memLock = false;
  }, 550);
}

/**
 * 固定棋盘格：每格最多一张牌；空出来的格子保持空位
 * 新牌只会补进空格，已经在场上的牌位置不变
 */
const memSlots = computed<(MemTile | null)[]>(() => {
  const slots: (MemTile | null)[] = Array(MATCH_SLOTS).fill(null);
  for (const t of memTiles.value) {
    if (t.slot >= 0 && t.slot < MATCH_SLOTS) slots[t.slot] = t;
  }
  return slots;
});

const memTimeLabel = computed(() => {
  const m = Math.floor(memSeconds.value / 60);
  const s = memSeconds.value % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

const memLayer = computed(() => {
  // 层数 = 已刷新批次数（每次新组合向上升一层）
  return memTiles.value.reduce((max, t) => Math.max(max, t.layer), 0) || 1;
});

function memTileClass(tile: MemTile): Record<string, boolean> {
  return {
    en: tile.kind === 'en',
    zh: tile.kind === 'zh',
    selected: tile.selected,
    wrong: tile.wrong,
    gone: tile.gone,
    'layer-up': tile.layer > 1,
  };
}

/** 每张牌一个糖果色相：英文暖色、中文冷色，同类牌也略有差异 */
function memTileStyle(tile: MemTile): Record<string, string> {
  let h = 0;
  for (let i = 0; i < tile.key.length; i += 1) h = (h * 31 + tile.key.charCodeAt(i)) % 1000;
  const hue = tile.kind === 'en' ? 24 + (h % 34) : 188 + (h % 62);
  return { '--tile-h': String(hue) };
}

/* ================= 数据加载 ================= */
function resetGames(): void {
  stopMemTimer();
  clearMatchAutoTimer();
  matchRunning.value = false;
  matchPaused.value = false;
  memTiles.value = [];
  memFirst.value = null;
  memWon.value = false;
  cardRunning.value = false;
  cardDeck.value = [];
  cardDone.value = false;
  cardFlipped.value = false;
  spellOpen.value = false;
  spellInput.value = '';
  spellWrong.value = false;
  spellOkCount.value = 0;
  error.value = '';
}

async function loadTerms(): Promise<void> {
  resetGames();
  if (!scope.value) {
    words.value = [];
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const [kind, ...rest] = scope.value.split(':');
    const value = rest.join(':');
    const param = kind === 'cat'
      ? `category=${encodeURIComponent(value)}`
      : `subject_code=${encodeURIComponent(value)}`;
    const data = await api<{ vocab: WordItem[] }>(`/vocab?${param}&limit=300`);
    words.value = (data.vocab ?? []).filter((item) => item.term_en && zhOf(item));
    resetRange();
  } catch (e) {
    words.value = [];
    resetRange();
    error.value = e instanceof Error ? e.message : '词汇加载失败';
  } finally {
    loading.value = false;
  }
}

async function loadSubjects(): Promise<void> {
  try {
    const data = await api<{ subjects: SubjectDto[] }>('/subjects');
    subjects.value = data.subjects ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '科目加载失败';
  }
  try {
    const data = await api<{ categories: string[] }>('/vocab/categories');
    categories.value = data.categories ?? [];
  } catch {
    categories.value = [];
  }
  if (!scope.value) {
    if (subjects.value.length > 0) scope.value = `code:${subjects.value[0]!.code}`;
    else if (categories.value.length > 0) scope.value = `cat:${categories.value[0]!}`;
  }
}

watch(scope, () => {
  void loadTerms();
});

watch(method, () => {
  resetGames();
});

onMounted(() => {
  void loadSubjects().then(() => {
    if (words.value.length === 0 && scope.value) void loadTerms();
  });
});

onUnmounted(() => {
  stopMemTimer();
  clearMatchAutoTimer();
});
</script>

<template>
  <section class="page word-memory">
    <h1>单词记忆</h1>
    <p class="muted small">
      趣味游戏记单词。卡片速记：点击翻面，点「记住了」必须连续拼对 {{ SPELL_OK_NEED }} 次才算记住。消消乐配对：点一张英文和对应中文，配对成功就消掉，每隔一段时间自动生成新组合、层层向上升。祖玛消除：炮口是英文单词，球上是中文或英文，打中对应球才消除，打错则球数增加。
    </p>

    <div class="card">
      <div class="mem-bar">
        <label class="mem-field">
          科目 / 词汇表分类
          <select v-model="scope" class="input">
            <option v-if="subjects.length === 0 && categories.length === 0" value="" disabled>暂无科目</option>
            <optgroup v-if="subjects.length > 0" label="科目">
              <option v-for="subject in subjects" :key="subject.id" :value="`code:${subject.code}`">
                {{ subject.code }} · {{ subject.name_en }}
              </option>
            </optgroup>
            <optgroup v-if="categories.length > 0" label="词汇表分类">
              <option v-for="cat in categories" :key="cat" :value="`cat:${cat}`">{{ cat }}</option>
            </optgroup>
          </select>
        </label>
      </div>
      <div class="mem-range">
        <label class="mem-field mem-range-field">
          从第几个词
          <input v-model.number="rangeStart" class="input" type="number" min="1" :max="Math.max(1, words.length)" @change="resetGames" />
        </label>
        <label class="mem-field mem-range-field">
          到第几个词
          <input v-model.number="rangeEnd" class="input" type="number" min="1" :max="Math.max(1, words.length)" @change="resetGames" />
        </label>
        <span v-if="words.length > 0" class="small muted mem-range-hint">
          共 {{ words.length }} 词，当前范围 {{ rangeCount }} 词（按词汇列表顺序）
        </span>
      </div>
      <p v-if="words.length > 0 && !rangeValid" class="small mem-bad">
        范围无效：需满足 1 ≤ 从 ≤ 到 ≤ {{ words.length }}。
      </p>
      <p v-if="loading" class="small muted">正在加载词汇…</p>
      <p v-else-if="scope" class="small muted">当前范围可用词条：{{ activeWords.length }} 个（带中文释义）</p>
      <p v-if="error" class="badge bad">{{ error }}</p>
    </div>

    <div class="mem-workbench">
      <nav class="tabs mem-nav" aria-label="游戏方式">
        <button class="tab" :class="{ active: method === 'card' }" type="button" @click="method = 'card'">卡片速记</button>
        <button class="tab" :class="{ active: method === 'match' }" type="button" @click="method = 'match'">消消乐配对</button>
        <button class="tab" :class="{ active: method === 'zuma' }" type="button" @click="method = 'zuma'">祖玛消除</button>
      </nav>
      <div class="mem-game">

    <!-- ================= 卡片速记 ================= -->
    <div v-if="method === 'card'" class="card">
      <div v-if="cardDeck.length === 0 && !cardDone" class="mem-actions">
        <button
          class="btn primary"
          type="button"
          :disabled="loading || !rangeValid || activeWords.length < MIN_WORDS"
          @click="startCards()"
        >开始</button>
        <span v-if="(activeWords.length < MIN_WORDS || !rangeValid) && scope" class="small muted">
          当前范围可用词汇不足（至少需要 {{ MIN_WORDS }} 个带中文释义的词条）
        </span>
      </div>
      <div v-else-if="cardDone" class="mem-actions">
        <button v-if="cardUnknown.length > 0" class="btn primary" type="button" @click="startCards(cardUnknown)">只练没记住的（{{ cardUnknown.length }}）</button>
        <button class="btn ghost" type="button" @click="startCards()">再来一轮</button>
        <button class="btn ghost danger" type="button" @click="endCards">结束</button>
      </div>
      <div v-else class="mem-actions">
        <button v-if="!cardRunning" class="btn primary" type="button" @click="startCards()" :disabled="loading || !rangeValid || activeWords.length < MIN_WORDS">开始</button>
        <button v-else-if="cardRunning && !spellOpen && !cardDone" class="btn ghost" type="button" @click="pauseCards">暂停</button>
        <button class="btn ghost danger" type="button" @click="endCards">结束</button>
      </div>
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
              <em v-if="currentCard.ipa" class="small">{{ currentCard.ipa }}</em>
              <em class="small">点击卡片翻面</em>
            </span>
            <span class="flip-face flip-back">
              <strong>{{ zhOf(currentCard) }}</strong>
              <em v-if="currentCard.definition_en" class="small">{{ currentCard.definition_en }}</em>
              <em v-else-if="currentCard.definition_zh" class="small">{{ currentCard.definition_zh }}</em>
            </span>
          </button>
        </div>

        <div v-if="!spellOpen" class="mem-actions">
          <PlayButton :text="currentCard.term_en" :audio-url="currentCard.audio_url ?? null" />
          <button class="btn primary" type="button" @click="openSpellCheck">记住了（拼写验证）</button>
          <button
            v-if="cardRunning"
            class="btn ghost danger"
            type="button"
            @click="advanceCard(false)"
          >没记住</button>
        </div>

        <div v-else class="spell-panel">
          <p class="small"><strong>拼写检查</strong>：看中文拼出英文，连续拼对 {{ SPELL_OK_NEED }} 次才算「记住了」。</p>
          <p class="spell-cue">{{ zhOf(currentCard) }}</p>
          <div class="spell-row">
            <input
              ref="spellInputEl"
              v-model="spellInput"
              class="input spell-input"
              type="text"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              placeholder="请输入英文单词"
              :disabled="spellWrong"
              @keyup.enter="spellWrong ? advanceCard(false) : submitSpell()"
            />
            <button
              v-if="!spellWrong"
              class="btn primary"
              type="button"
              :disabled="spellInput.trim().length === 0"
              @click="submitSpell"
            >提交拼写</button>
          </div>
          <p v-if="spellWrong" class="spell-bad small">
            拼写不正确，正确答案：<strong>{{ currentCard.term_en }}</strong>（已累计 {{ spellOkCount }} 次正确，需再对 {{ SPELL_OK_NEED - spellOkCount }} 次）
          </p>
          <div class="mem-actions">
            <button
              v-if="spellOkCount > 0 && cardRunning"
              class="btn primary"
              type="button"
              @click="advanceCard(false)"
            >
              知道了，记为没记住并继续（已连续对 {{ spellOkCount }} 次）
            </button>
            <button v-else class="btn ghost" type="button" @click="spellOpen = false; spellInput = ''; spellWrong = false">取消</button>
          </div>
        </div>

        <p class="small muted">点击卡片只翻面；点「发音」按钮会朗读英文；点「记住了」后需连续拼对 {{ SPELL_OK_NEED }} 次才计入记住。</p>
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
      </template>
      <p v-else class="muted small">选科目后点「开始」：一张一张翻卡，记住就打勾并拼写验证。</p>
    </div>

    <!-- ================= 消消乐配对 ================= -->
    <div v-else-if="method === 'match'" class="card">
      <div v-if="memTiles.length === 0 && !memWon" class="mem-actions">
        <button
          class="btn primary"
          type="button"
          :disabled="loading || !rangeValid || activeWords.length < MIN_WORDS"
          @click="startMemory"
        >开始</button>
        <span v-if="(activeWords.length < MIN_WORDS || !rangeValid) && scope" class="small muted">
          当前范围可用词汇不足（至少需要 {{ MIN_WORDS }} 个带中文释义的词条）
        </span>
      </div>
      <div v-else-if="!matchRunning && !memWon && memTiles.length > 0" class="mem-actions">
        <span class="small muted">游戏已结束或无牌面，可点开始重来。</span>
      </div>
      <div v-else class="mem-actions">
        <button
          v-if="!matchRunning && !memWon"
          class="btn primary"
          type="button"
          :disabled="loading || !rangeValid || activeWords.length < MIN_WORDS"
          @click="startMemory"
        >开始</button>
        <button
          v-else-if="matchRunning && !memWon && !matchPaused"
          class="btn ghost"
          type="button"
          @click="pauseMatch"
        >暂停</button>
        <button
          v-else-if="matchRunning && !memWon && matchPaused"
          class="btn ghost"
          type="button"
          @click="resumeMatch"
        >继续</button>
        <button
          v-if="matchRunning || memWon"
          class="btn ghost danger"
          type="button"
          @click="endMatch"
        >结束</button>
      </div>
      <template v-if="memTiles.length > 0">
        <div class="match-board">
          <div class="match-hud">
            <div class="match-chip">
              <span class="chip-label">已消除</span>
              <strong>{{ memPairsDone }}<i>/{{ memPairsTotal }}</i></strong>
            </div>
            <div class="match-chip">
              <span class="chip-label">尝试</span>
              <strong>{{ memTries }}</strong>
            </div>
            <div class="match-chip">
              <span class="chip-label">用时</span>
              <strong>{{ memTimeLabel }}</strong>
            </div>
            <div class="match-chip chip-layer">
              <span class="chip-label">层</span>
              <strong>{{ memLayer }}</strong>
            </div>
          </div>
          <div v-if="memWon" class="mem-win">
            🎉 配对完成！尝试 {{ memTries }} 次，用时 {{ memTimeLabel }}
            <button class="btn ghost" type="button" @click="startMemory">再玩一局</button>
            <button class="btn ghost danger" type="button" @click="endMatch">结束</button>
          </div>
          <div class="match-grid" :class="{ selecting: memFirst !== null }">
            <template v-for="(tile, slotIndex) in memSlots" :key="slotIndex">
              <button
                v-if="tile"
                class="match-card"
                :class="memTileClass(tile)"
                :style="memTileStyle(tile)"
                type="button"
                :disabled="memWon || tile.gone"
                @click="clickTile(slotIndex)"
              >
                <span class="tile-badge">{{ tile.kind === 'en' ? 'EN' : '中' }}</span>
                <span v-if="tile.selected" class="tile-check" aria-hidden="true">✓</span>
                <span class="tile-text">{{ tile.text }}</span>
              </button>
              <div v-else class="match-empty" aria-hidden="true"></div>
            </template>
          </div>
        </div>
        <p class="small muted">点一张英文牌和它对应的中文牌，配成一对就消掉；点错会抖动。每隔一段时间自动生成新组合，旧组向上升层。点英文牌会朗读该词。</p>
      </template>
      <p v-else class="muted small">选好科目后点「开始」；每隔一段时间新组合、层层向上升。</p>
    </div>

    <!-- ================= 祖玛消除 ================= -->
    <div v-else class="card">
      <ZumaGame :subject-code="scopeLabel" :words="words" />
    </div>
      </div>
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

.mem-workbench {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  margin-top: 12px;
}

/* 游戏方式页签：竖排在游戏区左侧 */
.mem-nav {
  flex-direction: column;
  flex-wrap: nowrap;
  flex: 0 0 150px;
  width: 150px;
  margin: 0;
  position: sticky;
  top: 12px;
}

.mem-nav .tab {
  border-radius: 8px;
  text-align: left;
  padding: 0.5rem 0.9rem;
  white-space: normal;
}

.mem-game {
  flex: 1 1 auto;
  min-width: 0;
}

.mem-game > .card {
  margin-top: 0;
}

@media (max-width: 720px) {
  .mem-workbench {
    flex-direction: column;
  }
  .mem-nav {
    flex-direction: row;
    flex-wrap: wrap;
    flex-basis: auto;
    position: static;
    width: 100%;
  }
}

.mem-range {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  margin-top: 14px;
}

.mem-range-field {
  min-width: 180px;
}

.mem-range-hint {
  padding-bottom: 8px;
}

.mem-bad {
  color: #b91c1c;
  margin: 6px 0 0;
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
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin-top: 10px;
}

.spell-panel {
  max-width: 520px;
  margin: 0 auto;
  padding: 14px;
  border-radius: 12px;
  border: 1px dashed var(--brand, #1f5f66);
  background: #f6fbfa;
}

.spell-cue {
  margin: 8px 0;
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--brand, #1f5f66);
}

.spell-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.spell-input {
  flex: 1;
  min-width: 200px;
  font-size: 1.05rem;
}

.spell-bad {
  margin: 10px 0 0;
  color: #b91c1c;
  font-weight: 600;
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

.match-board {
  position: relative;
  margin: 12px 0 8px;
  padding: 16px;
  border-radius: 22px;
  background:
    radial-gradient(circle at 12% 12%, rgba(255, 255, 255, 0.28) 0, rgba(255, 255, 255, 0) 26%),
    radial-gradient(circle at 88% 20%, rgba(255, 214, 102, 0.35) 0, rgba(255, 214, 102, 0) 30%),
    radial-gradient(circle at 20% 92%, rgba(255, 94, 168, 0.35) 0, rgba(94, 168, 255, 0) 38%),
    radial-gradient(circle at 82% 86%, rgba(0, 255, 200, 0.28) 0, rgba(0, 255, 200, 0) 34%),
    linear-gradient(160deg, #3a2a86 0%, #1f4f9e 46%, #123c74 100%);
  box-shadow: inset 0 2px 0 rgba(255, 255, 255, 0.25), inset 0 -10px 26px rgba(0, 0, 0, 0.32),
    0 14px 30px rgba(18, 40, 80, 0.28);
}

.match-hud {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 14px;
}

.match-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.28);
  color: #fff;
  font-size: 0.82rem;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3);
  backdrop-filter: blur(4px);
}

.match-chip .chip-label {
  opacity: 0.78;
}

.match-chip strong {
  font-size: 1rem;
  letter-spacing: 0.02em;
}

.match-chip strong i {
  font-style: normal;
  opacity: 0.7;
  font-size: 0.82rem;
  margin-left: 1px;
}

.match-chip.chip-layer {
  background: linear-gradient(180deg, #ffd86b, #ff9f1a);
  border-color: #ffe9a8;
  color: #4a2100;
}

.match-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-template-rows: repeat(4, 68px);
  gap: 10px;
  padding: 10px;
  border-radius: 16px;
  background: rgba(9, 22, 56, 0.42);
  box-shadow: inset 0 4px 12px rgba(0, 0, 0, 0.35);
}

.match-empty {
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.28);
}

@media (max-width: 640px) {
  .match-grid {
    grid-template-rows: repeat(4, 58px);
    gap: 7px;
    padding: 7px;
  }
}

.match-card {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 12px 4px 4px;
  border-radius: 12px;
  border: none;
  font: inherit;
  font-size: 0.86rem;
  font-weight: 800;
  line-height: 1.15;
  cursor: pointer;
  word-break: break-word;
  overflow: hidden;
  transition: transform 0.12s ease, box-shadow 0.12s ease, filter 0.12s ease, opacity 0.25s ease;
  user-select: none;
  animation: tile-drop 0.4s cubic-bezier(0.22, 0.9, 0.3, 1.15);
}

@media (max-width: 640px) {
  .match-card {
    font-size: 0.7rem;
    padding: 10px 2px 2px;
  }
}

.match-card .tile-text {
  position: relative;
  z-index: 1;
  display: block;
  max-width: 100%;
}

.match-card .tile-badge {
  position: absolute;
  top: 4px;
  left: 6px;
  z-index: 1;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  opacity: 0.85;
}

.match-card.en {
  color: #4a2200;
  background: linear-gradient(180deg, hsl(var(--tile-h, 34) 100% 70%) 0%, hsl(var(--tile-h, 34) 95% 56%) 55%, hsl(var(--tile-h, 34) 90% 48%) 100%);
  box-shadow: 0 6px 0 hsl(var(--tile-h, 34) 75% 34%), 0 12px 16px rgba(0, 0, 0, 0.3),
    inset 0 2px 0 rgba(255, 255, 255, 0.6), inset 0 -6px 10px rgba(160, 70, 0, 0.18);
}

.match-card.en .tile-badge {
  background: rgba(255, 255, 255, 0.55);
  color: #7a3c00;
}

.match-card.en .tile-text {
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.45);
}

.match-card.zh {
  color: #ffffff;
  background: linear-gradient(180deg, hsl(var(--tile-h, 208) 88% 64%) 0%, hsl(var(--tile-h, 208) 80% 48%) 55%, hsl(var(--tile-h, 208) 78% 40%) 100%);
  box-shadow: 0 6px 0 hsl(var(--tile-h, 208) 70% 26%), 0 12px 16px rgba(0, 0, 0, 0.3),
    inset 0 2px 0 rgba(255, 255, 255, 0.45), inset 0 -6px 10px rgba(0, 30, 80, 0.22);
}

.match-card.zh .tile-badge {
  background: rgba(255, 255, 255, 0.28);
  color: #fff;
}

.match-card.zh .tile-text {
  text-shadow: 0 1px 2px rgba(0, 25, 70, 0.45);
}

.match-card:hover:not(:disabled):not(.gone) {
  transform: translateY(-3px);
  filter: brightness(1.06);
}

.match-card:active:not(:disabled):not(.gone) {
  transform: translateY(3px);
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.35), inset 0 2px 0 rgba(255, 255, 255, 0.35);
}

.match-card.selected {
  transform: translateY(-3px) scale(1.06);
  outline: 3px solid #ffe14d;
  outline-offset: 2px;
  box-shadow: 0 0 22px 6px rgba(255, 213, 74, 0.85), 0 8px 0 rgba(0, 0, 0, 0.3);
  z-index: 2;
}

.match-card .tile-check {
  position: absolute;
  top: 3px;
  right: 4px;
  z-index: 2;
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #ffe14d;
  color: #5a3a00;
  font-size: 0.72rem;
  font-weight: 900;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
}

/* 有牌被选中时，其他牌变暗，一眼看出已选 / 未选 */
.match-grid.selecting .match-card:not(.selected):not(.gone) {
  filter: brightness(0.62) saturate(0.7);
}

.match-grid.selecting .match-card:not(.selected):not(.gone):hover {
  filter: brightness(0.9) saturate(0.9);
}

.match-card.wrong {
  background: linear-gradient(180deg, #ff8a80, #d9534f);
  color: #fff;
  animation: tile-shake 0.35s ease;
}

.match-card.gone {
  opacity: 0;
  transform: scale(0.3) rotate(14deg);
  pointer-events: none;
}

.match-card.layer-up {
  outline: 2px solid rgba(255, 255, 255, 0.35);
  outline-offset: -2px;
}

@keyframes tile-drop {
  0% { transform: translateY(-150px) scale(0.9); opacity: 0.25; }
  100% { transform: translateY(0) scale(1); opacity: 1; }
}

@keyframes tile-shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-5px); }
  75% { transform: translateX(5px); }
}</style>
