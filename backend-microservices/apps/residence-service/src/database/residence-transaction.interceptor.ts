import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { from, lastValueFrom, Observable } from 'rxjs';
import {Reflector} from '@nestjs/core';
import { ResidenceUnitOfWork } from './residence-unit-of-work';

@Injectable()
export class ResidenceTransactionInterceptor implements NestInterceptor {
  constructor(private readonly work:ResidenceUnitOfWork,private readonly reflector:Reflector){}
  intercept(context:ExecutionContext,next:CallHandler):Observable<unknown> {
    const request=context.switchToHttp().getRequest<{method:string}>();
    const readOnly=this.reflector.getAllAndOverride<boolean>('residence:read-only',[context.getHandler(),context.getClass()]);
    if(readOnly)return next.handle();
    if(['GET','HEAD','OPTIONS'].includes(request.method)) return next.handle();
    return from(this.work.transaction(()=>lastValueFrom(next.handle(),{defaultValue:undefined})));
  }
}
