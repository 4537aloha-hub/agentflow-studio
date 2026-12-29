import { randomBytes, randomUUID, createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, type PrismaClient } from '@agentflow/database/client';
import { SignJWT, jwtVerify } from 'jose';
import * as argon2 from 'argon2';
import { PrismaService } from '../../database/prisma.service.js';
import { API_ENVIRONMENT, type ApiEnvironment } from '../../config/environment.js';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import type {
  AuthSessionResponse,
  ChangePasswordDto,
  LoginDto,
  RegisterDto,
  UpdateProfileDto,
} from './auth.dto.js';

const ACCESS_TTL_SECONDS = 7 * 24 * 60 * 60;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const SESSION_FAMILY_TTL_MS = 90 * 24 * 60 * 60 * 1_000;
const JWT_ISSUER = 'agentflow-api';
const JWT_AUDIENCE = 'agentflow-web';

interface RefreshResult {
  response: AuthSessionResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

type RotationOutcome =
  | { kind: 'invalid' }
  | { kind: 'replay' }
  | { kind: 'rotated'; userId: string; familyId: string; refreshToken: string; expiresAt: Date };

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

const SAFE_AVATAR_DATA_URL_PATTERN =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  bio: true,
  avatarUrl: true,
  avatarColor: true,
} as const;

