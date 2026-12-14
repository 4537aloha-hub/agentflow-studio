import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { createRedisClient } from './redis.client.js';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis | undefined;

  constructor() {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) {
      this.logger.warn('REDIS_URL is not configured; Redis readiness is false.');
      return;
    }

    try {
      this.client = createRedisClient(redisUrl, (error) => {
        const code = 'code' in error ? String(error.code) : 'REDIS_CONNECTION_ERROR';
        this.logger.error(
          `Redis connection error (${code}); check REDIS_URL and service availability.`,
        );
      });
    } catch {
      this.logger.error('REDIS_URL is invalid; Redis readiness is false.');
    }
  }

  onModuleInit(): void {
    if (!this.client) return;

    void this.client
      .connect()
      .then(() => this.client?.ping())
      .then(() => this.logger.log('Redis connection established.'))
      .catch(() => this.logger.error('Redis initial connection failed; readiness remains false.'));
  }

  async isReady(): Promise<boolean> {
    if (!this.client) return false;

    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  get connection(): Redis {
    if (!this.client) {
      throw new Error('Redis client is unavailable; configure REDIS_URL first.');
    }
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return;
    if (this.client.status === 'ready') {
      await this.client.quit().catch(() => this.client?.disconnect());
      return;
    }
    this.client.disconnect();
  }
}
