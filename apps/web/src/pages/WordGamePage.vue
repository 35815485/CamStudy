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
  definition_zh: string | null;
  subject_code: string | null;
}

type Mode = 'memory' | 'quiz';

const subjects = ref<SubjectDto[]>([]);
const subjectCode = ref('');
const mode = ref<Mode>('memory');
const words = ref<WordItem[]>([]);
const loading = ref(false);
const error = ref('');

const MIN_WORDS = 4;
const MEMORY_PAIRS = 6;
const QUIZ_ROUNDS = 10;
const QUIZ_SECONDS = 10;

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

/** 英文发音：浏览器自带的朗读，不可用时静默跳过 */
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

/* ================= 单词记忆：翻牌配对 ================= */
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
    const zh = zhOf(word);
    cards.push({ key: `${word.id}-en`, termId: word.id, kind: 'en', text: word.term_en, open: false, done: false });
    cards.push({ key: `${word.id}-zh`, termId: word.id, kind: 'zh', text: zh, open: false, done: false });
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

/* ================= 单词考核：限时选义 ================= */
interface QuizRound {
  word: WordItem;
  answer: string;
  options: string[];
}

const quizRounds = ref<QuizRound[]>([]);
const quizIndex = ref(0);
const quizScore = ref(0);
const quizStreak = ref(0);
const quizBestStreak = ref(0);
const quizLives = ref(3);
const quizTimeLeft = ref(QUIZ_SECONDS);
const quizSelected = ref<string | null>(null);
const quizFeedback = ref<'idle' | 'correct' | 'wrong'>('idle');
const quizFinished = ref(false);
const quizWrong = ref<WordItem[]>([]);
let quizDeadline = 0;
let quizTimer: number | undefined;
let quizAdvance: number | undefined;

function stopQuizTimer(): void {
  if (quizTimer !== undefined) {
    window.clearInterval(quizTimer);
    quizTimer = undefined;
  }
}

const currentRound = computed<QuizRound | null>(() => quizRounds.value[quizIndex.value] ?? null);
const quizTimePercent = computed(() => Math.max(0, Math.min(100, (quizTimeLeft.value / QUIZ_SECONDS) * 100)));

function startQuiz(): void {
  stopQuizTimer();
  if (quizAdvance !== undefined) {
    window.clearTimeout(quizAdvance);
    quizAdvance = undefined;
  }
  if (words.value.length < MIN_WORDS) {
    error.value = `该科目可用词汇不足（至少需要 ${MIN_WORDS} 个带中文释义的词条）`;
    return;
  }
  error.value = '';
  const meanings = [...new Set(words.value.map(zhOf).filter(Boolean))];
  const picked = shuffle(words.value).slice(0, Math.min(QUIZ_ROUNDS, words.value.length));
  const rounds: QuizRound[] = picked.map((word) => {
    const answer = zhOf(word);
    const distractors = shuffle(meanings.filter((text) => text !== answer)).slice(0, 3);
    return { word, answer, options: shuffle([answer, ...distractors]) };
  });
  quizRounds.value = rounds;
  quizIndex.value = 0;
  quizScore.value = 0;
  quizStreak.value = 0;
  quizBestStreak.value = 0;
  quizLives.value = 3;
  quizSelected.value = null;
  quizFeedback.value = 'idle';
  quizFinished.value = false;
  quizWrong.value = [];
  beginRound();
}

function beginRound(): void {
  stopQuizTimer();
  quizSelected.value = null;
  quizFeedback.value = 'idle';
  quizTimeLeft.value = QUIZ_SECONDS;
  quizDeadline = Date.now() + QUIZ_SECONDS * 1000;
  quizTimer = window.setInterval(() => {
    quizTimeLeft.value = Math.max(0, (quizDeadline - Date.now()) / 1000);
    if (quizTimeLeft.value <= 0) {
      stopQuizTimer();
      answerQuiz(null);
    }
  }, 100);
}

function answerQuiz(option: string | null): void {
  const round = currentRound.value;
  if (!round || quizFeedback.value !== 'idle' || quizFinished.value) return;
  stopQuizTimer();
  quizSelected.value = option;
  if (option === round.answer) {
    quizFeedback.value = 'correct';
    quizStreak.value += 1;
    quizBestStreak.value = Math.max(quizBestStreak.value, quizStreak.value);
    quizScore.value += 10 + Math.min(quizStreak.value - 1, 5) * 2;
  } else {
    quizFeedback.value = 'wrong';
    quizStreak.value = 0;
    quizLives.value -= 1;
    if (!quizWrong.value.some((item) => item.id === round.word.id)) quizWrong.value.push(round.word);
  }
  quizAdvance = window.setTimeout(() => {
    quizAdvance = undefined;
    if (quizLives.value <= 0 || quizIndex.value + 1 >= quizRounds.value.length) {
      quizFinished.value = true;
      return;
    }
    quizIndex.value += 1;
    beginRound();
  }, 900);
}

