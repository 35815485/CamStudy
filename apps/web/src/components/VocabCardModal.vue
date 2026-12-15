<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api';
import PlayButton from './PlayButton.vue';
import SayTextButton from './SayTextButton.vue';

export interface VocabCardModalTerm {
  id: string;
  term_en: string;
  term_zh: string | null;
  ipa: string | null;
  pos: string | null;
  definition_en: string | null;
  definition_zh: string | null;
  subject_code: string | null;
  audio_url: string | null;
}

interface CardPair { en: string; zh: string }
interface CardFamily { word: string; zh: string }
interface VocabCard {
  examples: CardPair[];
  collocations: CardPair[];
  family: CardFamily[];
  tip: string;
  image_url: string | null;
}

const props = defineProps<{ term: VocabCardModalTerm }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const card = ref<VocabCard | null>(null);
const loading = ref(true);
const generating = ref(false);
const error = ref('');
const flipped = ref(false);

async function loadCard(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ card: VocabCard | null }>(`/vocab/${props.term.id}/card`);
    card.value = data.card;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function generate(): Promise<void> {
  if (generating.value) return;
  generating.value = true;
  error.value = '';
  try {
    const data = await api<{ card: VocabCard }>(`/vocab/${props.term.id}/card`, { method: 'POST', json: {} });
    card.value = data.card;
    flipped.value = true;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '生成失败';
  } finally {
    generating.value = false;
  }
}

onMounted(() => { void loadCard(); });
</script>

<template>
  <Teleport to="body">
    <div class="term-mask" @click="emit('close')">
      <div class="vocab-card-modal" @click.stop>
        <div class="term-card-head">
          <strong>卡片讲解</strong>
          <button class="term-close" type="button" aria-label="关闭" @click="emit('close')">×</button>
        </div>

        <!-- 正面 -->
        <div v-if="!flipped" class="flash-face flash-front">
          <div class="flash-word">{{ term.term_en }}</div>
          <div v-if="term.ipa" class="ipa">{{ term.ipa }}</div>
          <div v-if="term.pos || term.subject_code" class="muted small">
            {{ [term.pos, term.subject_code].filter(Boolean).join(' · ') }}
          </div>
          <p v-if="term.term_zh" class="flash-zh">{{ term.term_zh }}</p>
          <div class="btn-row">
            <PlayButton :text="term.term_en" :audio-url="term.audio_url" />
            <SayTextButton :text="term.term_en" label="读单词" />
            <button class="btn primary" type="button" @click="flipped = true">翻面看讲解</button>
          </div>
        </div>

        <!-- 背面 -->
        <div v-else class="flash-face flash-back">
          <div class="flash-head">
            <strong>{{ term.term_en }}</strong>
            <span v-if="term.ipa" class="ipa">{{ term.ipa }}</span>
            <button class="btn ghost small-btn" type="button" @click="flipped = false">翻回正面</button>
          </div>
          <p v-if="term.definition_en" class="small">{{ term.definition_en }}</p>
          <p v-if="term.definition_zh || term.term_zh" class="small muted">{{ term.definition_zh ?? term.term_zh }}</p>

          <img v-if="card?.image_url" :src="card.image_url" alt="插画" class="flash-img" />

          <p v-if="loading" class="muted small">加载讲解中…</p>
          <template v-else-if="card">
            <div v-if="card.examples.length" class="flash-section">
              <h4>例句</h4>
              <div v-for="(ex, i) in card.examples" :key="i" class="flash-ex">
                <p class="small">{{ ex.en }}</p>
                <p class="small muted">{{ ex.zh }}</p>
                <SayTextButton :text="ex.en" label="读例句" />
              </div>
            </div>
            <div v-if="card.collocations.length" class="flash-section">
              <h4>常用搭配</h4>
              <ul class="small">
                <li v-for="(item, i) in card.collocations" :key="i"><strong>{{ item.en }}</strong> — {{ item.zh }}</li>
              </ul>
            </div>
            <div v-if="card.family.length" class="flash-section">
              <h4>词族</h4>
              <ul class="small">
                <li v-for="(item, i) in card.family" :key="i"><strong>{{ item.word }}</strong> — {{ item.zh }}</li>
              </ul>
            </div>
            <div v-if="card.tip" class="flash-section">
              <h4>记忆提示</h4>
              <p class="small">{{ card.tip }}</p>
            </div>
          </template>
          <template v-else-if="!generating">
            <p class="muted small">这个词还没有卡片讲解（例句、搭配、词族、记忆提示）。</p>
            <button class="btn primary" type="button" @click="generate">生成卡片讲解</button>
          </template>
          <p v-if="generating" class="muted small">正在用 AI 生成讲解…</p>
          <p v-if="error" class="badge bad">{{ error }}</p>
        </div>
      </div>
    </div>
  </Teleport>
</template>
