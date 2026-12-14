import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AccessTokenPayload } from '../common/auth/auth-user';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import type { Env } from '../config/env';
import type { User } from '../generated/prisma/client';
import { UserDto } from '../users/dto/user.dto';
import { UsersService } from '../users/users.service';
import { AuthResponseDto } from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { getDummyHash, hashPassword, verifyPassword } from './password';
import { IssuedRefreshToken, RefreshTokensService } from './refresh-tokens.service';

/** Body for the client + refresh token for the httpOnly cookie (set by the controller). */
export interface AuthResult {
  body: AuthResponseDto;
  refresh: IssuedRefreshToken;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly refreshTokens: RefreshTokensService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResult> {
    const user = await this.users.create({
      email: dto.email,
      passwordHash: await hashPassword(dto.password),
      timezone: dto.timezone,
    });
    return this.startSession(user);
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    const user = await this.users.findByEmail(dto.email);
    // Same work and the same error whether the e-mail is unknown or the password is wrong.
    const valid = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), dto.password);
    if (!user || !valid) {
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        'Invalid email or password',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return this.startSession(user);
  }

  async refresh(rawRefreshToken: string | undefined): Promise<AuthResult> {
    const { user, next } = await this.refreshTokens.rotate(rawRefreshToken);
    return { body: await this.accessResponse(user), refresh: next };
  }

  logout(rawRefreshToken: string | undefined): Promise<void> {
    return this.refreshTokens.revokeSessionOf(rawRefreshToken);
  }

  logoutAll(userId: string): Promise<void> {
    return this.refreshTokens.revokeAllForUser(userId);
  }

  private async startSession(user: User): Promise<AuthResult> {
    return {
      body: await this.accessResponse(user),
      refresh: await this.refreshTokens.issueForNewSession(user.id),
    };
  }

  private async accessResponse(user: User): Promise<AuthResponseDto> {
    const payload: AccessTokenPayload = { sub: user.id, role: user.role };
    return {
      accessToken: await this.jwt.signAsync(payload),
      tokenType: 'Bearer',
      expiresIn: this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }),
      user: UserDto.from(user),
    };
  }
}
