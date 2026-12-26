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

/** 完整中文（词义 + 中文解释），悬停时显示 */
function fullZhOf(word: WordItem): string {
  const t = (word.term_zh ?? '').trim();
  const d = (word.definition_zh ?? '').trim();
  if (t && d && !t.includes(d)) return `${t}：${d}`;
  return t || d;
}

/** 卡片上的简短中文：只取第一个义项，长解释悬停再看 */
function shortZhOf(word: WordItem): string {
  const full = zhOf(word);
  const head = full.split(/[：:；;，,、\n]/)[0]?.trim() ?? '';
  return head || full;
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
  // 按词汇表顺序出词，不再打乱
  cardDeck.value = source ? [...pool] : pool.slice(0, Math.min(CARD_ROUND, pool.length));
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

interface MatchBurst {
  id: number;
  slot: number;
  kind: 'en' | 'zh';
  parts: Array<{ dx: string; dy: string; size: number; color: string; delay: string }>;
}

const BURST_COLORS = ['#ffe14d', '#ff7a59', '#ff4fa3', '#7cf7ff', '#9dff6b', '#ffffff', '#ffb347', '#c084fc'];
const memTiles = ref<MemTile[]>([]);
const matchBursts = ref<MatchBurst[]>([]);
const matchBoardEl = ref<HTMLElement | null>(null);
const matchHover = ref<{ en: string; zh: string; x: number; below: boolean } | null>(null);
/** 本局还没出场的原始单词（按范围顺序） */
let matchQueue: WordItem[] = [];
/** 本局配错过的词，稍后随机中途重新加入 */
let matchWrong: WordItem[] = [];
let matchLayerNo = 0;
let matchTileSeq = 0;
let matchWrongTimer: ReturnType<typeof setTimeout> | undefined;
let burstSeq = 0;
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
  if (matchWrongTimer) {
    clearTimeout(matchWrongTimer);
    matchWrongTimer = undefined;
  }
}

function freeMatchSlots(): number[] {
  const used = new Set(memTiles.value.filter((t) => !t.gone).map((t) => t.slot));
  const free: number[] = [];
  for (let i = 0; i < MATCH_SLOTS; i += 1) if (!used.has(i)) free.push(i);
  return shuffle(free);
}

function hasPendingMatchWords(): boolean {
  return matchQueue.length > 0 || matchWrong.length > 0;
}

function appendMatchTiles(picked: WordItem[], free: number[], layerIndex: number): void {
  const tiles: MemTile[] = [];
  let cursor = 0;
  for (const word of picked) {
    const enSlot = free[cursor++]!;
    const zhSlot = free[cursor++]!;
    matchTileSeq += 1;
    tiles.push({
      key: `${word.id}-en-${matchTileSeq}-${layerIndex}`,
      termId: word.id, kind: 'en', text: word.term_en,
      word, selected: false, wrong: false, gone: false, layer: layerIndex, slot: enSlot,
    });
    matchTileSeq += 1;
    tiles.push({
      key: `${word.id}-zh-${matchTileSeq}-${layerIndex}`,
      termId: word.id, kind: 'zh', text: shortZhOf(word),
      word, selected: false, wrong: false, gone: false, layer: layerIndex, slot: zhSlot,
    });
  }
  memTiles.value = [...memTiles.value, ...tiles];
  memPairsTotal.value += picked.length;
}

function seedMatchBatch(layerIndex: number): void {
  // 清掉上一轮已经消掉的牌，只保留还在场上的牌（位置不变）
  memTiles.value = memTiles.value.filter((t) => !t.gone);
  const free = freeMatchSlots();
  const pairCount = Math.min(MEMORY_PAIRS, Math.floor(free.length / 2));
  if (pairCount <= 0) return;
  // 按范围顺序取词，每个词只出一次；配错过的词随机中途加入
  const picked: WordItem[] = [];
  let injected = 0;
  while (picked.length < pairCount) {
    const canInject = matchWrong.length > 0
      && injected < 2
      && picked.length > 0
      && Math.random() < 0.35;
    if (canInject) {
      const idx = Math.floor(Math.random() * matchWrong.length);
      const w = matchWrong.splice(idx, 1)[0]!;
      if (!picked.some((p) => p.id === w.id)) {
        picked.push(w);
        injected += 1;
        continue;
      }
      matchWrong.push(w);
    }
    if (matchQueue.length > 0) {
      picked.push(matchQueue.shift()!);
      continue;
    }
    if (matchWrong.length > 0) {
      const idx = Math.floor(Math.random() * matchWrong.length);
      picked.push(matchWrong.splice(idx, 1)[0]!);
      continue;
    }
    break;
  }
  if (picked.length === 0) return;
  appendMatchTiles(picked, free, layerIndex);
}

