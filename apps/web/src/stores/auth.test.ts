import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTH_STORAGE_KEY,
  DEFAULT_SESSION_TTL_MS,
  parseJwtExpMs,
  resolveSessionExpiresAt,
  setUnauthorizedRedirectHandler,
  useAuthStore,
} from './auth';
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

function makeJwtWithExp(expSeconds: number): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = btoa(JSON.stringify({ sub: 'user-1', exp: expSeconds }));
  return `${header}.${payload}.signature`;
}

const futureExpiresAt = Date.now() + DEFAULT_SESSION_TTL_MS;
const session = {
  accessToken: 'seven-day-token',
  expiresAt: futureExpiresAt,
  user: { id: 'user-1', email: 'owner@example.test', displayName: 'Owner' },
};

describe('auth store', () => {
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    setAccessToken(null);
    setUnauthorizedRedirectHandler(null);
    localStorage.clear();
    notify.__resetNotifyDedupForTests();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    setUnauthorizedRedirectHandler(null);
    disposePinia(pinia);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('synchronously restores a valid persisted session and silently refreshes user profile', async () => {
    localStorage.setItem(
      AUTH_STORAGE_KEY,
      JSON.stringify({
        token: session.accessToken,
        expiresAt: Date.now() + 60_000,
        user: session.user,
      }),
    );

    const updatedUser = { ...session.user, displayName: 'Owner Updated' };
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return jsonResponse(200, updatedUser);
      if (url.endsWith('/workspaces')) return jsonResponse(200, []);
      return jsonResponse(404, {});
    });

    const store = useAuthStore();
    store.initialize();

    expect(store.initialized).toBe(true);
    expect(store.isAuthenticated).toBe(true);
    expect(store.token).toBe(session.accessToken);
    expect(store.user).toEqual(session.user);

    await store.verifySessionInBackground();

    expect(store.user).toEqual(updatedUser);
    const persisted = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? 'null') as {
      user?: { displayName?: string };
    } | null;
    expect(persisted?.user?.displayName).toBe('Owner Updated');
  });

  it('clears expired persisted sessions immediately during initialize', () => {
    localStorage.setItem(
      AUTH_STORAGE_KEY,
      JSON.stringify({
        token: session.accessToken,
        expiresAt: Date.now() - 1_000,
        user: session.user,
      }),
    );

    const store = useAuthStore();
    store.initialize();

    expect(store.initialized).toBe(true);
    expect(store.isAuthenticated).toBe(false);
    expect(store.user).toBeNull();
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('persists token, user snapshot, and expiresAt after login', async () => {
    const serverExpiresAt = Date.now() + DEFAULT_SESSION_TTL_MS;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(201, { ...session, expiresAt: serverExpiresAt }))
      .mockResolvedValueOnce(jsonResponse(200, []));

    const store = useAuthStore();
    await store.login(session.user.email, 'correct-horse-battery-9');

    expect(store.isAuthenticated).toBe(true);
    expect(store.expiresAt).toBe(serverExpiresAt);
    expect(store.user?.id).toBe('user-1');

    const persisted = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? 'null') as {
      token: string;
      expiresAt: number;
      user: { id: string };
    } | null;
    expect(persisted).toMatchObject({
      token: session.accessToken,
      expiresAt: serverExpiresAt,
      user: { id: 'user-1' },
    });
  });

  it('prefers server expiresAt, falls back to JWT exp, then 7 days', () => {
    const serverExp = Date.now() + 123_456;
    const jwtExpSec = Math.floor((Date.now() + 600_000) / 1_000);
    const jwt = makeJwtWithExp(jwtExpSec);

    expect(parseJwtExpMs(jwt)).toBe(jwtExpSec * 1_000);
    expect(resolveSessionExpiresAt({ accessToken: jwt, expiresAt: serverExp })).toBe(serverExp);
    expect(resolveSessionExpiresAt({ accessToken: jwt })).toBe(jwtExpSec * 1_000);

    const before = Date.now();
    const fallback = resolveSessionExpiresAt({ accessToken: 'opaque-token' });
    expect(fallback).toBeGreaterThanOrEqual(before + DEFAULT_SESSION_TTL_MS - 50);
  });

  it('clears state, notifies once, and redirects once on concurrent 401 responses', async () => {
    const warnSpy = vi.spyOn(notify, 'showAppWarning').mockImplementation(() => {});
    const redirectSpy = vi.fn();
    setUnauthorizedRedirectHandler(redirectSpy);

    localStorage.setItem(
      AUTH_STORAGE_KEY,
      JSON.stringify({
        token: 'stale-token',
        expiresAt: Date.now() + 60_000,
        user: session.user,
      }),
    );

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return jsonResponse(401, { code: 'REFRESH_INVALID' });
      return jsonResponse(401, { code: 'AUTH_INVALID' });
    });

    const store = useAuthStore();
    store.initialize();

    await Promise.allSettled([apiRequest('/resource/a'), apiRequest('/resource/b')]);

    expect(store.isAuthenticated).toBe(false);
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith('登录已过期，请重新登录', 'auth:session-expired');
    expect(redirectSpy).toHaveBeenCalledTimes(1);
  });

  it('merges simultaneous expired-access responses into one refresh request', async () => {
    setAccessToken('expired-access-token');
    let refreshCalls = 0;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return jsonResponse(200, {
          ...session,
          accessToken: 'rotated-access-token',
          expiresAt: Date.now() + DEFAULT_SESSION_TTL_MS,
        });
      }
      const authorization = new Headers(init?.headers).get('Authorization');
      if (authorization === 'Bearer expired-access-token') return jsonResponse(401, {});
      if (authorization === 'Bearer rotated-access-token') return jsonResponse(200, { ok: true });
      return jsonResponse(401, {});
    });

    const responses = await Promise.all([
      apiRequest<{ ok: boolean }>('/resource/one'),
      apiRequest<{ ok: boolean }>('/resource/two'),
    ]);

    expect(responses).toEqual([{ ok: true }, { ok: true }]);
    expect(refreshCalls).toBe(1);
  });
});
