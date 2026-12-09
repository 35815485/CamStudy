<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { NConfigProvider, NMessageProvider, NDialogProvider, zhCN, dateZhCN } from 'naive-ui';
import { LANG_LABELS, langMode, setLangMode } from './lib/i18n';
import { currentUser, logout, refreshSession } from './lib/session';

async function doLogout(): Promise<void> {
  await logout();
  // 退出后跳回首页
  window.location.href = '/';
}

const isStudent = computed(() => currentUser.value?.role === 'student');
const isTutor = computed(() => currentUser.value?.role === 'tutor');
const isAdmin = computed(() => currentUser.value?.role === 'admin');
const isStaff = computed(() => isTutor.value || isAdmin.value);

onMounted(() => {
  void refreshSession();
});
</script>

<template>
  <NConfigProvider :locale="zhCN" :date-locale="dateZhCN">
    <NMessageProvider>
      <NDialogProvider>
        <!-- 未登录：只渲染登录页（全屏，无导航） -->
        <template v-if="!currentUser">
          <RouterView />
        </template>

        <!-- 已登录：渲染完整应用外壳 + 导航 -->
        <div v-else class="app-shell">
          <nav class="app-nav">
            <RouterLink class="brand" to="/">CamStudy</RouterLink>

            <!-- ===== 全部需登录 ===== -->
            <RouterLink to="/subjects">科目大纲</RouterLink>
            <RouterLink to="/command-words">指令词</RouterLink>
            <RouterLink to="/grade-boundaries">📊 等级预估</RouterLink>
            <RouterLink to="/practice">练习</RouterLink>
            <RouterLink to="/errors">错题本</RouterLink>
            <RouterLink to="/vocab">词汇表</RouterLink>
            <RouterLink to="/experiments">🧪 实验</RouterLink>
            <RouterLink to="/h5p">🎯 H5P 互动</RouterLink>

            <!-- ===== 需 staff（tutor / admin）===== -->
            <RouterLink v-if="isStaff" to="/tutor-panel">👩‍🏫 导师面板</RouterLink>

            <!-- ===== 仅 admin ===== -->
            <RouterLink v-if="isAdmin" to="/admin">⚙️ 管理后台</RouterLink>

            <span class="nav-spacer" />

            <span class="lang-switch">
              <button
                v-for="item in LANG_LABELS"
                :key="item.value"
                type="button"
                class="lang-btn"
                :class="{ active: langMode === item.value }"
                @click="setLangMode(item.value)"
              >
                {{ item.label }}
              </button>
            </span>

            <span class="session">
              <span class="small muted">{{ currentUser.username }} · {{ currentUser.role }}</span>
              <button class="btn ghost small-btn" type="button" @click="doLogout">退出</button>
            </span>
          </nav>

          <main class="app-main">
            <RouterView />
          </main>
        </div>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>
