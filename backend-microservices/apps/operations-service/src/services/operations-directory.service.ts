import { Injectable, NotFoundException } from '@nestjs/common';
import { DirectoryClient } from '../../../../libs/common/src/directory-client';
import type { Prisma, MembershipType } from '../generated/prisma/client';

export interface DirectoryPerson { id: string; fullName: string; email: string; status: string; roles: string[] }
export interface DirectoryApartment { id: string; code: string; buildingId: string; area?: number | string }
export interface DirectoryMembership { id: string; userId: string; apartmentId: string; type: MembershipType; status: string }
type RequestRow = Prisma.ServiceRequestGetPayload<{ include: { service: true; updates: true } }>;
type IncidentRow = Prisma.SecurityIncidentGetPayload<{ include: { updates: true } }>;
type BookingRow = Prisma.AmenityBookingGetPayload<{ include: { amenity: true } }>;
type StayRow = Prisma.TemporaryStayGetPayload<object>;
export type ServiceDetails = Omit<RequestRow, 'updates'> & {
  apartment: DirectoryApartment; requestedBy: DirectoryPerson; assignedTo: DirectoryPerson | null;
  updates: (RequestRow['updates'][number] & { actor: DirectoryPerson })[];
};
export type IncidentDetails = Omit<IncidentRow, 'updates'> & {
  building: { id: string; name: string }; apartment: DirectoryApartment | null;
  reportedBy: DirectoryPerson; resolvedBy: DirectoryPerson | null; assignedTo: DirectoryPerson | null;
  assignedBy: DirectoryPerson | null; updates: (IncidentRow['updates'][number] & { actor: DirectoryPerson })[];
};
export type BookingDetails = BookingRow & { resident: DirectoryPerson; processedBy: DirectoryPerson | null };
export type StayDetails = StayRow & {
  apartment: DirectoryApartment; declaredBy: DirectoryPerson; reviewedBy: DirectoryPerson | null;
  checkedInBy: DirectoryPerson | null; checkedOutBy: DirectoryPerson | null;
};

@Injectable()
export class OperationsDirectory {
  constructor(readonly client: DirectoryClient) {}

  async apartment(id: string): Promise<DirectoryApartment> {
    const apartments = await this.client.apartments({ ids: [id] });
    const apartment = apartments.find((item) => item.id === id);
    if (!apartment) throw new NotFoundException('Không tìm thấy căn hộ.');
    return apartment as DirectoryApartment;
  }

  async membership(userId: string, apartmentId: string): Promise<DirectoryMembership | null> {
    const items = await this.client.memberships({ userIds: [userId], apartmentIds: [apartmentId] });
    return items.find((item) => item.userId === userId && item.apartmentId === apartmentId && item.status === 'ACTIVE') as DirectoryMembership ?? null;
  }

  async hasOtherTenant(userId: string, apartmentId: string): Promise<boolean> {
    const memberships = await this.client.memberships({ apartmentIds: [apartmentId] });
    return memberships.some((item) => item.status === 'ACTIVE' && item.type === 'TENANT' && item.userId !== userId);
  }

