import { ref } from 'vue';
import { api } from '../api';

export interface SessionUser {
  id: string;
  role: 'admin' | 'tutor' | 'student';
  username: string;
  email: string | null;
  name_en: string | null;
  name_zh: string | null;
}

export const currentUser = ref<SessionUser | null>(null);
export const sessionChecked = ref(false);

/** 当前会话（P1-03）：未登录时返回 null，不抛错 */
export async function refreshSession(): Promise<SessionUser | null> {
  try {
    const data = await api<{ user: SessionUser | null }>('/auth/me');
    currentUser.value = data.user ?? null;
  } catch {
    currentUser.value = null;
  }
  sessionChecked.value = true;
  return currentUser.value;
}

export async function login(username: string, password: string): Promise<SessionUser> {
  const data = await api<{ user: SessionUser }>('/auth/login', { method: 'POST', json: { username, password } });
  currentUser.value = data.user;
  return data.user;
}

export async function register(username: string, password: string, nameZh?: string, email?: string): Promise<SessionUser> {
  const data = await api<{ user: SessionUser }>('/auth/register', {
    method: 'POST',
    json: { username, password, name_zh: nameZh, email: email || undefined },
  });
  currentUser.value = data.user;
  return data.user;
}

export async function logout(): Promise<void> {
  try {
    await api('/auth/logout', { method: 'POST' });
  } finally {
    currentUser.value = null;
  }
}

export function isStaff(user: SessionUser | null = currentUser.value): boolean {
  return user?.role === 'admin' || user?.role === 'tutor';
}
