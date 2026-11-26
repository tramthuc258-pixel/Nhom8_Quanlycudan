import { BadRequestException, Body, ConflictException, Controller, Injectable, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../../../libs/common/src/database/database.service';
import { InternalGuard } from '../../../libs/common/src/auth';
import { RecipientDirectory } from './recipient-directory';
import { insertNotification } from './notifications.repository';

class NotificationInputDto {
 @IsString() @MinLength(1) @MaxLength(200) title!:string;
 @IsString() @MinLength(1) @MaxLength(100000) message!:string;
 @IsOptional() @IsIn(['INVOICE','MAINTENANCE','HOUSING','AMENITY','SERVICE','SYSTEM']) type?:string;
 @IsOptional() @IsString() @MaxLength(50) referenceType?:string;
 @IsOptional() @IsUUID() referenceId?:string;
}
export class CommunicationEventDto {
 @IsUUID() eventId!:string;
 @IsOptional() @IsIn(['notification','devices.revoke-user']) kind?:string;
 @IsOptional() @IsString() @MaxLength(100) producer?:string;
 @IsOptional() @IsString() @MaxLength(100) domain?:string;
 @IsOptional() @IsDateString() occurredAt?:string;
 @IsOptional() @IsUUID() userId?:string;
 @IsOptional() @IsUUID() buildingId?:string;
 @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID(undefined,{each:true}) userIds?:string[];
 @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID(undefined,{each:true}) recipientIds?:string[];
 @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID(undefined,{each:true}) excludeUserIds?:string[];
 @IsOptional() @IsArray() @ArrayMaxSize(7) @IsIn(['ADMIN','RESIDENT','MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN'],{each:true}) roles?:string[];
 @IsOptional() @ValidateNested() @Type(()=>NotificationInputDto) input?:NotificationInputDto;
 @IsOptional() @IsString() @MaxLength(200) title?:string;
 @IsOptional() @IsString() @MaxLength(100000) body?:string;
 @IsOptional() @IsString() @MaxLength(100000) message?:string;
 @IsOptional() @IsIn(['INVOICE','MAINTENANCE','HOUSING','AMENITY','SERVICE','SYSTEM']) type?:string;
 @IsOptional() @IsString() @MaxLength(50) referenceType?:string;
 @IsOptional() @IsUUID() referenceId?:string;
}
export function payloadHash(value:unknown):string {
 const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,canonical(x)])):v;
 return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}
@Injectable()
export class CommunicationEvents {
 constructor(private readonly db:DatabaseService,private readonly recipients:RecipientDirectory) {}
 async accept(body:CommunicationEventDto) {
  const kind=body.kind??'notification';
  const input=body.input??(body.title&&(body.body||body.message)?{title:body.title,message:body.body??body.message!,type:body.type,referenceType:body.referenceType,referenceId:body.referenceId}:undefined);
  const ids=[...new Set([...(body.userId?[body.userId]:[]),...(body.userIds??[]),...(body.recipientIds??[])])];
  if(kind==='devices.revoke-user'&&!ids.length)throw new BadRequestException('Thiếu tài khoản cần thu hồi thiết bị.');
  if(kind==='notification'&&(!input||(!ids.length&&(!body.buildingId||!body.roles?.length))))throw new BadRequestException('Thiếu nội dung hoặc đối tượng nhận.');
  const hash=payloadHash({...body,kind});
  return this.db.transaction(async tx=>{
   const inserted=await tx.query('INSERT INTO processed_events(event_id,payload_hash) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING event_id',[body.eventId,hash]);
   if(!inserted.rowCount) {
    const previous=(await tx.query('SELECT payload_hash FROM processed_events WHERE event_id=$1',[body.eventId])).rows[0];
    if(previous?.payload_hash!==hash)throw new ConflictException('Mã sự kiện đã được dùng cho nội dung khác.');
    return {accepted:true,deduplicated:true};
   }
   if(kind==='devices.revoke-user') {
    await tx.query('UPDATE device_installations SET is_active=false,updated_at=clock_timestamp() WHERE user_id=ANY($1::uuid[]) AND is_active',[ids]);
   } else {
    for(const userId of await this.recipients.notification(body))await insertNotification(tx,userId,input!);
   }
   return {accepted:true,deduplicated:false};
  });
 }
}
@Controller('internal/communication')
@UseGuards(InternalGuard)
export class CommunicationEventsController {
 constructor(private readonly events:CommunicationEvents) {}
 @Post('events') accept(@Body() body:CommunicationEventDto) { return this.events.accept(body); }
}
