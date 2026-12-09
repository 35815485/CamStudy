import { createRouter, createWebHistory } from 'vue-router';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('./pages/HomePage.vue') },
    { path: '/subjects', name: 'subjects', component: () => import('./pages/SubjectsPage.vue'), meta: { title: '科目大纲' } },
    { path: '/practice', name: 'practice', component: () => import('./pages/PracticePage.vue'), meta: { title: '练习' } },
    { path: '/reports/:id', name: 'report', component: () => import('./pages/ReportPage.vue'), meta: { title: '报告导出' } },
    { path: '/errors', name: 'errors', component: () => import('./pages/ErrorsPage.vue'), meta: { title: '错题本' } },
    { path: '/vocab', name: 'vocab', component: () => import('./pages/VocabPage.vue'), meta: { title: '词汇表' } },
    { path: '/command-words', name: 'command-words', component: () => import('./pages/CommandWordsPage.vue'), meta: { title: 'Command word 专项' } },
    { path: '/grade-boundaries', name: 'grade-boundaries', component: () => import('./pages/GradeBoundariesPage.vue'), meta: { title: '等级分数线' } },
    { path: '/experiments', name: 'experiments', component: () => import('./pages/ExperimentsPage.vue'), meta: { title: '实验技能专项' } },
    { path: '/tutor-panel', name: 'tutor-panel', component: () => import('./pages/TutorPanelPage.vue'), meta: { title: '导师面板' } },
    { path: '/h5p', name: 'h5p', component: () => import('./pages/H5pPage.vue'), meta: { title: 'H5P 互动课堂' } },
    { path: '/admin', name: 'admin', component: () => import('./pages/AdminPage.vue'), meta: { title: '管理后台' } },
  ],
});
