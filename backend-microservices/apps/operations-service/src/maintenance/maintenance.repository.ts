import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { OperationsDatabase as DatabaseService } from '../database/operations-database';
import { enqueueEvent } from '../../../../libs/common/src/events';
import { MAINTENANCE_CREATED_EVENT } from './maintenance-events';
import type { MaintenanceCreatedEvent } from './maintenance-events';
import type { MaintenanceUpdatedEvent } from './maintenance-events';
import type {
  ApartmentContext,
  UserContext,
} from './maintenance-context';
import type { CreateMaintenanceDto } from './create-maintenance.dto';
import type {
  MaintenanceRow,
  MaintenanceStatus,
  RequestScope,
} from './maintenance.types';

type OutboxEvent = MaintenanceCreatedEvent | MaintenanceUpdatedEvent;

const REQUEST_SELECT = `SELECT r.id, r.code, r.apartment_id AS "apartmentId",
  r.building_id AS "buildingId", r.requested_by_id AS "requestedById",
  r.title, r.description, r.location, r.category, r.priority, r.status,
  r.image_urls AS "imageUrls", r.created_at AS "createdAt", r.updated_at AS "updatedAt",
  r.assigned_technician_id AS "assignedTechnicianId", r.assigned_team_name AS "assignedTeamName",
  r.assigned_by_id AS "assignedById", r.assigned_at AS "assignedAt",
  r.completed_at AS "completedAt", r.version,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'status', h.status,
    'note', h.note, 'actorName', h.actor_name, 'createdAt', h.created_at)
    ORDER BY h.created_at, h.id) FROM maintenance_updates h
    WHERE h.maintenance_request_id = r.id), '[]'::jsonb) AS history
  FROM maintenance_requests r`;

export interface RequestChange {
  status: MaintenanceStatus;
  note: string;
  assignee?: { id: string; fullName: string };
  completedAt?: Date | null;
}

@Injectable()
export class MaintenanceRepository {
  constructor(private readonly database: DatabaseService) {}


  async findById(id: string): Promise<MaintenanceRow | null> {
    const result = await this.database.query<MaintenanceRow>(
      `${REQUEST_SELECT} WHERE r.id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async findAll(scope: RequestScope): Promise<MaintenanceRow[]> {
    const result = await this.database.query<MaintenanceRow>(
      `${REQUEST_SELECT}
      WHERE ($1::uuid IS NULL OR r.requested_by_id = $1)
        AND ($2::uuid IS NULL OR r.assigned_technician_id = $2)
        AND ($3::uuid[] IS NULL OR r.apartment_id = ANY($3))
      ORDER BY r.updated_at DESC, r.id`,
      [
        scope.residentId ?? null,
        scope.technicianId ?? null,
        scope.apartmentIds ?? null,
      ],
    );
    return result.rows;
  }

  async create(
    actor: UserContext,
    dto: CreateMaintenanceDto,
    apartment: ApartmentContext,
  ): Promise<MaintenanceRow> {
    const id = randomUUID();
    const code = `YC-${new Date().getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const event: MaintenanceCreatedEvent = {
      eventId: randomUUID(),
      eventName: MAINTENANCE_CREATED_EVENT,
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      data: {
        maintenanceRequestId: id,
        code,
        apartmentId: dto.apartmentId,
        requestedById: actor.id,
        title: dto.title,
        priority: dto.priority,
        recipientIds: [...new Set([actor.id, ...apartment.observerIds])],
      },
    };
    return this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO maintenance_requests
        (id, code, apartment_id, building_id, requested_by_id, title, description,
         location, category, priority, image_urls)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
        [
          id,
          code,
          dto.apartmentId,
          apartment.buildingId,
          actor.id,
          dto.title,
          dto.description,
          dto.location,
          dto.category,
          dto.priority,
          JSON.stringify(dto.imageUrls ?? []),
        ],
      );
      await this.insertHistory(
        client,
        id,
        actor,
        'SUBMITTED',
        'Yêu cầu đã được gửi đến ban quản lý.',
      );
      await this.insertOutbox(client, event);
      const result = await client.query<MaintenanceRow>(
        `${REQUEST_SELECT} WHERE r.id = $1`,
        [id],
      );
      return result.rows[0];
    });
  }

  async change(
    current: MaintenanceRow,
    actor: UserContext,
    change: RequestChange,
    event: MaintenanceUpdatedEvent,
  ): Promise<MaintenanceRow> {
    return this.database.transaction(async (client) => {
      const result = await client.query(
        `UPDATE maintenance_requests
        SET status = $3, updated_at = clock_timestamp(), version = version + 1,
          assigned_technician_id = CASE WHEN $4::uuid IS NULL THEN assigned_technician_id ELSE $4 END,
          assigned_team_name = CASE WHEN $4::uuid IS NULL THEN assigned_team_name ELSE $5 END,
          assigned_by_id = CASE WHEN $4::uuid IS NULL THEN assigned_by_id ELSE $6 END,
          assigned_at = CASE WHEN $4::uuid IS NULL THEN assigned_at ELSE now() END,
          completed_at = CASE WHEN $7::boolean THEN $8::timestamptz ELSE completed_at END
        WHERE id = $1 AND version = $2 RETURNING id`,
        [
          current.id,
          current.version,
          change.status,
          change.assignee?.id ?? null,
          change.assignee?.fullName ?? null,
          actor.id,
          change.completedAt !== undefined,
          change.completedAt ?? null,
        ],
      );
      if (result.rowCount !== 1)
        throw new ConflictException(
          'Yêu cầu vừa được cập nhật. Hãy tải lại trước khi thao tác.',
        );
      await this.insertHistory(
        client,
        current.id,
        actor,
        change.status,
        change.note,
      );
      await this.insertOutbox(client, event);
      const updated = await client.query<MaintenanceRow>(
        `${REQUEST_SELECT} WHERE r.id = $1`,
        [current.id],
      );
      return updated.rows[0];
    });
  }

  private async insertHistory(
    client: PoolClient,
    requestId: string,
    actor: UserContext,
    status: MaintenanceStatus,
    note: string,
  ): Promise<void> {
    await client.query(
      `INSERT INTO maintenance_updates
      (id, maintenance_request_id, actor_id, actor_name, status, note) VALUES ($1,$2,$3,$4,$5,$6)`,
      [randomUUID(), requestId, actor.id, actor.fullName, status, note],
    );
  }

  private async insertOutbox(client: PoolClient, event: OutboxEvent): Promise<void> {
    const data = event.data;
    await enqueueEvent(client, { eventId: event.eventId, producer: 'operations', userIds: data.recipientIds,
      title: 'Yêu cầu bảo trì được cập nhật', body: data.code + ': ' + ('note' in data ? data.note : data.title), type: 'MAINTENANCE',
      referenceType: 'maintenance_request', referenceId: data.maintenanceRequestId });
  }
}
