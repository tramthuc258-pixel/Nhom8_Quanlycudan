import { Injectable } from '@nestjs/common';
import { enqueueEvent } from '../../../../libs/common/src/events';
import type { Prisma } from '../generated/prisma/client';

export interface NotificationMessage {
  title: string; message: string; type: string; referenceType?: string; referenceId?: string;
}

@Injectable()
export class OperationsNotifications {
  async notifyUser(userId: string, message: NotificationMessage, tx: Prisma.TransactionClient): Promise<void> {
    await this.enqueue([userId], message, tx);
  }
  async notifyRolesInBuilding(roles: string[], buildingId: string, message: NotificationMessage, exclude: string[], tx: Prisma.TransactionClient): Promise<void> {
    // Persist intent with the mutation. Communication resolves recipients when it delivers it.
    await enqueueEvent(tx, { producer: 'operations', buildingId, roles, excludeUserIds: exclude,
      input: { ...message } });
  }
  private async enqueue(userIds: string[], message: NotificationMessage, tx: Prisma.TransactionClient): Promise<void> {
    if (!userIds.length) return;
    await enqueueEvent(tx, { producer: 'operations', userIds: [...new Set(userIds)], title: message.title, body: message.message,
      type: message.type, referenceType: message.referenceType, referenceId: message.referenceId });
  }
}
