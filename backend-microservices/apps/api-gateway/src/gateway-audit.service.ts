import {Injectable,ServiceUnavailableException} from '@nestjs/common';
import {JwtService} from '@nestjs/jwt';
import type {Request} from 'express';
import {DirectoryClient,internalPost} from '../../../libs/common/src/directory-client';
import {createAuditEvent,type AuditEvent} from '../../../libs/common/src/audit/audit-contract';
@Injectable()
export class GatewayAuditJournal {
 private readonly directory=new DirectoryClient();
 private readonly jwt=new JwtService({secret:process.env.JWT_SECRET});
 private url(){return process.env.COMMUNICATION_SERVICE_URL??'http://127.0.0.1:7104';}
 async prepare(request:Request):Promise<AuditEvent|null>{
  if(!['POST','PATCH','PUT','DELETE'].includes(request.method))return null;
  const authorization=request.header('authorization');if(!authorization?.startsWith('Bearer '))return null;
  let id:string;
  try{const p=await this.jwt.verifyAsync<{sub:string}>(authorization.slice(7));if(typeof p.sub!=='string')return null;id=p.sub;}catch{return null;}
  const actor=await this.directory.actor(id);
  const event=createAuditEvent({producer:'api-gateway',actor,method:request.method,path:request.originalUrl,body:request.body,ipAddress:request.ip});
  await internalPost(this.url(),'/api/internal/communication/audit/prepare',{event});return event;
 }
 async complete(event:AuditEvent|null,statusCode:number,targetId?:string|null){
  if(!event)return;
  try{await internalPost(this.url(),'/api/internal/communication/audit/complete',{eventId:event.eventId,statusCode,targetId:targetId??event.targetId});}
  catch{throw new ServiceUnavailableException('Yêu cầu đã được gửi; cần kiểm tra dữ liệu trước khi thao tác lại vì nhật ký chưa xác nhận kết quả.');}
 }
 async status(){return {enabled:true,storage:'communication-service'};}
}
