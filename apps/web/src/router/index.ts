import { createRouter, createWebHistory } from 'vue-router';
import type { RouterHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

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

export function createAppRouter(
  history: RouterHistory = createWebHistory(import.meta.env.BASE_URL),
) {
  const router = createRouter({
    history,
    routes: [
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
        component: () => import('@/views/HomeView.vue'),
        meta: { title: '工作台', requiresAuth: true },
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
        name: 'workflows',
        component: () => import('@/features/workflows/pages/WorkflowListPage.vue'),
        meta: { title: '工作流', requiresAuth: true },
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
        path: '/settings/workspace',
        name: 'workspace-settings',
        component: () => import('@/features/workspaces/pages/WorkspaceSettingsPage.vue'),
        meta: { title: '工作空间设置', requiresAuth: true },
      },
      {
        path: '/settings/members',
        name: 'workspace-members',
        component: () => import('@/features/workspaces/pages/WorkspaceMembersPage.vue'),
        meta: { title: '成员管理', requiresAuth: true },
      },
      {
        path: '/:pathMatch(.*)*',
        name: 'not-found',
        component: () => import('@/views/NotFoundView.vue'),
        meta: { title: '页面不存在', requiresAuth: true },
      },
    ],
  });

  router.beforeEach(async (to) => {
    const auth = useAuthStore();
    await auth.initialize();

    if (to.meta.standalone) {
      return true;
    }
    if (to.meta.public && auth.isAuthenticated) {
      return safeRedirect(to.query.redirect);
    }
    if (to.meta.requiresAuth && !auth.isAuthenticated) {
      return { name: 'login', query: { redirect: to.fullPath } };
    }
    return true;
  });

  router.afterEach((to) => {
    if (typeof document === 'undefined') return;
    const title = typeof to.meta.title === 'string' ? to.meta.title : '工作台';
    document.title = `${title} · AgentFlow Studio`;
  });

  return router;
}

export const router = createAppRouter();
