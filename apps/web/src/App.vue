<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { NConfigProvider, NMessageProvider, NDialogProvider, zhCN, dateZhCN } from 'naive-ui';
import { useRoute } from 'vue-router';
import { LANG_LABELS, langMode, setLangMode } from './lib/i18n';
import { currentUser, logout, refreshSession } from './lib/session';
import WordHighlighter from './components/WordHighlighter.vue';

async function doLogout(): Promise<void> {
  await logout();
  window.location.href = '/';
}

const route = useRoute();
const isAdmin = computed(() => currentUser.value?.role === 'admin');
const displayName = computed(() => currentUser.value?.name_zh || currentUser.value?.username || '');

/** hover 展开的菜单项 */
const openMenu = reactive<Record<string, boolean>>({});
function enterMenu(key: string) {
  openMenu[key] = true;
}
function leaveMenu(key: string) {
  openMenu[key] = false;
}

/** 二级菜单当前是否激活（决定一级菜单高亮） */
const menuActive = {
  exam: computed(() => ['/subjects', '/command-words', '/grade-boundaries'].includes(route.path)),
  study: computed(() => ['/practice', '/errors'].includes(route.path)),
  vocab: computed(() => ['/vocab', '/wordbook', '/word-quiz', '/word-memory'].includes(route.path)),
  interact: computed(() => ['/experiments', '/h5p', '/games'].includes(route.path)),
};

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

            <!-- ===== 一级：考试大纲（二级：科目大纲 / 指令词 / 等级预估）===== -->
            <div
              class="nav-item has-dropdown"
              @mouseenter="enterMenu('exam')"
              @mouseleave="leaveMenu('exam')"
            >
              <RouterLink
                to="/subjects"
                :class="{ 'router-link-active': menuActive.exam }"
              >
                📋 考试大纲 <span class="caret">▾</span>
              </RouterLink>
              <div v-if="openMenu.exam" class="dropdown">
                <RouterLink to="/subjects" @click="leaveMenu('exam')">📚 科目大纲</RouterLink>
                <RouterLink to="/command-words" @click="leaveMenu('exam')">📝 考题指令</RouterLink>
                <RouterLink to="/grade-boundaries" @click="leaveMenu('exam')">📊 等级预估</RouterLink>
              </div>
            </div>

            <!-- ===== 一级：词汇学习（二级：词汇表 / 生词本 / 单词记忆 / 单词考核）===== -->
            <div
              class="nav-item has-dropdown"
              @mouseenter="enterMenu('vocab')"
              @mouseleave="leaveMenu('vocab')"
            >
              <RouterLink
                to="/vocab"
                :class="{ 'router-link-active': menuActive.vocab }"
              >
                📘 词汇学习 <span class="caret">▾</span>
              </RouterLink>
              <div v-if="openMenu.vocab" class="dropdown">
                <RouterLink to="/vocab" @click="leaveMenu('vocab')">📖 词汇表</RouterLink>
                <RouterLink to="/wordbook" @click="leaveMenu('vocab')">🔖 生词本</RouterLink>
                <RouterLink to="/word-memory" @click="leaveMenu('vocab')">🏆 单词记忆</RouterLink>
                <RouterLink to="/word-quiz" @click="leaveMenu('vocab')">✍️ 单词考核</RouterLink>
              </div>
            </div>

            <!-- ===== 一级：习题训练（二级：练习题 / 错题本）===== -->
            <div
              class="nav-item has-dropdown"
              @mouseenter="enterMenu('study')"
              @mouseleave="leaveMenu('study')"
            >
              <RouterLink
                to="/practice"
                :class="{ 'router-link-active': menuActive.study }"
              >
                ✏️ 习题学习 <span class="caret">▾</span>
              </RouterLink>
              <div v-if="openMenu.study" class="dropdown">
                <RouterLink to="/practice" @click="leaveMenu('study')">📝 练习题</RouterLink>
                <RouterLink to="/errors" @click="leaveMenu('study')">❌ 错题本</RouterLink>
              </div>
            </div>

            <!-- ===== 一级：互动训练（二级：实验 / H5P）===== -->
            <div
              class="nav-item has-dropdown"
              @mouseenter="enterMenu('interact')"
              @mouseleave="leaveMenu('interact')"
            >
              <RouterLink
                to="/experiments"
                :class="{ 'router-link-active': menuActive.interact }"
              >
                🎮 互动学习 <span class="caret">▾</span>
              </RouterLink>
              <div v-if="openMenu.interact" class="dropdown">
                <RouterLink to="/experiments" @click="leaveMenu('interact')">🧪 实验技能</RouterLink>
                <RouterLink to="/h5p" @click="leaveMenu('interact')">🎯 H5P 互动</RouterLink>
                <RouterLink to="/games" @click="leaveMenu('interact')">🎮 互动游戏</RouterLink>
              </div>
            </div>

            <!-- ===== admin 专属（紧挨互动训练）===== -->
            <RouterLink v-if="isAdmin" to="/admin" class="nav-admin">⚙️ 管理后台</RouterLink>

            <span class="nav-spacer" />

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

            <!-- ===== 用户信息（仅用户名 + 退出）===== -->
            <span class="session">
              <span class="user-name">{{ displayName }}</span>
              <button class="btn ghost small-btn" type="button" @click="doLogout">退出</button>
            </span>
          </nav>

          <main class="app-main">
            <RouterView />
          </main>
          <WordHighlighter />
        </div>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>
