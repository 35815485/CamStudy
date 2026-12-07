import { createRouter, createWebHistory } from 'vue-router';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('./pages/HomePage.vue') },
    {
      path: '/subjects',
      name: 'subjects',
      component: () => import('./pages/PlaceholderPage.vue'),
      meta: { title: '科目大纲' },
    },
    {
      path: '/practice',
      name: 'practice',
      component: () => import('./pages/PlaceholderPage.vue'),
      meta: { title: '练习' },
    },
    {
      path: '/errors',
      name: 'errors',
      component: () => import('./pages/PlaceholderPage.vue'),
      meta: { title: '错题本' },
    },
    {
      path: '/vocab',
      name: 'vocab',
      component: () => import('./pages/PlaceholderPage.vue'),
      meta: { title: '词汇表' },
    },
    {
      path: '/admin',
      name: 'admin',
      component: () => import('./pages/PlaceholderPage.vue'),
      meta: { title: '管理后台' },
    },
  ],
});
