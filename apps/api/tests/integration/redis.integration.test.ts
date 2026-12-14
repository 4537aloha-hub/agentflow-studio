import { afterAll, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';

const redisUrl = process.env.REDIS_TEST_URL;
if (!redisUrl) throw new Error('REDIS_TEST_URL is required.');

const redis = new Redis(redisUrl, {
  lazyConnect: true,
  connectTimeout: 3_000,
  maxRetriesPerRequest: 1,
  retryStrategy: (attempt) => (attempt > 4 ? null : Math.min(attempt * 150, 600)),
});
redis.on('error', () => undefined);

afterAll(async () => {
  if (redis.status === 'ready') await redis.quit();
  else redis.disconnect();
});

describe('Redis connection and isolated key operations', () => {
  it('pings, writes, reads, and expires a namespaced test key', async () => {
    await redis.connect();
    expect(await redis.ping()).toBe('PONG');

    const key = `agentflow:test:${process.pid}:${crypto.randomUUID()}`;
    try {
      expect(await redis.set(key, 'ready', 'EX', 5, 'NX')).toBe('OK');
      expect(await redis.get(key)).toBe('ready');
      expect(await redis.ttl(key)).toBeGreaterThan(0);
      expect(await redis.expire(key, 1)).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      expect(await redis.get(key)).toBeNull();
    } finally {
      await redis.del(key);
    }
  });
});
