<script setup lang="ts">
import { langMode, showEn, showZh } from '../lib/i18n';
import TermText from './TermText.vue';
import SayTextButton from './SayTextButton.vue';

const props = withDefaults(
  defineProps<{
    en?: string | null;
    zh?: string | null;
    /** 英文侧是否允许划词高亮 */
    hot?: boolean;
    /** 未校对（machine）译文提示 */
    draft?: boolean;
  }>(),
  { en: null, zh: null, hot: true, draft: false },
);

function has(value: string | null | undefined): boolean {
  return Boolean(value && value.trim());
}
</script>

<template>
  <div class="bilingual">
    <p v-if="showEn(langMode) && has(props.en)" class="bi-en">
      <TermText v-if="props.hot !== false" :text="props.en as string" />
      <template v-else>{{ props.en }}</template>
      <SayTextButton v-if="props.en && props.en.trim()" :text="props.en as string" label="朗读" />
    </p>
    <p v-if="showZh(langMode) && has(props.zh)" class="bi-zh" :class="{ mtop: showEn(langMode) && has(props.en) }">
      {{ props.zh }}
      <span v-if="props.draft" class="draft-tag">参考译文</span>
    </p>
  </div>
</template>
