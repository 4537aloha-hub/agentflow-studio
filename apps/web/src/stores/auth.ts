import { computed, onScopeDispose, ref } from 'vue';
import { defineStore } from 'pinia';
import type { AuthSessionResponse, AuthenticatedUser } from '@agentflow/shared-types';
import * as authApi from '@/api/auth';
import { registerAuthListeners, restoreSession, setAccessToken } from '@/api/http';
import { useWorkspaceStore } from './workspaces';

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthenticatedUser | null>(null);
  const initialized = ref(false);
  const isInitializing = ref(false);
  const isAuthenticated = computed(() => user.value !== null);
  const sessionError = ref<string | null>(null);
  let initialization: Promise<void> | null = null;

  const unsubscribe = registerAuthListeners(
    (session) => acceptSession(session),
    () => clearSession(),
  );
  onScopeDispose(unsubscribe);

  function acceptSession(session: AuthSessionResponse): void {
    setAccessToken(session.accessToken);
    user.value = session.user;
    sessionError.value = null;
  }

  function clearSession(): void {
    setAccessToken(null);
    user.value = null;
    useWorkspaceStore().reset();
  }

  async function initialize(): Promise<void> {
    if (initialized.value) return;
    if (initialization) return initialization;

    initialization = (async () => {
      isInitializing.value = true;
      sessionError.value = null;
      try {
        const session = await restoreSession();
        if (session) {
          acceptSession(session);
          try {
            await useWorkspaceStore().load(session.user.id);
          } catch {
            sessionError.value = '登录已恢复，但工作空间暂时无法加载。';
          }
        } else {
          clearSession();
        }
      } catch {
        clearSession();
        sessionError.value = '无法恢复登录状态，请重新登录。';
      } finally {
        initialized.value = true;
        isInitializing.value = false;
        initialization = null;
      }
    })();
    return initialization;
  }

  async function establishSession(operation: Promise<AuthSessionResponse>): Promise<void> {
    const session = await operation;
    acceptSession(session);
    initialized.value = true;
    try {
      await useWorkspaceStore().load(session.user.id);
    } catch {
      sessionError.value = '登录已建立，但工作空间暂时无法加载。';
    }
  }

  async function login(email: string, password: string): Promise<void> {
    await establishSession(authApi.login({ email, password }));
  }

  async function register(
    email: string,
    displayName: string,
    password: string,
    confirmPassword: string,
  ): Promise<void> {
    await establishSession(authApi.register({ email, displayName, password, confirmPassword }));
  }

  async function logout(): Promise<void> {
    sessionError.value = null;
    try {
      await authApi.logout();
    } catch (error) {
      sessionError.value = '服务端尚未确认退出，请检查连接后重试。';
      throw error;
    } finally {
      clearSession();
      initialized.value = true;
    }
  }

  return {
    user,
    initialized,
    isInitializing,
    isAuthenticated,
    sessionError,
    initialize,
    login,
    register,
    logout,
  };
});
