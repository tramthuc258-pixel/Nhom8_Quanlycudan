import { HttpException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../libs/common/src/database/database.service';
import { DirectoryClient } from '../../../libs/common/src/directory-client';
export interface PushDevice { id:string;firebaseToken:string;lastSeenAt:string; }
@Injectable()
export class PushDeviceDirectory {
 constructor(private readonly db:DatabaseService,private readonly directory:DirectoryClient) {}
 async findActive(userId:string):Promise<PushDevice[]> {
  try {
   const actor=await this.directory.actor(userId);
   if(actor.status!=='ACTIVE'||actor.mustChangePassword||actor.deleted)return [];
  } catch(error) {
   if(error instanceof HttpException && [401,403,404].includes(error.getStatus()))return [];
   throw error;
  }
  return (await this.db.query<PushDevice>(`SELECT id,firebase_token AS "firebaseToken",last_seen_at AS "lastSeenAt"
   FROM device_installations WHERE user_id=$1 AND is_active AND platform='ANDROID' ORDER BY id`,[userId])).rows;
 }
 async invalidate(userId:string,device:PushDevice) {
  await this.db.query(`UPDATE device_installations SET is_active=false,updated_at=clock_timestamp()
   WHERE user_id=$1 AND id=$2 AND is_active AND last_seen_at>=$3::timestamptz
   AND last_seen_at<$3::timestamptz+interval '1 millisecond'`,[userId,device.id,device.lastSeenAt]);
 }
}
