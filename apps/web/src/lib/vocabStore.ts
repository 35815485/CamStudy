import { ref } from 'vue';
import { api } from '../api';

export interface VocabTerm {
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

/** 已审核词汇缓存：划词高亮只允许命中这里面的术语（AGENT_NOTES 5.4） */
export const vocabTerms = ref<VocabTerm[]>([]);
let loaded = false;
let pending: Promise<void> | null = null;

export async function ensureVocab(force = false): Promise<VocabTerm[]> {
  if (loaded && !force) return vocabTerms.value;
  if (pending && !force) return pending.then(() => vocabTerms.value);
  pending = (async () => {
    const data = await api<{ vocab: VocabTerm[] }>('/vocab');
    vocabTerms.value = data.vocab ?? [];
    loaded = true;
    pending = null;
  })().catch(() => {
    pending = null;
  });
  await pending;
  return vocabTerms.value;
}

export function findTerm(term: string): VocabTerm | null {
  const key = term.toLowerCase();
  return vocabTerms.value.find((item) => item.term_en.toLowerCase() === key) ?? null;
}
