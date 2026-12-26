<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api';
import { speak } from '../lib/speech';
import { currentUser } from '../lib/session';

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
  definition_en?: string | null;
  definition_zh: string | null;
  ipa?: string | null;
  subject_code: string | null;
  category?: string | null;
  audio_url?: string | null;
}

type QuizType = 'spell' | 'pronounce' | 'translate';
type Direction = 'en2zh' | 'zh2en';

interface QuizQuestion {
  word: WordItem;
  type: QuizType;
  direction: Direction | null;
  prompt: string;
  answer: string;
  options: string[];
}

type Feedback = 'idle' | 'correct' | 'wrong';
type Phase = 'setup' | 'quiz' | 'result';
type Mode = 'range' | 'wrong';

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
const words = ref<WordItem[]>([]);
const loading = ref(false);
const error = ref('');

const MIN_WORDS = 4;

/** 考核设置 */
const rangeStart = ref(1);
const rangeEnd = ref(10);
const useSpell = ref(true);
const usePronounce = ref(true);
const useTranslate = ref(true);

/** 错词库（按科目保存在浏览器 localStorage） */
const wrongBank = ref<WordItem[]>([]);
/** 错词连续答对次数（连续答对 WRONG_STREAK_NEED 次后自动移出错词库） */
const wrongStreak = ref<Record<string, number>>({});
const WRONG_STREAK_NEED = 3;
const isAdmin = computed(() => currentUser.value?.role === 'admin');

/** 答题状态 */
const phase = ref<Phase>('setup');
const mode = ref<Mode>('range');
const questions = ref<QuizQuestion[]>([]);
const qIndex = ref(0);
const input = ref('');
const selected = ref<string | null>(null);
const feedback = ref<Feedback>('idle');
const correctCount = ref(0);
const wrongItems = ref<Array<{ word: WordItem; answer: string }>>([]);
const wrongRemovedCount = ref(0);

/** 错误后显示正确答案，5 秒后自动消失 */
const wrongReveal = ref(false);
const wrongRevealTimer = ref<ReturnType<typeof setTimeout> | null>(null);

/** 同一题需要连续答对多少次才允许下一题 */
const CATCHUP_NEED = 3;
const catchupCorrect = ref(0);
/** 当前题是否曾经答错或跳过（答错不加“答对”计数） */
const questionWrong = ref(false);
/** 当前题的这次错误是否来自“跳过”按钮 */
const skipped = ref(false);

/** 当前能不能提交答案：正确答案收起后，还没连续答对 3 次都算 */
const canAnswer = computed(
  () => !wrongReveal.value && catchupCorrect.value < CATCHUP_NEED,
);

/** 只有第一遍可以听发音；连续答对中的第 2、3 遍不能再听 */
const listenAllowed = computed(
  () => catchupCorrect.value === 0 && !wrongReveal.value,
);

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

function speakWord(word: WordItem, rate = 0.95): void {
  void speak(word.term_en, word.audio_url ?? null, rate);
}

/* ================= 错词库 ================= */
function wrongKey(): string {
  return `camstudy_word_wrong_${scope.value}`;
}

function streakKey(): string {
  return `camstudy_word_wrong_streak_${scope.value}`;
}

function loadWrongBank(): void {
  wrongBank.value = [];
  wrongStreak.value = {};
  if (!scope.value) return;
  try {
    const rawStreak = localStorage.getItem(streakKey());
    if (rawStreak) {
      const parsedStreak = JSON.parse(rawStreak) as unknown;
      if (parsedStreak && typeof parsedStreak === 'object' && !Array.isArray(parsedStreak)) {
        const map: Record<string, number> = {};
        for (const [key, value] of Object.entries(parsedStreak as Record<string, unknown>)) {
          if (typeof value === 'number' && value > 0) map[key] = value;
        }
        wrongStreak.value = map;
      }
    }
  } catch {
    wrongStreak.value = {};
  }
  try {
    const raw = localStorage.getItem(wrongKey());
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    wrongBank.value = parsed.filter(
      (item): item is WordItem =>
        !!item && typeof item === 'object'
        && typeof (item as WordItem).id === 'string'
        && typeof (item as WordItem).term_en === 'string',
    );
  } catch {
    wrongBank.value = [];
  }
}

