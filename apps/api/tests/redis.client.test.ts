import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import { createRedisClient } from '../src/redis/redis.client.js';

let client: Redis | undefined;

afterEach(() => {
  client?.disconnect();
  client = undefined;
});

describe('createRedisClient', () => {
  it('reports connection failures without including the configured URL', async () => {
    const onError = vi.fn();
    client = createRedisClient('redis://user:secret@127.0.0.1:1', onError, {
      retryStrategy: () => null,
      connectTimeout: 500,
    });

    await expect(client.connect()).rejects.toThrow();
    expect(onError).toHaveBeenCalled();
    expect(JSON.stringify(onError.mock.calls)).not.toContain('secret');
  });
});
