import { createRouter, createWebHistory } from 'vue-router';
import type { RouterHistory } from 'vue-router';
import { setUnauthorizedRedirectHandler, useAuthStore } from '@/stores/auth';

function safeRedirect(value: unknown): string {
  if (
    typeof value === 'string' &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/\\')
  ) {
    return value;
  }
  return '/';
}

function resolveAuthRedirect(redirectValue: unknown, templateValue: unknown): string {
  const base = safeRedirect(redirectValue);
  if (typeof templateValue === 'string' && templateValue.trim().length > 0) {
    if (!base.includes('template=')) {
      const sep = base.includes('?') ? '&' : '?';
      return `${base}${sep}template=${encodeURIComponent(templateValue.trim())}`;
    }
  }
  return base;
}

export function createAppRouter(
  history: RouterHistory = createWebHistory(import.meta.env.BASE_URL),
) {
  const router = createRouter({
    history,
    routes: [
      {
        path: '/landing',
        name: 'landing',
        component: () => import('@/features/landing/LandingPage.vue'),
        meta: { title: 'AgentFlow Studio', standalone: true },
      },
      {
        path: '/apps/:slug',
        name: 'published-webapp',
        component: () => import('@/features/published-apps/pages/PublishedWebAppPage.vue'),
        meta: { title: '已发布应用', standalone: true },
      },
      {
        path: '/login',
        name: 'login',
        component: () => import('@/features/auth/pages/LoginPage.vue'),
        meta: { title: '登录', public: true },
      },
      {
        path: '/register',
        name: 'register',
        component: () => import('@/features/auth/pages/RegisterPage.vue'),
        meta: { title: '注册', public: true },
      },
      {
        path: '/',
        name: 'dashboard',
        component: () => import('@/features/studio/pages/StudioPage.vue'),
        meta: { title: '工作室', requiresAuth: true },
      },
      {
        path: '/applications',
        name: 'applications',
        component: () => import('@/features/applications/pages/ApplicationListPage.vue'),
        meta: { title: 'AI 应用', requiresAuth: true },
      },
      {
        path: '/applications/:applicationId',
        name: 'application-detail',
        component: () => import('@/features/applications/pages/ApplicationDetailPage.vue'),
        meta: { title: '应用详情', requiresAuth: true },
      },
      {
        path: '/workflows',
        redirect: '/',
      },
      {
        path: '/workflows/:workflowId/editor',
        name: 'workflow-editor',
        component: () => import('@/features/workflow-editor/pages/WorkflowEditorPage.vue'),
        meta: { title: '工作流编辑器', requiresAuth: true, fullscreen: true },
      },
      {
        path: '/workflows/:workflowId/versions',
        name: 'workflow-versions',
        component: () => import('@/features/workflows/pages/WorkflowVersionsPage.vue'),
        meta: { title: '版本历史', requiresAuth: true },
      },
      {
        path: '/workflows/:workflowId',
        name: 'workflow-detail',
        component: () => import('@/features/workflows/pages/WorkflowDetailPage.vue'),
        meta: { title: '工作流详情', requiresAuth: true },
      },
      {
        path: '/models',
        name: 'models',
        component: () => import('@/features/model-profiles/pages/ModelProfilesPage.vue'),
        meta: { title: '模型管理', requiresAuth: true },
      },
      {
        path: '/tools',
        name: 'tools-mcp',
        component: () => import('@/features/mcp/pages/ToolsMcpPage.vue'),
        meta: { title: '工具与 MCP', requiresAuth: true },
      },
      {
        path: '/runs',
        name: 'run-debug',
        component: () => import('@/features/workflow-runs/RunDebugPage.vue'),
        meta: { title: '运行调试', requiresAuth: true },
      },
      {
        path: '/analytics',
        name: 'analytics',
        component: () => import('@/features/analytics/pages/AnalyticsPage.vue'),
        meta: { title: '运行分析', requiresAuth: true },
      },
      {
        path: '/agent',
        name: 'agent-workbench',
        component: () => import('@/features/agent-workbench/AgentWorkbenchPage.vue'),
        meta: { title: 'Agent 会话', requiresAuth: true },
      },
      {
        path: '/knowledge',
        name: 'knowledge-list',
        component: () => import('@/features/knowledge/KnowledgePage.vue'),
        meta: { title: '知识库', requiresAuth: true },
      },
      {
        path: '/knowledge/:datasetId',
        name: 'knowledge-detail',
        component: () => import('@/features/knowledge/KnowledgePage.vue'),
        meta: { title: '知识库详情', requiresAuth: true },
      },
      {
        path: '/settings',
        name: 'settings-center',
        component: () => import('@/features/settings/SettingsCenterPage.vue'),
        meta: { title: '设置中心', requiresAuth: true },
      },
      {
        path: '/settings/workspace',
        name: 'workspace-settings',
        redirect: { path: '/settings', query: { card: 'space' } },
      },
      {
        path: '/settings/members',
        name: 'workspace-members',
        redirect: { path: '/settings', query: { card: 'space' } },
      },
      {
        path: '/invite/:token',
        name: 'invite-accept',
        component: () => import('@/features/settings/InviteAcceptPage.vue'),
        meta: { title: '加入工作空间', standalone: true },
      },
      {
        path: '/:pathMatch(.*)*',
        name: 'not-found',
        component: () => import('@/views/NotFoundView.vue'),
        meta: { title: '页面不存在', requiresAuth: true },
      },
    ],
  });

  setUnauthorizedRedirectHandler(() => {
    const current = router.currentRoute.value;
    if (current.name === 'login' || current.name === 'register' || current.meta.standalone) {
      return;
    }
    const redirect = current.fullPath && current.fullPath !== '/login' ? current.fullPath : '/';
    void router.replace({ name: 'login', query: { redirect } });
  });

  router.beforeEach((to) => {
    const auth = useAuthStore();
    auth.initialize();
    const authenticated = auth.hasValidSession();

    if (to.meta.standalone) {
      return true;
    }
    if (to.meta.public && authenticated) {
      return resolveAuthRedirect(to.query.redirect, to.query.template);
    }
    if (to.meta.requiresAuth && !authenticated) {
      if (to.path === '/' && !to.query.template) {
        return { name: 'landing' };
      }
      return { name: 'login', query: { redirect: to.fullPath } };
    }
    return true;
  });

  return router;
}

export const router = createAppRouter();