function saveWrongBank(): void {
  if (!scope.value) return;
  try {
    localStorage.setItem(wrongKey(), JSON.stringify(wrongBank.value));
    localStorage.setItem(streakKey(), JSON.stringify(wrongStreak.value));
  } catch {
    // localStorage 不可用时仅影响错词库持久化
  }
}

function addWrongWord(word: WordItem): void {
  if (wrongBank.value.some((item) => item.id === word.id)) return;
  wrongBank.value = [...wrongBank.value, word];
  saveWrongBank();
}

function removeWrongWord(id: string): void {
  if (!wrongBank.value.some((item) => item.id === id)) return;
  wrongBank.value = wrongBank.value.filter((item) => item.id !== id);
  saveWrongBank();
}

function clearWrongBank(): void {
  wrongBank.value = [];
  saveWrongBank();
}

/* ================= 设置与选题 ================= */
const plannedCount = computed(() => {
  const typeCount = Number(useSpell.value) + Number(usePronounce.value) + Number(useTranslate.value);
  return rangeCount.value * typeCount;
});

const rangeCount = computed(() => {
  if (!rangeValid.value) return 0;
  return rangeEnd.value - rangeStart.value + 1;
});

const rangeValid = computed(() =>
  rangeStart.value >= 1
  && rangeEnd.value >= rangeStart.value
  && rangeEnd.value <= words.value.length
  && words.value.length > 0,
);

const anyType = computed(() => useSpell.value || usePronounce.value || useTranslate.value);

const canStart = computed(() => rangeValid.value && anyType.value && words.value.length >= MIN_WORDS);

function resetRange(): void {
  rangeStart.value = 1;
  rangeEnd.value = Math.min(10, Math.max(1, words.value.length));
}

/* ================= 出题 ================= */
function makeSpellQuestion(word: WordItem): QuizQuestion {
  return { word, type: 'spell', direction: null, prompt: zhOf(word), answer: word.term_en, options: [] };
}

function makePronounceQuestion(word: WordItem): QuizQuestion {
  const answer = zhOf(word);
  const pool = [...new Set(words.value.map(zhOf).filter(Boolean))];
  const distractors = shuffle(pool.filter((text) => text.toLowerCase() !== answer.toLowerCase())).slice(0, 3);
  return {
    word,
    type: 'pronounce',
    direction: null,
    prompt: word.term_en,
    answer,
    options: shuffle([answer, ...distractors]),
  };
}

function makeTranslateQuestion(word: WordItem): QuizQuestion {
  const direction: Direction = Math.random() < 0.5 ? 'en2zh' : 'zh2en';
  const answer = direction === 'en2zh' ? zhOf(word) : word.term_en;
  const pool = [...new Set(
    words.value.map((item) => (direction === 'en2zh' ? zhOf(item) : item.term_en)).filter(Boolean),
  )];
  const distractors = shuffle(pool.filter((text) => text.toLowerCase() !== answer.toLowerCase())).slice(0, 3);
  return {
    word,
    type: 'translate',
    direction,
    prompt: direction === 'en2zh' ? word.term_en : zhOf(word),
    answer,
    options: shuffle([answer, ...distractors]),
  };
}

function buildQuestions(list: WordItem[], types: { spell: boolean; pronounce: boolean; translate: boolean }): QuizQuestion[] {
  const result: QuizQuestion[] = [];
  for (const word of list) {
    if (types.spell) result.push(makeSpellQuestion(word));
    if (types.pronounce) result.push(makePronounceQuestion(word));
    if (types.translate) result.push(makeTranslateQuestion(word));
  }
  return result;
}

/* ================= 答题流程 ================= */
const current = computed<QuizQuestion | null>(() => questions.value[qIndex.value] ?? null);
const accuracy = computed(() =>
  questions.value.length === 0 ? 0 : Math.round((correctCount.value / questions.value.length) * 100),
);
const progressPercent = computed(() =>
  questions.value.length === 0 ? 0 : Math.round(((qIndex.value + 1) / questions.value.length) * 100),
);

