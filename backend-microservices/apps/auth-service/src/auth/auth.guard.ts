import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AuthService } from '../services/auth.service';
import type { AuthenticatedUser } from '../contracts/auth.types';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user: AuthenticatedUser }>();
    const bearer = request.header('authorization');
    if (!bearer?.startsWith('Bearer ')) throw new UnauthorizedException();
    let sub: string;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(
        bearer.slice(7),
      );
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          payload.sub,
        )
      )
        throw new Error();
      sub = payload.sub;
    } catch {
      throw new UnauthorizedException(
        'Access token không hợp lệ hoặc đã hết hạn.',
      );
    }
    request.user = await this.auth.validateAccessToken({ sub });
    return true;
  }
}