function safeUser(user: {
  id: string;
  email: string;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  avatarColor: string | null;
}) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    avatarColor: user.avatarColor,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class AuthService {
  private readonly jwtKey: Uint8Array;
  private dummyPasswordHash: Promise<string> | undefined;

  constructor(
    private readonly database: PrismaService,
    @Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment,
  ) {
    this.jwtKey = new TextEncoder().encode(environment.jwtSecret);
  }

  async register(dto: RegisterDto): Promise<RefreshResult> {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException({
        code: 'PASSWORD_CONFIRMATION_MISMATCH',
        message: '两次输入的密码不一致。',
      });
    }

    const email = normalizeEmail(dto.email);
    const existing = await this.database.client.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({ code: 'EMAIL_ALREADY_REGISTERED', message: '该邮箱已注册。' });
    }

    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const now = new Date();
    const familyId = randomUUID();
    const refreshToken = randomBytes(32).toString('base64url');
    const familyExpiresAt = new Date(now.getTime() + SESSION_FAMILY_TTL_MS);
    const refreshExpiresAt = new Date(
      Math.min(now.getTime() + REFRESH_TTL_MS, familyExpiresAt.getTime()),
    );
    const slugBase =
      dto.displayName
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) || 'workspace';
    const workspaceSlug = `${slugBase}-${randomUUID().slice(0, 8)}`;

    try {
      const user = await this.database.client.$transaction(async (transaction) => {
        const created = await transaction.user.create({
          data: { email, displayName: dto.displayName, passwordHash },
          select: USER_SELECT,
        });
        const workspace = await transaction.workspace.create({
          data: { name: `${dto.displayName} 的工作空间`, slug: workspaceSlug },
          select: { id: true },
        });
        await transaction.workspaceMember.create({
          data: { workspaceId: workspace.id, userId: created.id, role: 'owner' },
        });
        await this.createRefreshRecord(
          transaction,
          created.id,
          familyId,
          refreshToken,
          now,
          refreshExpiresAt,
          familyExpiresAt,
        );
        return created;
      });

      const { accessToken, expiresAt } = await this.signAccessToken(user.id, familyId, now);

      return {
        response: {
          accessToken,
          expiresAt,
          user: safeUser(user),
        },
        refreshToken,
        refreshExpiresAt,
      };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: 'EMAIL_ALREADY_REGISTERED',
          message: '该邮箱已注册。',
        });
      }
      throw error;
    }
  }

  async login(dto: LoginDto): Promise<RefreshResult> {
    const email = normalizeEmail(dto.email);
    const user = await this.database.client.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { ...USER_SELECT, passwordHash: true },
    });
    if (!user?.passwordHash) {
      await argon2.verify(await this.getDummyPasswordHash(), dto.password).catch(() => false);
      throw this.invalidCredentials();
    }

    const passwordMatches = await argon2.verify(user.passwordHash, dto.password).catch(() => false);
    if (!passwordMatches) throw this.invalidCredentials();

    const now = new Date();
    const familyId = randomUUID();
    const refreshToken = randomBytes(32).toString('base64url');
    const familyExpiresAt = new Date(now.getTime() + SESSION_FAMILY_TTL_MS);
    const refreshExpiresAt = new Date(
      Math.min(now.getTime() + REFRESH_TTL_MS, familyExpiresAt.getTime()),
    );
    await this.createRefreshRecord(
      this.database.client,
      user.id,
      familyId,
      refreshToken,
      now,
      refreshExpiresAt,
      familyExpiresAt,
    );

    const { accessToken, expiresAt } = await this.signAccessToken(user.id, familyId, now);

    return {
      response: {
        accessToken,
        expiresAt,
        user: safeUser(user),
      },
      refreshToken,
      refreshExpiresAt,
    };
  }

  async refresh(refreshToken: string | undefined): Promise<RefreshResult> {
    if (!refreshToken || refreshToken.length > 256) throw this.invalidRefreshToken();
    const tokenHash = hashRefreshToken(refreshToken);
    const now = new Date();
    const outcome = await this.database.client.$transaction(
      async (transaction): Promise<RotationOutcome> => {
        const existing = await transaction.authRefreshToken.findUnique({
          where: { tokenHash },
          select: {
            id: true,
            userId: true,
            familyId: true,
            expiresAt: true,
            familyExpiresAt: true,
            usedAt: true,
            revokedAt: true,
          },
        });
        if (!existing) return { kind: 'invalid' };

        if (existing.usedAt) {
          await this.revokeFamily(transaction, existing.familyId, now);
          return { kind: 'replay' };
        }
        if (existing.revokedAt) return { kind: 'invalid' };
        if (existing.expiresAt <= now || existing.familyExpiresAt <= now) {
          await this.revokeFamily(transaction, existing.familyId, now);
          return { kind: 'invalid' };
        }

        const nextRefreshToken = randomBytes(32).toString('base64url');
        const nextExpiresAt = new Date(
          Math.min(now.getTime() + REFRESH_TTL_MS, existing.familyExpiresAt.getTime()),
        );
        const updated = await transaction.authRefreshToken.updateMany({
          where: {
            id: existing.id,
            tokenHash,
            usedAt: null,
            revokedAt: null,
            expiresAt: { gt: now },
          },
          data: { usedAt: now, revokedAt: now },
        });
        if (updated.count !== 1) {
          await this.revokeFamily(transaction, existing.familyId, now);
          return { kind: 'replay' };
        }

        await this.createRefreshRecord(
          transaction,
          existing.userId,
          existing.familyId,
          nextRefreshToken,
          now,
          nextExpiresAt,
          existing.familyExpiresAt,
        );
        return {
          kind: 'rotated',
          userId: existing.userId,
          familyId: existing.familyId,
          refreshToken: nextRefreshToken,
          expiresAt: nextExpiresAt,
        };
      },
    );

    if (outcome.kind !== 'rotated') throw this.invalidRefreshToken();
    const user = await this.database.client.user.findUnique({
      where: { id: outcome.userId },
      select: USER_SELECT,
    });
    if (!user) throw this.invalidRefreshToken();

    const { accessToken, expiresAt } = await this.signAccessToken(
      outcome.userId,
      outcome.familyId,
      now,
    );

    return {
      response: {
        accessToken,
        expiresAt,
        user: safeUser(user),
      },
      refreshToken: outcome.refreshToken,
      refreshExpiresAt: outcome.expiresAt,
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken || refreshToken.length > 256) return;
    const token = await this.database.client.authRefreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(refreshToken) },
      select: { familyId: true },
    });
    if (token) await this.revokeFamily(this.database.client, token.familyId, new Date());
  }

  async getCurrentUser(userId: string) {
    const user = await this.database.client.user.findUnique({
      where: { id: userId },
      select: USER_SELECT,
    });
    if (!user)
      throw new UnauthorizedException({ code: 'AUTH_INVALID', message: '登录状态已失效。' });
    return safeUser(user);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    if (dto.avatarUrl !== undefined && dto.avatarUrl !== null) {
      if (!SAFE_AVATAR_DATA_URL_PATTERN.test(dto.avatarUrl)) {
        throw new BadRequestException({
          code: 'INVALID_AVATAR_FORMAT',
          message: '仅支持 PNG、JPG、WebP 或 GIF 格式的头像图片。',
        });
      }
      if (dto.avatarUrl.length > 720_000) {
        throw new BadRequestException({
          code: 'AVATAR_TOO_LARGE',
          message: '头像图片大小不能超过 512KB。',
        });
      }
    }

    const data: Prisma.UserUpdateInput = {};
    if (dto.displayName !== undefined) data.displayName = dto.displayName;
    if (dto.bio !== undefined) data.bio = dto.bio || null;
    if (dto.avatarColor !== undefined) data.avatarColor = dto.avatarColor || null;
    if (dto.avatarUrl !== undefined) data.avatarUrl = dto.avatarUrl;

    const updated = await this.database.client.user.update({
      where: { id: userId },
      data,
      select: USER_SELECT,
    });
    return safeUser(updated);
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    if (dto.newPassword !== dto.confirmPassword) {
      throw new BadRequestException({
        code: 'PASSWORD_CONFIRMATION_MISMATCH',
        message: '两次输入的新密码不一致。',
      });
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException({
        code: 'PASSWORD_UNCHANGED',
        message: '新密码不能与当前密码相同。',
      });
    }
    const user = await this.database.client.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });
    if (!user?.passwordHash) {
      throw new UnauthorizedException({
        code: 'AUTH_INVALID',
        message: '当前账号状态异常，请重新登录。',
      });
    }
    const matches = await argon2.verify(user.passwordHash, dto.currentPassword).catch(() => false);
    if (!matches) {
      throw new BadRequestException({
        code: 'CURRENT_PASSWORD_INCORRECT',
        message: '当前密码不正确。',
      });
    }
    const nextHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });
    await this.database.client.user.update({
      where: { id: userId },
      data: { passwordHash: nextHash },
    });
  }

  async verifyAccessToken(token: string): Promise<AuthPrincipal | null> {
    try {
      const { payload } = await jwtVerify(token, this.jwtKey, {
        algorithms: ['HS256'],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      });
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
      const now = new Date();
      const activeFamily = await this.database.client.authRefreshToken.findFirst({
        where: {
          familyId: payload.sid,
          revokedAt: null,
          expiresAt: { gt: now },
          familyExpiresAt: { gt: now },
        },
        select: { id: true },
      });
      return activeFamily ? { userId: payload.sub, sessionFamilyId: payload.sid } : null;
    } catch {
      return null;
    }
  }

  private async signAccessToken(
    userId: string,
    familyId: string,
    now: Date = new Date(),
  ): Promise<{ accessToken: string; expiresAt: number }> {
    const issuedAtSec = Math.floor(now.getTime() / 1_000);
    const expiresAtSec = issuedAtSec + ACCESS_TTL_SECONDS;
    const accessToken = await new SignJWT({ sid: familyId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setSubject(userId)
      .setIssuedAt(issuedAtSec)
      .setExpirationTime(expiresAtSec)
      .sign(this.jwtKey);
    return {
      accessToken,
      expiresAt: expiresAtSec * 1_000,
    };
  }

  private async getDummyPasswordHash(): Promise<string> {
    this.dummyPasswordHash ??= argon2.hash(randomBytes(32), { type: argon2.argon2id });
    return this.dummyPasswordHash;
  }

  private async createRefreshRecord(
    client: PrismaClient | Prisma.TransactionClient,
    userId: string,
    familyId: string,
    refreshToken: string,
    now: Date,
    expiresAt: Date,
    familyExpiresAt: Date,
  ): Promise<void> {
    await client.authRefreshToken.create({
      data: {
        familyId,
        userId,
        tokenHash: hashRefreshToken(refreshToken),
        createdAt: now,
        expiresAt,
        familyExpiresAt,
      },
    });
  }

  private async revokeFamily(
    client: PrismaClient | Prisma.TransactionClient,
    familyId: string,
    revokedAt: Date,
  ): Promise<void> {
    await client.authRefreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt },
    });
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: '邮箱或密码错误。' });
  }

  private invalidRefreshToken(): UnauthorizedException {
    return new UnauthorizedException({
      code: 'REFRESH_INVALID',
      message: '登录状态已失效，请重新登录。',
    });
  }
}
