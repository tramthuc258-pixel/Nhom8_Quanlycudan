import { randomUUID } from 'node:crypto';
import {businessDate} from '../../../libs/common/src/business-date';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'dotenv';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import type { Actor } from '../../../libs/contracts/src';
import { DirectoryClient } from '../../../libs/common/src/directory-client';
import { OperationsDirectory } from '../src/services/operations-directory.service';
import { OperationsNotifications } from '../src/services/operations-notifications.service';
import { BuildingAccessService } from '../src/auth/building-access.service';
import { ResidentServicesService } from '../src/services/resident-services.service';
import { AmenitiesService } from '../src/services/amenities.service';
import { TemporaryStaysService } from '../src/services/temporary-stays.service';
import { SecurityIncidentsService } from '../src/services/security-incidents.service';
import { OperationsInternalController } from '../src/controllers/internal.controller';
import { OperationsDatabase } from '../src/database/operations-database';
import { MaintenanceRepository } from '../src/maintenance/maintenance.repository';
import { MaintenanceService } from '../src/maintenance/maintenance.service';
import { ResidenceClient } from '../src/maintenance/residence.client';
import { EventPublisher } from '../../../libs/common/src/events';
import { AppModule } from '../src/app.module';

const config = existsSync(resolve('.env.test')) ? parse(readFileSync(resolve('.env.test'))) : {};
const baseUrl = process.env.OPERATIONS_TEST_DATABASE_URL ?? config.OPERATIONS_TEST_DATABASE_URL;
const describeDb = baseUrl ? describe : describe.skip;
describeDb('Operations uses owned tables and owner APIs', () => {
  const schema = 'ops_test_' + randomUUID().replaceAll('-', '');
  const buildingId = randomUUID(), apartmentId = randomUUID(), otherBuildingId = randomUUID();
  const actor = (role: string): Actor => ({ id: randomUUID(), email: role.toLowerCase() + '@example.invalid', fullName: role,
    roles: [role], status: 'ACTIVE', phone: null, dateOfBirth: null, contactAddress: null, avatarUrl: null, mustChangePassword: false });
  const resident = actor('RESIDENT'), manager = actor('MANAGEMENT'), technician = actor('TECHNICIAN'),
    security = actor('SECURITY'), otherTechnician = actor('TECHNICIAN'), outsider = actor('MANAGEMENT');
  const people = [resident, manager, technician, security, otherTechnician, outsider];
  let hasTenant = false;
  const client = {
    actor: jest.fn(async (id: string) => people.find((p) => p.id === id)!),
    users: jest.fn(async (ids: string[]) => people.filter((p) => ids.includes(p.id))),
    staff: jest.fn(async (roles: string[]) => people.filter((p) => p.roles.some((role) => roles.includes(role)))),
    apartments: jest.fn(async (filter: { ids?: string[]; buildingIds?: string[] } = {}) =>
      (!filter.ids || filter.ids.includes(apartmentId)) && (!filter.buildingIds || filter.buildingIds.includes(buildingId))
        ? [{ id: apartmentId, buildingId, code: 'A101', area: 60 }] : []),
    buildings: jest.fn(async () => [{ id: buildingId, name: 'A' }]),
    access: jest.fn(async (id: string) => ({ allBuildings: false, buildingIds: [id === outsider.id ? otherBuildingId : buildingId],
      apartmentIds: id === resident.id ? [apartmentId] : [] })),
    memberships: jest.fn(async (filter: { userIds?: string[]; apartmentIds?: string[] } = {}) => {
      const memberships = [{ id: randomUUID(), userId: resident.id, apartmentId, status: 'ACTIVE', type: 'OWNER' },
        ...(hasTenant ? [{ id: randomUUID(), userId: randomUUID(), apartmentId, status: 'ACTIVE', type: 'TENANT' }] : [])];
      return memberships.filter((m) => (!filter.userIds || filter.userIds.includes(m.userId)) && (!filter.apartmentIds || filter.apartmentIds.includes(m.apartmentId)));
    }),
  };
  let admin: Pool, pool: Pool, db: PrismaClient, raw: OperationsDatabase;
  let directory: OperationsDirectory, notifications: OperationsNotifications, access: BuildingAccessService;
  let service: ResidentServicesService, amenities: AmenitiesService, stays: TemporaryStaysService, incidents: SecurityIncidentsService;
  let maintenance: MaintenanceService, repository: MaintenanceRepository;
  let catalogId: string, amenityId: string;
  let app: INestApplication | undefined;
  const originalOpsUrl = process.env.OPERATIONS_DATABASE_URL;
  beforeAll(async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-operations-internal-token-32';
    admin = new Pool({ connectionString: baseUrl, max: 1 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const url = new URL(baseUrl!); url.searchParams.set('options', '-c search_path=' + schema);
    process.env.OPERATIONS_DATABASE_URL = url.toString();
    pool = new Pool({ connectionString: url.toString(), max: 4 });
    await pool.query(readFileSync(resolve('apps/operations-service/database/001-initial.sql'), 'utf8'));
    db = new PrismaClient({ adapter: new PrismaPg(pool, { schema }) });
    await db.$connect();
    directory = new OperationsDirectory(client as unknown as DirectoryClient);
    notifications = new OperationsNotifications();
    access = new BuildingAccessService(directory);
    const prisma = db as unknown as PrismaService;
    service = new ResidentServicesService(prisma, notifications, access, directory);
    amenities = new AmenitiesService(prisma, notifications, access, directory);
    stays = new TemporaryStaysService(prisma, notifications, access, directory);
    incidents = new SecurityIncidentsService(prisma, notifications, access, directory);
    raw = new OperationsDatabase();
    repository = new MaintenanceRepository(raw);
    maintenance = new MaintenanceService(new ResidenceClient(directory), repository, { flush: async () => {} } as EventPublisher);
    catalogId = (await db.service.create({ data: { name: 'Vệ sinh', category: 'CLEANING', unitLabel: 'lần', unitPrice: 125000 } })).id;
    amenityId = (await db.amenity.create({ data: { buildingId, name: 'Pool', category: 'POOL', capacity: 10,
      slotDurationMinutes: 60, openingHour: 0, closingHour: 24 } })).id;
  }, 30000);
  afterAll(async () => {
    await app?.close();
    await raw?.onModuleDestroy(); await db?.$disconnect(); await pool?.end();
    if (admin) { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end(); }
    if (originalOpsUrl === undefined) delete process.env.OPERATIONS_DATABASE_URL; else process.env.OPERATIONS_DATABASE_URL = originalOpsUrl;
  }, 30000);

  it('has exactly ten business tables and one shared outbox, with only local foreign keys', async () => {
    const tables = (await pool.query('SELECT tablename FROM pg_tables WHERE schemaname=$1 ORDER BY tablename', [schema])).rows.map((r) => r.tablename);
    expect(tables).toEqual(['amenities', 'amenity_bookings', 'maintenance_requests', 'maintenance_updates', 'outbox_events',
      'security_incident_updates', 'security_incidents', 'service_request_updates', 'service_requests', 'services', 'temporary_stays']);
    const remoteFk = await pool.query(`SELECT c.conname FROM pg_constraint c JOIN pg_class t ON c.conrelid=t.oid
      JOIN pg_namespace n ON t.relnamespace=n.oid JOIN pg_class target ON c.confrelid=target.oid
      WHERE n.nspname=$1 AND c.contype='f' AND target.relname IN ('users','apartments','buildings','roles')`, [schema]);
    expect(remoteFk.rowCount).toBe(0);
  });

  it('checks current tenancy from Residence before accepting living-service requests', async () => {
    hasTenant = true;
    const scheduledAt = new Date(Date.now() + 86400000).toISOString();
    await expect(service.createRequest(resident, { apartmentId, serviceId: catalogId, quantity: 1, scheduledAt })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(amenities.create(resident, { apartmentId, amenityId, attendeeCount: 1, startAt: scheduledAt })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(stays.create(resident, { apartmentId, guestFullName: 'Guest', startDate: scheduledAt.slice(0, 10), endDate: scheduledAt.slice(0, 10) })).rejects.toBeInstanceOf(ForbiddenException);
    expect(await db.serviceRequest.count()).toBe(0);
    hasTenant = false;
  });

  it('preserves service assignment, worker-only transitions, resident confirmation and history', async () => {
    const created = await service.createRequest(resident, { apartmentId, serviceId: catalogId, quantity: 2,
      scheduledAt: new Date(Date.now() + 86400000).toISOString() }) as any;
    expect(created.status).toBe('pending');
    await expect(service.assignRequest(created.id, outsider, { assigneeId: technician.id })).rejects.toBeInstanceOf(ForbiddenException);
    await service.assignRequest(created.id, manager, { assigneeId: technician.id });
    await expect(service.updateStatus(created.id, otherTechnician, { status: 'IN_PROGRESS' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.updateStatus(created.id, manager, { status: 'IN_PROGRESS' })).rejects.toBeInstanceOf(ForbiddenException);
    await service.updateStatus(created.id, technician, { status: 'IN_PROGRESS' });
    await service.updateStatus(created.id, technician, { status: 'WAITING_RESIDENT', note: 'Đã hoàn thành vệ sinh' });
    await expect(service.respondToResult(created.id, resident, { decision: 'REOPEN' as any, note: 'ngắn' })).rejects.toBeInstanceOf(BadRequestException);
    await service.respondToResult(created.id, resident, { decision: 'CONFIRM' as any });
    const stored = await db.serviceRequest.findUniqueOrThrow({ where: { id: created.id }, include: { updates: true } });
    expect(stored.status).toBe('COMPLETED'); expect(stored.quantity.toNumber()).toBe(2); expect(stored.updates).toHaveLength(5);
    expect((await pool.query("SELECT count(*)::int n FROM outbox_events WHERE coalesce(payload->>'referenceId',payload->'input'->>'referenceId')=$1", [created.id])).rows[0].n).toBeGreaterThan(0);
    const controller = new OperationsInternalController(db as unknown as PrismaService, directory);
    expect((await controller.candidates({ apartmentIds: [] })).items).toHaveLength(0);
    const candidates = await controller.candidates({ ids: [created.id], buildingIds: [buildingId] });
    expect(candidates.items[0]).toMatchObject({ id: created.id, quantity: 2, unitPrice: 125000 });
    expect((await controller.usage({ ids: [apartmentId, randomUUID()] })).items.map((item) => item.used)).toEqual([true, false]);
  });

  it('checks amenity overlap and preserves approval/check-in/completion', async () => {
    const startAt = new Date(Date.now() + 10 * 60000).toISOString();
    const booking = await amenities.create(resident, { apartmentId, amenityId, attendeeCount: 2, startAt }) as any;
    await expect(amenities.create(resident, { apartmentId, amenityId, attendeeCount: 2, startAt })).rejects.toBeInstanceOf(ConflictException);
    await expect(amenities.review(booking.id, outsider, { approved: true })).rejects.toBeInstanceOf(ForbiddenException);
    await amenities.review(booking.id, manager, { approved: true });
    await expect(amenities.cancel(booking.id, resident)).rejects.toBeInstanceOf(ConflictException);
    await amenities.checkIn(booking.id, manager);
    const completed = await amenities.complete(booking.id, manager) as any;
    expect(completed.status).toBe('completed'); expect(completed.residentName).toBe(resident.fullName);
  });

  it('rolls a booking review back when its durable notification cannot be recorded', async () => {
    const booking = await db.amenityBooking.create({ data: { amenityId, apartmentId, residentId: resident.id,
      code: 'ROLLBACK-' + randomUUID().slice(0, 8), startAt: new Date(Date.now() + 86400000),
      endAt: new Date(Date.now() + 90000000), attendeeCount: 1 } });
    const failing = new AmenitiesService(db as unknown as PrismaService,
      { notifyUser: async () => { throw new Error('outbox unavailable'); } } as unknown as OperationsNotifications, access, directory);
    await expect(failing.review(booking.id, manager, { approved: true })).rejects.toThrow('outbox unavailable');
    expect((await db.amenityBooking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('PENDING');
  });

  it('preserves guest review/check-in/check-out and forbids a second check-in', async () => {
    const today = businessDate().toISOString().slice(0, 10);
    const stay = await stays.create(resident, { apartmentId, guestFullName: 'Guest', startDate: today, endDate: today }) as any;
    await stays.review(stay.id, manager, { approved: true });
    await stays.checkIn(stay.id, security);
    await expect(stays.checkIn(stay.id, security)).rejects.toBeInstanceOf(ConflictException);
    const checkedOut = await stays.checkOut(stay.id, security) as any;
    expect(checkedOut.status).toBe('checked_out'); expect(checkedOut.declaredByName).toBe(resident.fullName);
  });

  it('requires security assignment and keeps incident history without users/building replicas', async () => {
    const incident = await incidents.create(resident, { apartmentId, type: 'NOISE', title: 'Tiếng ồn',
      description: 'Tiếng ồn tại hành lang', occurredAt: new Date().toISOString() }) as any;
    await incidents.assign(incident.id, manager, security.id);
    await expect(incidents.update(incident.id, manager, { status: 'RESOLVED', resolutionNote: 'Đã xử lý' })).rejects.toBeInstanceOf(ForbiddenException);
    const resolved = await incidents.update(incident.id, security, { status: 'RESOLVED', resolutionNote: 'Đã xử lý tiếng ồn' }) as any;
    expect(resolved.status).toBe('resolved'); expect(resolved.buildingName).toBe('A'); expect(resolved.history).toHaveLength(3);
    await expect(incidents.assign(incident.id, manager, security.id)).rejects.toBeInstanceOf(ConflictException);
  });

  it('preserves Maintenance optimistic concurrency and resident confirmation', async () => {
    const created = await maintenance.create(resident, { apartmentId, title: 'Đèn hỏng', description: 'Đèn hành lang bị hỏng',
      location: 'Hành lang', category: 'ELECTRICAL', priority: 'NORMAL', imageUrls: [] }) as any;
    const stale = await repository.findById(created.id);
    await maintenance.assign(created.id, manager, { assigneeId: technician.id });
    expect((await maintenance.findAll(manager) as any).items.some((item: any) => item.id === created.id)).toBe(true);
    expect((await maintenance.findAll(technician) as any).items.some((item: any) => item.id === created.id)).toBe(true);
    expect((await maintenance.findAll(outsider) as any).items).toEqual([]);
    expect((await maintenance.findAll(otherTechnician) as any).items).toEqual([]);
    await expect(maintenance.updateStatus(created.id, otherTechnician, { status: 'IN_PROGRESS' })).rejects.toBeInstanceOf(ForbiddenException);
    await maintenance.updateStatus(created.id, technician, { status: 'IN_PROGRESS' });
    await maintenance.updateStatus(created.id, technician, { status: 'WAITING_RESIDENT', note: 'Đã thay bóng đèn' });
    const done = await maintenance.respondToResult(created.id, resident, { decision: 'CONFIRM' }) as any;
    expect(done.status).toBe('completed'); expect(done.history).toHaveLength(5);
    const context = await new ResidenceClient(directory).userContext(manager.id);
    await expect(repository.change(stale!, context, { status: 'CANCELLED', note: 'stale update' }, {
      eventId: randomUUID(), eventName: 'maintenance.updated.v1', eventVersion: 1, occurredAt: new Date().toISOString(),
      data: { maintenanceRequestId: created.id, code: created.code, status: 'CANCELLED', action: 'STATUS_CHANGED', note: 'stale', recipientIds: [] },
    })).rejects.toBeInstanceOf(ConflictException);
    expect((await repository.findById(created.id))!.status).toBe('COMPLETED');
  });

  it('keeps public HTTP routes, validates input and uses current roles rather than JWT role claims', async () => {
    process.env.JWT_SECRET = 'operations-test-secret-32-characters';
    const testing = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(DirectoryClient).useValue(client)
      .overrideProvider(EventPublisher).useValue({ flush: async () => {} })
      .overrideProvider(OperationsDatabase).useValue({ query: raw.query.bind(raw), transaction: raw.transaction.bind(raw) })
      .compile();
    app = testing.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const token = new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: resident.id, roles: ['ADMIN'] });
    const authorization = 'Bearer ' + token;
    expect((await fetch(base + '/api/resident-services/catalog')).status).toBe(401);
    expect((await fetch(base + '/api/resident-services/catalog', { headers: { authorization } })).status).toBe(200);
    for (const path of ['maintenance-requests', 'amenities/bookings', 'security-incidents', 'temporary-stays']) {
      const response = await fetch(base + '/api/' + path, { headers: { authorization } });
      expect(response.status).toBe(200);
      expect(await response.json()).toHaveProperty('items');
    }
    const request = await db.serviceRequest.findFirstOrThrow();
    const assign = await fetch(base + '/api/resident-services/requests/' + request.id + '/assign', {
      method: 'PATCH', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ assigneeId: technician.id }),
    });
    expect(assign.status).toBe(403);
    expect((await fetch(base + '/api/maintenance-requests/not-a-uuid', { headers: { authorization } })).status).toBe(400);
    expect((await fetch(base + '/api/internal/operations/billing-candidates', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(401);
    const invalidBody = await fetch(base + '/api/internal/operations/billing-candidates', {
      method: 'POST', headers: { 'x-internal-token': process.env.INTERNAL_SERVICE_TOKEN!, 'content-type': 'application/json' },
      body: JSON.stringify({ ids: ['not-a-uuid'] }),
    });
    expect(invalidBody.status).toBe(400);
  }, 30000);
});

