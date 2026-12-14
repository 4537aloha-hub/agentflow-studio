import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSystemHealthStore } from './system-health';

function jsonResponse(status: number, body: unknown): Response {
  return { status, json: async () => body } as Response;
}

describe('system health store', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    setActivePinia(createPinia());
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('reports API and dependencies available from successful health responses', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          status: 'ok',
          service: 'agentflow-api',
          workflowSchemaVersion: '1.0',
          eventProtocolVersion: 1,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          status: 'ok',
          dependencies: { postgres: true, redis: true },
        }),
      );

    const store = useSystemHealthStore();
    await store.refresh();

    expect(store.api).toBe('available');
    expect(store.postgres).toBe('available');
    expect(store.redis).toBe('available');
    expect(store.overallStatus).toBe('available');
    expect(store.checkedAt).toBeTruthy();
  });

  it('distinguishes a live API from unavailable dependencies', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          status: 'ok',
          service: 'agentflow-api',
          workflowSchemaVersion: '1.0',
          eventProtocolVersion: 1,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(503, {
          status: 'not_ready',
          dependencies: { postgres: false, redis: true },
        }),
      );

    const store = useSystemHealthStore();
    await store.refresh();

    expect(store.api).toBe('available');
    expect(store.postgres).toBe('unavailable');
    expect(store.redis).toBe('available');
    expect(store.overallStatus).toBe('unavailable');
  });

  it('shows request failure and supports retry after a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network error'));

    const store = useSystemHealthStore();
    await store.refresh();

    expect(store.overallStatus).toBe('error');
    expect(store.requestError).toContain('无法连接服务');

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          status: 'ok',
          service: 'agentflow-api',
          workflowSchemaVersion: '1.0',
          eventProtocolVersion: 1,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { status: 'ok', dependencies: { postgres: true, redis: true } }),
      );
    await store.refresh();

    expect(store.overallStatus).toBe('available');
    expect(store.requestError).toBeNull();
  });
});
