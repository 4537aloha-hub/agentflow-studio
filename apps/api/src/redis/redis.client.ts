import { Redis, type RedisOptions } from 'ioredis';

export function createRedisClient(
  redisUrl: string,
  onError: (error: Error) => void = () => undefined,
  options: Partial<RedisOptions> = {},
): Redis {
  const parsed = new URL(redisUrl);
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use the redis or rediss protocol.');
  }

  const client = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: 3_000,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => (attempt > 4 ? null : Math.min(attempt * 150, 600)),
    ...options,
  });
  client.on('error', onError);
  return client;
}
