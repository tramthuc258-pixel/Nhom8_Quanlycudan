import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../../../libs/common/src/database/database.service';

export interface PushJob {
  id: string;
  userId: string;
  title: string;
  referenceId: string;
  leaseId: string;
  attempts: number;
  handledDeviceIds: string[];
  message?: string;
  type?: string;
  referenceType?: string | null;
}

@Injectable()
export class PushDeliveryRepository {
  constructor(private readonly database: DatabaseService) {}

  async claim(): Promise<PushJob | undefined> {
    const result = await this.database.query<PushJob>(
      `
      WITH picked AS (
        SELECT notification_id FROM push_deliveries
        WHERE state = 'PENDING' AND expires_at > now() AND available_at <= now()
          AND (lease_until IS NULL OR lease_until <= now())
        ORDER BY available_at, notification_id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE push_deliveries p
      SET lease_id = $1, lease_until = now() + interval '2 minutes', attempts = attempts + 1
      FROM picked, notifications n
      WHERE p.notification_id = picked.notification_id AND n.id = p.notification_id
      RETURNING n.id, n.user_id AS "userId", n.title,n.message,n.type,n.reference_type AS "referenceType",n.reference_id AS "referenceId",
        p.lease_id AS "leaseId", p.attempts, p.handled_device_ids AS "handledDeviceIds"
    `,
      [randomUUID()],
    );
    return result.rows[0];
  }

  async checkpoint(job: PushJob, deviceId?: string): Promise<boolean> {
    const result = await this.database.query(
      `
      UPDATE push_deliveries SET lease_until = now() + interval '2 minutes',
        handled_device_ids = CASE WHEN $3::uuid IS NULL THEN handled_device_ids
          ELSE array_append(handled_device_ids, $3::uuid) END
      WHERE notification_id = $1 AND lease_id = $2 AND lease_until > now()
    `,
      [job.id, job.leaseId, deviceId ?? null],
    );
    return result.rowCount === 1;
  }

  async finish(job: PushJob, retry: boolean): Promise<void> {
    const delay = Math.min(3600, 10 * 2 ** Math.min(job.attempts - 1, 9));
    await this.database.query(
      `
      UPDATE push_deliveries
      SET state = CASE WHEN NOT $3::boolean THEN 'DONE'
        WHEN expires_at <= now() + $4::int * interval '1 second' THEN 'EXPIRED'
        ELSE 'PENDING' END,
        available_at = now() + $4::int * interval '1 second',
        lease_id = NULL, lease_until = NULL
      WHERE notification_id = $1 AND lease_id = $2
    `,
      [job.id, job.leaseId, retry, delay],
    );
  }

  async expire(): Promise<void> {
    await this.database.query(`
      UPDATE push_deliveries SET state = 'EXPIRED', lease_id = NULL, lease_until = NULL
      WHERE state = 'PENDING' AND expires_at <= now()
        AND (lease_until IS NULL OR lease_until <= now())
    `);
  }
}
