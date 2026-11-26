import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../../../libs/common/src/database/database.service';
import { AuthLocks } from '../database/auth-locks';
import { IdentityClient, type Identity } from '../integrations/identity.client';
import { AuthMailService } from './auth-mail.service';
import type { AuthResponse, AuthenticatedUser } from '../contracts/auth.types';
import {
  JWT_EXPIRES_IN,
  REFRESH_TOKEN_EXPIRES_DAYS,
} from '../auth/auth.constants';
import type { LoginDto } from '../dto/login.dto';
import type { RegisterDto } from '../dto/register.dto';
import type { VerifyRegistrationDto } from '../dto/verify-registration.dto';
import type { ForgotPasswordDto } from '../dto/forgot-password.dto';
import type { ResetPasswordDto } from '../dto/reset-password.dto';
import type { ChangePasswordDto } from '../dto/change-password.dto';
import type { UpdateProfileDto } from '../dto/update-profile.dto';
import { residenceRequest } from '../integrations/residence.client';

export function credentialVersion(passwordHash: string): string {
  return createHash('sha256').update(passwordHash).digest('hex');
}
type Registration = {
  email: string;
  user_id: string;
  full_name: string;
  phone: string | null;
  password_hash: string;
  code_hash: string;
  expires_at: Date;
  attempts: number;
};
type Session = {
  id: string;
  user_id: string;
  token_hash: string;
  credential_version: string;
  expires_at: Date;
  revoked_at: Date | null;
};
type ResetChallenge = {
  code_hash: string;
  credential_version: string;
  expires_at: Date;
  attempts: number;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
    private readonly identities: IdentityClient,
    private readonly mail: AuthMailService,
    private readonly locks: AuthLocks,
  ) {}

  async login(dto: LoginDto): Promise<AuthResponse> {
    const known = await this.identities.lookup({
      email: dto.email.trim().toLowerCase(),
    });
    if (!known)
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng.');
    return this.locks.run('user:' + known.id, async () => {
      const identity = this.active(
        await this.identities.lookup({ id: known.id }),
      );
      if (!(await compare(dto.password, identity.passwordHash))) {
        throw new UnauthorizedException('Email hoặc mật khẩu không đúng.');
      }
      return this.mint(identity);
    });
  }

  async validateAccessToken(payload: {
    sub: string;
  }): Promise<AuthenticatedUser> {
    return this.active(await this.identities.lookup({ id: payload.sub }))
      .profile;
  }

  async requestRegistrationOtp(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    return this.locks.run('registration:' + email, async () => {
      if (await this.identities.lookup({ email }))
        throw new ConflictException('Email đã được sử dụng.');
      const code = String(randomInt(100000, 1000000));
      const [passwordHash, codeHash] = await Promise.all([
        hash(dto.password, 12),
        hash(code, 12),
      ]);
      await this.db.query(
        `
        INSERT INTO registration_verifications(email, user_id, full_name, phone, password_hash, code_hash, expires_at, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,now()+interval '15 minutes',now())
        ON CONFLICT(email) DO UPDATE SET user_id=EXCLUDED.user_id,full_name=EXCLUDED.full_name,
        phone=EXCLUDED.phone,password_hash=EXCLUDED.password_hash,code_hash=EXCLUDED.code_hash,
        expires_at=EXCLUDED.expires_at,attempts=0,updated_at=now()
      `,
        [
          email,
          randomUUID(),
          dto.fullName.trim(),
          dto.phone?.trim() || null,
          passwordHash,
          codeHash,
        ],
      );
      const delivered = await this.mail.sendRegistrationVerificationCode(
        email,
        code,
      );
      return {
        message: delivered
          ? 'Homie đã gửi mã OTP xác minh đến email của bạn.'
          : 'Hãy dùng mã OTP thử nghiệm hiển thị trên ứng dụng.',
        expiresInSeconds: 900,
        ...(!delivered ? { developmentCode: code } : {}),
      };
    });
  }

  async verifyRegistrationOtp(
    dto: VerifyRegistrationDto,
  ): Promise<AuthResponse> {
    const email = dto.email.trim().toLowerCase();
    return this.locks.run('registration:' + email, async () => {
      const {
        rows: [challenge],
      } = await this.db.query<Registration>(
        'SELECT * FROM registration_verifications WHERE email=$1',
        [email],
      );
      if (
        !challenge ||
        challenge.attempts >= 5 ||
        challenge.expires_at <= new Date() ||
        !(await compare(dto.code, challenge.code_hash))
      ) {
        await this.db.query(
          `
          UPDATE registration_verifications SET attempts=least(attempts+1,5),updated_at=now() WHERE email=$1
        `,
          [email],
        );
        throw new BadRequestException(
          'Mã OTP không hợp lệ, đã hết hạn hoặc đã nhập sai quá số lần cho phép.',
        );
      }
      const identity = this.active(
        await this.identities.register({
          id: challenge.user_id,
          email,
          fullName: challenge.full_name,
          phone: challenge.phone,
          passwordHash: challenge.password_hash,
        }),
      );
      return this.db.transaction(async (tx) => {
        await tx.query(
          'DELETE FROM registration_verifications WHERE email=$1',
          [email],
        );
        return this.mint(identity, tx);
      });
    });
  }

  async requestPasswordReset(dto: ForgotPasswordDto) {
    const message =
      'Nếu email tồn tại, Homie đã gửi mã đặt lại mật khẩu có hiệu lực 15 phút.';
    const known = await this.identities.lookup({
      email: dto.email.trim().toLowerCase(),
    });
    if (!known || known.status !== 'ACTIVE') return { message };
    return this.locks.run('user:' + known.id, async () => {
      const identity = this.active(
        await this.identities.lookup({ id: known.id }),
      );
      const code = String(randomInt(100000, 1000000));
      await this.db.query(
        `
        INSERT INTO password_reset_challenges(user_id,code_hash,expires_at,credential_version)
        VALUES ($1,$2,now()+interval '15 minutes',$3)
        ON CONFLICT(user_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at,
        credential_version=EXCLUDED.credential_version,attempts=0
      `,
        [
          identity.id,
          await hash(code, 12),
          credentialVersion(identity.passwordHash),
        ],
      );
      const delivered = await this.mail.sendPasswordResetCode(
        identity.email,
        code,
      );
      return { message, ...(!delivered ? { developmentCode: code } : {}) };
    });
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const known = await this.identities.lookup({
      email: dto.email.trim().toLowerCase(),
    });
    if (!known)
      throw new BadRequestException(
        'Mã xác nhận không hợp lệ hoặc đã hết hạn.',
      );
    await this.locks.run('user:' + known.id, async () => {
      const identity = this.active(
        await this.identities.lookup({ id: known.id }),
      );
      const {
        rows: [challenge],
      } = await this.db.query<ResetChallenge>(
        'SELECT * FROM password_reset_challenges WHERE user_id=$1',
        [identity.id],
      );
      if (
        !challenge ||
        challenge.attempts >= 5 ||
        challenge.expires_at <= new Date() ||
        challenge.credential_version !==
          credentialVersion(identity.passwordHash) ||
        !(await compare(dto.code, challenge.code_hash))
      ) {
        await this.db.query(
          'UPDATE password_reset_challenges SET attempts=least(attempts+1,5) WHERE user_id=$1',
          [identity.id],
        );
        throw new BadRequestException(
          'Mã xác nhận không hợp lệ hoặc đã hết hạn.',
        );
      }
      await this.identities.password(
        identity.id,
        identity.passwordHash,
        await hash(dto.newPassword, 12),
      );
      await this.db.transaction(async (tx) => {
        await tx.query(
          'UPDATE refresh_sessions SET revoked_at=now(),updated_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
          [identity.id],
        );
        await tx.query(
          'DELETE FROM password_reset_challenges WHERE user_id=$1',
          [identity.id],
        );
      });
    });
  }

  async updateProfile(
    id: string,
    dto: UpdateProfileDto,
  ): Promise<AuthenticatedUser> {
    return this.locks.run('user:' + id, async () => {
      this.active(await this.identities.lookup({ id }));
      return this.publicProfile(await this.identities.profile(id, dto));
    });
  }

  /** Public display enrichment only; token validation and internal actor stay local. */
  async publicProfile(profile: AuthenticatedUser): Promise<AuthenticatedUser> {
    if (!process.env.RESIDENCE_SERVICE_URL) return profile;
    try {
      const access = await residenceRequest<{primaryApartmentCode?: string | null}>('access',{userId:profile.id});
      return {...profile,apartmentCode:access.primaryApartmentCode??null};
    } catch {
      // Sign-in must not fail because an optional residence label is unavailable.
      return profile;
    }
  }

  async changePassword(
    id: string,
    dto: ChangePasswordDto,
  ): Promise<AuthResponse> {
    return this.locks.run('user:' + id, async () => {
      const identity = this.active(await this.identities.lookup({ id }));
      if (!(await compare(dto.currentPassword, identity.passwordHash))) {
        throw new BadRequestException('Mật khẩu hiện tại không chính xác.');
      }
      const changed = this.active(
        await this.identities.password(
          id,
          identity.passwordHash,
          await hash(dto.newPassword, 12),
        ),
      );
      return this.db.transaction(async (tx) => {
        await tx.query(
          'UPDATE refresh_sessions SET revoked_at=now(),updated_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
          [id],
        );
        await tx.query(
          'DELETE FROM password_reset_challenges WHERE user_id=$1',
          [id],
        );
        return this.mint(changed, tx);
      });
    });
  }

  async refresh(rawToken: string): Promise<AuthResponse> {
    const parsed = this.parseToken(rawToken);
    const {
      rows: [known],
    } = await this.db.query<Session>(
      'SELECT * FROM refresh_sessions WHERE id=$1',
      [parsed.id],
    );
    if (!known)
      throw new UnauthorizedException(
        'Phiên đăng nhập đã hết hạn hoặc bị thu hồi.',
      );
    return this.locks.run('user:' + known.user_id, async () => {
      const {
        rows: [session],
      } = await this.db.query<Session>(
        'SELECT * FROM refresh_sessions WHERE id=$1',
        [parsed.id],
      );
      const identity = this.active(
        await this.identities.lookup({ id: known.user_id }),
      );
      if (
        !session ||
        session.revoked_at ||
        session.expires_at <= new Date() ||
        session.token_hash !== parsed.hash ||
        session.credential_version !== credentialVersion(identity.passwordHash)
      ) {
        throw new UnauthorizedException(
          'Phiên đăng nhập đã hết hạn hoặc bị thu hồi.',
        );
      }
      return this.db.transaction(async (tx) => {
        const result = await tx.query(
          `
          UPDATE refresh_sessions SET revoked_at=now(),updated_at=now()
          WHERE id=$1 AND token_hash=$2 AND revoked_at IS NULL RETURNING id
        `,
          [parsed.id, parsed.hash],
        );
        if (result.rowCount !== 1)
          throw new UnauthorizedException('Refresh token đã được sử dụng.');
        return this.mint(identity, tx);
      });
    });
  }

  async logout(rawToken: string): Promise<void> {
    let parsed: { id: string; hash: string };
    try {
      parsed = this.parseToken(rawToken);
    } catch {
      return;
    }
    await this.db.query(
      `
      UPDATE refresh_sessions SET revoked_at=now(),updated_at=now()
      WHERE id=$1 AND token_hash=$2 AND revoked_at IS NULL
    `,
      [parsed.id, parsed.hash],
    );
  }

  private active(identity: Identity | null): Identity {
    if (!identity || identity.status !== 'ACTIVE')
      throw new UnauthorizedException('Tài khoản không còn hoạt động.');
    return identity;
  }

  private parseToken(rawToken: string): { id: string; hash: string } {
    const match =
      /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]+)$/i.exec(
        rawToken,
      );
    if (!match) throw new UnauthorizedException('Refresh token không hợp lệ.');
    return { id: match[1], hash: credentialVersion(match[2]) };
  }

  private async mint(
    identity: Identity,
    tx?: PoolClient,
  ): Promise<AuthResponse> {
    const accessToken = await this.jwt.signAsync({
      sub: identity.id,
      email: identity.email,
      roles: identity.profile.roles,
    });
    const id = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    const sql = `
      INSERT INTO refresh_sessions(id,user_id,token_hash,expires_at,updated_at,credential_version)
      VALUES ($1,$2,$3,$4,now(),$5)
    `;
    const values = [
      id,
      identity.id,
      credentialVersion(secret),
      new Date(Date.now() + REFRESH_TOKEN_EXPIRES_DAYS * 86400000),
      credentialVersion(identity.passwordHash),
    ];
    if (tx) await tx.query(sql, values);
    else await this.db.query(sql, values);
    return {
      accessToken,
      refreshToken: `${id}.${secret}`,
      tokenType: 'Bearer',
      expiresIn: JWT_EXPIRES_IN,
      user: await this.publicProfile(identity.profile),
    };
  }
}
