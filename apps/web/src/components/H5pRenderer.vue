<template>
  <div class="h5p-wrapper">
    <!-- 加载中 -->
    <n-spin v-if="loading" size="large" class="h5p-spin">
      <template #description>
        <span>加载 H5P 互动组件中...</span>
      </template>
    </n-spin>

    <!-- 错误 -->
    <div v-else-if="error" class="h5p-error">
      <n-alert type="error" :closable="false">
        {{ error }}
      </n-alert>
      <n-button class="mt-2" size="small" @click="initH5P">重试</n-button>
    </div>

    <!-- H5P 容器 -->
    <div v-else ref="containerRef" class="h5p-container" :data-h5p-id="contentId"></div>

    <!-- 工具栏 -->
    <div v-if="!loading && !error" class="h5p-toolbar">
      <n-button-group size="small">
        <n-button @click="restart" :disabled="!contentId">重新开始</n-button>
        <n-button @click="toggleSolutions" :disabled="!h5pInstance">
          {{ showSolutions ? '隐藏答案' : '显示答案' }}
        </n-button>
      </n-button-group>
      <div v-if="currentScore !== null" class="h5p-score">
        得分：<strong>{{ currentScore }}</strong>{{ maxScore !== null ? ` / ${maxScore}` : '' }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import { NSpin, NAlert, NButton, NButtonGroup } from 'naive-ui';
import { api } from '../api';

/**
 * H5P 互动组件渲染器。
 * 内容获取流程（对齐 SPEC §1.2 + P4-E R2 存储规则）：
 *   1. GET /h5p/content/:id → 元数据（含 content_url，指向 Worker 代理端点）
 *   2. GET content_url → Worker 代理 R2 流，返回 content.json
 * 渲染方案：H5P Standalone（CDN 动态加载 JS + CSS），纯 JSON 配置模式。
 */

const props = defineProps<{
  /** 后端 H5P 内容 ID（自动走 GET → 拉 content_url → 拉 content.json） */
  contentId?: string;
  /** 直接传入 content.json（绕过后端，用于 admin 预览等场景） */
  contentJson?: string;
  /** library 类型（如 H5P.ImageHotspotQuestion）—— 仅 contentJson 直传时需要 */
  library?: string;
  /** 不自动初始化 */
  lazy?: boolean;
}>();

const emit = defineEmits<{
  (e: 'completed', payload: { score?: number; maxScore?: number; xapi: string }): void;
  (e: 'score', payload: { score: number; maxScore: number | null }): void;
  (e: 'ready'): void;
}>();

const containerRef = ref<HTMLDivElement | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const showSolutions = ref(false);
const currentScore = ref<number | null>(null);
const maxScore = ref<number | null>(null);

let h5pInstance: any = null;

// CDN：H5P Standalone Player（与 H5P Hub 生态解耦，自包含 9 种常用 library runtime）
const H5P_JS_URL = 'https://cdn.jsdelivr.net/npm/@lumieducation/h5p-standalone@3.8.1/dist/h5p-standalone.js';
const H5P_CSS_URL = 'https://cdn.jsdelivr.net/npm/@lumieducation/h5p-standalone@3.8.1/dist/styles/h5p.css';

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('H5P 脚本加载失败'));
    document.head.appendChild(script);
  });
}

function loadStylesheet(href: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`link[href="${href}"]`)) { resolve(); return; }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve();
    link.onerror = () => reject(new Error('H5P 样式加载失败'));
    document.head.appendChild(link);
  });
}

async function ensureH5P(): Promise<void> {
  await Promise.all([loadStylesheet(H5P_CSS_URL), loadScript(H5P_JS_URL)]);
}

function cleanup(): void {
  if (h5pInstance && typeof h5pInstance.remove === 'function') {
    try { h5pInstance.remove(); } catch { /* ignore */ }
  }
  if (containerRef.value) containerRef.value.innerHTML = '';
  h5pInstance = null;
}

