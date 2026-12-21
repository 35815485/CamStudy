<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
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

interface QuizQuestion {
  word: WordItem;
  type: 'spell' | 'translate';
  direction: 'en2zh' | 'zh2en';
  prompt: string;
  answer: string;
  options: string[];
}

type Feedback = 'idle' | 'correct' | 'wrong';

const subjects = ref<SubjectDto[]>([]);
const subjectCode = ref('');
const words = ref<WordItem[]>([]);
const loading = ref(false);
const error = ref('');

const MIN_WORDS = 4;
const LEVEL_SIZE = 6;
const PASS_RATE = 0.8;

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

/* ================= 关卡进度（保存在浏览器 localStorage） ================= */
interface Progress {
  unlocked: number;
  best: Record<string, number>;
}

const progress = ref<Progress>({ unlocked: 1, best: {} });

const levels = computed<WordItem[][]>(() => {
  const list: WordItem[][] = [];
  for (let i = 0; i < words.value.length; i += LEVEL_SIZE) {
    list.push(words.value.slice(i, i + LEVEL_SIZE));
  }
  return list;
});

function storageKey(): string {
  return `camstudy_word_quiz_${subjectCode.value}`;
}

function loadProgress(): void {
  progress.value = { unlocked: 1, best: {} };
  if (!subjectCode.value) return;
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<Progress>;
    progress.value = {
      unlocked: Math.max(1, Number(parsed.unlocked) || 1),
      best: parsed.best && typeof parsed.best === 'object' ? parsed.best : {},
    };
  } catch {
    progress.value = { unlocked: 1, best: {} };
  }
}

function saveProgress(): void {
  if (!subjectCode.value) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(progress.value));
  } catch {
    // localStorage 不可用时只影响记忆进度
  }
}

function isUnlocked(level: number): boolean {
  return level <= progress.value.unlocked;
}

function bestOf(level: number): number | null {
  const value = progress.value.best[String(level)];
  return typeof value === 'number' ? value : null;
}

/* ================= 闯关答题 ================= */
const activeLevel = ref(0);
const questions = ref<QuizQuestion[]>([]);
const qIndex = ref(0);
const input = ref('');
const selected = ref<string | null>(null);
const feedback = ref<Feedback>('idle');
const finished = ref(false);
const correctCount = ref(0);
const wrongItems = ref<Array<{ word: WordItem; answer: string }>>([]);

const current = computed<QuizQuestion | null>(() => questions.value[qIndex.value] ?? null);
const accuracy = computed(() =>
  questions.value.length === 0 ? 0 : Math.round((correctCount.value / questions.value.length) * 100),
);
const passed = computed(() => accuracy.value >= Math.round(PASS_RATE * 100));
const stars = computed(() => {
  if (!passed.value) return '—';
  if (accuracy.value === 100) return '⭐⭐⭐';
  if (accuracy.value >= 90) return '⭐⭐';
  return '⭐';
});

function buildQuestions(levelIndex: number): QuizQuestion[] {
  const levelWords = shuffle(levels.value[levelIndex] ?? []);
  const zhPool = [...new Set(words.value.map(zhOf).filter(Boolean))];
  const enPool = [...new Set(words.value.map((word) => word.term_en))];
  return levelWords.map((word, index) => {
    if (index % 2 === 0) {
      return {
        word,
        type: 'spell' as const,
        direction: 'zh2en' as const,
        prompt: zhOf(word),
        answer: word.term_en,
        options: [],
      };
    }
    const direction: 'en2zh' | 'zh2en' = Math.random() < 0.5 ? 'en2zh' : 'zh2en';
    const answer = direction === 'en2zh' ? zhOf(word) : word.term_en;
    const pool = direction === 'en2zh' ? zhPool : enPool;
    const distractors = shuffle(pool.filter((text) => text.toLowerCase() !== answer.toLowerCase())).slice(0, 3);
    return {
      word,
      type: 'translate' as const,
      direction,
      prompt: direction === 'en2zh' ? word.term_en : zhOf(word),
      answer,
      options: shuffle([answer, ...distractors]),
    };
  });
}

function startLevel(level: number): void {
  if (!isUnlocked(level) || level < 1 || level > levels.value.length) return;
  error.value = '';
  activeLevel.value = level;
  questions.value = buildQuestions(level - 1);
  qIndex.value = 0;
  input.value = '';
  selected.value = null;
  feedback.value = 'idle';
  finished.value = false;
  correctCount.value = 0;
  wrongItems.value = [];
  if (current.value?.type === 'translate' && current.value.direction === 'en2zh') speak(current.value.prompt);
}

