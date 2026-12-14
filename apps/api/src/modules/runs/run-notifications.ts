import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { runEventChannel } from '@agentflow/event-protocol';
import type { Redis } from 'ioredis';
import { createRedisClient } from '../../redis/redis.client.js';

@Injectable()
export class RunNotifications implements OnModuleInit, OnModuleDestroy {
  private readonly listeners = new Map<string, Set<() => void>>();
  private redis?: Redis;
  onModuleInit() {
    if (!process.env.REDIS_URL) return;
    try {
      const channel = runEventChannel(process.env.RUN_QUEUE_PREFIX ?? 'agentflow');
      this.redis = createRedisClient(process.env.REDIS_URL, () => undefined, {
        retryStrategy: () => 2_000,
        commandTimeout: 2_000,
      });
      this.redis.on('message', (incoming: string, runId: string) => {
        if (incoming !== channel) return;
        for (const listener of this.listeners.get(runId) ?? []) listener();
      });
      const subscribe = () => {
        void this.redis?.subscribe(channel).catch(() => undefined);
      };
      this.redis.on('ready', subscribe);
      subscribe();
    } catch {
      // Database polling also covers unavailable Redis configuration.
    }
  }

  watch(runId: string, listener: () => void) {
    const listeners = this.listeners.get(runId) ?? new Set<() => void>();
    this.listeners.set(runId, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(runId);
    };
  }

  onModuleDestroy() {
    this.redis?.disconnect();
    this.listeners.clear();
  }
}
