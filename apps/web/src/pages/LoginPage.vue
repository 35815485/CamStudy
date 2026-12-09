<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { login, register } from '../lib/session';

const route = useRoute();
const router = useRouter();

const mode = ref<'login' | 'register'>('login');
const username = ref('');
const password = ref('');
const email = ref('');
const nameZh = ref('');
const authError = ref('');
const busy = ref(false);

async function handleSubmit(): Promise<void> {
  busy.value = true;
  authError.value = '';
  try {
    if (mode.value === 'login') {
      await login(username.value.trim(), password.value);
    } else {
      await register(
        username.value.trim(),
        password.value,
        nameZh.value.trim() || undefined,
        email.value.trim() || undefined,
      );
    }
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/';
    await router.push(redirect);
  } catch (e) {
    authError.value = e instanceof Error ? e.message : `${mode.value === 'login' ? '登录' : '注册'}失败`;
  } finally {
    busy.value = false;
    password.value = '';
  }
}
</script>

<template>
  <div class="login-page">
    <div class="login-card">
      <div class="login-header">
        <RouterLink to="/" class="brand">CamStudy</RouterLink>
        <h1>{{ mode === 'login' ? '登录' : '注册新账号' }}</h1>
        <p v-if="mode === 'login'" class="muted">继续你的剑桥课程学习</p>
        <p v-else class="muted">创建账号，开始免费学习</p>
      </div>

      <form class="login-form" @submit.prevent="handleSubmit">
        <label>
          <span>用户名</span>
          <input v-model="username" class="input" type="text" autocomplete="username" required placeholder="比如：小明 / zhangsan / m_student1" />
        </label>
        <label v-if="mode === 'register'">
          <span>昵称（可选）</span>
          <input v-model="nameZh" class="input" type="text" placeholder="显示在个人主页" />
        </label>
        <label v-if="mode === 'register'">
          <span>邮箱（可选，用于找回密码）</span>
          <input v-model="email" class="input" type="email" placeholder="you@example.com" />
        </label>
        <label>
          <span>密码</span>
          <input v-model="password" class="input" type="password" autocomplete="current-password" required :minlength="mode === 'register' ? 8 : 1" placeholder="{{ mode === 'register' ? '至少 8 位' : '请输入密码' }}" />
        </label>

        <p v-if="authError" class="badge bad">{{ authError }}</p>

        <button class="btn primary full" type="submit" :disabled="busy">
          {{ busy ? '处理中…' : (mode === 'login' ? '登录' : '注册为学生') }}
        </button>
      </form>

      <div class="login-footer">
        <button v-if="mode === 'login'" class="link-btn" type="button" @click="mode = 'register'">
          还没有账号？→ 注册
        </button>
        <button v-else class="link-btn" type="button" @click="mode = 'login'">
          ← 已有账号，去登录
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2rem;
  background: linear-gradient(135deg, var(--brand-soft) 0%, #fff 50%, var(--brand-soft) 100%);
}
.login-card {
  width: 100%;
  max-width: 420px;
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 2.25rem;
  box-shadow: 0 8px 32px rgba(31, 78, 95, 0.08);
}
.login-header .brand {
  font-weight: 700;
  color: var(--brand);
  font-size: 1.25rem;
  text-decoration: none;
  display: inline-block;
  margin-bottom: 0.5rem;
}
.login-header h1 {
  font-size: 1.4rem;
  margin: 0 0 0.25rem;
  color: var(--text);
}
.login-header .muted {
  margin: 0 0 1.5rem;
  color: var(--muted);
  font-size: 0.9rem;
}
.login-form {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}
.login-form label {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.85rem;
  color: var(--muted);
}
.login-form .input {
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  font-size: 0.95rem;
  font-family: inherit;
  color: var(--text);
  background: #fff;
}
.login-form .input:focus {
  outline: none;
  border-color: var(--brand);
  box-shadow: 0 0 0 2px rgba(31, 78, 95, 0.1);
}
.btn.full { width: 100%; margin-top: 0.5rem; padding: 0.7rem; font-size: 1rem; }
.login-footer { margin-top: 1rem; text-align: center; }
.link-btn {
  background: none;
  border: none;
  color: var(--brand);
  cursor: pointer;
  font-size: 0.85rem;
  padding: 0.25rem 0.5rem;
}
.link-btn:hover { text-decoration: underline; }
</style>
