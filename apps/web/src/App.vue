<script setup lang="ts">
import { NConfigProvider, NMessageProvider, NDialogProvider, zhCN, dateZhCN } from 'naive-ui';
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
            <RouterLink to="/admin">管理后台</RouterLink>
          </nav>
          <main class="app-main">
            <RouterView />
          </main>
        </div>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>