/** 配错时：把错的词放进待加入队列，稍后随机中途插回来 */
function markMatchWrong(word: WordItem): void {
  if (!matchWrong.some((w) => w.id === word.id)) matchWrong.push(word);
}

function scheduleWrongInject(): void {
  if (matchWrongTimer || memWon.value) return;
  const delay = 1500 + Math.random() * 2000;
  matchWrongTimer = setTimeout(() => {
    matchWrongTimer = undefined;
    if (!matchRunning.value || matchPaused.value || memWon.value) return;
    if (matchWrong.length > 0) {
      const free = freeMatchSlots();
      if (free.length >= 2) {
        const idx = Math.floor(Math.random() * matchWrong.length);
        const w = matchWrong.splice(idx, 1)[0]!;
        matchLayerNo += 1;
        appendMatchTiles([w], free.slice(0, 2), matchLayerNo);
      }
    }
    if (matchWrong.length > 0) scheduleWrongInject();
  }, delay);
}

function refillMatch(): void {
  if (memWon.value || !matchRunning.value || matchPaused.value) return;
  if (!hasPendingMatchWords()) return;
  if (freeMatchSlots().length >= 2) {
    matchLayerNo += 1;
    seedMatchBatch(matchLayerNo);
  }
  if (hasPendingMatchWords()) {
    memAutoTimer = setTimeout(() => {
      refillMatch();
    }, MATCH_NEW_MS);
  }
}

/** 牌面空了：还有待出的词就继续出，全部出完并消除才算通关 */
function checkMatchWin(): void {
  if (memWon.value || !matchRunning.value) return;
  const live = memTiles.value.filter((t) => !t.gone).length;
  if (live > 0) return;
  if (hasPendingMatchWords()) {
    const free = freeMatchSlots();
    if (free.length >= 2) {
      matchLayerNo += 1;
      seedMatchBatch(matchLayerNo);
    }
    return;
  }
  if (memPairsTotal.value > 0 && memPairsDone.value >= memPairsTotal.value) {
    memWon.value = true;
    clearMatchAutoTimer();
    stopMemTimer();
  }
}


function startMemory(): void {
  clearMatchAutoTimer();
  stopMemTimer();
  matchRunning.value = false;
  matchPaused.value = false;
  memLock = false;
  memTiles.value = [];
  matchBursts.value = [];
  memFirst.value = null;
  matchHover.value = null;
  matchQueue = [...activeWords.value];
  matchWrong = [];
  matchLayerNo = 0;
  matchTileSeq = 0;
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
  matchLayerNo = 1;
  seedMatchBatch(matchLayerNo);
  if (hasPendingMatchWords()) {
    memAutoTimer = setTimeout(() => {
      refillMatch();
    }, MATCH_NEW_MS);
  }
}

function pauseMatch(): void {
  if (!matchRunning.value || memWon.value) return;
  matchPaused.value = true;
  clearMatchAutoTimer();
}

function resumeMatch(): void {
  if (!matchRunning.value || !matchPaused.value || memWon.value) return;
  matchPaused.value = false;
  if (hasPendingMatchWords()) {
    memAutoTimer = setTimeout(() => {
      refillMatch();
    }, MATCH_NEW_MS);
  }
  if (matchWrong.length > 0) scheduleWrongInject();
}

function endMatch(): void {
  matchRunning.value = false;
  matchPaused.value = false;
  clearMatchAutoTimer();
  stopMemTimer();
  matchQueue = [];
  matchWrong = [];
  memTiles.value = [];
  matchBursts.value = [];
  memFirst.value = null;
  matchHover.value = null;
  memWon.value = false;
}