const wrongReviewWords = computed(() => {
  const seen = new Set<string>();
  const list: WordItem[] = [];
  for (const item of wrongItems.value) {
    if (seen.has(item.word.id)) continue;
    seen.add(item.word.id);
    list.push(item.word);
  }
  return list;
});

function announceQuestion(): void {
  const question = current.value;
  if (!question) return;
  if (question.type === 'pronounce') speakWord(question.word);
  else if (question.type === 'translate' && question.direction === 'en2zh') speakWord(question.word);
}

function beginQuestions(): void {
  if (questions.value.length === 0) {
    error.value = '没有可考核的题目，请调整设置';
    return;
  }
  error.value = '';
  phase.value = 'quiz';
  qIndex.value = 0;
  input.value = '';
  selected.value = null;
  feedback.value = 'idle';
  correctCount.value = 0;
  wrongItems.value = [];
  wrongRemovedCount.value = 0;
  catchupCorrect.value = 0;
  questionWrong.value = false;
  skipped.value = false;
  announceQuestion();
}

function startQuiz(): void {
  if (!canStart.value) return;
  mode.value = 'range';
  questions.value = buildQuestions(
    words.value.slice(rangeStart.value - 1, rangeEnd.value),
    { spell: useSpell.value, pronounce: usePronounce.value, translate: useTranslate.value },
  );
  beginQuestions();
}

function startWrongQuiz(): void {
  const list = wrongBank.value.filter((word) => word.term_en && zhOf(word));
  if (list.length === 0) return;
  mode.value = 'wrong';
  questions.value = buildQuestions(shuffle(list), { spell: true, pronounce: true, translate: true });
  beginQuestions();
}

function clearWrongReveal(): void {
  if (wrongRevealTimer.value) {
    clearTimeout(wrongRevealTimer.value);
    wrongRevealTimer.value = null;
  }
  wrongReveal.value = false;
}

/** 答错或跳过：正确答案显示 5 秒，然后收起并重新作答（要连续答对 3 次才进下一题） */
function markWrong(question: QuizQuestion, bySkip: boolean): void {
  if (wrongRevealTimer.value) clearTimeout(wrongRevealTimer.value);
  skipped.value = bySkip;
  questionWrong.value = true;
  feedback.value = 'wrong';
  catchupCorrect.value = 0;
  selected.value = null;
  input.value = '';
  if (wrongStreak.value[question.word.id]) {
    delete wrongStreak.value[question.word.id];
    saveWrongBank();
  }
  wrongItems.value = [...wrongItems.value, { word: question.word, answer: question.answer }];
  addWrongWord(question.word);
  wrongReveal.value = true;
  wrongRevealTimer.value = setTimeout(() => {
    wrongReveal.value = false;
    wrongRevealTimer.value = null;
    if (feedback.value === 'wrong') feedback.value = 'idle';
  }, 5000);
}

function submitAnswer(value: string | null): void {
  const question = current.value;
  if (!question || !canAnswer.value) return;
  const raw = (value ?? '').trim();
  if (question.type === 'spell' && raw.length === 0) return;
  const norm = (text: string) => text.replace(/\s+/g, ' ').toLowerCase();
  const isCorrect = question.type === 'spell'
    ? norm(raw) === norm(question.answer)
    : raw === question.answer;
  selected.value = raw;
  if (isCorrect) {
    // 只有第一遍答对才计入“答对”数量
    if (catchupCorrect.value === 0 && !questionWrong.value) correctCount.value += 1;
    skipped.value = false;
    feedback.value = 'correct';
    catchupCorrect.value += 1;
    // 答对后自动清空输入框（还要再拼时可以直接重新输入）
    if (question.type === 'spell') input.value = '';
    if (wrongBank.value.some((item) => item.id === question.word.id)) {
      const streak = (wrongStreak.value[question.word.id] ?? 0) + 1;
      if (streak >= WRONG_STREAK_NEED) {
        removeWrongWord(question.word.id);
        delete wrongStreak.value[question.word.id];
        saveWrongBank();
        wrongRemovedCount.value += 1;
      } else {
        wrongStreak.value = { ...wrongStreak.value, [question.word.id]: streak };
        saveWrongBank();
      }
    }
  } else {
    markWrong(question, false);
  }
}

