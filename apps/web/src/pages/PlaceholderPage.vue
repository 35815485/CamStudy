<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';

const route = useRoute();
const title = computed(() => String(route.meta.title ?? '页面'));
</script>

<template>
  <section class="page">
    <h1>{{ title }}</h1>
    <p class="muted">该页面将在阶段 1 的对应任务中实现。</p>
  </section>
</template>
