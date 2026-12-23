<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api';
import VocabReviewMode from '../components/VocabReviewMode.vue';

interface HealthPayload {
  status: string;
  service: string;
  env: string;
  time: string;
}

const health = ref<HealthPayload | null>(null);
const error = ref('');

/** 今日复习 */
const dueCount = ref<number | null>(null);
const reviewOpen = ref(false);
const reviewMode = ref<'listen' | 'spell' | 'flashcard'>('flashcard');

async function loadDueCount(): Promise<void> {
  try {
    const all = await api<{ due: unknown[] }>('/vocab/reviews/due?limit=200');
    dueCount.value = (all.due ?? []).length;
  } catch {
    dueCount.value = 0;
  }
}

function openReview(mode: 'listen' | 'spell' | 'flashcard'): void {
  reviewMode.value = mode;
  reviewOpen.value = true;
}

onMounted(async () => {
  void loadDueCount();
  try {
    health.value = await api<HealthPayload>('/health');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '请求失败';
  }
});
</script>

<template>
  <section class="page">
    <h1>CamStudy</h1>
    <p class="muted">剑桥 IGCSE / AS / A Level 自学与备考平台 · 阶段 1 骨架</p>

    <!-- ============ 今日复习入口卡片 ============ -->
    <div v-if="dueCount !== null" class="card due-card">
      <div class="due-left">
        <div class="due-num">{{ dueCount }}</div>
        <div class="due-label">📌 今日待复习词汇</div>
      </div>
      <div class="due-btns">
        <button
          v-if="dueCount > 0"
          class="btn"
          type="button"
          @click="openReview('flashcard')"
        >📖 快速认词</button>
        <button
          v-if="dueCount > 0"
          class="btn"
          type="button"
          @click="openReview('spell')"
        >✏️ 中译英拼写</button>
        <button
          v-if="dueCount > 0"
          class="btn"
          type="button"
          @click="openReview('listen')"
        >🔊 听音辨义</button>
        <span v-else class="muted small">🎉 今天没有到期复习！继续保持～</span>
      </div>
    </div>

    <div class="card">
      <h2>快速入口</h2>
      <div class="btn-row">
        <RouterLink class="btn" to="/docs">📄 我的教材 / 文档</RouterLink>
        <RouterLink class="btn" to="/vocab">📖 词汇表</RouterLink>
        <RouterLink class="btn" to="/subjects">📚 科目大纲</RouterLink>
      </div>
      <p class="muted small">大纲、题目、文档里的英文都可以划词发音、翻译和保存；生词卡片可看讲解和例句。</p>
    </div>

    <div class="card">
      <h2>接口连通性</h2>
      <p v-if="health">
        <span class="badge ok">200</span>
        {{ health.service }} · {{ health.env }} · {{ health.time }}
      </p>
      <p v-else-if="error" class="badge bad">{{ error }}</p>
      <p v-else>检测中…</p>
    </div>

    <VocabReviewMode
      v-if="reviewOpen"
      :mode="reviewMode"
      :limit="30"
      @close="reviewOpen = false; void loadDueCount();"
    />
  </section>
</template>
