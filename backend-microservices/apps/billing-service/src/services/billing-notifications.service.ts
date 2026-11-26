import {Injectable} from '@nestjs/common';
import {enqueueEvent,type EventTransaction} from '../../../../libs/common/src/events';
@Injectable()
export class BillingNotifications {
 async notifyUser(userId:string,input:object,tx:EventTransaction){await enqueueEvent(tx,{producer:'billing',userId,input});}
 async notifyRolesInBuilding(roles:string[],buildingId:string,input:object,excludeUserIds:string[],tx:EventTransaction){await enqueueEvent(tx,{producer:'billing',roles,buildingId,input,excludeUserIds});}
}
