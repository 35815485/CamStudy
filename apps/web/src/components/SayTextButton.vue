<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { ensureVoicesLoaded, speak, stopSpeaking } from '../lib/speech';

const props = defineProps<{
  text: string;
  /** 按钮文字 */
  label?: string;
  /** 速度，0.8 到 1.2 */
  rate?: number;
  disabled?: boolean;
}>();

const state = ref<'idle' | 'speaking' | 'silent'>('idle');
const error = ref('');
const isBusy = computed<boolean>(() => state.value === 'speaking');

/** 浏览器朗读结束后才回到 idle；没有结束事件，用超时兜底 */
let endTimer: number | undefined;

function reset(): void {
  if (endTimer) window.clearTimeout(endTimer);
  endTimer = undefined;
}

async function onClick(): Promise<void> {
  const text = props.text.trim();
  if (!text) return;
  stopSpeaking();
  error.value = '';
  reset();
  state.value = 'speaking';
  await ensureVoicesLoaded();
  const result = await speak(text, null, props.rate ?? 1);
  if (result === 'silent') {
    state.value = 'silent';
    error.value = '这台设备没有可用语音，无法朗读';
    return;
  }
  // 没有朗读结束事件：用 20 秒超时收起“朗读中”，用户再次点击会 stopSpeaking()
  endTimer = window.setTimeout(() => {
    if (state.value === 'speaking') {
      state.value = 'idle';
      error.value = '';
    }
  }, 20000);
}

onBeforeUnmount(() => {
  stopSpeaking();
  reset();
});
</script>

<template>
  <button
    class="say-btn"
    type="button"
    :disabled="disabled || !text.trim()"
    :title="error || '用浏览器语音朗读这段文字'"
    @click="onClick"
  >
    <span class="say-icon" aria-hidden="true">{{ state === 'speaking' ? '⏸' : '🔊' }}</span>
    <span>{{ label ?? '朗读整句' }}</span>
    <span v-if="state === 'speaking'" class="muted small">朗读中…</span>
    <span v-else-if="state === 'silent'" class="muted small">无可用语音</span>
  </button>
</template>