/* ================= 数据加载 ================= */
function resetGames(): void {
  stopMemTimer();
  stopQuizTimer();
  if (quizAdvance !== undefined) {
    window.clearTimeout(quizAdvance);
    quizAdvance = undefined;
  }
  memCards.value = [];
  memWon.value = false;
  memOpen.value = [];
  quizRounds.value = [];
  quizFinished.value = false;
  quizFeedback.value = 'idle';
  quizSelected.value = null;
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

watch(mode, () => {
  resetGames();
});

onMounted(() => {
  void loadSubjects().then(() => {
    // 有科目但 subjectCode 没变过（例如只有 1 个科目）时手动加载
    if (words.value.length === 0 && subjectCode.value) void loadTerms();
  });
});

onUnmounted(() => {
  stopMemTimer();
  stopQuizTimer();
  if (quizAdvance !== undefined) window.clearTimeout(quizAdvance);
});
</script>

<template>
  <section class="page word-game">
    <h1>单词记忆/单词考核</h1>
    <p class="muted small">
      选科目后开始游戏：单词记忆用翻牌配对，单词考核用限时选义。题库来自本科目已审核的词汇表，规则参考开源项目 Game-Anything 的“用游戏规则记住知识”。
    </p>

    <div class="card">
      <div class="game-bar">
        <label class="game-field">
          科目
          <select v-model="subjectCode" class="input">
            <option v-if="subjects.length === 0" value="" disabled>暂无科目</option>
            <option v-for="subject in subjects" :key="subject.id" :value="subject.code">
              {{ subject.code }} · {{ subject.name_en }}
            </option>
          </select>
        </label>
        <div class="tabs game-tabs">
          <button class="tab" :class="{ active: mode === 'memory' }" type="button" @click="mode = 'memory'">单词记忆</button>
          <button class="tab" :class="{ active: mode === 'quiz' }" type="button" @click="mode = 'quiz'">单词考核</button>
        </div>
        <button
          v-if="mode === 'memory'"
          class="btn primary"
          type="button"
          :disabled="loading || words.length < MIN_WORDS"
          @click="startMemory"
        >开始游戏</button>
        <button
          v-else
          class="btn primary"
          type="button"
          :disabled="loading || words.length < MIN_WORDS"
          @click="startQuiz"
        >开始游戏</button>
      </div>
      <p v-if="loading" class="small muted">正在加载词汇…</p>
      <p v-else-if="subjectCode" class="small muted">本科目可用词条：{{ words.length }} 个（带中文释义）</p>
      <p v-if="error" class="badge bad">{{ error }}</p>
    </div>

    <!-- ================= 单词记忆：翻牌配对 ================= -->
    <div v-if="mode === 'memory'" class="card">
      <template v-if="memCards.length > 0">
        <div class="game-hud">
          <span>步数 <strong>{{ memMoves }}</strong></span>
          <span>已配对 <strong>{{ memPairsDone }} / {{ memPairsTotal }}</strong></span>
          <span>用时 <strong>{{ memTimeLabel }}</strong></span>
        </div>
        <div v-if="memWon" class="game-win">
          🎉 全部配对完成！步数 {{ memMoves }}，用时 {{ memTimeLabel }}
          <button class="btn ghost" type="button" @click="startMemory">再玩一局</button>
        </div>
        <div class="mem-grid" :style="{ gridTemplateColumns: `repeat(${Math.min(4, memCards.length)}, minmax(0, 1fr))` }">
          <button
            v-for="(card, index) in memCards"
            :key="card.key"
            class="mem-card"
            :class="{ open: card.open, done: card.done, en: card.kind === 'en' }"
            type="button"
            :disabled="memWon"
            @click="flipCard(index)"
          >
            <span v-if="card.open">{{ card.text }}</span>
            <span v-else class="mem-back">?</span>
          </button>
        </div>
        <p class="small muted">点两张牌，英文和中文释义配对成功就保留；点英文牌会朗读该词。</p>
      </template>
      <p v-else class="muted small">选科目后点「开始游戏」开始翻牌配对。</p>
    </div>

    <!-- ================= 单词考核：限时选义 ================= -->
    <div v-else class="card">
      <template v-if="quizRounds.length > 0">
        <div class="game-hud">
          <span>得分 <strong>{{ quizScore }}</strong></span>
          <span>连击 <strong>{{ quizStreak }}</strong></span>
          <span>生命 <strong>{{ '❤️'.repeat(Math.max(0, quizLives)) || '—' }}</strong></span>
          <span>进度 <strong>{{ Math.min(quizIndex + 1, quizRounds.length) }} / {{ quizRounds.length }}</strong></span>
        </div>

        <div v-if="quizFinished" class="game-win">
          🏁 游戏结束！得分 {{ quizScore }}，最高连击 {{ quizBestStreak }}
          <button class="btn ghost" type="button" @click="startQuiz">再玩一局</button>
          <div v-if="quizWrong.length > 0" class="quiz-wrong">
            <p class="small">需要复习的词：</p>
            <ul class="plain-list">
              <li v-for="item in quizWrong" :key="item.id" class="small">
                <strong>{{ item.term_en }}</strong> — {{ zhOf(item) }}
              </li>
            </ul>
          </div>
        </div>

        <template v-else-if="currentRound">
          <div class="quiz-timer">
            <div class="quiz-timer-fill" :class="{ low: quizTimeLeft <= 3 }" :style="{ width: `${quizTimePercent}%` }" />
          </div>
          <div class="quiz-word">
            <button class="quiz-word-text" type="button" title="点击朗读" @click="speak(currentRound.word.term_en)">
              {{ currentRound.word.term_en }}
            </button>
            <span class="small muted">点击单词可朗读</span>
          </div>
          <div class="quiz-options">
            <button
              v-for="option in currentRound.options"
              :key="option"
              class="quiz-option"
              :class="{
                correct: quizFeedback !== 'idle' && option === currentRound.answer,
                wrong: quizFeedback === 'wrong' && option === quizSelected,
              }"
              type="button"
              :disabled="quizFeedback !== 'idle'"
              @click="answerQuiz(option)"
            >
              {{ option }}
            </button>
          </div>
          <p v-if="quizFeedback !== 'idle'" class="small" :class="quizFeedback === 'correct' ? 'quiz-ok' : 'quiz-bad'">
            {{ quizFeedback === 'correct' ? '答对了！' : `答错了，正确答案：${currentRound.answer}` }}
          </p>
        </template>
      </template>
      <p v-else class="muted small">选科目后点「开始游戏」开始限时选义考核。</p>
    </div>
  </section>