function submitAnswer(value: string | null): void {
  const question = current.value;
  if (!question || feedback.value !== 'idle') return;
  const raw = (value ?? '').trim();
  if (question.type === 'spell' && raw.length === 0) return;
  const isCorrect = question.type === 'spell'
    ? raw.replace(/\s+/g, ' ').toLowerCase() === question.answer.replace(/\s+/g, ' ').toLowerCase()
    : raw === question.answer;
  selected.value = raw;
  if (isCorrect) {
    correctCount.value += 1;
    feedback.value = 'correct';
  } else {
    feedback.value = 'wrong';
    wrongItems.value = [...wrongItems.value, { word: question.word, answer: question.answer }];
  }
}

function nextQuestion(): void {
  if (feedback.value === 'idle') return;
  if (qIndex.value + 1 >= questions.value.length) {
    finishLevel();
    return;
  }
  qIndex.value += 1;
  input.value = '';
  selected.value = null;
  feedback.value = 'idle';
  if (current.value?.type === 'translate' && current.value.direction === 'en2zh') speak(current.value.prompt);
}

function finishLevel(): void {
  finished.value = true;
  const level = activeLevel.value;
  const accuracyValue = accuracy.value;
  const previousBest = bestOf(level) ?? 0;
  if (accuracyValue > previousBest) progress.value = {
    ...progress.value,
    best: { ...progress.value.best, [String(level)]: accuracyValue },
  };
  if (accuracyValue >= Math.round(PASS_RATE * 100) && level + 1 > progress.value.unlocked && level < levels.value.length) {
    progress.value = { ...progress.value, unlocked: level + 1 };
  }
  saveProgress();
}

function backToLevels(): void {
  activeLevel.value = 0;
  questions.value = [];
  finished.value = false;
  feedback.value = 'idle';
  selected.value = null;
  input.value = '';
}

function onEnter(): void {
  if (finished.value) return;
  if (feedback.value === 'idle') {
    if (current.value?.type === 'spell') submitAnswer(input.value);
  } else {
    nextQuestion();
  }
}