/** 鼠标移到牌上：在棋盘上方悬浮显示完整英文 + 完整中文 */
function showMatchHover(e: Event, tile: MemTile): void {
  if (tile.gone) return;
  const board = matchBoardEl.value;
  const target = e.currentTarget as HTMLElement | null;
  if (!board || !target) return;
  const boardRect = board.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  const x = Math.min(Math.max(rect.left + rect.width / 2 - boardRect.left, 120), boardRect.width - 120);
  const below = rect.top - boardRect.top < 100;
  matchHover.value = {
    en: tile.word.term_en,
    zh: fullZhOf(tile.word),
    x,
    below,
  };
}

function tileAtSlot(slot: number): MemTile | null {
  return memTiles.value.find((t) => t.slot === slot && !t.gone) ?? null;
}

function tileHue(tile: MemTile): number {
  let h = 0;
  for (let i = 0; i < tile.key.length; i += 1) h = (h * 31 + tile.key.charCodeAt(i)) % 1000;
  return tile.kind === 'en' ? 24 + (h % 34) : 188 + (h % 62);
}

function createBurst(tile: MemTile): MatchBurst {
  burstSeq += 1;
  const parts = Array.from({ length: 10 }, (_, i) => {
    const angle = (Math.PI * 2 * i) / 10 + Math.random() * 0.5;
    const dist = 30 + Math.random() * 30;
    return {
      dx: `${Math.round(Math.cos(angle) * dist)}px`,
      dy: `${Math.round(Math.sin(angle) * dist)}px`,
      size: 5 + Math.floor(Math.random() * 7),
      color: BURST_COLORS[i % BURST_COLORS.length]!,
      delay: `${Math.round(Math.random() * 70)}ms`,
    };
  });
  return { id: burstSeq, slot: tile.slot, kind: tile.kind, parts };
}

function spawnBursts(tiles: MemTile[]): void {
  const bursts = tiles.map(createBurst);
  matchBursts.value = [...matchBursts.value, ...bursts];
  const ids = new Set(bursts.map((b) => b.id));
  window.setTimeout(() => {
    matchBursts.value = matchBursts.value.filter((b) => !ids.has(b.id));
  }, 850);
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
    // 配成一对：爆炸粒子 + 两张牌消掉，格子空出来
    spawnBursts([first, tile]);
    const keys = new Set([first.key, tile.key]);
    memTiles.value = memTiles.value.map((item) =>
      keys.has(item.key) ? { ...item, selected: false, gone: true } : item,
    );
    memFirst.value = null;
    memPairsDone.value += 1;
    checkMatchWin();
    return;
  }
  // 配对失败：抖动提示后取消选择；这两个词算打错，稍后随机中途重新加入
  markMatchWrong(first.word);
  markMatchWrong(tile.word);
  scheduleWrongInject();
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
  const maxTileLayer = memTiles.value.reduce((max, t) => Math.max(max, t.layer), 0);
  return Math.max(maxTileLayer, matchLayerNo) || 1;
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
  return { '--tile-h': String(tileHue(tile)) };
}

