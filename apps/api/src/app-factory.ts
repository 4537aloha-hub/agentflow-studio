import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { ValidationPipe, type INestApplication, type NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { readApiEnvironment } from './config/environment.js';

export async function createApiApplication(
  options?: NestApplicationOptions,
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, options);
  const environment = readApiEnvironment();

  app.setGlobalPrefix('api');
  const expressApp = app.getHttpAdapter().getInstance() as { disable?: (key: string) => void };
  expressApp.disable?.('x-powered-by');
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    if (environment.nodeEnv === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (
      (req.headers.authorization || req.headers.cookie || req.headers['x-api-key']) &&
      !res.getHeader('Cache-Control')
    ) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      forbidUnknownValues: true,
    }),
  );
  app.enableCors({
    origin: environment.webOrigin,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Idempotency-Key',
      'Last-Event-ID',
      'X-Api-Key',
    ],
  });
  app.enableShutdownHooks();
  return app;
}

export async function bootstrapApi(): Promise<void> {
  const environment = readApiEnvironment();
  const app = await createApiApplication();
  await app.listen(environment.port, '0.0.0.0');
  console.info(
    JSON.stringify({
      event: 'api.started',
      service: 'agentflow-api',
      host: '0.0.0.0',
      port: environment.port,
      nodeEnv: environment.nodeEnv,
    }),
  );
}
