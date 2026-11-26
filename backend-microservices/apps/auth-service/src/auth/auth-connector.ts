import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

@Injectable()
export class AuthConnectorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const supplied = context.switchToHttp().getRequest<Request>().header('x-internal-token');
    const expected = process.env.INTERNAL_SERVICE_TOKEN;
    const actual = Buffer.from(supplied ?? '');
    const wanted = Buffer.from(expected ?? '');
    if (!expected || !supplied || actual.length !== wanted.length ||
      !timingSafeEqual(actual, wanted))
      throw new UnauthorizedException('Không được truy cập API nội bộ.');
    return true;
  }
}