/** 核心渲染：拿 contentJson + library → 调 H5P.newRunnable */
async function render(): Promise<void> {
  loading.value = true;
  error.value = null;
  currentScore.value = null;
  maxScore.value = null;
  showSolutions.value = false;

  try {
    await ensureH5P();

    let jsonStr = props.contentJson;
    let lib = props.library;

    // 路径 A：contentId 模式 → 后端代理 R2 content.json
    if (!jsonStr && props.contentId) {
      const meta = await api<{
        item: { library: string; content_url: string | null };
      }>(`/h5p/content/${props.contentId}`);

      lib = meta.item.library;
      if (!meta.item.content_url) {
        throw new Error('该 H5P 内容暂未就绪（content_url 缺失）');
      }
      // 直接 fetch Worker 代理端点（credentials include → 复用 Cookie 鉴权）
      const resp = await fetch(meta.item.content_url, { credentials: 'include' });
      if (!resp.ok) throw new Error(`content.json 请求失败（HTTP ${resp.status}）`);
      jsonStr = await resp.text();
    }

    if (!jsonStr || !lib) {
      throw new Error('缺少 contentJson 或 library 参数');
    }

    await nextTick();
    if (!containerRef.value) throw new Error('H5P 容器未就绪');

    const contentData = JSON.parse(jsonStr);
    const H5P = (window as any).H5P;
    if (!H5P) throw new Error('H5P 全局对象未找到，请检查 CDN 加载');

    const contentJsonObject = {
      library: lib,
      params: {
        params: contentData.params ?? contentData,
        metadata: contentData.metadata ?? {
          title: props.contentId ?? 'Interactive Content',
          license: 'U',
        },
      },
    };

    h5pInstance = H5P.newRunnable(
      contentJsonObject,
      containerRef.value,
      undefined,
      undefined,
      { copy: false, export: false, embed: false, download: false },
    );

    if (h5pInstance && h5pInstance.on) {
      h5pInstance.on('xAPI', handleXApi);
      h5pInstance.on('questionCompleted', () => { showSolutions.value = true; });
    }

    loading.value = false;
    emit('ready');
  } catch (err: any) {
    error.value = err?.message || 'H5P 渲染失败';
    loading.value = false;
  }
}

function handleXApi(event: any): void {
  const statement = event.data;
  if (!statement) return;
  const result = statement.result ?? {};
  const verb = statement.verb?.id ?? '';

  if (result.score) {
    currentScore.value = result.score.raw ?? result.score.scaled ?? null;
    maxScore.value = result.score.max ?? null;
    if (currentScore.value !== null) {
      emit('score', { score: currentScore.value, maxScore: maxScore.value });
    }
  }

  if (verb.includes('completed') || result.completed) {
    const xapiJson = JSON.stringify(statement);
    emit('completed', {
      score: currentScore.value ?? undefined,
      maxScore: maxScore.value ?? undefined,
      xapi: xapiJson,
    });
    if (props.contentId) {
      // 自动保存（静默失败——网络抖动不阻塞交互）
      api<{ id: string }>('/h5p/results', {
        method: 'POST',
        json: {
          h5p_content_id: props.contentId,
          xapi_json: xapiJson,
          score: currentScore.value,
          max_score: maxScore.value,
          completed: true,
        },
      }).catch(() => { /* silent */ });
    }
  }
}

function initH5P(): void { cleanup(); render(); }
function restart(): void { cleanup(); render(); }

function toggleSolutions(): void {
  showSolutions.value = !showSolutions.value;
  if (h5pInstance && h5pInstance.$ && h5pInstance.$.trigger) {
    h5pInstance.$.trigger(showSolutions.value ? 'showSolutions' : 'hideSolutions');
  }
}

defineExpose({ restart });

onMounted(() => { if (!props.lazy) initH5P(); });
onBeforeUnmount(cleanup);

watch(
  () => [props.contentId, props.contentJson, props.library],
  () => { if (!props.lazy) initH5P(); },
);
</script>

<style scoped>
.h5p-wrapper {
  position: relative;
  border: 1px solid #e0e0e6;
  border-radius: 8px;
  overflow: hidden;
  background: #fff;
  min-height: 200px;
}
.h5p-spin { display: flex; justify-content: center; align-items: center; height: 200px; }
.h5p-error { padding: 16px; }
.h5p-container { width: 100%; min-height: 300px; }
.h5p-toolbar {
  display: flex; justify-content: space-between; align-items: center;
  padding: 8px 12px; background: #fafafa; border-top: 1px solid #e0e0e6;
}
.h5p-score { font-size: 14px; color: #555; }
.h5p-score strong { color: #2263d4; font-size: 16px; }
</style>
