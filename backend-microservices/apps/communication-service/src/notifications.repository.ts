import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../../libs/common/src/database/database.service';
export interface NotificationInput {title:string;message:string;type?:string;referenceType?:string|null;referenceId?:string|null;}
export interface NotificationRow {id:string;userId:string;title:string;message:string;type:string;referenceType:string|null;referenceId:string|null;readAt:Date|null;createdAt:Date;}
const columns=`id,user_id AS "userId",title,message,type,reference_type AS "referenceType",reference_id AS "referenceId",read_at AS "readAt",created_at AS "createdAt"`;
export async function insertNotification(tx:PoolClient,userId:string,input:NotificationInput,read=false) {
 const id=randomUUID();
 await tx.query(`INSERT INTO notifications(id,user_id,title,message,type,reference_type,reference_id,read_at)
  VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $8 THEN now() ELSE NULL END)`,
  [id,userId,input.title,input.message,input.type??'SYSTEM',input.referenceType??null,input.referenceId??null,read]);
 if(!read)await tx.query('INSERT INTO push_deliveries(notification_id) VALUES($1)',[id]);
 return id;
}
@Injectable()
export class NotificationsRepository {
 constructor(private readonly database:DatabaseService) {}
 async findForUser(userId:string):Promise<NotificationRow[]> {
  return (await this.database.query<NotificationRow>(`SELECT ${columns} FROM notifications WHERE user_id=$1 ORDER BY created_at DESC,id DESC`,[userId])).rows;
 }
 async markRead(id:string,userId:string) {
  return (await this.database.query<NotificationRow>(`UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE id=$1 AND user_id=$2 RETURNING ${columns}`,[id,userId])).rows[0]??null;
 }
 async markAllRead(userId:string) {
  const result=await this.database.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL',[userId]);
  return {success:true,updated:result.rowCount??0,updatedCount:result.rowCount??0};
 }
}