</template>

<style scoped>
.game-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}

.game-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
  min-width: 220px;
}

.game-tabs {
  margin: 0;
}

.game-hud {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 0.9rem;
  margin-bottom: 10px;
}

.game-win {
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

.mem-grid {
  display: grid;
  gap: 10px;
  margin: 8px 0;
}

.mem-card {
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

.mem-card:hover:not(:disabled) {
  transform: translateY(-2px);
}

.mem-card.open {
  background: #fff;
  color: var(--text, #222);
  border-color: var(--brand, #1f5f66);
}

.mem-card.en.open {
  color: var(--brand, #1f5f66);
}

.mem-card.done {
  background: #e6f4f1;
  border-color: #2f9e8f;
  cursor: default;
}

.mem-back {
  font-size: 1.4rem;
  opacity: 0.85;
}

.quiz-timer {
  height: 8px;
  border-radius: 4px;
  background: #e5e7eb;
  overflow: hidden;
  margin-bottom: 12px;
}

.quiz-timer-fill {
  height: 100%;
  background: #2f9e8f;
  transition: width 0.1s linear;
}

.quiz-timer-fill.low {
  background: #d9534f;
}

.quiz-word {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 12px;
}

.quiz-word-text {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 1.8rem;
  font-weight: 700;
  color: var(--brand, #1f5f66);
  cursor: pointer;
}

.quiz-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
}

.quiz-option {
  padding: 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: #fff;
  font: inherit;
  cursor: pointer;
  text-align: left;
}

.quiz-option:hover:not(:disabled) {
  border-color: var(--brand, #1f5f66);
}

.quiz-option.correct {
  background: #e6f4f1;
  border-color: #2f9e8f;
  font-weight: 600;
}

.quiz-option.wrong {
  background: #fdecea;
  border-color: #d9534f;
}

.quiz-ok {
  color: #166534;
  font-weight: 600;
}

.quiz-bad {
  color: #b91c1c;
  font-weight: 600;
}

.quiz-wrong {
  width: 100%;
  font-weight: 400;
}
</style>
