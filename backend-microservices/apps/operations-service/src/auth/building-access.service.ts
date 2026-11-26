import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from './auth.types';
import { OperationsDirectory } from '../services/operations-directory.service';

@Injectable()
export class BuildingAccessService {
  constructor(readonly directory: OperationsDirectory) {}
  isAdmin(user: AuthenticatedUser): boolean { return user.roles.includes('ADMIN'); }
  async accessibleStaffBuildingIds(user: AuthenticatedUser): Promise<string[] | null> {
    const access = await this.directory.client.access(user.id);
    return this.isAdmin(user) && access.allBuildings ? null : access.buildingIds;
  }
  async apartmentIdsInBuildings(buildingIds: string[]): Promise<string[]> {
    if (!buildingIds.length) return [];
    return (await this.directory.client.apartments({ buildingIds })).map((item) => item.id);
  }
  async residentBuildingIds(user: AuthenticatedUser): Promise<string[]> {
    const memberships = await this.directory.client.memberships({ userIds: [user.id] });
    const ids = memberships.filter((m) => m.status === 'ACTIVE').map((m) => m.apartmentId);
    if (!ids.length) return [];
    return [...new Set((await this.directory.client.apartments({ ids })).map((a) => a.buildingId))];
  }
  async assertBuildingAccess(user: AuthenticatedUser, buildingId: string): Promise<void> {
    const ids = await this.accessibleStaffBuildingIds(user);
    if (ids !== null && !ids.includes(buildingId)) throw new ForbiddenException('Bạn không được phân công phụ trách tòa nhà của dữ liệu này.');
  }
  async apartmentBuildingId(apartmentId: string): Promise<string> { return (await this.directory.apartment(apartmentId)).buildingId; }
  async assertApartmentAccess(user: AuthenticatedUser, apartmentId: string): Promise<string> {
    const buildingId = await this.apartmentBuildingId(apartmentId);
    await this.assertBuildingAccess(user, buildingId);
    return buildingId;
  }
}
