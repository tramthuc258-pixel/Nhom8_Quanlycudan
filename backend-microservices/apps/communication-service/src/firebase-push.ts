import { Injectable, Logger } from '@nestjs/common';
import { applicationDefault, cert, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import type { Messaging, TokenMessage } from 'firebase-admin/messaging';
import type { PushDevice } from './push-device-directory';
import type { PushJob } from './push-delivery.repository';

export function maintenancePushMessage(
  job: PushJob,
  token: string,
): TokenMessage {
  return {
    token,
    notification: {
      title: job.title,
      body: !job.type || job.type === 'MAINTENANCE' ? 'Mở Homie để xem chi tiết yêu cầu bảo trì.' : 'Mở Homie để xem chi tiết thông báo.',
    },
    data: {
      type: job.type?.toLowerCase() ?? 'maintenance',
      notificationId: `micro:${job.id}`,
      referenceType: job.referenceType ?? (!job.type || job.type === 'MAINTENANCE' ? 'maintenance_request' : ''),
      referenceId: job.referenceId ?? '',
      recipientId: job.userId,
    },
    android: {
      priority: 'high',
      ttl: 60 * 60 * 1000,
      notification: { channelId: 'homie_important', tag: job.id },
    },
  };
}

@Injectable()
export class FirebasePush {
  private readonly logger = new Logger(FirebasePush.name);
  private readonly messaging?: Messaging;

  constructor() {
    if (process.env.NOTIFICATION_PUSH_ENABLED !== 'true') return;
    try {
      const projectId = process.env.FIREBASE_PROJECT_ID;
      const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
      const privateKey = process.env.FIREBASE_PRIVATE_KEY;
      const credential =
        projectId && clientEmail && privateKey
          ? cert({
              projectId,
              clientEmail,
              privateKey: privateKey.replace(/\\n/g, '\n'),
            })
          : applicationDefault();
      this.messaging = getMessaging(
        initializeApp({ credential, projectId }, 'homie-notification'),
      );
    } catch {
      this.logger.error(
        'Không thể cấu hình Firebase Admin cho Notification Service.',
      );
    }
  }

  get configured(): boolean {
    return this.messaging !== undefined;
  }

  async send(
    job: PushJob,
    device: PushDevice,
  ): Promise<'accepted' | 'invalid-token'> {
    try {
      await this.messaging!.send(
        maintenancePushMessage(job, device.firebaseToken),
      );
      return 'accepted';
    } catch (error) {
      const code = (error as { code?: string } | undefined)?.code;
      if (
        code === 'messaging/registration-token-not-registered' ||
        code === 'messaging/invalid-registration-token'
      )
        return 'invalid-token';
      throw error;
    }
  }
}
