<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import TermText from '../components/TermText.vue';
import SayTextButton from '../components/SayTextButton.vue';

interface DocSummary {
  id: string;
  title: string;
  char_count: number;
  created_at: string;
  updated_at: string;
}

interface DocDetail extends DocSummary {
  content: string;
}

const docs = ref<DocSummary[]>([]);
const current = ref<DocDetail | null>(null);
const loading = ref(false);
const busy = ref(false);
const error = ref('');
const message = ref('');
const newTitle = ref('');
const newContent = ref('');

const paragraphs = computed(() => {
  const content = current.value?.content ?? '';
  return content
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 0);
});

async function loadDocs(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ docs: DocSummary[] }>('/docs');
    docs.value = data.docs ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function openDoc(id: string): Promise<void> {
  error.value = '';
  try {
    const data = await api<{ doc: DocDetail }>(`/docs/${id}`);
    current.value = data.doc;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '打开失败';
  }
}

async function readFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > 300000) {
    error.value = '文件太大（超过 300 KB），请拆分后再上传';
    input.value = '';
    return;
  }
  try {
    const text = await file.text();
    newContent.value = text;
    if (!newTitle.value.trim()) newTitle.value = file.name.replace(/\.[^.]+$/, '');
    message.value = `已读取 ${file.name}，确认后点「保存文档」`;
  } catch {
    error.value = '读取文件失败，请改用粘贴文本';
  }
  input.value = '';
}

async function saveDoc(): Promise<void> {
  const content = newContent.value.trim();
  if (!content) {
    error.value = '请先粘贴文本或上传 txt / md 文件';
    return;
  }
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    const data = await api<{ doc: DocDetail }>('/docs', {
      method: 'POST',
      json: { title: newTitle.value.trim(), content },
    });
    newTitle.value = '';
    newContent.value = '';
    message.value = '已保存';
    await loadDocs();
    current.value = data.doc;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    busy.value = false;
  }
}

async function removeDoc(doc: DocSummary): Promise<void> {
  if (!window.confirm(`删除「${doc.title}」？`)) return;
  try {
    await api(`/docs/${doc.id}`, { method: 'DELETE' });
    if (current.value?.id === doc.id) current.value = null;
    await loadDocs();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败';
  }
}

onMounted(() => { void loadDocs(); });
</script>

<template>
  <section class="page">
    <h1>我的教材 / 文档</h1>
    <p class="muted small">上传 txt / md 或粘贴英文文本。阅读时划词可发音、翻译、存进词汇表；每段右侧可朗读整段。</p>

    <div class="card">
      <h2>新增文档</h2>
      <div class="form-grid">
        <label>
          标题
          <input v-model="newTitle" class="input" type="text" placeholder="例如：Chapter 3 Forces" maxlength="120" />
        </label>
        <label>
          选择文件（txt / md）
          <input class="input" type="file" accept=".txt,.md,.markdown,text/plain,text/markdown" @change="readFile" />
        </label>
      </div>
      <label>
        或直接粘贴文本
        <textarea v-model="newContent" class="input textarea" rows="6" placeholder="Paste English text here…" />
      </label>
      <div class="btn-row">
        <button class="btn primary" type="button" :disabled="busy" @click="saveDoc">{{ busy ? '保存中…' : '保存文档' }}</button>
        <span v-if="message" class="small muted">{{ message }}</span>
      </div>
      <p v-if="error" class="badge bad">{{ error }}</p>
    </div>

    <div class="card">
      <h2>我的文档（{{ docs.length }}）</h2>
      <p v-if="loading" class="muted small">加载中…</p>
      <p v-else-if="docs.length === 0" class="muted small">还没有文档。</p>
      <ul v-else class="doc-list">
        <li v-for="doc in docs" :key="doc.id" class="doc-item">
          <button class="doc-open" type="button" :class="{ active: current?.id === doc.id }" @click="openDoc(doc.id)">
            <strong>{{ doc.title }}</strong>
            <span class="muted small">{{ doc.char_count }} 字符 · {{ doc.updated_at }}</span>
          </button>
          <button class="btn ghost danger small-btn" type="button" @click="removeDoc(doc)">删除</button>
        </li>
      </ul>
    </div>

    <div v-if="current" class="card doc-reader">
      <div class="doc-reader-head">
        <h2>{{ current.title }}</h2>
        <SayTextButton v-if="paragraphs.length === 1" :text="paragraphs[0] as string" label="朗读全文" />
      </div>
      <div v-for="(para, index) in paragraphs" :key="index" class="doc-para highlight-zone">
        <p class="doc-para-text"><TermText :text="para" /></p>
        <SayTextButton :text="para" label="朗读" />
      </div>
    </div>
  </section>
</template>
