import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { API_ENVIRONMENT, type ApiEnvironment } from '../../config/environment.js';
import { CurrentUser, Public } from '../../common/auth.decorators.js';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { AuthService } from './auth.service.js';
import { ChangePasswordDto, LoginDto, RegisterDto, UpdateProfileDto } from './auth.dto.js';

const REFRESH_COOKIE = 'agentflow_refresh';
const COOKIE_PATH = '/api/auth';

function readRefreshCookie(request: Request): string | undefined {
  const cookieValue: unknown = request.cookies?.[REFRESH_COOKIE];
  return typeof cookieValue === 'string' ? cookieValue : undefined;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment,
  ) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('register')
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) response: Response) {
    const session = await this.authService.register(dto);
    this.setRefreshCookie(response, session.refreshToken, session.refreshExpiresAt);
    return session.response;
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('login')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) response: Response) {
    const session = await this.authService.login(dto);
    this.setRefreshCookie(response, session.refreshToken, session.refreshExpiresAt);
    return session.response;
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('refresh')
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    try {
      const session = await this.authService.refresh(readRefreshCookie(request));
      this.setRefreshCookie(response, session.refreshToken, session.refreshExpiresAt);
      return session.response;
    } catch (error) {
      this.clearRefreshCookie(response);
      throw error;
    }
  }

  @Public()
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @Post('logout')
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.logout(readRefreshCookie(request));
    this.clearRefreshCookie(response);
  }

  @Header('Cache-Control', 'no-store')
  @Get('me')
  getMe(@CurrentUser() user: AuthPrincipal) {
    return this.authService.getCurrentUser(user.userId);
  }

  @Header('Cache-Control', 'no-store')
  @Patch('me')
  updateMe(@CurrentUser() user: AuthPrincipal, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(user.userId, dto);
  }

  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @Post('change-password')
  async changePassword(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.authService.changePassword(user.userId, dto);
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.environment.secureCookies,
      sameSite: 'strict',
      path: COOKIE_PATH,
    };
  }

  private setRefreshCookie(response: Response, token: string, expiresAt: Date): void {
    response.cookie(REFRESH_COOKIE, token, {
      ...this.cookieOptions(),
      expires: expiresAt,
    });
  }

  private clearRefreshCookie(response: Response): void {
    response.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }
}
