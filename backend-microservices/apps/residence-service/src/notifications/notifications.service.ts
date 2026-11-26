import { Injectable } from '@nestjs/common';
import { ResidenceUnitOfWork } from '../database/residence-unit-of-work';

interface NotificationInput {type:string;title:string;message:string;referenceType?:string;referenceId?:string;data?:Record<string,unknown>}
@Injectable()
export class NotificationsService {
  constructor(private readonly work:ResidenceUnitOfWork){}
  async notifyUser(userId:string,input:NotificationInput) {
    await this.work.event({kind:'notification',userIds:[userId],input});
  }
  async notifyRolesInBuilding(roles:string[],buildingId:string,input:NotificationInput,excludeUserIds:string[]=[]) {
    // Resolve recipients when delivering, so local writes do not depend on Auth availability.
    await this.work.event({kind:'notification',roles,buildingId,excludeUserIds,input});
  }
}
