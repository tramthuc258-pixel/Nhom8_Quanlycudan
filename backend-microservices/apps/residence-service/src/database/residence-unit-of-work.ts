import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { enqueueEvent } from '../../../../libs/common/src/events';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from './prisma.service';

/** A transaction is shared by the merged housing/registry/personnel workflow. */
@Injectable()
export class ResidenceUnitOfWork {
  private readonly scope = new AsyncLocalStorage<Prisma.TransactionClient>();
  constructor(private readonly db: PrismaService) {}
  get client(): Prisma.TransactionClient { return this.scope.getStore() ?? this.db; }
  get inTransaction() { return this.scope.getStore() !== undefined; }
  transaction<T>(action:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T> {
    const current=this.scope.getStore();
    if(current) return action(current);
    return this.db.$transaction(async tx=>{
      // Only local writes are serialized; no distributed lock or source replica.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(519005,1)::text`;
      return this.scope.run(tx,()=>action(tx));
    },{timeout:45000,maxWait:45000});
  }
  async event(body:Record<string,unknown>):Promise<void> {
    await enqueueEvent(this.client,{producer:'residence-service',...body});
  }
}
