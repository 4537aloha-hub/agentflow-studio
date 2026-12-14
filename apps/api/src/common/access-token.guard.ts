import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from '../modules/auth/auth.service.js';
import { PUBLIC_ROUTE_KEY } from './auth.decorators.js';
import type { AuthenticatedRequest } from './authenticated-request.js';

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const match = authorization?.match(/^Bearer\s+(\S+)$/i);
    if (!match?.[1]) {
      throw new UnauthorizedException({ code: 'AUTH_REQUIRED', message: '请先登录。' });
    }

    const principal = await this.authService.verifyAccessToken(match[1]);
    if (!principal) {
      throw new UnauthorizedException({
        code: 'AUTH_INVALID',
        message: '登录状态已失效，请重新登录。',
      });
    }

    request.auth = principal;
    return true;
  }
}
