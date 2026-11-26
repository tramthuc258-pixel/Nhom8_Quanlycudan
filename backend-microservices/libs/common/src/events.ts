import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import { internalPost } from './directory-client';
export const outboxSql=`CREATE TABLE IF NOT EXISTS outbox_events (
 event_id uuid PRIMARY KEY,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz,attempts integer NOT NULL DEFAULT 0,available_at timestamptz NOT NULL DEFAULT now());
 CREATE INDEX IF NOT EXISTS outbox_pending ON outbox_events(available_at,created_at) WHERE delivered_at IS NULL;`;
export type EventTransaction = {query:(sql:string,values?:any[])=>PromiseLike<unknown>} | {$executeRawUnsafe:(sql:string,...values:any[])=>PromiseLike<unknown>};
export async function enqueueEvent(tx:EventTransaction,body:Record<string,any>):Promise<string> {
  const eventId=typeof body.eventId==='string'?body.eventId:randomUUID();
  const values=[eventId,JSON.stringify({...body,eventId})];
  const sql='INSERT INTO outbox_events(event_id,payload) VALUES($1::uuid,$2::jsonb)';
  if('$executeRawUnsafe' in tx)await tx.$executeRawUnsafe(sql,...values); else await tx.query(sql,values);
  return eventId;
}
/** Uses the owner's database only. Ack after receiver's durable idempotent commit. */
@Injectable()
export class EventPublisher implements OnModuleInit,OnModuleDestroy {
  private pool?:Pool; private timer?:NodeJS.Timeout; private stopped=false; private running=false;
  private readonly logger=new Logger(EventPublisher.name);
  async onModuleInit() {
    const key=process.env.DATABASE_URL ?? process.env[`${(process.env.APP_NAME??'').replace('-service','').toUpperCase()}_DATABASE_URL`];
    if(!key)throw new Error('Missing owner DATABASE_URL for event publisher.');
    this.pool=new Pool({connectionString:key,max:2,connectionTimeoutMillis:5000,query_timeout:12000,keepAlive:true});
    this.pool.on('error',()=>this.logger.warn('Outbox sẽ kết nối lại.'));
    // DDL is managed by migrations, never fetched from another service.
    this.timer=setInterval(()=>void this.flush(),1000);this.timer.unref();
  }
  async deliver(payload:Record<string,any>) {
    const kind=payload.kind??'notification';
    const operationId=payload.eventId;
    if(kind==='auth.ensure-resident'||kind==='auth.profile-effects') {
      const path=kind==='auth.ensure-resident'?'roles/ensure-resident':'profile-effects';
      const body=kind==='auth.ensure-resident'?{operationId,userId:payload.userId}:{operationId,userId:payload.userId,...(payload.fillPhone!==undefined?{fillPhone:payload.fillPhone}:{}),...(payload.setPhone!==undefined?{setPhone:payload.setPhone}:{})};
      return internalPost(process.env.AUTH_SERVICE_URL??'http://127.0.0.1:7101',`/api/internal/auth/${path}`,body);
    }
    return internalPost(process.env.COMMUNICATION_SERVICE_URL??'http://127.0.0.1:7104','/api/internal/communication/events',payload);
  }
  async flush() {
    if(this.running||this.stopped||!this.pool)return;this.running=true;
    try {
      for(let i=0;i<20&&!this.stopped;i++) {
        const tx=await this.pool.connect();let eventId:string|undefined;
        try {
          await tx.query('BEGIN');
          const event=(await tx.query('SELECT event_id,payload FROM outbox_events WHERE delivered_at IS NULL AND available_at<=now() ORDER BY created_at,event_id LIMIT 1 FOR UPDATE SKIP LOCKED')).rows[0];
          if(!event){await tx.query('COMMIT');break;}eventId=event.event_id;
          await this.deliver(event.payload);
          await tx.query('UPDATE outbox_events SET delivered_at=now() WHERE event_id=$1',[eventId]);await tx.query('COMMIT');
        } catch {
          await tx.query('ROLLBACK').catch(()=>{});
          if(eventId)await tx.query("UPDATE outbox_events SET attempts=attempts+1,available_at=now()+least(60,power(2,least(attempts+1,6)))*interval '1 second' WHERE event_id=$1 AND delivered_at IS NULL",[eventId]).catch(()=>{});
          this.logger.warn('Sự kiện được giữ lại để thử lại.');break;
        } finally {tx.release();}
      }
    } catch {this.logger.warn('Outbox chưa sẵn sàng.');}finally{this.running=false;}
  }
  async onModuleDestroy(){this.stopped=true;if(this.timer)clearInterval(this.timer);while(this.running)await new Promise(r=>setTimeout(r,20));await this.pool?.end();}
}
