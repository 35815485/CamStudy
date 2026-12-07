<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api';

interface HealthPayload {
  status: string;
  service: string;
  env: string;
  time: string;
}

const health = ref<HealthPayload | null>(null);
const error = ref('');

onMounted(async () => {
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

    <div class="card">
      <h2>接口连通性</h2>
      <p v-if="health">
        <span class="badge ok">200</span>
        {{ health.service }} · {{ health.env }} · {{ health.time }}
      </p>
      <p v-else-if="error" class="badge bad">{{ error }}</p>
      <p v-else>检测中…</p>
    </div>
  </section>
</template>
