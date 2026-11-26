import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Actor as AuthenticatedUser } from '../../../../libs/contracts/src/index';
import { MAINTENANCE_UPDATED_EVENT } from './maintenance-events';
import type { MaintenanceUpdatedEvent } from './maintenance-events';
import type { UserContext } from './maintenance-context';
import type { CreateMaintenanceDto } from './create-maintenance.dto';
import type {
  AssignMaintenanceDto,
  RespondMaintenanceDto,
  UpdateMaintenanceStatusDto,
} from './maintenance-action.dto';
import { EventPublisher as MaintenanceEventPublisher } from '../../../../libs/common/src/events';
import { MaintenanceRepository } from './maintenance.repository';
import type { RequestChange } from './maintenance.repository';
import {
  assertRead,
  assertStaffScope,
  assertStatusChange,
  maintenanceResponse,
  requestScope,
  requireRole,
  toCamel,
} from './maintenance.policy';
import type { MaintenanceRow } from './maintenance.types';
import { ResidenceClient } from './residence.client';

@Injectable()
export class MaintenanceService {
  constructor(
    private readonly residenceClient: ResidenceClient,
    private readonly repository: MaintenanceRepository,
    private readonly publisher: MaintenanceEventPublisher,
  ) {}

  async findAll(user: AuthenticatedUser): Promise<object> {
    const actor = await this.actor(user);
    return {
      items: (await this.repository.findAll(requestScope(actor))).map(
        maintenanceResponse,
      ),
    };
  }

  async findOne(id: string, user: AuthenticatedUser): Promise<object> {
    const { current, actor, apartment } = await this.context(id, user);
    assertRead(actor, current, apartment.buildingId);
    return maintenanceResponse(current);
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateMaintenanceDto,
  ): Promise<object> {
    const actor = await this.actor(user);
    requireRole(actor, ['RESIDENT']);
    await this.residenceClient.assertApartmentAccess(actor.id, dto.apartmentId);
    const apartment = await this.residenceClient.apartmentContext(
      dto.apartmentId,
    );
    const request = await this.repository.create(actor, dto, apartment);
    void this.publisher.flush();
    return maintenanceResponse(request);
  }

  async findAssignees(id: string, user: AuthenticatedUser): Promise<object> {
    const { actor, apartment } = await this.context(id, user);
    requireRole(actor, ['ADMIN', 'MANAGEMENT']);
    assertStaffScope(actor, apartment.buildingId);
    return {
      items: await this.residenceClient.technicians(apartment.buildingId),
    };
  }

  async assign(
    id: string,
    user: AuthenticatedUser,
    dto: AssignMaintenanceDto,
  ): Promise<object> {
    const { current, actor, apartment } = await this.context(id, user);
    requireRole(actor, ['ADMIN', 'MANAGEMENT']);
    assertStaffScope(actor, apartment.buildingId);
    if (['COMPLETED', 'CANCELLED'].includes(current.status))
      throw new ConflictException('Không thể phân công yêu cầu đã kết thúc.');
    const assignee = (
      await this.residenceClient.technicians(apartment.buildingId)
    ).find((item) => item.id === dto.assigneeId);
    if (!assignee)
      throw new BadRequestException(
        'Kỹ thuật viên không hoạt động hoặc không phụ trách tòa nhà này.',
      );
    return this.commit(
      current,
      actor,
      {
        status: current.status === 'SUBMITTED' ? 'RECEIVED' : current.status,
        note: `Đã phân công cho ${assignee.fullName}.`,
        assignee,
      },
      'ASSIGNED',
      [current.requestedById, assignee.id],
    );
  }

  async updateStatus(
    id: string,
    user: AuthenticatedUser,
    dto: UpdateMaintenanceStatusDto,
  ): Promise<object> {
    const { current, actor, apartment } = await this.context(id, user);
    const isStaff = actor.roles.some((role) =>
      ['ADMIN', 'MANAGEMENT', 'RECEPTIONIST', 'TECHNICIAN'].includes(role),
    );
    if (isStaff) assertStaffScope(actor, apartment.buildingId);
    const note = dto.note?.trim() ?? '';
    assertStatusChange(actor, current, dto.status, note);
    return this.commit(
      current,
      actor,
      {
        status: dto.status,
        note: note || `Trạng thái được cập nhật thành ${toCamel(dto.status)}.`,
      },
      'STATUS_CHANGED',
      [
        current.requestedById,
        ...apartment.observerIds,
        ...(current.assignedTechnicianId ? [current.assignedTechnicianId] : []),
      ],
    );
  }

  async respondToResult(
    id: string,
    user: AuthenticatedUser,
    dto: RespondMaintenanceDto,
  ): Promise<object> {
    const { current, actor, apartment } = await this.context(id, user);
    requireRole(actor, ['RESIDENT']);
    if (current.requestedById !== actor.id)
      throw new ForbiddenException(
        'Bạn chỉ được phản hồi yêu cầu do chính mình gửi.',
      );
    if (current.status !== 'WAITING_RESIDENT')
      throw new ConflictException(
        'Yêu cầu chưa ở trạng thái chờ cư dân xác nhận.',
      );
    const confirmed = dto.decision === 'CONFIRM';
    const note = dto.note?.trim() ?? '';
    if (!confirmed && note.length < 5)
      throw new BadRequestException(
        'Mô tả vấn đề chưa được khắc phục phải có ít nhất 5 ký tự.',
      );
    return this.commit(
      current,
      actor,
      {
        status: confirmed ? 'COMPLETED' : 'IN_PROGRESS',
        note: confirmed
          ? note || 'Cư dân xác nhận sự cố đã được khắc phục.'
          : `Cư dân phản hồi chưa khắc phục: ${note}`,
        completedAt: confirmed ? new Date() : null,
      },
      confirmed ? 'CONFIRMED' : 'REOPENED',
      [
        ...apartment.observerIds,
        ...(current.assignedTechnicianId ? [current.assignedTechnicianId] : []),
      ],
    );
  }

  private async actor(user: AuthenticatedUser): Promise<UserContext> {
    const profile = await this.residenceClient.userContext(user.id);
    const roles = profile.roles.filter((role) => user.roles.includes(role));
    if (
      profile.status !== 'ACTIVE' ||
      profile.mustChangePassword ||
      roles.length === 0
    )
      throw new ForbiddenException(
        'Tài khoản không hoạt động hoặc quyền đã thay đổi.',
      );
    return { ...profile, roles };
  }

  private async context(id: string, user: AuthenticatedUser) {
    const actor = await this.actor(user);
    const current = await this.repository.findById(id);
    if (!current)
      throw new NotFoundException('Không tìm thấy yêu cầu sửa chữa.');
    const apartment = await this.residenceClient.apartmentContext(
      current.apartmentId,
    );
    return { actor, current, apartment };
  }

  private async commit(
    current: MaintenanceRow,
    actor: UserContext,
    change: RequestChange,
    action: MaintenanceUpdatedEvent['data']['action'],
    recipientIds: string[],
  ): Promise<object> {
    const event: MaintenanceUpdatedEvent = {
      eventId: randomUUID(),
      eventName: MAINTENANCE_UPDATED_EVENT,
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      data: {
        maintenanceRequestId: current.id,
        code: current.code,
        status: change.status,
        action,
        note: change.note,
        recipientIds: [...new Set(recipientIds)].filter(
          (id) => id !== actor.id,
        ),
      },
    };
    const request = await this.repository.change(current, actor, change, event);
    void this.publisher.flush();
    return maintenanceResponse(request);
  }
}
