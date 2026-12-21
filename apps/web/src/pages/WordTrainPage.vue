<script setup lang="ts">
/**
 * 词汇训练（/word-train）：词汇类训练入口。
 * 每个子项都直接跳到对应的页面，方便在下拉菜单里快速切换。
 */
import { RouterLink } from 'vue-router';

const entries = [
  { to: '/vocab', label: '📖 词汇表', desc: '查词、加入生词本、快速复习' },
  { to: '/wordbook', label: '🔖 生词本', desc: '查看并复习已加入的词' },
  { to: '/word-memory', label: '🏆 单词记忆', desc: '卡片速记与配对消消乐' },
  { to: '/word-quiz', label: '✍️ 单词考核', desc: '拼写 / 发音 / 翻译测验' },
];
</script>

<template>
  <section class="page word-train">
    <h1>词汇训练</h1>
    <p class="muted small">
      词汇类功能都在这里：词汇表、生词本、单词记忆、单词考核。点下面任意一个进入。
    </p>

    <div class="grid">
      <RouterLink v-for="item in entries" :key="item.to" :to="item.to" class="card train-card">
        <h2>{{ item.label }}</h2>
        <p class="muted small">{{ item.desc }}</p>
        <span class="muted small">进入 →</span>
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 12px;
}
.train-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.train-card h2 {
  margin: 0;
  font-size: 1.05rem;
}
</style>