<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { langMode, showEn, showZh } from '../lib/i18n';

interface CommandWord {
  key: string;
  word_en: string;
  word_zh: string;
  requirement_en: string;
  requirement_zh: string;
  marks_hint: string | null;
  source: string;
  question_count: number;
}

interface CommandWordStat {
  command_word: string;
  attempted: number;
  wrong: number;
  accuracy: number;
}

interface CommandWordQuestion {
  id: string;
  stem_en: string;
  stem_zh: string;
  subject_id: string;
  question_type: string;
  marks_max: number;
}

const words = ref<CommandWord[]>([]);
const stats = ref<CommandWordStat[]>([]);
const loading = ref(false);
const error = ref('');
const activeKey = ref('');
const questions = ref<CommandWordQuestion[]>([]);

const statMap = computed(() => {
  const map = new Map<string, CommandWordStat>();
  for (const item of stats.value) map.set(item.command_word, item);
  return map;
});

const sourceLabel: Record<string, string> = {
  general: '通用释义',
  custom: '人工改写',
  official: '官方原文',
};

async function loadStats(): Promise<void> {
  try {
    const data = await api<{ stats: CommandWordStat[] }>('/me/command-words/stats');
    stats.value = data.stats ?? [];
  } catch {
    // 统计失败不影响词表展示
    stats.value = [];
  }
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ words: CommandWord[] }>('/command-words');
    words.value = data.words ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function toggle(key: string): Promise<void> {
  if (activeKey.value === key) {
    activeKey.value = '';
    questions.value = [];
    return;
  }
  activeKey.value = key;
  questions.value = [];
  try {
    const data = await api<{ questions: CommandWordQuestion[] }>(`/command-words/${key}`);
    questions.value = data.questions ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载题目失败';
  }
}

onMounted(() => {
  void load();
  void loadStats();
});
</script>

<template>
  <section class="page">
    <h1>Command word 专项</h1>
    <p class="muted small">
      剑桥题干开头的指令词决定答题方式：Describe 只写特征，Explain 必须给原因。点开词卡可看它对应的已审核题目。
    </p>

    <div class="card">
      <p v-if="error" class="badge bad">{{ error }}</p>
      <p v-if="loading" class="small muted">加载中…</p>
      <p v-else class="small muted">共 {{ words.length }} 个 command word</p>
    </div>

    <div class="vocab-grid">
      <div v-for="word in words" :key="word.key" class="card vocab-card">
        <div class="vocab-head">
          <strong>{{ word.word_en }}</strong>
          <span class="chip small">{{ word.word_zh }}</span>
          <span class="badge warn small">{{ sourceLabel[word.source] ?? word.source }}</span>
        </div>

        <p v-if="showEn(langMode)" class="small">{{ word.requirement_en }}</p>
        <p v-if="showZh(langMode)" class="small muted">{{ word.requirement_zh }}</p>
        <p v-if="word.marks_hint" class="small muted">分值提示：{{ word.marks_hint }}</p>

        <p class="small muted">
          已审核题目 {{ word.question_count }} 道
          <template v-if="statMap.get(word.key)">
            · 我的正确率 {{ statMap.get(word.key)!.accuracy }}%（{{ statMap.get(word.key)!.attempted }} 题，
            错 {{ statMap.get(word.key)!.wrong }}）
          </template>
          <template v-else> · 暂无作答记录</template>
        </p>

        <div class="btn-row">
          <button class="btn ghost" type="button" @click="toggle(word.key)">
            {{ activeKey === word.key ? '收起题目' : '查看题目' }}
          </button>
        </div>

        <div v-if="activeKey === word.key" class="command-word-questions">
          <p v-if="questions.length === 0" class="small muted">该指令词下暂无已审核题目。</p>
          <div v-for="item in questions" :key="item.id" class="command-word-question highlight-zone">
            <p class="small">{{ item.stem_en }}</p>
            <p class="small muted">{{ item.stem_zh }}</p>
            <p class="small muted">
              {{ item.subject_id }} · {{ item.question_type }} · {{ item.marks_max }} 分
            </p>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.command-word-questions {
  margin-top: 8px;
  border-top: 1px dashed var(--border, #ddd);
  padding-top: 8px;
}
.command-word-question + .command-word-question {
  margin-top: 8px;
}
</style>
