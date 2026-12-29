import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from './index';
import {
  AUTH_STORAGE_KEY,
  DEFAULT_SESSION_TTL_MS,
  setUnauthorizedRedirectHandler,
} from '@/stores/auth';
import { apiRequest, setAccessToken } from '@/api/http';
import * as notify from '@/utils/notify';

const fetchMock = vi.fn<typeof fetch>();
let pinia = createPinia();

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function seedPersistedSession(userId: string, expiresAt = Date.now() + DEFAULT_SESSION_TTL_MS) {
  localStorage.setItem(
    AUTH_STORAGE_KEY,
    JSON.stringify({
      token: `token-${userId}`,
      expiresAt,
      user: { id: userId, email: `${userId}@example.test`, displayName: 'User' },
    }),
  );
}

describe('authentication route guard', () => {
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    setAccessToken(null);
    setUnauthorizedRedirectHandler(null);
    localStorage.clear();
    notify.__resetNotifyDedupForTests();
    document.title = 'AgentFlow Studio';
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    setUnauthorizedRedirectHandler(null);
    disposePinia(pinia);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('synchronously redirects guests to login with the original target', async () => {
    const router = createAppRouter(createMemoryHistory());

    await router.push('/settings/members?tab=all');

    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/settings?card=space');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clears expired local credentials and redirects to login', async () => {
    seedPersistedSession('expired-user', Date.now() - 5_000);
    const router = createAppRouter(createMemoryHistory());

    await router.push('/workflows/workflow-a/editor');

    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/workflows/workflow-a/editor');
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
  });

  it('allows valid persisted sessions immediately and keeps document.title fixed', async () => {
    seedPersistedSession('user-2');
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse(200, {
          id: 'user-2',
          email: 'user-2@example.test',
          displayName: 'User',
        });
      }
      return jsonResponse(200, []);
    });

    const router = createAppRouter(createMemoryHistory());

    await router.push('/login?redirect=%2Fsettings%2Fmembers');

    expect(router.currentRoute.value.name).toBe('settings-center');
    expect(router.currentRoute.value.fullPath).toBe('/settings?card=space');
    expect(document.title).toBe('AgentFlow Studio');
  });

  it('rejects an external redirect target for an authenticated user', async () => {
    seedPersistedSession('user-3');
    fetchMock.mockResolvedValue(jsonResponse(200, []));
    const router = createAppRouter(createMemoryHistory());

    await router.push('/login?redirect=https%3A%2F%2Fevil.example');

    expect(router.currentRoute.value.name).toBe('dashboard');
    expect(router.currentRoute.value.fullPath).toBe('/');
  });

  it('redirects unauthenticated guests visiting root path to the landing page', async () => {
    const router = createAppRouter(createMemoryHistory());

    await router.push('/');

    expect(router.currentRoute.value.name).toBe('landing');
    expect(router.currentRoute.value.fullPath).toBe('/landing');
  });

  it('preserves template query when redirecting an authenticated user away from login', async () => {
    seedPersistedSession('user-4');
    fetchMock.mockResolvedValue(jsonResponse(200, []));
    const router = createAppRouter(createMemoryHistory());

    await router.push('/login?redirect=%2F&template=product-qa');

    expect(router.currentRoute.value.name).toBe('dashboard');
    expect(router.currentRoute.value.fullPath).toBe('/?template=product-qa');
  });

  it('redirects to login with redirect query when an authenticated API call returns 401', async () => {
    vi.spyOn(notify, 'showAppWarning').mockImplementation(() => {});
    seedPersistedSession('user-5');
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse(200, {
          id: 'user-5',
          email: 'user-5@example.test',
          displayName: 'User',
        });
      }
      if (url.endsWith('/workspaces')) return jsonResponse(200, []);
      if (url.endsWith('/auth/refresh')) return jsonResponse(401, { code: 'REFRESH_INVALID' });
      return jsonResponse(401, { code: 'AUTH_INVALID' });
    });

    const router = createAppRouter(createMemoryHistory());
    await router.push('/settings?card=space');
    expect(router.currentRoute.value.name).toBe('settings-center');

    await expect(apiRequest('/protected/resource')).rejects.toThrow();
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('login');
    });
    expect(router.currentRoute.value.query.redirect).toBe('/settings?card=space');
  });
});
