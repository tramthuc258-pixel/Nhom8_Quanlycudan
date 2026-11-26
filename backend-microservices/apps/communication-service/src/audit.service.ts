import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { auditEventHash, sanitizeAuditValue, type AuditEvent } from '../../../libs/common/src/audit/audit-contract';
import { DatabaseService } from '../../../libs/common/src/database/database.service';
import { DirectoryClient } from '../../../libs/common/src/directory-client';
import { payloadHash } from './communication-events';
import type { AuditEventDto } from './dto/audit-event.dto';
import type { FindAuditLogsDto } from './dto/find-audit-logs.dto';
@Injectable()
export class AuditService {
 constructor(private readonly db:DatabaseService,private readonly directory:DirectoryClient) {}
 private event(dto:AuditEventDto):AuditEvent {
  return {eventId:dto.eventId,producer:dto.producer,actor:{id:dto.actor.id,fullName:dto.actor.fullName,email:dto.actor.email},
   action:dto.action,resource:dto.resource,targetId:dto.targetId??null,path:dto.path,statusCode:dto.statusCode,
   metadata:sanitizeAuditValue(dto.metadata??{}) as Record<string,unknown>,ipAddress:dto.ipAddress??null,createdAt:new Date(dto.createdAt).toISOString()};
 }
 async prepare(dto:AuditEventDto) {
  if(dto.statusCode!==0)throw new BadRequestException('Nhật ký chuẩn bị phải có trạng thái chưa quan sát kết quả.');
  const event=this.event(dto),hash=auditEventHash(event);
  return this.db.transaction(async tx=>{
   const inserted=await tx.query(`INSERT INTO audit_logs(id,actor_id,actor_full_name,actor_email,action,resource,target_id,path,status_code,metadata,ip_address,created_at,prepare_hash)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`,
    [event.eventId,event.actor.id,event.actor.fullName,event.actor.email,event.action,event.resource,event.targetId,event.path,
     {...event.metadata,outcome:'started'},event.ipAddress,event.createdAt,hash]);
   if(!inserted.rowCount) {
    const current=(await tx.query('SELECT prepare_hash FROM audit_logs WHERE id=$1',[event.eventId])).rows[0];
    if(current?.prepare_hash!==hash)throw new ConflictException('Mã nhật ký đã được dùng cho nội dung khác.');
   }
   return {accepted:true,eventId:event.eventId,deduplicated:!inserted.rowCount};
  });
 }
 async complete(dto:{eventId:string;statusCode:number;targetId?:string|null}) {
  return this.db.transaction(async tx=>{
   const current=(await tx.query('SELECT target_id,completion_hash FROM audit_logs WHERE id=$1 FOR UPDATE',[dto.eventId])).rows[0];
   if(!current)throw new NotFoundException('Chưa có nhật ký chuẩn bị cho yêu cầu này.');
   const target=dto.targetId??current.target_id;
   const hash=payloadHash({eventId:dto.eventId,statusCode:dto.statusCode,targetId:target});
   if(current.completion_hash) {
    if(current.completion_hash!==hash)throw new ConflictException('Kết quả nhật ký đã chốt với nội dung khác.');
    return {accepted:true,eventId:dto.eventId,deduplicated:true};
   }
   await tx.query(`UPDATE audit_logs SET status_code=$2,target_id=$3,completion_hash=$4,
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('outcome',$5::text) WHERE id=$1`,
    [dto.eventId,dto.statusCode,target,hash,dto.statusCode>0?'responseObserved':'unknown']);
   return {accepted:true,eventId:dto.eventId,deduplicated:false};
  });
 }
 async findAll(query:FindAuditLogsDto) {
  const values:unknown[]=[],where:string[]=[];
  const bind=(v:unknown)=>{values.push(v);return '$'+values.length;};
  if(query.actorId)where.push(`actor_id=${bind(query.actorId)}`);
  if(query.action)where.push(`action=${bind(query.action)}`);
  if(query.resource)where.push(`resource=${bind(query.resource)}`);
  if(query.from)where.push(`created_at>=${bind(query.from)}::timestamptz`);
  if(query.to)where.push(`created_at<=${bind(query.to)}::timestamptz`);
  const limit=bind(query.limit??100);
  const rows=(await this.db.query(`SELECT id,actor_id AS "actorId",actor_full_name AS "actorFullName",actor_email AS "actorEmail",
   action,resource,target_id AS "targetId",path,status_code AS "statusCode",metadata,ip_address AS "ipAddress",created_at AS "createdAt",
   completion_hash AS "completionHash" FROM audit_logs ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY created_at DESC,id DESC LIMIT ${limit}`,values)).rows;
  const missing=[...new Set(rows.filter(r=>!r.actorFullName||!r.actorEmail).map(r=>r.actorId))] as string[];
  const users=missing.length?await this.directory.users(missing):[];
  const userMap=new Map(users.map(u=>[u.id,u]));
  return {items:rows.map(row=>{
   const {actorFullName,actorEmail,completionHash,...item}=row;
   let metadata=sanitizeAuditValue(row.metadata) as Record<string,unknown>|null;
   if(!completionHash&&row.statusCode===0&&Date.now()-new Date(row.createdAt).getTime()>60000)metadata={...(metadata??{}),outcome:'unknown'};
   return {...item,metadata,actor:{id:row.actorId,fullName:actorFullName??userMap.get(row.actorId)?.fullName??'Tài khoản đã ngừng hoạt động',email:actorEmail??userMap.get(row.actorId)?.email??''}};
  })};
 }
}
