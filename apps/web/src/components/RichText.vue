<script setup lang="ts">
import { computed } from 'vue';
import katex from 'katex';
import TermText from './TermText.vue';

const props = defineProps<{ text?: string | null }>();

interface Part {
  type: 'text' | 'math' | 'block';
  value: string;
}

const parts = computed<Part[]>(() => {
  const text = props.text ?? '';
  if (!text) return [];
  const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+\$)/g;
  const result: Part[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(regex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) result.push({ type: 'text', value: text.slice(lastIndex, index) });
    const token = match[0];
    if (token.startsWith('$$')) result.push({ type: 'block', value: token.slice(2, -2) });
    else result.push({ type: 'math', value: token.slice(1, -1) });
    lastIndex = index + token.length;
  }
  if (lastIndex < text.length) result.push({ type: 'text', value: text.slice(lastIndex) });
  return result;
});

/** KaTeX 渲染（只渲染 $...$ 数学片段，其余文本走划词组件） */
function renderMath(value: string, display: boolean): string {
  try {
    return katex.renderToString(value, { displayMode: display, throwOnError: false });
  } catch {
    return value;
  }
}
</script>

<template>
  <div class="rich-text">
    <template v-for="(part, index) in parts" :key="index">
      <div v-if="part.type === 'block'" class="math-block" v-html="renderMath(part.value, true)" />
      <span v-else-if="part.type === 'math'" class="math-inline" v-html="renderMath(part.value, false)" />
      <TermText v-else :text="part.value" />
    </template>
    <span v-if="props.text && !props.text.trim()" class="muted">（暂无讲解）</span>
  </div>
</template>
