<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { NConfigProvider, NMessageProvider, NDialogProvider, zhCN, dateZhCN } from 'naive-ui';
import { LANG_LABELS, langMode, setLangMode } from './lib/i18n';
import { currentUser, logout, refreshSession } from './lib/session';

async function doLogout(): Promise<void> {
  await logout();
  window.location.href = '/';
}

const isAdmin = computed(() => currentUser.value?.role === 'admin');
/** 友好显示名：优先中文昵称，否则 username */
const displayName = computed(() => currentUser.value?.name_zh || currentUser.value?.username || '');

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

            <!-- ===== 科目大纲（主入口）===== -->
            <RouterLink to="/subjects">📚 科目大纲</RouterLink>

            <!-- ===== 考试说明 ===== -->
            <span class="nav-sep" />
            <RouterLink to="/command-words">📝 指令词</RouterLink>
            <RouterLink to="/grade-boundaries">📊 等级预估</RouterLink>

            <!-- ===== 学习训练 ===== -->
            <span class="nav-sep" />
            <RouterLink to="/vocab">📖 词汇表</RouterLink>
            <RouterLink to="/practice">✍️ 练习题库</RouterLink>
            <RouterLink to="/errors">❌ 错题本</RouterLink>

            <!-- ===== 互动训练 ===== -->
            <span class="nav-sep" />
            <RouterLink to="/experiments">🧪 实验技能</RouterLink>
            <RouterLink to="/h5p">🎯 H5P 互动</RouterLink>

            <span class="nav-spacer" />

            <!-- ===== admin 专属 ===== -->
            <RouterLink v-if="isAdmin" to="/admin" class="nav-admin">⚙️ 管理后台</RouterLink>

            <!-- ===== 语言切换 ===== -->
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

            <!-- ===== 用户信息 ===== -->
            <span class="session">
              <span class="user-chip">
                {{ displayName }}
                <span v-if="isAdmin" class="user-role">管理员</span>
              </span>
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