/* ================= 数据加载 ================= */
function resetGames(): void {
  stopMemTimer();
  clearMatchAutoTimer();
  matchQueue = [];
  matchWrong = [];
  matchRunning.value = false;
  matchPaused.value = false;
  memTiles.value = [];
  matchBursts.value = [];
  memFirst.value = null;
  matchHover.value = null;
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
    // 分页拉取该科目/分类下的全部词条（后端单次上限 2000，这里每页 1000 直到拉完）
    const PAGE = 1000;
    const all: WordItem[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const data = await api<{ vocab: WordItem[] }>(`/vocab?${param}&limit=${PAGE}&offset=${offset}`);
      const batch = data.vocab ?? [];
      all.push(...batch);
      if (batch.length < PAGE) break;
    }
    words.value = all.filter((item) => item.term_en && zhOf(item));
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
        <div ref="matchBoardEl" class="match-board">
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
                @mouseenter="showMatchHover($event, tile)"
                @mouseleave="matchHover = null"
              >
                <span v-if="tile.selected" class="tile-check" aria-hidden="true">✓</span>
                <span class="tile-text">{{ tile.text }}</span>
              </button>
              <div v-else class="match-empty" aria-hidden="true"></div>
            </template>
            <div v-if="matchBursts.length" class="match-fx" aria-hidden="true">
              <div
                v-for="burst in matchBursts"
                :key="burst.id"
                class="match-burst"
                :class="burst.kind"
                :style="{ gridRow: Math.floor(burst.slot / 4) + 1, gridColumn: (burst.slot % 4) + 1 }"
              >
                <span class="burst-ring"></span>
                <span class="burst-ring burst-ring-2"></span>
                <span class="burst-star">💥</span>
                <span
                  v-for="(part, i) in burst.parts"
                  :key="i"
                  class="burst-dot"
                  :style="{
                    '--dx': part.dx,
                    '--dy': part.dy,
                    width: `${part.size}px`,
                    height: `${part.size}px`,
                    background: part.color,
                    animationDelay: part.delay,
                  }"
                ></span>
              </div>
            </div>
          </div>
          <div
            v-if="matchHover"
            class="match-hover"
            :class="{ below: matchHover.below }"
            :style="{ left: `${matchHover.x}px` }"
          >
            <strong class="hv-en">{{ matchHover.en }}</strong>
            <span class="hv-zh">{{ matchHover.zh }}</span>
          </div>
        </div>
        <p class="small muted">点一张英文牌和它对应的中文牌，配成一对就消掉；点错会抖动。每隔一段时间自动生成新组合，旧组向上升层。点英文牌会朗读该词。</p>
      </template>
      <p v-else class="muted small">选好科目后点「开始」；每隔一段时间新组合、层层向上升。</p>
    </div>

    <!-- ================= 祖玛消除 ================= -->
    <div v-else class="card">
      <ZumaGame :subject-code="scopeLabel" :words="activeWords" />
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
  background: var(--brand);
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
  background: var(--brand-soft);
  font-weight: 600;
}

.card-review {
  margin-bottom: 10px;
}

