import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from './index';
import { setAccessToken } from '@/api/http';

const fetchMock = vi.fn<typeof fetch>();
let pinia = createPinia();

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('authentication route guard', () => {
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

  it('waits for session restoration and redirects guests with the original target', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { code: 'REFRESH_INVALID' }));
    const router = createAppRouter(createMemoryHistory());

    await router.push('/settings/members?tab=all');

    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/settings/members?tab=all');
  });

  it('protects the fullscreen workflow editor with the existing session guard', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { code: 'REFRESH_INVALID' }));
    const router = createAppRouter(createMemoryHistory());

    await router.push('/workflows/workflow-a/editor');

    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/workflows/workflow-a/editor');
  });

  it('restores the session before redirecting an authenticated user away from login', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          accessToken: 'restored-token',
          user: { id: 'user-2', email: 'user@example.test', displayName: 'User' },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, [
          {
            id: 'workspace-2',
            name: 'My workspace',
            slug: 'my-workspace',
            createdAt: new Date().toISOString(),
            role: 'owner',
          },
        ]),
      );
    const router = createAppRouter(createMemoryHistory());

    await router.push('/login?redirect=%2Fsettings%2Fmembers');

    expect(router.currentRoute.value.name).toBe('workspace-members');
    expect(router.currentRoute.value.fullPath).toBe('/settings/members');
  });

  it('rejects an external redirect target after session restoration', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          accessToken: 'restored-token',
          user: { id: 'user-3', email: 'user@example.test', displayName: 'User' },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, []));
    const router = createAppRouter(createMemoryHistory());
    await router.push('/login?redirect=https%3A%2F%2Fevil.example');
    expect(router.currentRoute.value.name).toBe('dashboard');
    expect(router.currentRoute.value.fullPath).toBe('/');
  });
});
