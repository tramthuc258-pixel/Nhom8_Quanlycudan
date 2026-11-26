import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Actor } from '../../../libs/contracts/src';
import { DirectoryClient } from '../../../libs/common/src/directory-client';
import { DatabaseService } from '../../../libs/common/src/database/database.service';
import { insertNotification } from './notifications.repository';
import { RecipientDirectory } from './recipient-directory';
import type { CreateAnnouncementDto } from './dto/create-announcement.dto';
interface Announcement {
 id:string;authorId:string;buildingId:string|null;title:string;content:string;category:string;priority:string;audience:string;
 publishedAt:Date|null;expiresAt:Date|null;isPinned:boolean;isPublished:boolean;createdAt:Date;updatedAt:Date;
 deliveryRevision:string;deliveredRevision:string;nextDeliveryAt:Date|null;
}
const columns=`id,author_id AS "authorId",building_id AS "buildingId",title,content,category,priority,audience,
 published_at AS "publishedAt",expires_at AS "expiresAt",is_pinned AS "isPinned",is_published AS "isPublished",
 created_at AS "createdAt",updated_at AS "updatedAt",delivery_revision AS "deliveryRevision",
 delivered_revision AS "deliveredRevision",next_delivery_at AS "nextDeliveryAt"`;
@Injectable()
export class AnnouncementsService implements OnModuleInit,OnModuleDestroy {
 private timer?:NodeJS.Timeout;private current?:Promise<void>;private stopping=false;
 private readonly logger=new Logger(AnnouncementsService.name);
 constructor(private readonly db:DatabaseService,private readonly directory:DirectoryClient,private readonly recipients:RecipientDirectory) {}
 onModuleInit() {
  if(process.env.ANNOUNCEMENT_SCHEDULER_DISABLED==='true')return;
  const tick=()=>{this.current??=this.flush().catch(()=>this.logger.warn('Bản tin được giữ lại để phát hành hoặc kết thúc sau.')).finally(()=>{this.current=undefined;});};
  this.timer=setInterval(tick,1000);this.timer.unref();
 }
 async onModuleDestroy(){this.stopping=true;if(this.timer)clearInterval(this.timer);await this.current;}
 canManage(user:Actor){return user.roles.some(r=>r==='ADMIN'||r==='MANAGEMENT');}
 private async scope(user:Actor):Promise<string[]|null>{
  if(user.roles.includes('ADMIN'))return null;
  const access=await this.directory.access(user.id);
  if(user.roles.includes('RESIDENT')) {
   const apartments=access.apartmentIds.length?await this.directory.apartments({ids:access.apartmentIds}):[];
   return [...new Set(apartments.map(a=>a.buildingId))];
  }
  return access.buildingIds;
 }
 private visible(row:Announcement,user:Actor,buildings:string[]|null,now=new Date()) {
  if(row.buildingId&&buildings!==null&&!buildings.includes(row.buildingId))return false;
  if(this.canManage(user))return true;
  return row.isPublished && row.publishedAt!==null && row.publishedAt<=now && (!row.expiresAt||row.expiresAt>now)
   &&(row.audience==='ALL'||(row.audience==='RESIDENTS'&&user.roles.includes('RESIDENT'))||(row.audience==='MANAGERS'&&user.roles.some(r=>r==='ADMIN'||r==='MANAGEMENT')));
 }
 private async assertManage(row:{buildingId:string|null},user:Actor) {
  if(!this.canManage(user))throw new ForbiddenException('Bạn không có quyền quản lý bản tin.');
  if(!row.buildingId){if(!user.roles.includes('ADMIN'))throw new ForbiddenException('Chỉ quản trị viên được quản lý bản tin toàn hệ thống.');return;}
  const [scope,buildings]=await Promise.all([this.scope(user),this.directory.buildings({ids:[row.buildingId]})]);
  if(!buildings.some(b=>b.id===row.buildingId))throw new NotFoundException('Không tìm thấy tòa nhà.');
  if(scope!==null&&!scope.includes(row.buildingId))throw new ForbiddenException('Bạn không được phân công phụ trách tòa nhà này.');
 }
 private async responses(rows:Announcement[],readIds:Set<string>) {
  if(!rows.length)return [];
  const authorIds=[...new Set(rows.map(r=>r.authorId))],buildingIds=[...new Set(rows.flatMap(r=>r.buildingId?[r.buildingId]:[]))];
  const [authors,buildings]=await Promise.all([this.directory.users(authorIds),buildingIds.length?this.directory.buildings({ids:buildingIds}):Promise.resolve([])]);
  const authorMap=new Map(authors.map(a=>[a.id,a.fullName])),buildingMap=new Map(buildings.map(b=>[b.id,b.name]));
  return rows.map(row=>({id:row.id,title:row.title,content:row.content,category:row.category.toLowerCase(),priority:row.priority.toLowerCase(),audience:row.audience.toLowerCase(),
   publishedAt:row.publishedAt??row.createdAt,expiresAt:row.expiresAt,isPinned:row.isPinned,isPublished:row.isPublished,
   authorName:authorMap.get(row.authorId)??'Tài khoản đã ngừng hoạt động',buildingId:row.buildingId,
   buildingName:row.buildingId?(buildingMap.get(row.buildingId)??'Tòa nhà đã ngừng hoạt động'):'Toàn hệ thống',isRead:readIds.has(row.id)}));
 }
 async findAll(user:Actor) {
  const scope=await this.scope(user);
  const rows=(await this.db.query<Announcement>(`SELECT ${columns} FROM announcements
   WHERE ($1::uuid[] IS NULL OR building_id IS NULL OR building_id=ANY($1::uuid[]))
   ORDER BY is_pinned DESC,published_at DESC NULLS LAST,id`,[scope])).rows.filter(row=>this.visible(row,user,scope));
  const read=(await this.db.query('SELECT announcement_id FROM announcement_read_receipts WHERE user_id=$1 AND announcement_id=ANY($2::uuid[])',[user.id,rows.map(r=>r.id)])).rows;
  return {userId:user.id,items:await this.responses(rows,new Set(read.map(x=>x.announcement_id)))};
 }
 private async synchronize(tx:PoolClient,row:Announcement) {
  const now=new Date();
  const visible=row.isPublished&&row.publishedAt!==null&&row.publishedAt<=now&&(!row.expiresAt||row.expiresAt>now);
  let next:Date|null=null;
  if(!visible) {
   await tx.query("DELETE FROM notifications WHERE reference_type='announcement' AND reference_id=$1",[row.id]);
   if(row.isPublished&&row.publishedAt&&row.publishedAt>now&&(!row.expiresAt||row.expiresAt>row.publishedAt))next=row.publishedAt;
  } else {
   const recipients=await this.recipients.announcement(row);
   const existing=new Set((await tx.query("SELECT user_id FROM notifications WHERE reference_type='announcement' AND reference_id=$1",[row.id])).rows.map(x=>x.user_id));
   for(const userId of recipients)if(!existing.has(userId))await insertNotification(tx,userId,{title:row.title,message:row.content,type:'SYSTEM',referenceType:'announcement',referenceId:row.id});
   if(row.expiresAt&&row.expiresAt>now)next=row.expiresAt;
  }
  await tx.query('UPDATE announcements SET delivered_revision=delivery_revision,next_delivery_at=$2 WHERE id=$1',[row.id,next]);
 }
 async create(user:Actor,dto:CreateAnnouncementDto) {
  const published=new Date(dto.publishedAt),expires=dto.expiresAt?new Date(dto.expiresAt):null;
  if(expires&&expires<=published)throw new BadRequestException('Ngày hết hạn phải sau ngày phát hành.');
  if(!dto.buildingId&&!user.roles.includes('ADMIN'))throw new BadRequestException('Ban quản lý phải chọn tòa nhà nhận bản tin.');
  await this.assertManage({buildingId:dto.buildingId??null},user);
  const row=await this.db.transaction(async tx=>{
   const item=(await tx.query<Announcement>(`INSERT INTO announcements(id,author_id,building_id,title,content,category,priority,audience,published_at,expires_at,is_pinned,is_published,next_delivery_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now()) RETURNING ${columns}`,
    [randomUUID(),user.id,dto.buildingId??null,dto.title,dto.content,dto.category,dto.priority,dto.audience,published,expires,dto.isPinned,dto.isPublished])).rows[0]!;
   await this.synchronize(tx,item);return item;
  });
  return (await this.responses([row],new Set()))[0];
 }
 async togglePublished(id:string,user:Actor) {
  const row=await this.db.transaction(async tx=>{
   const old=(await tx.query<Announcement>(`SELECT ${columns} FROM announcements WHERE id=$1 FOR UPDATE`,[id])).rows[0];
   if(!old)throw new NotFoundException('Không tìm thấy bản tin.');
   await this.assertManage(old,user);
   const item=(await tx.query<Announcement>(`UPDATE announcements SET is_published=NOT is_published,updated_at=now(),delivery_revision=delivery_revision+1,next_delivery_at=now()
    WHERE id=$1 RETURNING ${columns}`,[id])).rows[0]!;
   if(!item.isPublished)await tx.query('DELETE FROM announcement_read_receipts WHERE announcement_id=$1',[id]);
   await this.synchronize(tx,item);return item;
  });
  return (await this.responses([row],new Set()))[0];
 }
 async remove(id:string,user:Actor) {
  await this.db.transaction(async tx=>{
   const row=(await tx.query<Announcement>(`SELECT ${columns} FROM announcements WHERE id=$1 FOR UPDATE`,[id])).rows[0];
   if(!row)throw new NotFoundException('Không tìm thấy bản tin.');
   await this.assertManage(row,user);
   await tx.query("DELETE FROM notifications WHERE reference_type='announcement' AND reference_id=$1",[id]);
   await tx.query('DELETE FROM announcement_read_receipts WHERE announcement_id=$1',[id]);
   await tx.query('DELETE FROM announcements WHERE id=$1',[id]);
  });
 }
 private async markItems(ids:string[],user:Actor,strict:boolean) {
  const scope=await this.scope(user);
  return this.db.transaction(async tx=>{
   const rows=(await tx.query<Announcement>(`SELECT ${columns} FROM announcements WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`,[[...new Set(ids)]])).rows;
   if(strict&&!rows.length)throw new NotFoundException('Không tìm thấy bản tin.');
   const visible=rows.filter(row=>this.visible(row,user,scope));
   if(strict&&!visible.length)throw new ForbiddenException('Bạn không thể xem bản tin này.');
   for(const row of visible) {
    await tx.query(`INSERT INTO announcement_read_receipts(user_id,announcement_id,read_at) VALUES($1,$2,now())
     ON CONFLICT(user_id,announcement_id) DO NOTHING`,[user.id,row.id]);
    const result=await tx.query("UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE user_id=$1 AND reference_type='announcement' AND reference_id=$2",[user.id,row.id]);
    if(!result.rowCount)await insertNotification(tx,user.id,{title:row.title,message:row.content,type:'SYSTEM',referenceType:'announcement',referenceId:row.id},true);
   }
   return {success:true,updated:visible.length};
  });
 }
 async markAsRead(id:string,user:Actor){await this.markItems([id],user,true);return {success:true};}
 markAllAsRead(ids:string[],user:Actor){return this.markItems(ids,user,false);}
 async flush() {
  for(let i=0;i<20&&!this.stopping;i++) {
   const processed=await this.db.transaction(async tx=>{
    const row=(await tx.query<Announcement>(`SELECT ${columns} FROM announcements WHERE next_delivery_at<=now() ORDER BY next_delivery_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
    if(!row)return false;await this.synchronize(tx,row);return true;
   });
   if(!processed)return;
  }
 }
}