  async staff(roleCodes: string[], buildingId: string): Promise<DirectoryPerson[]> {
    const staff = await this.client.staff(roleCodes);
    const scoped = await Promise.all(staff.map(async (person) => {
      if (person.status !== 'ACTIVE' || !person.roles.some((role) => roleCodes.includes(role))) return null;
      const access = await this.client.access(person.id);
      return access.allBuildings || access.buildingIds.includes(buildingId) ? person : null;
    }));
    return scoped.filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => a.fullName.localeCompare(b.fullName)) as DirectoryPerson[];
  }

  private async people(ids: (string | null | undefined)[]) {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    const users = unique.length ? await this.client.users(unique) : [];
    const map = new Map(users.map((user) => [user.id, user as DirectoryPerson]));
    return (id: string | null): DirectoryPerson | null => id ? map.get(id) ?? {
      id, fullName: 'Tài khoản đã ngừng sử dụng', email: '', status: 'INACTIVE', roles: [],
    } : null;
  }

  async requests(rows: RequestRow[]): Promise<ServiceDetails[]> {
    if (!rows.length) return [];
    const [person, apartments] = await Promise.all([
      this.people(rows.flatMap((r) => [r.requestedById, r.assignedToId, ...r.updates.map((u) => u.actorId)])),
      this.client.apartments({ ids: [...new Set(rows.map((r) => r.apartmentId))], includeDeleted: true }),
    ]);
    const map = new Map(apartments.map((a) => [a.id, a as DirectoryApartment]));
    return rows.map((r) => ({ ...r, apartment: this.historicalApartment(map, r.apartmentId),
      requestedBy: person(r.requestedById)!, assignedTo: person(r.assignedToId),
      updates: r.updates.map((u) => ({ ...u, actor: person(u.actorId)! })),
    }));
  }

  request(row: RequestRow): Promise<ServiceDetails>;
  request(row: RequestRow | null): Promise<ServiceDetails | null>;
  async request(row: RequestRow | null): Promise<ServiceDetails | null> { return row ? (await this.requests([row]))[0] : null; }

  async incidents(rows: IncidentRow[]): Promise<IncidentDetails[]> {
    if (!rows.length) return [];
    const [person, apartments, buildings] = await Promise.all([
      this.people(rows.flatMap((r) => [r.reportedById, r.resolvedById, r.assignedToId, r.assignedById, ...r.updates.map((u) => u.actorId)])),
      this.client.apartments({ ids: [...new Set(rows.flatMap((r) => r.apartmentId ? [r.apartmentId] : []))], includeDeleted: true }),
      this.client.buildings({ ids: [...new Set(rows.map((r) => r.buildingId))] }),
    ]);
    const map = new Map(apartments.map((a) => [a.id, a as DirectoryApartment]));
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    return rows.map((r) => ({ ...r, building: buildingMap.get(r.buildingId) ?? { id: r.buildingId, name: r.buildingId },
      apartment: r.apartmentId ? this.historicalApartment(map, r.apartmentId) : null,
      reportedBy: person(r.reportedById)!, resolvedBy: person(r.resolvedById), assignedTo: person(r.assignedToId),
      assignedBy: person(r.assignedById), updates: r.updates.map((u) => ({ ...u, actor: person(u.actorId)! })),
    }));
  }

  incident(row: IncidentRow): Promise<IncidentDetails>;
  incident(row: IncidentRow | null): Promise<IncidentDetails | null>;
  async incident(row: IncidentRow | null): Promise<IncidentDetails | null> { return row ? (await this.incidents([row]))[0] : null; }

  async bookings(rows: BookingRow[]): Promise<BookingDetails[]> {
    if (!rows.length) return [];
    const person = await this.people(rows.flatMap((r) => [r.residentId, r.processedById]));
    return rows.map((r) => ({ ...r, resident: person(r.residentId)!, processedBy: person(r.processedById) }));
  }

  booking(row: BookingRow): Promise<BookingDetails>;
  booking(row: BookingRow | null): Promise<BookingDetails | null>;
  async booking(row: BookingRow | null): Promise<BookingDetails | null> { return row ? (await this.bookings([row]))[0] : null; }

  async stays(rows: StayRow[]): Promise<StayDetails[]> {
    if (!rows.length) return [];
    const [person, apartments] = await Promise.all([
      this.people(rows.flatMap((r) => [r.declaredById, r.reviewedById, r.checkedInById, r.checkedOutById])),
      this.client.apartments({ ids: [...new Set(rows.map((r) => r.apartmentId))], includeDeleted: true }),
    ]);
    const map = new Map(apartments.map((a) => [a.id, a as DirectoryApartment]));
    return rows.map((r) => ({ ...r, apartment: this.historicalApartment(map, r.apartmentId), declaredBy: person(r.declaredById)!,
      reviewedBy: person(r.reviewedById), checkedInBy: person(r.checkedInById), checkedOutBy: person(r.checkedOutById),
    }));
  }

  stay(row: StayRow): Promise<StayDetails>;
  stay(row: StayRow | null): Promise<StayDetails | null>;
  async stay(row: StayRow | null): Promise<StayDetails | null> { return row ? (await this.stays([row]))[0] : null; }

  private historicalApartment(map: Map<string, DirectoryApartment>, id: string): DirectoryApartment {
    return map.get(id) ?? { id, code: id, buildingId: '' };
  }
}