.match-board {
  position: relative;
  margin: 12px 0 8px;
  padding: 16px;
  border-radius: 28px;
  border: 4px solid #ffffff;
  background:
    radial-gradient(circle at 14% 16%, rgba(255, 255, 255, 0.9) 0, rgba(255, 255, 255, 0) 18%),
    radial-gradient(circle at 86% 12%, rgba(255, 242, 170, 0.95) 0, rgba(255, 242, 170, 0) 22%),
    radial-gradient(circle at 82% 88%, rgba(255, 190, 226, 0.8) 0, rgba(255, 190, 226, 0) 26%),
    radial-gradient(circle at 15% 88%, rgba(166, 244, 214, 0.8) 0, rgba(166, 244, 214, 0) 26%),
    linear-gradient(180deg, #8fe7ff 0%, #b9f1ff 48%, #ffe7b3 100%);
  box-shadow: 0 10px 0 #7fd0ec, 0 18px 34px rgba(30, 80, 130, 0.28), inset 0 3px 0 rgba(255, 255, 255, 0.85);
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
  padding: 5px 13px;
  border-radius: 999px;
  background: #ffffff;
  border: 2px solid #ffffff;
  color: #1c3d6e;
  font-size: 0.82rem;
  font-weight: 700;
  box-shadow: 0 3px 0 rgba(40, 100, 150, 0.25), 0 6px 12px rgba(30, 80, 130, 0.16);
}

.match-chip .chip-label {
  opacity: 0.72;
  font-weight: 600;
}

.match-chip strong {
  font-size: 1rem;
  letter-spacing: 0.02em;
  font-weight: 900;
}

.match-chip strong i {
  font-style: normal;
  opacity: 0.7;
  font-size: 0.82rem;
  margin-left: 1px;
}

.match-chip.chip-layer {
  background: linear-gradient(180deg, #ffe06b, #ff9f1a);
  border-color: #fff3c4;
  color: #4a2100;
}

.match-grid {
  position: relative;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-template-rows: repeat(4, 68px);
  gap: 10px;
  padding: 10px;
  border-radius: 20px;
  background: rgba(255, 255, 255, 0.32);
  border: 3px dashed rgba(255, 255, 255, 0.9);
  box-shadow: inset 0 4px 12px rgba(60, 130, 180, 0.22);
  overflow: visible;
}

.match-empty {
  border-radius: 18px;
  border: 2px dashed rgba(255, 255, 255, 0.75);
  background: rgba(255, 255, 255, 0.26);
  box-shadow: inset 0 2px 6px rgba(40, 100, 150, 0.15);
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
  border-radius: 18px;
  border: 3px solid #ffffff;
  font-family: 'Baloo 2', 'Comic Sans MS', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
  font-size: 0.9rem;
  font-weight: 900;
  line-height: 1.15;
  cursor: pointer;
  word-break: break-word;
  overflow: hidden;
  transition: transform 0.12s ease, box-shadow 0.12s ease, filter 0.12s ease, opacity 0.25s ease;
  user-select: none;
  animation: tile-drop 0.45s cubic-bezier(0.22, 0.9, 0.3, 1.22);
}

.match-card::after {
  content: '';
  position: absolute;
  top: -34%;
  left: 8%;
  width: 84%;
  height: 58%;
  border-radius: 50%;
  background: radial-gradient(ellipse at center, rgba(255, 255, 255, 0.85) 0%, rgba(255, 255, 255, 0) 72%);
  pointer-events: none;
}

@media (max-width: 640px) {
  .match-card {
    font-size: 0.72rem;
    padding: 10px 2px 2px;
    border-radius: 14px;
  }
}

.match-card .tile-text {
  position: relative;
  z-index: 1;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  max-width: 100%;
  overflow: hidden;
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 3px;
}

.match-card.en {
  color: #5a2a00;
  background: linear-gradient(180deg, hsl(var(--tile-h, 34) 100% 78%) 0%, hsl(var(--tile-h, 34) 96% 62%) 58%, hsl(var(--tile-h, 34) 92% 54%) 100%);
  box-shadow: 0 6px 0 hsl(var(--tile-h, 34) 72% 40%), 0 12px 16px rgba(90, 60, 20, 0.26),
    inset 0 -6px 10px rgba(170, 80, 0, 0.14);
}

.match-card.en .tile-text {
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.6);
  text-decoration-color: #dc2626;
}

.match-card.zh {
  color: #ffffff;
  background: linear-gradient(180deg, hsl(var(--tile-h, 208) 92% 70%) 0%, hsl(var(--tile-h, 208) 86% 55%) 58%, hsl(var(--tile-h, 208) 82% 46%) 100%);
  box-shadow: 0 6px 0 hsl(var(--tile-h, 208) 68% 32%), 0 12px 16px rgba(20, 60, 110, 0.26),
    inset 0 -6px 10px rgba(0, 30, 80, 0.18);
}

.match-card.zh .tile-text {
  text-shadow: 0 2px 2px rgba(0, 30, 80, 0.5);
  text-decoration-color: #1e3a8a;
}

.match-card:hover:not(:disabled):not(.gone) {
  transform: translateY(-4px) rotate(-1.5deg) scale(1.03);
  filter: brightness(1.07);
}

.match-card:active:not(:disabled):not(.gone) {
  transform: translateY(3px) scale(0.97);
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.3);
}

.match-card.selected {
  transform: translateY(-4px) scale(1.08) rotate(1.5deg);
  outline: 4px solid #ffe14d;
  outline-offset: 2px;
  box-shadow: 0 0 24px 8px rgba(255, 213, 74, 0.9), 0 8px 0 rgba(0, 0, 0, 0.22);
  z-index: 2;
  animation: tile-wobble 0.5s ease-in-out infinite;
}

.match-card .tile-check {
  position: absolute;
  top: 3px;
  right: 4px;
  z-index: 2;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #ffe14d;
  border: 2px solid #fff;
  color: #5a3a00;
  font-size: 0.75rem;
  font-weight: 900;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
}

/* 悬停放大浮层：显示完整英文与中文 */
.match-hover {
  position: absolute;
  top: 0;
  transform: translate(-50%, calc(-100% + 4px));
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  max-width: min(90%, 560px);
  padding: 8px 14px;
  border-radius: 12px;
  background: rgba(6, 16, 32, 0.94);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
  pointer-events: none;
  text-align: center;
  line-height: 1.3;
}

