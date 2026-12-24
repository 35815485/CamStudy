import { createRouter, createWebHistory } from 'vue-router';
import { currentUser, refreshSession } from './lib/session';

export interface RouteMeta {
  title?: string;
  /** true = 必须登录（任意角色）；false/undefined = 游客可访问 */
  requiresAuth?: boolean;
  /** 可选：限定角色；未填则登录即可访问 */
  roles?: Array<'admin' | 'tutor' | 'student'>;
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // ===== 唯一公开入口：登录页 =====
    { path: '/login', name: 'login', component: () => import('./pages/LoginPage.vue') },

    // ===== 以下全部需登录（强制登录墙）=====
    { path: '/', name: 'home', component: () => import('./pages/HomePage.vue'), meta: { title: '首页', requiresAuth: true } },
    { path: '/subjects', name: 'subjects', component: () => import('./pages/SubjectsPage.vue'), meta: { title: '科目大纲', requiresAuth: true } },
    { path: '/command-words', name: 'command-words', component: () => import('./pages/CommandWordsPage.vue'), meta: { title: '指令词', requiresAuth: true } },
    { path: '/grade-boundaries', name: 'grade-boundaries', component: () => import('./pages/GradeBoundariesPage.vue'), meta: { title: '等级分数线', requiresAuth: true } },
    { path: '/practice', name: 'practice', component: () => import('./pages/PracticePage.vue'), meta: { title: '练习题', requiresAuth: true } },
    { path: '/reports/:id', name: 'report', component: () => import('./pages/ReportPage.vue'), meta: { title: '报告导出', requiresAuth: true } },
    { path: '/errors', name: 'errors', component: () => import('./pages/ErrorsPage.vue'), meta: { title: '错题本', requiresAuth: true } },
    { path: '/vocab', name: 'vocab', component: () => import('./pages/VocabPage.vue'), meta: { title: '词汇表', requiresAuth: true } },
    { path: '/wordbook', name: 'wordbook', component: () => import('./pages/WordbookPage.vue'), meta: { title: '生词本', requiresAuth: true } },
    { path: '/docs', name: 'docs', component: () => import('./pages/DocsPage.vue'), meta: { title: '我的教材', requiresAuth: true } },
    { path: '/word-memory', name: 'word-memory', component: () => import('./pages/WordMemoryPage.vue'), meta: { title: '单词记忆', requiresAuth: true } },
    { path: '/word-quiz', name: 'word-quiz', component: () => import('./pages/WordQuizPage.vue'), meta: { title: '单词考核', requiresAuth: true } },
    // 旧的「词汇训练」入口页已移除，旧链接直接跳到词汇表
    { path: '/word-train', redirect: '/vocab' },
    { path: '/experiments', name: 'experiments', component: () => import('./pages/ExperimentsPage.vue'), meta: { title: '实验技能专项', requiresAuth: true } },
    { path: '/h5p', name: 'h5p', component: () => import('./pages/H5pPage.vue'), meta: { title: 'H5P 互动课堂', requiresAuth: true } },
    { path: '/games', name: 'games', component: () => import('./pages/GamesPage.vue'), meta: { title: '互动游戏', requiresAuth: true } },

    // ===== 需 staff（tutor 或 admin）=====
    { path: '/tutor-panel', name: 'tutor-panel', component: () => import('./pages/TutorPanelPage.vue'), meta: { title: '导师面板', requiresAuth: true, roles: ['tutor', 'admin'] } },

    // ===== 仅 admin =====
    { path: '/admin', name: 'admin', component: () => import('./pages/AdminPage.vue'), meta: { title: '管理后台', requiresAuth: true, roles: ['admin'] } },
    { path: '/admin/knowledge-mappings', name: 'admin-knowledge-mappings', component: () => import('./pages/AdminKnowledgeMappingsPage.vue'), meta: { title: '知识点映射校对', requiresAuth: true, roles: ['admin'] } },
  ],
});

/** 应用启动时等后端 cookie session 验证一次 */
let sessionBooted = false;

router.beforeEach(async (to, _from, next) => {
  // 首次导航前先拉 session（异步，不阻塞公开页面）
  if (!sessionBooted) {
    await refreshSession();
    sessionBooted = true;
  }

  const meta = to.meta as RouteMeta;
  const user = currentUser.value;

  // 已登录访问 /login → 跳首页
  if (to.path === '/login' && user) {
    return next('/');
  }

  // 未登录访问需要认证的页面 → 跳 /login?redirect=原路径
  if (meta.requiresAuth && !user) {
    return next({ path: '/login', query: { redirect: to.fullPath } });
  }

  // 已登录但角色不匹配
  if (meta.requiresAuth && meta.roles && user && !meta.roles.includes(user.role)) {
    // tutor 试 admin 页 → 去导师面板；student 试 staff 页 → 去练习
    if (to.path.startsWith('/admin')) {
      return next('/tutor-panel');
    }
    return next('/');
  }

  next();
});

router.afterEach((to) => {
  const meta = to.meta as RouteMeta;
  if (meta.title) {
    document.title = `${meta.title} · CamStudy`;
  } else {
    document.title = 'CamStudy · 剑桥国际课程自学平台';
  }
});
