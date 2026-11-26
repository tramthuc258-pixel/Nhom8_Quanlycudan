import { CanActivate, ExecutionContext, Global, Injectable, Module, SetMetadata, UnauthorizedException, ForbiddenException, createParamDecorator } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import type { Actor } from '../../contracts/src';
import { DirectoryClient, internalToken } from './directory-client';
export type AuthenticatedRequest = Request & {user:Actor};
export const Roles = (...roles: string[]) => SetMetadata('roles',roles);
export const CurrentUser = createParamDecorator((_data:unknown, context:ExecutionContext):Actor => context.switchToHttp().getRequest<AuthenticatedRequest>().user);
@Injectable()
export class InternalGuard implements CanActivate {
  canActivate(context:ExecutionContext):boolean {
    const supplied = context.switchToHttp().getRequest<Request>().header('x-internal-token');
    const expected = internalToken();
    if (!supplied || Buffer.byteLength(supplied)!==Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied),Buffer.from(expected))) throw new UnauthorizedException();
    return true;
  }
}
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt:JwtService,private readonly directory:DirectoryClient) {}
  async canActivate(context:ExecutionContext):Promise<boolean> {
    const req=context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth=req.header('authorization');
    if (!auth?.startsWith('Bearer ')) throw new UnauthorizedException('Thiếu access token.');
    let id:string;
    try { const p=await this.jwt.verifyAsync<{sub:string}>(auth.slice(7)); if(typeof p.sub!=='string') throw new Error(); id=p.sub; }
    catch { throw new UnauthorizedException('Access token không hợp lệ hoặc đã hết hạn.'); }
    const actor=await this.directory.actor(id);
    if(actor.status!=='ACTIVE'||actor.deleted) throw new UnauthorizedException('Tài khoản không hoạt động.');
    if(actor.mustChangePassword) throw new ForbiddenException('Bạn cần đổi mật khẩu trước khi sử dụng chức năng này.');
    req.user=actor; return true;
  }
}
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector:Reflector) {}
  canActivate(context:ExecutionContext):boolean {
    const allowed=this.reflector.getAllAndOverride<string[]>('roles',[context.getHandler(),context.getClass()]);
    if(!allowed?.length)return true;
    const user=context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if(!user?.roles.some(role=>allowed.includes(role)))throw new ForbiddenException('Bạn không có quyền thực hiện chức năng này.');
    return true;
  }
}
@Global()
@Module({imports:[JwtModule.registerAsync({useFactory:()=>{
  const secret=process.env.JWT_SECRET; if(!secret) throw new Error('Missing JWT_SECRET.'); return {secret};
}})],providers:[DirectoryClient,AuthGuard,RolesGuard,InternalGuard],exports:[DirectoryClient,AuthGuard,RolesGuard,InternalGuard,JwtModule]})
export class AuthenticationModule {}
