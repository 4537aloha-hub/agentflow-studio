import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { API_ENVIRONMENT, type ApiEnvironment } from '../config/environment.js';
import type { Request } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class OriginGuard implements CanActivate {
  constructor(@Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

    const origin = request.headers.origin;
    if (typeof origin === 'string' && origin === this.environment.webOrigin) return true;

    throw new ForbiddenException({
      code: 'ORIGIN_NOT_ALLOWED',
      message: '请求来源未获授权。',
    });
  }
}