.match-hover.below {
  top: 0;
  transform: translate(-50%, 80px);
}

.match-hover .hv-en {
  font-size: 1.25rem;
  font-weight: 800;
  color: #ffe1a8;
  text-decoration: underline;
  text-decoration-color: #ef4444;
  text-decoration-thickness: 3px;
  text-underline-offset: 3px;
  word-break: break-word;
}

.match-hover .hv-zh {
  font-size: 1rem;
  color: #ffffff;
  text-decoration: underline;
  text-decoration-color: #3b82f6;
  text-decoration-thickness: 3px;
  text-underline-offset: 3px;
  word-break: break-word;
}

/* 有牌被选中时，其他牌变暗，一眼看出已选 / 未选 */
.match-grid.selecting .match-card:not(.selected):not(.gone) {
  filter: brightness(0.7) saturate(0.75);
}

.match-grid.selecting .match-card:not(.selected):not(.gone):hover {
  filter: brightness(0.95) saturate(0.95);
}

.match-card.wrong {
  background: linear-gradient(180deg, #ff8a80, #d9534f);
  color: #fff;
  animation: tile-shake 0.35s ease;
}

.match-card.gone {
  opacity: 0;
  transform: scale(0.2) rotate(18deg);
  pointer-events: none;
}

.match-card.layer-up {
  outline: 2px solid rgba(255, 255, 255, 0.55);
  outline-offset: -2px;
}

/* ===== 消除爆炸特效（与棋盘同一套网格坐标） ===== */
.match-fx {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-template-rows: repeat(4, 68px);
  gap: 10px;
  padding: 10px;
  pointer-events: none;
  z-index: 6;
}

@media (max-width: 640px) {
  .match-fx {
    grid-template-rows: repeat(4, 58px);
    gap: 7px;
    padding: 7px;
  }
}

.match-burst {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}

.burst-star {
  position: relative;
  z-index: 2;
  font-size: 2.1rem;
  line-height: 1;
  animation: burst-star 0.6s cubic-bezier(0.2, 0.9, 0.3, 1.4) forwards;
}

.burst-ring {
  position: absolute;
  width: 70%;
  height: 70%;
  border-radius: 50%;
  border: 5px solid #fff36b;
  box-shadow: 0 0 18px 6px rgba(255, 240, 120, 0.85);
  animation: burst-ring 0.55s ease-out forwards;
}

.burst-ring-2 {
  border-color: #ff8ad4;
  border-width: 3px;
  box-shadow: 0 0 14px 4px rgba(255, 140, 220, 0.7);
  animation-delay: 0.06s;
}

.burst-dot {
  position: absolute;
  border-radius: 50%;
  box-shadow: 0 0 6px rgba(255, 255, 255, 0.6);
  animation: burst-fly 0.7s cubic-bezier(0.15, 0.75, 0.35, 1) forwards;
}

@keyframes tile-drop {
  0% { transform: translateY(-150px) scale(0.88) rotate(-4deg); opacity: 0.2; }
  70% { transform: translateY(4px) scale(1.04) rotate(1deg); opacity: 1; }
  100% { transform: translateY(0) scale(1) rotate(0); opacity: 1; }
}

@keyframes tile-wobble {
  0%, 100% { transform: translateY(-4px) scale(1.08) rotate(-2deg); }
  50% { transform: translateY(-5px) scale(1.1) rotate(2deg); }
}

@keyframes tile-shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-6px) rotate(-2deg); }
  75% { transform: translateX(6px) rotate(2deg); }
}

@keyframes burst-ring {
  0% { transform: scale(0.35); opacity: 1; }
  100% { transform: scale(2.1); opacity: 0; }
}

@keyframes burst-star {
  0% { transform: scale(0.3) rotate(-25deg); opacity: 0; }
  35% { transform: scale(1.5) rotate(8deg); opacity: 1; }
  100% { transform: scale(1.9) rotate(20deg); opacity: 0; }
}

@keyframes burst-fly {
  0% { transform: translate(0, 0) scale(1); opacity: 1; }
  75% { opacity: 1; }
  100% { transform: translate(var(--dx), var(--dy)) scale(0.15); opacity: 0; }
}</style>
