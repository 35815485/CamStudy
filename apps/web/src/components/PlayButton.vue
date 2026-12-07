<script setup lang="ts">
import { ref } from 'vue';
import { speak } from '../lib/speech';

const props = defineProps<{
  text: string;
  audioUrl?: string | null;
  label?: string;
  rate?: number;
}>();

const state = ref<'idle' | 'mp3' | 'speech' | 'silent'>('idle');
let timer: number | undefined;

async function onClick(): Promise<void> {
  const result = await speak(props.text, props.audioUrl ?? null, props.rate ?? 1);
  state.value = result;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => (state.value = 'idle'), 1200);
}
</script>

<template>
  <button class="play-btn" type="button" :title="audioUrl ? '播放 mp3 音频' : '无 mp3，使用浏览器朗读（en-GB）'" @click="onClick">
    <span class="play-icon" aria-hidden="true">▶</span>
    {{ label ?? '发音' }}
    <span v-if="state === 'mp3'" class="play-hint">mp3</span>
    <span v-else-if="state === 'speech'" class="play-hint">en-GB</span>
    <span v-else-if="state === 'silent'" class="play-hint">无可用音频</span>
  </button>
</template>
