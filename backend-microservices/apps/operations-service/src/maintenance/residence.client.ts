import { ForbiddenException, Injectable } from '@nestjs/common';
import { OperationsDirectory } from '../services/operations-directory.service';
import type { ApartmentContext, StaffProfile, UserContext } from './maintenance-context';

@Injectable()
export class ResidenceClient {
  constructor(private readonly directory: OperationsDirectory) {}
  async userContext(userId: string): Promise<UserContext> {
    const [actor, access] = await Promise.all([this.directory.client.actor(userId), this.directory.client.access(userId)]);
    // AccessContext.apartmentIds describes personal residence, not staff duties.
    const staffScope = actor.roles.some(role => ['MANAGEMENT', 'RECEPTIONIST', 'TECHNICIAN'].includes(role));
    const apartmentIds = staffScope && !actor.roles.includes('ADMIN')
      ? (await this.directory.client.apartments({ buildingIds: access.buildingIds })).map(apartment => apartment.id)
      : access.apartmentIds;
    return { ...actor, buildingIds: access.buildingIds, apartmentIds };
  }
  async apartmentContext(apartmentId: string): Promise<ApartmentContext> {
    const apartment = await this.directory.apartment(apartmentId);
    const observers = await this.directory.staff(['ADMIN', 'MANAGEMENT', 'RECEPTIONIST'], apartment.buildingId);
    return { ...apartment, observerIds: observers.map((person) => person.id) };
  }
  technicians(buildingId: string): Promise<StaffProfile[]> { return this.directory.staff(['TECHNICIAN'], buildingId); }
  async assertApartmentAccess(userId: string, apartmentId: string): Promise<void> {
    if (!await this.directory.membership(userId, apartmentId)) throw new ForbiddenException('Tài khoản không có quyền tạo yêu cầu cho căn hộ này.');
  }
}
