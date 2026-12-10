<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import PlayButton from './PlayButton.vue';

type ReviewMode = 'listen' | 'spell' | 'flashcard';
type VocabRating = 'again' | 'hard' | 'good' | 'easy';

interface DueVocab {
  review_id: string;
  vocab_id: string;
  term_en: string;
  term_zh: string | null;
  ipa: string | null;
  definition_zh: string | null;
  definition_en: string | null;
  subject_code: string | null;
  audio_url: string | null;
  fsrs_reps: number;
  fsrs_lapses: number;
  due_at: string | null;
}

const props = defineProps<{ mode: ReviewMode; limit?: number }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const queue = ref<DueVocab[]>([]);
const cursor = ref(0);
const loading = ref(true);
const error = ref('');
const done = ref(false);
const stats = ref({ total: 0, correct: 0 });
const showZh = ref(false);

// spell 模式
const spellInput = ref('');
const spellResult = ref<'pending' | 'correct' | 'wrong'>('pending');
const showAnswer = ref(false);

// listen 模式
const listenOptions = ref<string[]>([]);
const listenAnswer = ref<string | null>(null);

const current = computed(() => queue.value[cursor.value] ?? null);

onMounted(async () => {
  try {
    const n = props.limit ?? 20;
    const data = await api<{ due: DueVocab[] }>(`/vocab/reviews/due?limit=${n}`);
    queue.value = data.due ?? [];
    // listen 模式先准备选项（随机从 queue 里选 4 个 definition_zh）
    if (props.mode === 'listen') {
      buildListenOptions();
    }
    stats.value.total = queue.value.length;
    if (queue.value.length === 0) done.value = true;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载复习队列失败';
  } finally {
    loading.value = false;
  }
});

function buildListenOptions(): void {
  if (!current.value) return;
  const pool = queue.value.map((v) => v.definition_zh ?? v.term_zh ?? v.term_en);
  // 当前词的中文释义放进去
  const correct = current.value.definition_zh ?? current.value.term_zh ?? current.value.term_en;
  const distractorPool = pool.filter((d) => d !== correct);
  const distractors = shuffle(distractorPool).slice(0, 3);
  listenOptions.value = shuffle([correct, ...distractors]);
}

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function rate(rating: VocabRating): Promise<void> {
  if (!current.value) return;
  try {
    await api(`/vocab/reviews/${current.value.vocab_id}`, {
      method: 'POST',
      json: { rating },
    });
    if (rating !== 'again') stats.value.correct++;
  } catch {
    // 忽略错误，不阻塞复习
  }
  // 下一题
  cursor.value++;
  spellInput.value = '';
  spellResult.value = 'pending';
  showAnswer.value = false;
  listenAnswer.value = null;
  if (cursor.value >= queue.value.length) {
    done.value = true;
  } else if (props.mode === 'listen') {
    buildListenOptions();
  }
}

// flashcard 模式
function flashKnow(): void { rate('good'); }
function flashForgot(): void { rate('again'); }

// spell 模式
function spellCheck(): void {
  if (!current.value) return;
  const input = spellInput.value.trim().toLowerCase();
  const target = current.value.term_en.trim().toLowerCase();
  if (input === target) {
    spellResult.value = 'correct';
    stats.value.correct++;
  } else {
    spellResult.value = 'wrong';
    showAnswer.value = true;
  }
}
function spellNext(): void {
  void rate(spellResult.value === 'correct' ? 'good' : 'again');
}

// listen 模式
function listenPick(opt: string): void {
  if (!current.value) return;
  if (listenAnswer.value) return;
  const correct = current.value.definition_zh ?? current.value.term_zh ?? current.value.term_en;
  listenAnswer.value = opt;
  if (opt === correct) {
    stats.value.correct++;
  }
  // 延迟调用 rate，让用户看到对/错
  setTimeout(() => {
    void rate(opt === correct ? 'good' : 'again');
  }, 900);
}
</script>

<template>
  <div class="review-overlay">
    <div class="review-box">
      <!-- 头部 -->
      <div class="review-head">
        <span class="review-title">
          {{ mode === 'listen' ? '🔊 听音辨义' : mode === 'spell' ? '✏️ 中译英拼写' : '📖 快速认词' }}
        </span>
        <span class="progress">{{ cursor + 1 }} / {{ queue.length }}</span>
        <button class="btn ghost small-btn" @click="emit('close')">✕ 关闭</button>
      </div>

      <!-- 加载中 -->
      <p v-if="loading" class="muted">加载复习队列中…</p>
      <p v-if="error" class="badge bad">{{ error }}</p>

      <!-- 全部做完 -->
      <div v-if="done && !loading" class="review-done">
        <h2>🎉 完成复习！</h2>
        <p>共 {{ stats.total }} 个词，记住 {{ stats.correct }} 个</p>
        <p class="muted small">遗忘曲线（FSRS）已自动更新下次复习时间</p>
        <button class="btn primary" @click="emit('close')">回到词汇表</button>
      </div>

      <!-- Flashcard 模式 -->
      <div v-else-if="mode === 'flashcard' && current" class="flashcard">
        <div class="flash-term">
          {{ current.term_en }}
          <span v-if="current.ipa" class="ipa">{{ current.ipa }}</span>
          <PlayButton :text="current.term_en" :audio-url="current.audio_url" />
        </div>
        <p v-if="showZh" class="flash-def">{{ current.term_zh }}<span v-if="current.definition_zh"> · {{ current.definition_zh }}</span></p>
        <button class="btn ghost" @click="showZh = !showZh">{{ showZh ? '收起释义' : '看释义' }}</button>
        <div class="flash-actions">
          <button class="btn danger" @click="flashForgot">❌ 忘记</button>
          <button class="btn success" @click="flashKnow">✅ 记住了</button>
        </div>
      </div>

      <!-- Spell 模式 -->
      <div v-else-if="mode === 'spell' && current" class="spell-mode">
        <p class="spell-cue">{{ current.term_zh }} <span v-if="current.definition_zh" class="muted small">· {{ current.definition_zh }}</span></p>
        <input
          v-model="spellInput"
          class="input spell-input"
          placeholder="输入英文单词"
          :disabled="spellResult !== 'pending'"
          @keyup.enter="spellResult === 'pending' ? spellCheck() : spellNext()"
        />
        <div v-if="spellResult === 'pending'" class="btn-row">
          <button class="btn primary" @click="spellCheck">检查</button>
        </div>
        <div v-else class="spell-feedback">
          <p v-if="spellResult === 'correct'" class="badge good">✅ 拼写正确！</p>
          <p v-else class="badge bad">
            ❌ 正确答案：<strong>{{ current.term_en }}</strong>
          </p>
          <button class="btn" @click="spellNext">下一题 →</button>
        </div>
      </div>

      <!-- Listen 模式 -->
      <div v-else-if="mode === 'listen' && current" class="listen-mode">
        <div class="listen-audio">
          <PlayButton :text="current.term_en" :audio-url="current.audio_url" :big="true" />
          <p class="muted small">听发音，选出正确释义</p>
        </div>
        <div class="listen-options">
          <button
            v-for="(opt, i) in listenOptions"
            :key="i"
            class="btn listen-opt"
            :class="{
              correct: listenAnswer && opt === (current.definition_zh ?? current.term_zh),
              wrong: listenAnswer === opt && opt !== (current.definition_zh ?? current.term_zh),
            }"
            :disabled="!!listenAnswer"
            @click="listenPick(opt)"
          >
            {{ opt }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
