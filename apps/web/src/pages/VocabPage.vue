<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api';
import { langMode, showEn, showZh } from '../lib/i18n';
import { downloadCsv } from '../lib/csv';
import PlayButton from '../components/PlayButton.vue';

interface VocabTerm {
  id: string;
  term_en: string;
  term_zh: string | null;
  ipa: string | null;
  pos: string | null;
  definition_en: string | null;
  definition_zh: string | null;
  subject_code: string | null;
  translation_status: string;
  status: string;
  audio_status: string;
  audio_url: string | null;
}

const terms = ref<VocabTerm[]>([]);
const keyword = ref('');
const subjectCode = ref('');
const codes = ref<string[]>([]);
const loading = ref(false);
const error = ref('');
const message = ref('');

async function loadSubjects(): Promise<void> {
  const data = await api<{ subjects: Array<{ code: string }> }>('/subjects');
  codes.value = (data.subjects ?? []).map((item) => item.code);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams();
    if (keyword.value.trim()) query.set('q', keyword.value.trim());
    if (subjectCode.value) query.set('subject_code', subjectCode.value);
    const data = await api<{ vocab: VocabTerm[] }>(`/vocab?${query.toString()}`);
    terms.value = data.vocab ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function bookmark(term: VocabTerm): Promise<void> {
  try {
    await api(`/vocab/${term.id}/bookmark`, { method: 'POST' });
    message.value = `已加入生词本：${term.term_en}`;
  } catch (e) {
    message.value = e instanceof Error ? e.message : '加入失败';
  }
}

function exportCsv(): void {
  downloadCsv(`vocabulary-${new Date().toISOString().slice(0, 10)}.csv`, [
    ['term_en', 'term_zh', 'ipa', 'definition_en', 'definition_zh', 'subject_code'],
    ...terms.value.map((term) => [
      term.term_en,
      term.term_zh,
      term.ipa,
      term.definition_en,
      term.definition_zh,
      term.subject_code,
    ]),
  ]);
}

onMounted(() => {
  void loadSubjects();
  void load();
});
</script>

<template>
  <section class="page">
    <h1>词汇表</h1>
    <p class="muted small">只展示已校对（approved）词条；有 mp3 播 mp3，没有则用浏览器 en-GB 朗读。</p>

    <div class="card">
      <div class="form-grid">
        <label>
          搜索
          <input v-model="keyword" class="input" type="search" placeholder="英文或中文" @keyup.enter="load" />
        </label>
        <label>
          科目
          <select v-model="subjectCode" class="input" @change="load">
            <option value="">全部</option>
            <option v-for="code in codes" :key="code" :value="code">{{ code }}</option>
          </select>
        </label>
        <label>
          &nbsp;
          <button class="btn" type="button" :disabled="loading" @click="load">{{ loading ? '加载中…' : '查询' }}</button>
          <button class="btn ghost" type="button" :disabled="terms.length === 0" @click="exportCsv">导出 CSV</button>
        </label>
      </div>
      <p v-if="error" class="badge bad">{{ error }}</p>
      <p v-if="message" class="small muted">{{ message }}</p>
    </div>

    <p class="small muted">共 {{ terms.length }} 个词条</p>
    <div class="vocab-grid">
      <div v-for="term in terms" :key="term.id" class="card vocab-card">
        <div class="vocab-head">
          <strong>{{ term.term_en }}</strong>
          <span v-if="term.ipa" class="ipa">{{ term.ipa }}</span>
          <span v-if="term.subject_code" class="chip small">{{ term.subject_code }}</span>
          <span v-if="term.translation_status === 'machine'" class="badge warn">参考译文</span>
        </div>
        <p v-if="showEn(langMode)" class="small">{{ term.definition_en }}</p>
        <p v-if="showZh(langMode)" class="small muted">
          {{ term.term_zh }}<span v-if="term.definition_zh"> · {{ term.definition_zh }}</span>
        </p>
        <div class="btn-row">
          <PlayButton :text="term.term_en" :audio-url="term.audio_url" />
          <button class="btn ghost" type="button" @click="bookmark(term)">加入生词本</button>
        </div>
      </div>
    </div>
  </section>
</template>
