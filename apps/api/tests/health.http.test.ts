import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { AppModule } from '../src/app.module.js';

let app: INestApplication | undefined;
let previousDatabaseUrl: string | undefined;
let previousRedisUrl: string | undefined;
let previousJwtSecret: string | undefined;

beforeEach(() => {
  previousDatabaseUrl = process.env.DATABASE_URL;
  previousRedisUrl = process.env.REDIS_URL;
  previousJwtSecret = process.env.AUTH_JWT_SECRET;
  process.env.DATABASE_URL = '';
  process.env.REDIS_URL = '';
  if (!process.env.AUTH_JWT_SECRET || Buffer.byteLength(process.env.AUTH_JWT_SECRET, 'utf8') < 32) {
    process.env.AUTH_JWT_SECRET = 'agentflow-unit-test-jwt-secret-must-be-32-bytes';
  }
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousDatabaseUrl;
  if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = previousRedisUrl;
  if (previousJwtSecret === undefined) delete process.env.AUTH_JWT_SECRET;
  else process.env.AUTH_JWT_SECRET = previousJwtSecret;
});

describe('GET /api/health', () => {
  it('serves an actual HTTP health response under Node', async () => {
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');

    const server = app.getHttpServer() as Server;
    const address = server.address() as AddressInfo;
    const response = await fetch('http://127.0.0.1:' + address.port + '/api/health');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: 'ok',
      service: 'agentflow-api',
      workflowSchemaVersion: '1.0',
      eventProtocolVersion: 1,
    });
  });

  it('reports unavailable dependencies separately from process liveness', async () => {
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');

    const server = app.getHttpServer() as Server;
    const address = server.address() as AddressInfo;
    const response = await fetch('http://127.0.0.1:' + address.port + '/api/health/ready');

    expect(response.status).toBe(503);
    const body = (await response.json()) as {
      status: string;
      dependencies: Record<string, boolean>;
    };
    expect(body.status).toBe('not_ready');
    expect(body.dependencies).toEqual({ postgres: false, redis: false });
    expect(JSON.stringify(body)).not.toContain('postgresql://');
  });
});