/** 跳过：表示不会，按答错处理 */
function skipQuestion(): void {
  const question = current.value;
  if (!question || !canAnswer.value) return;
  markWrong(question, true);
}

function nextQuestion(): void {
  if (catchupCorrect.value < CATCHUP_NEED) return;
  clearWrongReveal();
  if (qIndex.value + 1 >= questions.value.length) {
    phase.value = 'result';
    return;
  }
  qIndex.value += 1;
  input.value = '';
  selected.value = null;
  feedback.value = 'idle';
  catchupCorrect.value = 0;
  questionWrong.value = false;
  skipped.value = false;
  announceQuestion();
}

function onEnter(): void {
  if (phase.value !== 'quiz') return;
  if (canAnswer.value) {
    if (current.value?.type === 'spell' && input.value.trim()) submitAnswer(input.value);
  } else if (feedback.value === 'correct') {
    nextQuestion();
  }
}

function backToSetup(): void {
  phase.value = 'setup';
  questions.value = [];
  qIndex.value = 0;
  input.value = '';
  selected.value = null;
  feedback.value = 'idle';
  clearWrongReveal();
  catchupCorrect.value = 0;
  questionWrong.value = false;
  skipped.value = false;
}

/* ================= 数据加载 ================= */
async function loadTerms(): Promise<void> {
  backToSetup();
  error.value = '';
  loadWrongBank();
  resetRange();
  if (!scope.value) {
    words.value = [];
    return;
  }
  loading.value = true;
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

onMounted(() => {
  void loadSubjects().then(() => {
    if (words.value.length === 0 && scope.value) void loadTerms();
  });
});
</script>

<template>
  <section class="page word-quiz">
    <h1>单词考核</h1>
    <p class="muted small">
      从拼写、发音、翻译三个层次考察单词记忆。可设置科目和词汇范围（第几个到第几个）。答错的词自动进入错词库，可反复练习直到掌握。
    </p>

    <div class="card">
      <div class="quiz-head">
        <label class="quiz-field">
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
        <span v-if="words.length > 0" class="small muted">共 {{ words.length }} 词（带中文释义）</span>
        <span v-if="wrongBank.length > 0" class="small muted">错词库 {{ wrongBank.length }} 词</span>
      </div>
      <p v-if="loading" class="small muted">正在加载词汇…</p>
      <p v-else-if="scope && words.length > 0 && words.length < MIN_WORDS" class="small muted">
        当前范围带中文释义的词条不足 {{ MIN_WORDS }} 个，暂时不能开始考核。
      </p>
      <p v-if="error" class="badge bad">{{ error }}</p>
      <template v-if="phase === 'setup'">
        <div class="range-row">
          <label class="quiz-field">
            从第几个词
            <input v-model.number="rangeStart" class="input" type="number" min="1" :max="Math.max(1, words.length)" />
          </label>
          <label class="quiz-field">
            到第几个词
            <input v-model.number="rangeEnd" class="input" type="number" min="1" :max="Math.max(1, words.length)" />
          </label>
          <span v-if="words.length > 0" class="small muted range-hint">
            共 {{ words.length }} 词，当前范围 {{ rangeCount }} 词（按词汇列表顺序）
          </span>
          <button class="btn primary" type="button" :disabled="!canStart" @click="startQuiz">
            开始考核{{ canStart ? `（${plannedCount} 题）` : '' }}
          </button>
        </div>
        <p v-if="words.length > 0 && !rangeValid" class="small quiz-bad">
          范围无效：需满足 1 ≤ 从 ≤ 到 ≤ {{ words.length }}。
        </p>

        <div class="type-row">
          <span class="small">考察层次：</span>
          <label class="type-check"><input v-model="useSpell" type="checkbox" /> ✍️ 拼写（看中文写英文）</label>
          <label class="type-check"><input v-model="usePronounce" type="checkbox" /> 🔊 发音（听发音选释义）</label>
          <label class="type-check"><input v-model="useTranslate" type="checkbox" /> 🌐 翻译（英译中 / 中译英选择）</label>
        </div>
        <p v-if="!anyType" class="small quiz-bad">至少选择一个考察层次。</p>

        <p class="small muted">每个词按所选层次各出一题。</p>
      </template>
    </div>

    <!-- ================= 错词库 ================= -->
    <div v-if="phase === 'setup'" class="card">
        <div class="wrong-head">
          <h2 class="section-title">错词库（{{ wrongBank.length }}）</h2>
          <div class="quiz-actions wrong-actions">
            <button class="btn primary" type="button" :disabled="wrongBank.length === 0" @click="startWrongQuiz">
              练习错词
            </button>
            <button v-if="isAdmin" class="btn ghost" type="button" :disabled="wrongBank.length === 0" @click="clearWrongBank">
              清空错词库
            </button>
          </div>
        </div>
        <p class="small muted">
          考核中答错的单词会自动进入错词库。单词连续答对 {{ WRONG_STREAK_NEED }} 次会自动移出错词库。
        </p>
        <ul v-if="wrongBank.length > 0" class="plain-list wrong-list">
          <li v-for="word in wrongBank" :key="word.id" class="small">
            <strong>{{ word.term_en }}</strong> — {{ zhOf(word) }}
          </li>
        </ul>
        <p v-else class="muted small">错词库为空。</p>
      </div>

    <!-- ================= 答题中 ================= -->
    <div v-else-if="phase === 'quiz' && current" class="card">
      <div class="quiz-top">
        <button class="btn ghost" type="button" @click="backToSetup">← 退出考核</button>
        <span class="small muted">
          {{ mode === 'wrong' ? '错词练习' : '单词考核' }} · 进度 {{ qIndex + 1 }} / {{ questions.length }} · 答对 {{ correctCount }}
        </span>
        <span class="quiz-progress-pct">{{ progressPercent }}%</span>
      </div>
      <div class="quiz-progress">
        <div class="quiz-progress-bar" :style="{ width: progressPercent + '%' }"></div>
      </div>

      <div class="quiz-type">
        <span v-if="current.type === 'spell'">✍️ 拼写 · 看中文写英文</span>
        <span v-else-if="current.type === 'pronounce'">🔊 发音 · 听发音选中文释义</span>
        <span v-else-if="current.direction === 'en2zh'">🌐 翻译 · 英译中</span>
        <span v-else>🌐 翻译 · 中译英</span>
      </div>

      <!-- 发音题：只播放音频，不显示英文 -->
      <div v-if="current.type === 'pronounce'" class="quiz-prompt quiz-listen">
        <button class="btn primary" type="button" :disabled="!listenAllowed" @click="speakWord(current.word)">🔊 播放发音</button>
        <span class="small muted">{{ listenAllowed ? '听发音，选择正确的中文释义（可重复播放）' : '后面两遍不能再听发音，凭记忆选择' }}</span>
      </div>
      <div v-else class="quiz-prompt">
        <button
          v-if="current.type === 'translate' && current.direction === 'en2zh' && listenAllowed"
          class="quiz-prompt-text"
          type="button"
          title="点击朗读"
          @click="speakWord(current.word)"
        >{{ current.prompt }}</button>
        <strong v-else class="quiz-prompt-text">{{ current.prompt }}</strong>
      </div>

      <!-- 拼写题：输入英文 -->
      <div v-if="current.type === 'spell'" class="quiz-spell">
        <input
          v-model="input"
          class="input quiz-input"
          type="text"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="请输入英文单词"
          :disabled="!canAnswer"
          @keyup.enter="onEnter"
        />
        <button
          class="btn primary"
          type="button"
          :disabled="!canAnswer || input.trim().length === 0"
          @click="submitAnswer(input)"
        >提交</button>
        <button
          class="btn ghost"
          type="button"
          :disabled="!canAnswer"
          @click="skipQuestion"
        >跳过</button>
      </div>

      <!-- 发音题 / 翻译题：选择 -->
      <div v-else class="quiz-options-wrap">
        <div class="quiz-options">
          <button
            v-for="option in current.options"
            :key="option"
            class="quiz-option"
            :class="{
              correct: feedback !== 'idle' && option === current.answer,
              wrong: feedback === 'wrong' && option === selected,
            }"
            type="button"
            :disabled="!canAnswer || wrongReveal"
            @click="submitAnswer(option)"
          >{{ option }}</button>
        </div>
        <div class="quiz-skip-row">
          <button class="btn ghost" type="button" :disabled="!canAnswer" @click="skipQuestion">跳过</button>
        </div>
      </div>

      <div v-if="feedback !== 'idle'" class="quiz-feedback">
        <p class="small" :class="feedback === 'correct' ? 'quiz-ok' : 'quiz-bad'">
          {{ feedback === 'correct' ? '答对了！' : `${skipped ? '已跳过' : '答错了'}，正确答案：${current.answer}` }}
        </p>
        <p v-if="wrongReveal" class="small quiz-bad">
          正确答案 {{ 5 }} 秒后收起，然后重新作答：连续答对 {{ CATCHUP_NEED }} 次才可进入下一题（已连续对 {{ catchupCorrect }} 次）
        </p>
        <p v-if="feedback === 'correct' && catchupCorrect < CATCHUP_NEED" class="small muted">
          {{ current.type === 'spell' ? `再拼对 ${CATCHUP_NEED - catchupCorrect} 次继续（已连续对 ${catchupCorrect} 次）` : `再选对 ${CATCHUP_NEED - catchupCorrect} 次继续（已连续对 ${catchupCorrect} 次）` }}
        </p>
        <button
          v-if="feedback === 'correct' && catchupCorrect >= CATCHUP_NEED"
          class="btn primary"
          type="button"
          @click="nextQuestion"
        >
          {{ qIndex + 1 >= questions.length ? '查看结果' : '下一题' }}
        </button>
      </div>
      <p v-if="feedback === 'idle' && questionWrong" class="small muted quiz-retry">
        {{ current.type === 'spell' ? `请重新拼写：连续答对 ${CATCHUP_NEED} 次才可进入下一题（已连续对 ${catchupCorrect} 次）` : `请重新作答：连续答对 ${CATCHUP_NEED} 次才可进入下一题（已连续对 ${catchupCorrect} 次）` }}
      </p>
    </div>

    <!-- ================= 考核结果 ================= -->
    <div v-else-if="phase === 'result'" class="card">
      <div class="quiz-result">
        <h2>考核完成 · 正确率 {{ accuracy }}%</h2>
        <p class="small muted">共 {{ questions.length }} 题，答对 {{ correctCount }} 题。</p>
        <p v-if="mode === 'wrong'" class="small">
          错词练习：本次连续答对 {{ WRONG_STREAK_NEED }} 次并移出错词库 {{ wrongRemovedCount }} 词，错词库剩余 {{ wrongBank.length }} 词。
        </p>
        <p v-else-if="wrongReviewWords.length > 0" class="small">
          答错的 {{ wrongReviewWords.length }} 个词已加入错词库，可反复练习。
        </p>
        <p v-else class="small quiz-ok">全部答对，太棒了！</p>

        <div v-if="wrongReviewWords.length > 0 && mode === 'range'" class="quiz-review">
          <p class="small">本次答错的词：</p>
          <ul class="plain-list">
            <li v-for="word in wrongReviewWords" :key="word.id" class="small">
              <strong>{{ word.term_en }}</strong> — {{ zhOf(word) }}
            </li>
          </ul>
        </div>

        <div class="quiz-actions">
          <button
            class="btn primary"
            type="button"
            @click="mode === 'wrong' ? startWrongQuiz() : startQuiz()"
          >{{ mode === 'wrong' ? '再练一次错词' : '再考一次' }}</button>
          <button class="btn ghost" type="button" @click="backToSetup">返回设置</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.word-quiz > .card:first-of-type {
  background: linear-gradient(135deg, #ffffff 0%, var(--brand-soft, #e8f1f3) 100%);
}

.word-quiz > .card {
  border-radius: 14px;
  padding: 1.25rem 1.5rem;
}

.quiz-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}

