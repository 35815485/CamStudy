<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { NConfigProvider, NMessageProvider, NDialogProvider, zhCN, dateZhCN } from 'naive-ui';
import { LANG_LABELS, langMode, setLangMode } from './lib/i18n';
import { currentUser, login, logout, refreshSession, register } from './lib/session';

const showLogin = ref(false);
const email = ref('');
const password = ref('');
const authError = ref('');
const busy = ref(false);

async function submitLogin(): Promise<void> {
  busy.value = true;
  authError.value = '';
  try {
    await login(email.value.trim(), password.value);
    showLogin.value = false;
    password.value = '';
  } catch (e) {
    authError.value = e instanceof Error ? e.message : '登录失败';
  } finally {
    busy.value = false;
  }
}

async function submitRegister(): Promise<void> {
  busy.value = true;
  authError.value = '';
  try {
    await register(email.value.trim(), password.value);
    showLogin.value = false;
    password.value = '';
  } catch (e) {
    authError.value = e instanceof Error ? e.message : '注册失败';
  } finally {
    busy.value = false;
  }
}

async function doLogout(): Promise<void> {
  await logout();
}

onMounted(() => {
  void refreshSession();
});
</script>

<template>
  <NConfigProvider :locale="zhCN" :date-locale="dateZhCN">
    <NMessageProvider>
      <NDialogProvider>
        <div class="app-shell">
          <nav class="app-nav">
            <RouterLink class="brand" to="/">CamStudy</RouterLink>
            <RouterLink to="/subjects">科目大纲</RouterLink>
            <RouterLink to="/practice">练习</RouterLink>
            <RouterLink to="/errors">错题本</RouterLink>
            <RouterLink to="/vocab">词汇表</RouterLink>
            <RouterLink to="/command-words">指令词</RouterLink>
            <RouterLink to="/grade-boundaries">📊 等级预估</RouterLink>
            <RouterLink to="/experiments">🧪 实验</RouterLink>
            <RouterLink to="/tutor-panel" v-if="currentUser && (currentUser.role === 'admin' || currentUser.role === 'tutor')">👩‍🏫 导师面板</RouterLink>
            <RouterLink to="/h5p">🎯 H5P 互动</RouterLink>
            <RouterLink to="/admin">管理后台</RouterLink>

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

            <span v-if="currentUser" class="session">
              <span class="small muted">{{ currentUser.email }} · {{ currentUser.role }}</span>
              <button class="btn ghost small-btn" type="button" @click="doLogout">退出</button>
            </span>
            <button v-else class="btn small-btn" type="button" @click="showLogin = !showLogin">登录 / 注册</button>
          </nav>

          <div v-if="showLogin && !currentUser" class="login-panel">
            <div class="form-grid">
              <label>邮箱<input v-model="email" class="input" type="email" autocomplete="username" /></label>
              <label>密码<input v-model="password" class="input" type="password" autocomplete="current-password" /></label>
            </div>
            <p v-if="authError" class="badge bad">{{ authError }}</p>
            <div class="btn-row">
              <button class="btn primary" type="button" :disabled="busy" @click="submitLogin">登录</button>
              <button class="btn ghost" type="button" :disabled="busy" @click="submitRegister">注册为学生</button>
            </div>
          </div>

          <main class="app-main">
            <RouterView />
          </main>
        </div>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>
