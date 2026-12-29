import { computed, onScopeDispose, ref } from 'vue';
import { defineStore } from 'pinia';
import type { AuthSessionResponse, AuthenticatedUser } from '@agentflow/shared-types';
import * as authApi from '@/api/auth';
import { registerAuthListeners, setAccessToken } from '@/api/http';
import { showAppWarning } from '@/utils/notify';
import { useWorkspaceStore } from './workspaces';

export const AUTH_STORAGE_KEY = 'agentflow.auth.session';
export const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

interface PersistedAuthSession {
  token: string;
  expiresAt: number;
  user: AuthenticatedUser;
}

type UnauthorizedRedirectHandler = () => void;

let unauthorizedRedirectHandler: UnauthorizedRedirectHandler | null = null;

export function setUnauthorizedRedirectHandler(
  handler: UnauthorizedRedirectHandler | null,
): void {
  unauthorizedRedirectHandler = handler;
}

function decodeBase64Url(segment: string): string | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    if (typeof atob === 'function') {
      return atob(padded);
    }
    return null;
  } catch {
    return null;
  }
}

export function parseJwtExpMs(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  const decoded = decodeBase64Url(parts[1]);
  if (!decoded) return null;
  try {
    const payload = JSON.parse(decoded) as Record<string, unknown>;
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return payload.exp * 1_000;
    }
  } catch {
    // Ignore malformed JWT payloads.
  }
  return null;
}

export function resolveSessionExpiresAt(session: {
  accessToken: string;
  expiresAt?: number | string | null;
}): number {
  if (
    typeof session.expiresAt === 'number' &&
    Number.isFinite(session.expiresAt) &&
    session.expiresAt > 0
  ) {
    return session.expiresAt;
  }
  if (typeof session.expiresAt === 'string') {
    const parsed = Date.parse(session.expiresAt);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const jwtExp = parseJwtExpMs(session.accessToken);
  if (jwtExp !== null) return jwtExp;
  return Date.now() + DEFAULT_SESSION_TTL_MS;
}

function isValidUserSnapshot(value: unknown): value is AuthenticatedUser {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.length > 0 &&
    typeof candidate.email === 'string' &&
    candidate.email.length > 0 &&
    (candidate.displayName === null || typeof candidate.displayName === 'string')
  );
}

function readPersistedSession(): PersistedAuthSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof parsed.token !== 'string' ||
      parsed.token.length === 0 ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt) ||
      !isValidUserSnapshot(parsed.user)
    ) {
      return null;
    }
    return {
      token: parsed.token,
      expiresAt: parsed.expiresAt,
      user: parsed.user,
    };
  } catch {
    return null;
  }
}

function writePersistedSession(session: PersistedAuthSession): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore quota or storage unavailability errors.
  }
}

function clearPersistedSession(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability errors.
  }
}

export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(null);
  const expiresAt = ref<number | null>(null);
  const user = ref<AuthenticatedUser | null>(null);
  const initialized = ref(false);
  const sessionError = ref<string | null>(null);
  let backgroundVerifyPromise: Promise<void> | null = null;
  let handlingUnauthorized = false;

  const isAuthenticated = computed(
    () =>
      token.value !== null &&
      user.value !== null &&
      expiresAt.value !== null &&
      Date.now() < expiresAt.value,
  );

  const unsubscribe = registerAuthListeners(
    (session) => acceptSession(session),
    () => handleSessionInvalidated(),
  );
  onScopeDispose(unsubscribe);

  function acceptSession(session: AuthSessionResponse): void {
    const nextExpiresAt = resolveSessionExpiresAt(session);
    if (Date.now() >= nextExpiresAt) {
      clearSession();
      return;
    }
    handlingUnauthorized = false;
    token.value = session.accessToken;
    expiresAt.value = nextExpiresAt;
    user.value = session.user;
    sessionError.value = null;
    setAccessToken(session.accessToken);
    writePersistedSession({
      token: session.accessToken,
      expiresAt: nextExpiresAt,
      user: session.user,
    });
  }

  function clearSession(): void {
    setAccessToken(null);
    token.value = null;
    expiresAt.value = null;
    user.value = null;
    clearPersistedSession();
    useWorkspaceStore().reset();
  }

  function hasValidSession(): boolean {
    if (
      token.value !== null &&
      user.value !== null &&
      expiresAt.value !== null &&
      Date.now() < expiresAt.value
    ) {
      return true;
    }
    if (token.value !== null || user.value !== null || expiresAt.value !== null) {
      clearSession();
    }
    return false;
  }

  function handleSessionInvalidated(): void {
    const hadSession = token.value !== null || user.value !== null;
    clearSession();
    if (!hadSession || handlingUnauthorized) return;
    handlingUnauthorized = true;
    showAppWarning('登录已过期，请重新登录', 'auth:session-expired');
    unauthorizedRedirectHandler?.();
    queueMicrotask(() => {
      handlingUnauthorized = false;
    });
  }

  function verifySessionInBackground(): Promise<void> {
    if (!hasValidSession()) return Promise.resolve();
    if (backgroundVerifyPromise) return backgroundVerifyPromise;

    const expectedToken = token.value;
    backgroundVerifyPromise = (async () => {
      try {
        const latestUser = await authApi.getCurrentUser({ silentError: true });
        if (token.value && (token.value === expectedToken || hasValidSession())) {
          updateUser(latestUser);
        }
      } catch {
        // 401 is handled centrally by http.ts -> handleSessionInvalidated();
        // transient network/5xx errors keep the optimistic local snapshot intact.
      } finally {
        backgroundVerifyPromise = null;
      }
    })();

    return backgroundVerifyPromise;
  }

  function initialize(): void {
    if (initialized.value) {
      hasValidSession();
      return;
    }

    sessionError.value = null;
    const persisted = readPersistedSession();
    if (persisted && Date.now() < persisted.expiresAt) {
      handlingUnauthorized = false;
      token.value = persisted.token;
      expiresAt.value = persisted.expiresAt;
      user.value = persisted.user;
      setAccessToken(persisted.token);
      initialized.value = true;

      void verifySessionInBackground();
      const workspaces = useWorkspaceStore();
      if (!workspaces.hasLoaded && !workspaces.isLoading) {
        void workspaces.load(persisted.user.id).catch(() => {
          sessionError.value = '工作空间暂时无法加载，请稍后重试。';
        });
      }
      return;
    }

    clearSession();
    initialized.value = true;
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

  function updateUser(next: AuthenticatedUser): void {
    user.value = next;
    if (token.value !== null && expiresAt.value !== null) {
      writePersistedSession({
        token: token.value,
        expiresAt: expiresAt.value,
        user: next,
      });
    }
  }

  return {
    token,
    expiresAt,
    user,
    initialized,
    isAuthenticated,
    sessionError,
    hasValidSession,
    initialize,
    verifySessionInBackground,
    clearSession,
    login,
    register,
    logout,
    updateUser,
  };
});
