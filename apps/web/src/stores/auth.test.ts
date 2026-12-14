import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from './auth';
import { setAccessToken } from '@/api/http';

const fetchMock = vi.fn<typeof fetch>();
let pinia = createPinia();

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const session = {
  accessToken: 'short-lived-token',
  user: { id: 'user-1', email: 'owner@example.test', displayName: 'Owner' },
};

describe('auth store', () => {
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    setAccessToken(null);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    disposePinia(pinia);
    vi.unstubAllGlobals();
  });

  it('restores a session using the HttpOnly cookie and loads memberships without persistent tokens', async () => {
    const storageWrite = vi.spyOn(Storage.prototype, 'setItem');
    fetchMock.mockResolvedValueOnce(jsonResponse(200, session)).mockResolvedValueOnce(
      jsonResponse(200, [
        {
          id: 'workspace-1',
          name: '研发工作空间',
          slug: 'engineering',
          createdAt: new Date().toISOString(),
          role: 'owner',
        },
      ]),
    );

    const store = useAuthStore();
    await store.initialize();

    expect(store.initialized).toBe(true);
    expect(store.isAuthenticated).toBe(true);
    expect(store.user).toEqual(session.user);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/refresh');
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(storageWrite).not.toHaveBeenCalled();
  });

  it('updates memory state after a real login response', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(201, session))
      .mockResolvedValueOnce(jsonResponse(200, []));

    const store = useAuthStore();
    await store.login(session.user.email, 'correct-horse-battery-9');

    expect(store.isAuthenticated).toBe(true);
    expect(store.user?.id).toBe('user-1');
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/login');
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' });
  });

  it('merges simultaneous expired-access responses into one refresh request', async () => {
    setAccessToken('expired-access-token');
    let refreshCalls = 0;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return jsonResponse(200, { ...session, accessToken: 'rotated-access-token' });
      }
      const authorization = new Headers(init?.headers).get('Authorization');
      if (authorization === 'Bearer expired-access-token') return jsonResponse(401, {});
      if (authorization === 'Bearer rotated-access-token') return jsonResponse(200, { ok: true });
      return jsonResponse(401, {});
    });

    const { apiRequest } = await import('@/api/http');
    const responses = await Promise.all([
      apiRequest<{ ok: boolean }>('/resource/one'),
      apiRequest<{ ok: boolean }>('/resource/two'),
    ]);

    expect(responses).toEqual([{ ok: true }, { ok: true }]);
    expect(refreshCalls).toBe(1);
  });
});