.quiz-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
  min-width: 180px;
}

.section-title {
  margin: 0 0 10px;
  font-size: 1.05rem;
}

.range-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  margin-top: 14px;
  margin-bottom: 8px;
}

.range-hint {
  padding-bottom: 8px;
}

.type-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin: 12px 0 6px;
}

.type-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.88rem;
  cursor: pointer;
}

.quiz-setup-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
  margin-bottom: 6px;
}

.quiz-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}

.quiz-progress-pct {
  margin-left: auto;
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--brand, #1f4e5f);
}

.quiz-progress {
  height: 8px;
  border-radius: 999px;
  background: var(--brand-soft, #e8f1f3);
  overflow: hidden;
  margin-bottom: 18px;
}

.quiz-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--brand), #60a5fa);
  transition: width 0.25s ease;
}

.quiz-type {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--brand-soft, #e8f1f3);
  color: var(--brand, #1f4e5f);
  font-size: 0.82rem;
  font-weight: 600;
  margin-bottom: 18px;
}

.quiz-prompt {
  margin: 0 0 20px;
  padding: 23px 16px;
  border-radius: 12px;
  background: linear-gradient(135deg, #ffffff 0%, #eff6ff 100%);
  border: 1px solid var(--border, #d7e3e6);
  text-align: center;
}

.quiz-listen {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.quiz-prompt-text {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 2rem;
  font-weight: 700;
  color: var(--brand, #1f4e5f);
  cursor: pointer;
  text-align: center;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

strong.quiz-prompt-text {
  cursor: default;
}

.quiz-spell {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  justify-content: center;
}

.quiz-input {
  flex: 0 1 360px;
  width: 360px;
  max-width: 100%;
  font-size: 1.15rem;
  padding: 10px 14px;
  border-radius: 10px;
  border: 2px solid var(--border, #d7e3e6);
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.quiz-input:focus {
  border-color: var(--brand, #1f4e5f);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
}

.quiz-options-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.quiz-skip-row {
  display: flex;
  justify-content: center;
}

.quiz-retry {
  text-align: center;
  margin: 14px 0 0;
}

.quiz-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}

.quiz-option {
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid var(--border, #d7e3e6);
  background: #fff;
  font: inherit;
  font-size: 1rem;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.1s ease, box-shadow 0.15s ease;
}

.quiz-option:hover:not(:disabled) {
  border-color: var(--brand, #1f4e5f);
  background: var(--brand-soft);
  box-shadow: 0 2px 8px rgba(37, 99, 235, 0.08);
  transform: translateY(-1px);
}

.quiz-option.correct {
  background: #dcfce7;
  border-color: #16a34a;
  font-weight: 600;
}

.quiz-option.wrong {
  background: #fee2e2;
  border-color: #dc2626;
}

.quiz-feedback {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 18px;
  padding: 14px 16px;
  border-radius: 12px;
  background: #f8fafc;
  border: 1px solid var(--border, #d7e3e6);
  text-align: center;
}

.quiz-feedback > p {
  margin: 0;
}

.quiz-ok {
  color: #166534;
  font-weight: 600;
  margin: 0;
}

.quiz-bad {
  color: #b91c1c;
  font-weight: 600;
  margin: 0;
}

.quiz-result {
  text-align: center;
  padding: 12px 0 4px;
}

.quiz-result h2 {
  margin: 0 0 8px;
  font-size: 1.6rem;
  color: var(--brand, #1f4e5f);
}

.quiz-review {
  margin: 14px auto;
  max-width: 520px;
  text-align: left;
  background: #f8fafc;
  border: 1px solid var(--border, #d7e3e6);
  border-radius: 10px;
  padding: 10px 14px;
}

.quiz-result .quiz-actions {
  justify-content: center;
}

.quiz-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
}

.wrong-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.wrong-head .section-title {
  margin: 0;
}

.wrong-actions {
  margin-top: 0;
}

.wrong-list {
  max-height: 240px;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 4px 16px;
}
</style>