/* ================= 数据加载 ================= */
async function loadTerms(): Promise<void> {
  backToLevels();
  loadProgress();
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

onMounted(() => {
  void loadSubjects().then(() => {
    if (words.value.length === 0 && subjectCode.value) void loadTerms();
  });
});
</script>

<template>
  <section class="page word-quiz">
    <h1>单词考核</h1>
    <p class="muted small">
      闯关模式：选科目后从第 1 关开始，每关混合「翻译记忆」（英译中 / 中译英选择）和「拼写记忆」（看中文写英文）。正确率达到 80% 通过并解锁下一关。
    </p>

    <div class="card">
      <div class="quiz-head">
        <label class="quiz-field">
          科目
          <select v-model="subjectCode" class="input">
            <option v-if="subjects.length === 0" value="" disabled>暂无科目</option>
            <option v-for="subject in subjects" :key="subject.id" :value="subject.code">
              {{ subject.code }} · {{ subject.name_en }}
            </option>
          </select>
        </label>
        <span v-if="words.length > 0" class="small muted">
          共 {{ words.length }} 词 · {{ levels.length }} 关 · 已解锁 {{ Math.min(progress.unlocked, levels.length) }} 关
        </span>
      </div>
      <p v-if="loading" class="small muted">正在加载词汇…</p>
      <p v-else-if="subjectCode && words.length > 0 && words.length < MIN_WORDS" class="small muted">
        该科目带中文释义的词条不足 {{ MIN_WORDS }} 个，暂时不能开始考核。
      </p>
      <p v-if="error" class="badge bad">{{ error }}</p>
    </div>

    <!-- ================= 关卡列表 ================= -->
    <div v-if="activeLevel === 0" class="card">
      <p v-if="levels.length === 0" class="muted small">选科目后加载词汇，即可显示关卡。</p>
      <template v-else>
        <div class="level-grid">
          <button
            v-for="(levelWords, index) in levels"
            :key="index"
            class="level-btn"
            :class="{ locked: !isUnlocked(index + 1), done: bestOf(index + 1) !== null }"
            type="button"
            :disabled="!isUnlocked(index + 1)"
            @click="startLevel(index + 1)"
          >
            <span class="level-no">第 {{ index + 1 }} 关</span>
            <span class="small">
              {{ !isUnlocked(index + 1) ? '🔒 先通过上一关' : bestOf(index + 1) !== null ? `最佳 ${bestOf(index + 1)}%` : `${levelWords.length} 词` }}
            </span>
          </button>
        </div>
        <p class="small muted">关卡进度保存在当前浏览器；每关 {{ LEVEL_SIZE }} 个词，正确率 ≥ 80% 通过。</p>
      </template>
    </div>

    <!-- ================= 闯关答题 ================= -->
    <div v-else class="card">
      <div class="quiz-top">
        <button class="btn ghost" type="button" @click="backToLevels">← 返回关卡</button>
        <span class="small muted">第 {{ activeLevel }} 关 · 进度 {{ Math.min(qIndex + 1, questions.length) }} / {{ questions.length }} · 答对 {{ correctCount }}</span>
      </div>

      <div v-if="finished" class="quiz-result">
        <h2>{{ passed ? '🎉 闯关成功' : '😢 闯关失败' }} · 正确率 {{ accuracy }}%</h2>
        <p class="quiz-stars">{{ stars }}</p>
        <p class="small muted">{{ passed ? '已解锁下一关' : '正确率需要达到 80% 才能通过，再试一次吧。' }}</p>
        <div v-if="wrongItems.length > 0" class="quiz-review">
          <p class="small">错题回顾：</p>
          <ul class="plain-list">
            <li v-for="(item, index) in wrongItems" :key="index" class="small">
              <strong>{{ item.word.term_en }}</strong> — {{ zhOf(item.word) }}（正确答案：{{ item.answer }}）
            </li>
          </ul>
        </div>
        <div class="quiz-actions">
          <button
            v-if="passed && activeLevel < levels.length"
            class="btn primary"
            type="button"
            @click="startLevel(activeLevel + 1)"
          >下一关（第 {{ activeLevel + 1 }} 关）</button>
          <button class="btn" type="button" @click="startLevel(activeLevel)">重玩本关</button>
          <button class="btn ghost" type="button" @click="backToLevels">返回关卡列表</button>
        </div>
      </div>

      <template v-else-if="current">
        <div class="quiz-type">
          <span v-if="current.type === 'spell'">✍️ 拼写记忆 · 看中文写英文</span>
          <span v-else-if="current.direction === 'en2zh'">🌐 翻译记忆 · 英译中</span>
          <span v-else>🌐 翻译记忆 · 中译英</span>
        </div>

        <div class="quiz-prompt">
          <button
            v-if="current.type === 'translate' && current.direction === 'en2zh'"
            class="quiz-prompt-text"
            type="button"
            title="点击朗读"
            @click="speak(current.prompt)"
          >{{ current.prompt }}</button>
          <strong v-else class="quiz-prompt-text">{{ current.prompt }}</strong>
        </div>

        <!-- 拼写记忆：输入英文 -->
        <div v-if="current.type === 'spell'" class="quiz-spell">
          <input
            v-model="input"
            class="input quiz-input"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="请输入英文单词"
            :disabled="feedback !== 'idle'"
            @keyup.enter="onEnter"
          />
          <button
            class="btn primary"
            type="button"
            :disabled="feedback !== 'idle' || input.trim().length === 0"
            @click="submitAnswer(input)"
          >提交</button>
        </div>

        <!-- 翻译记忆：选择 -->
        <div v-else class="quiz-options">
          <button
            v-for="option in current.options"
            :key="option"
            class="quiz-option"
            :class="{
              correct: feedback !== 'idle' && option === current.answer,
              wrong: feedback === 'wrong' && option === selected,
            }"
            type="button"
            :disabled="feedback !== 'idle'"
            @click="submitAnswer(option)"
          >{{ option }}</button>
        </div>

        <div v-if="feedback !== 'idle'" class="quiz-feedback">
          <p class="small" :class="feedback === 'correct' ? 'quiz-ok' : 'quiz-bad'">
            {{ feedback === 'correct' ? '答对了！' : `答错了，正确答案：${current.answer}` }}
          </p>
          <button class="btn primary" type="button" @click="nextQuestion">
            {{ qIndex + 1 >= questions.length ? '查看结果' : '下一题' }}
          </button>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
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
  min-width: 220px;
}

.level-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}

.level-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: #fff;
  font: inherit;
  cursor: pointer;
  text-align: left;
}

.level-btn:hover:not(:disabled) {
  border-color: var(--brand, #1f5f66);
}

.level-btn.done {
  background: #e6f4f1;
  border-color: #2f9e8f;
}

.level-btn.locked {
  opacity: 0.55;
  cursor: not-allowed;
}

.level-no {
  font-weight: 700;
}

.quiz-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.quiz-type {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  background: #eef4f6;
  font-size: 0.82rem;
  margin-bottom: 12px;
}

.quiz-prompt {
  margin-bottom: 14px;
}

.quiz-prompt-text {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 1.8rem;
  font-weight: 700;
  color: var(--brand, #1f5f66);
  cursor: pointer;
  text-align: left;
}

strong.quiz-prompt-text {
  cursor: default;
}

.quiz-spell {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.quiz-input {
  flex: 1;
  min-width: 220px;
  font-size: 1.1rem;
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

.quiz-feedback {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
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

.quiz-result h2 {
  margin: 0 0 6px;
}

.quiz-stars {
  font-size: 1.4rem;
  margin: 0 0 6px;
}

.quiz-review {
  margin: 10px 0;
}

.quiz-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 12px;
}
</style>
