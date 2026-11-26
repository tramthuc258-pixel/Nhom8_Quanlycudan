import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { UserContext } from './maintenance-context';
import type {
  MaintenanceRow,
  MaintenanceStatus,
  RequestScope,
} from './maintenance.types';

const TRANSITIONS: Record<MaintenanceStatus, readonly MaintenanceStatus[]> = {
  SUBMITTED: ['RECEIVED', 'CANCELLED'],
  RECEIVED: ['IN_PROGRESS', 'WAITING_RESIDENT', 'CANCELLED'],
  IN_PROGRESS: ['WAITING_RESIDENT', 'CANCELLED'],
  WAITING_RESIDENT: ['CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function requireRole(
  actor: UserContext,
  roles: readonly string[],
): void {
  if (!actor.roles.some((role) => roles.includes(role)))
    throw new ForbiddenException(
      'Vai trò hiện tại không được thực hiện thao tác này.',
    );
}

export function requestScope(actor: UserContext): RequestScope {
  if (actor.roles.includes('RESIDENT')) return { residentId: actor.id };
  if (actor.roles.includes('ADMIN')) return {};
  requireRole(actor, ['MANAGEMENT', 'TECHNICIAN', 'RECEPTIONIST']);
  return {
    apartmentIds: actor.apartmentIds ?? [],
    ...(actor.roles.includes('TECHNICIAN') &&
    !actor.roles.includes('MANAGEMENT')
      ? { technicianId: actor.id }
      : {}),
  };
}

export function assertStaffScope(actor: UserContext, buildingId: string): void {
  if (
    !actor.roles.includes('ADMIN') &&
    !actor.buildingIds.includes(buildingId)
  ) {
    throw new ForbiddenException(
      'Bạn không được phân công phụ trách tòa nhà của yêu cầu này.',
    );
  }
}

export function assertRead(
  actor: UserContext,
  current: MaintenanceRow,
  buildingId: string,
): void {
  const scope = requestScope(actor);
  if (
    (scope.residentId && current.requestedById !== scope.residentId) ||
    (scope.technicianId && current.assignedTechnicianId !== scope.technicianId)
  ) {
    throw new ForbiddenException('Bạn không có quyền xem yêu cầu này.');
  }
  if (!scope.residentId) assertStaffScope(actor, buildingId);
}

export function assertStatusChange(
  actor: UserContext,
  current: MaintenanceRow,
  next: MaintenanceStatus,
  note: string,
): void {
  const staff = actor.roles.some((role) =>
    ['ADMIN', 'MANAGEMENT', 'RECEPTIONIST', 'TECHNICIAN'].includes(role),
  );
  if (!staff) {
    requireRole(actor, ['RESIDENT']);
    if (
      current.requestedById !== actor.id ||
      current.status !== 'SUBMITTED' ||
      next !== 'CANCELLED'
    ) {
      throw new ForbiddenException(
        'Cư dân chỉ được hủy yêu cầu của mình trước khi được tiếp nhận.',
      );
    }
  } else if (!actor.roles.includes('ADMIN')) {
    if (actor.roles.includes('MANAGEMENT')) {
      if (
        !(current.status === 'SUBMITTED' && next === 'RECEIVED') &&
        next !== 'CANCELLED'
      ) {
        throw new ForbiddenException(
          'Ban quản lý chỉ tiếp nhận, phân công, hủy và giám sát yêu cầu.',
        );
      }
    } else if (actor.roles.includes('RECEPTIONIST')) {
      if (
        current.status !== 'SUBMITTED' ||
        !['RECEIVED', 'CANCELLED'].includes(next)
      ) {
        throw new ForbiddenException(
          'Lễ tân chỉ được tiếp nhận hoặc từ chối yêu cầu mới.',
        );
      }
    } else if (actor.roles.includes('TECHNICIAN')) {
      if (current.assignedTechnicianId !== actor.id)
        throw new ForbiddenException(
          'Kỹ thuật viên chỉ được cập nhật việc được giao cho mình.',
        );
      if (!(
        (current.status === 'RECEIVED' && next === 'IN_PROGRESS') ||
        (current.status === 'IN_PROGRESS' && next === 'WAITING_RESIDENT')
      )) {
        throw new ForbiddenException(
          'Kỹ thuật viên chỉ bắt đầu việc được giao và gửi kết quả để cư dân xác nhận.',
        );
      }
    }
  }
  if (!TRANSITIONS[current.status].includes(next)) {
    throw new ConflictException(
      `Không thể chuyển trạng thái từ ${current.status} sang ${next}.`,
    );
  }
  if (
    ['IN_PROGRESS', 'WAITING_RESIDENT'].includes(next) &&
    !current.assignedTechnicianId
  ) {
    throw new ConflictException(
      'Phải phân công kỹ thuật viên trước khi xử lý yêu cầu.',
    );
  }
  if (next === 'WAITING_RESIDENT' && note.length < 5)
    throw new BadRequestException('Ghi chú kết quả phải có ít nhất 5 ký tự.');
}

export function toCamel(value: string): string {
  return value
    .toLowerCase()
    .replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

export function maintenanceResponse(row: MaintenanceRow): object {
  return {
    id: row.id,
    code: row.code,
    apartmentId: row.apartmentId,
    residentId: row.requestedById,
    title: row.title,
    description: row.description,
    location: row.location ?? '',
    category: toCamel(row.category),
    priority: row.priority.toLowerCase(),
    status: toCamel(row.status),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    assignedTo: row.assignedTeamName,
    assignedToId: row.assignedTechnicianId,
    imageUrls: row.imageUrls ?? [],
    history: row.history.map((entry) => ({
      ...entry,
      status: toCamel(entry.status),
    })),
  };
}
