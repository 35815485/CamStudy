import { ref } from 'vue';
import type { LangMode } from '@camstudy/shared';

const STORAGE_KEY = 'camstudy.lang';

function readStored(): LangMode {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'en' || value === 'zh' || value === 'bilingual') return value;
  } catch {
    // localStorage 不可用时退回默认值
  }
  return 'bilingual';
}

/** 三档语言模式：English only / 中文 only / Bilingual（默认英上中下，SPEC 1.5） */
export const langMode = ref<LangMode>(readStored());

export const LANG_LABELS: Array<{ value: LangMode; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'zh', label: '中文' },
  { value: 'bilingual', label: 'Bilingual' },
];

export function setLangMode(mode: LangMode): void {
  langMode.value = mode;
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // 忽略存储失败
  }
}

export function showEn(mode: LangMode = langMode.value): boolean {
  return mode === 'en' || mode === 'bilingual';
}

export function showZh(mode: LangMode = langMode.value): boolean {
  return mode === 'zh' || mode === 'bilingual';
}
