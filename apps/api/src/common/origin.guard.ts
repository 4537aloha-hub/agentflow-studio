import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { API_ENVIRONMENT, type ApiEnvironment } from '../config/environment.js';
import { ALLOW_API_TOKEN_ORIGIN_KEY } from './auth.decorators.js';
import type { Request } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class OriginGuard implements CanActivate {
  constructor(
    @Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

    const origin = request.headers.origin;
    if (typeof origin === 'string' && origin === this.environment.webOrigin) return true;

    // Controlled published-app invocation endpoints allow non-browser API-token calls without Origin.
    // Browser cross-origin requests with a mismatched Origin header remain strictly rejected.
    const allowApiTokenOrigin = this.reflector.getAllAndOverride<boolean>(
      ALLOW_API_TOKEN_ORIGIN_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (allowApiTokenOrigin && origin === undefined) {
      const apiKeyHeader = request.headers['x-api-key'];
      const authHeader = request.headers.authorization;
      const hasApiToken =
        (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().startsWith('af_app_')) ||
        (typeof authHeader === 'string' && /^Bearer\s+af_app_\S+$/i.test(authHeader.trim()));
      if (hasApiToken) return true;
    }

    throw new ForbiddenException({
      code: 'ORIGIN_NOT_ALLOWED',
      message: '请求来源未获授权。',
    });
  }
}
