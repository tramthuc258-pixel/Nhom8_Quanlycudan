import { randomUUID, createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'dotenv';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConflictException, ForbiddenException, NotFoundException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { InvoicesService } from '../src/services/invoices.service';
import { VnpayService } from '../src/services/vnpay.service';
import { BillingNotifications } from '../src/services/billing-notifications.service';
import { BillingInvoiceLocks } from '../src/database/invoice-locks';
import { BuildingAccessService } from '../src/auth/building-access.service';
import { BillingInternalController } from '../src/controllers/internal.controller';
import type { CreateInvoiceDto } from '../src/dto/create-invoice.dto';
import { AppModule } from '../src/app.module';
import { DirectoryClient } from '../../../libs/common/src/directory-client';
import { EventPublisher } from '../../../libs/common/src/events';
import type { Actor, ApartmentSummary, MembershipSummary } from '../../../libs/contracts/src';

const config = existsSync(resolve('.env.test')) ? parse(readFileSync(resolve('.env.test'))) : {};
const baseUrl = process.env.BILLING_TEST_DATABASE_URL ?? config.BILLING_TEST_DATABASE_URL;
const describeDb = baseUrl ? describe : describe.skip;
describeDb('Billing owns financial history and obtains other data via APIs', () => {
  const schema = 'billing_test_' + randomUUID().replaceAll('-', '');
  const buildingId = randomUUID(), otherBuildingId = randomUUID();
  const actor = (role: string): Actor => ({ id: randomUUID(), email: role.toLowerCase() + '@example.invalid', fullName: role,
    roles: [role], status: 'ACTIVE', phone: null, dateOfBirth: null, contactAddress: null, avatarUrl: null, mustChangePassword: false });
  const accountant = actor('ACCOUNTANT'), owner = actor('RESIDENT'), tenant = actor('RESIDENT'), outsider = actor('ACCOUNTANT');
  const administrator = actor('ADMIN'), manager = actor('MANAGEMENT'), receptionist = actor('RECEPTIONIST'), security = actor('SECURITY'), technician = actor('TECHNICIAN');
  const people = [accountant, owner, tenant, outsider, administrator, manager, receptionist, security, technician];
  const apartments = new Map<string, ApartmentSummary>(), memberships: MembershipSummary[] = [];
  const requests = new Map<string, { id: string; code: string; apartmentId: string; requestedById: string; quantity: number;
    unitPrice: number; completedAt: string; serviceName: string }>();
  const directory = {
    actor: jest.fn(async (id: string) => people.find((p) => p.id === id)!),
    users: jest.fn(async (ids: string[]) => people.filter((p) => ids.includes(p.id))),
    access: jest.fn(async (id: string) => ({ allBuildings: false, buildingIds: [id === outsider.id ? otherBuildingId : buildingId], apartmentIds: [...apartments.keys()] })),
    apartments: jest.fn(async (filter: { ids?: string[]; buildingIds?: string[] } = {}) => [...apartments.values()].filter((a) =>
      (!filter.ids || filter.ids.includes(a.id)) && (!filter.buildingIds || filter.buildingIds.includes(a.buildingId)))),
    memberships: jest.fn(async (filter: { apartmentIds?: string[] } = {}) => memberships.filter((m) => !filter.apartmentIds || filter.apartmentIds.includes(m.apartmentId))),
    post: jest.fn(async (_service: string, path: string, filter: { ids?: string[]; apartmentIds?: string[]; buildingIds?: string[] }) => {
      if (path !== '/api/internal/operations/billing-candidates') throw new Error('Unexpected internal API');
      return { items: [...requests.values()].filter((r) => (!filter.ids || filter.ids.includes(r.id)) &&
        (!filter.apartmentIds || filter.apartmentIds.includes(r.apartmentId)) &&
        (!filter.buildingIds || filter.buildingIds.includes(apartments.get(r.apartmentId)!.buildingId))) };
    }),
  };
  let admin: Pool, pool: Pool, db: PrismaClient, locks: BillingInvoiceLocks, locks2: BillingInvoiceLocks;
  let invoices: InvoicesService, notifications: BillingNotifications, access: BuildingAccessService, vnpay: VnpayService;
  let fixedId: string, areaId: string;
  let app: INestApplication | undefined;
  const saved = Object.fromEntries(['BILLING_DATABASE_URL', 'SUPABASE_URL', 'VNPAY_TMN_CODE', 'VNPAY_HASH_SECRET',
    'VNPAY_PAYMENT_URL', 'VNPAY_SANDBOX_RETURN_CONFIRMATION', 'JWT_SECRET', 'INTERNAL_SERVICE_TOKEN'].map((key) => [key, process.env[key]]));

  function fixture(withTenant = true) {
    const id = randomUUID(); apartments.set(id, { id, buildingId, code: 'A' + apartments.size, area: 70 });
    memberships.push({ id: randomUUID(), apartmentId: id, userId: owner.id, status: 'ACTIVE', type: 'OWNER', isPrimary: true });
    if (withTenant) memberships.push({ id: randomUUID(), apartmentId: id, userId: tenant.id, status: 'ACTIVE', type: 'TENANT', isPrimary: false });
    return id;
  }
  function dto(apartmentId: string, overrides: Partial<CreateInvoiceDto> = {}): CreateInvoiceDto {
    return { apartmentId, payerResidentId: tenant.id, billingMonth: '2030-01-01', dueDate: '2030-01-20', publish: false,
      items: [{ feeTypeId: fixedId, name: 'Fixed fee', quantity: 1, unitPrice: 50000 }], ...overrides };
  }
  function candidate(apartmentId: string) {
    const id = randomUUID(); requests.set(id, { id, code: 'DV-' + id.slice(0, 8), apartmentId, requestedById: tenant.id,
      quantity: 2, unitPrice: 125000, completedAt: '2029-12-15T10:00:00Z', serviceName: 'Cleaning' }); return id;
  }
  const prisma = () => db as unknown as PrismaService;
  async function outboxCount(invoiceId: string) {
    return (await pool.query("SELECT count(*)::int n FROM outbox_events WHERE payload->'input'->>'referenceId'=$1", [invoiceId])).rows[0].n;
  }
  function sign(params: Record<string, string>) {
    const sorted = new URLSearchParams(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))).toString();
    return { ...params, vnp_SecureHash: createHmac('sha512', process.env.VNPAY_HASH_SECRET!).update(sorted).digest('hex') };
  }

  async function httpApp() {
    if (!app) {
      const testing = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService).useValue(db).overrideProvider(DirectoryClient).useValue(directory)
        .overrideProvider(EventPublisher).useValue({ flush: async () => {} }).compile();
      app = testing.createNestApplication({ logger: false }); app.setGlobalPrefix('api');
      app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
      await app.listen(0, '127.0.0.1');
    }
    return app.getUrl();
  }

  beforeAll(async () => {
    process.env.SUPABASE_URL = 'https://homie-test.example.invalid';
    process.env.VNPAY_TMN_CODE = 'HOMIETEST'; process.env.VNPAY_HASH_SECRET = 'local-test-vnpay-secret';
    process.env.VNPAY_PAYMENT_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
    process.env.VNPAY_SANDBOX_RETURN_CONFIRMATION = 'false';
    process.env.JWT_SECRET = 'billing-test-jwt-secret-32-characters'; process.env.INTERNAL_SERVICE_TOKEN = 'billing-test-internal-token-32-chars';
    admin = new Pool({ connectionString: baseUrl, max: 1 }); await admin.query(`CREATE SCHEMA "${schema}"`);
    const url = new URL(baseUrl!); url.searchParams.set('options', '-c search_path=' + schema); process.env.BILLING_DATABASE_URL = url.toString();
    pool = new Pool({ connectionString: url.toString(), max: 6 });
    await pool.query(readFileSync(resolve('apps/billing-service/database/001-initial.sql'), 'utf8'));
    db = new PrismaClient({ adapter: new PrismaPg(pool, { schema }) }); await db.$connect();
    access = new BuildingAccessService(directory as unknown as DirectoryClient); notifications = new BillingNotifications();
    invoices = new InvoicesService(prisma(), notifications, access, directory as unknown as DirectoryClient);
    locks = new BillingInvoiceLocks(); locks2 = new BillingInvoiceLocks(); vnpay = new VnpayService(prisma(), notifications, locks);
    fixedId = (await db.feeType.create({ data: { code: 'FIXED', name: 'Fixed fee', calculationType: 'FIXED', defaultUnitPrice: 50000 } })).id;
    areaId = (await db.feeType.create({ data: { code: 'AREA', name: 'Area fee', calculationType: 'BY_AREA', defaultUnitPrice: 1000 } })).id;
  }, 30000);
  afterAll(async () => {
    await app?.close(); await locks?.onModuleDestroy(); await locks2?.onModuleDestroy(); await db?.$disconnect(); await pool?.end();
    if (admin) { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end(); }
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }, 30000);

  it('has four owned business tables and one outbox, with no foreign keys to remote entities', async () => {
    expect((await pool.query('SELECT tablename FROM pg_tables WHERE schemaname=$1 ORDER BY tablename', [schema])).rows.map((r) => r.tablename))
      .toEqual(['fee_types', 'invoice_items', 'invoices', 'outbox_events', 'payments']);
    const remote = await pool.query(`SELECT c.conname FROM pg_constraint c JOIN pg_class t ON c.conrelid=t.oid
      JOIN pg_namespace n ON t.relnamespace=n.oid JOIN pg_class target ON c.confrelid=target.oid
      WHERE n.nspname=$1 AND c.contype='f' AND target.relname IN ('users','apartments','service_requests')`, [schema]);
    expect(remote.rowCount).toBe(0);
  });

  it('gets tenant priority and finance scope from Residence, rather than local copies', async () => {
    const apartmentId = fixture();
    await expect(invoices.create(accountant, dto(apartmentId, { payerResidentId: owner.id }))).rejects.toBeInstanceOf(ConflictException);
    await expect(invoices.create(outsider, dto(apartmentId))).rejects.toBeInstanceOf(ForbiddenException);
    const invoice = await invoices.create(accountant, dto(apartmentId, { publish: true })) as any;
    expect(invoice.payerResidentId).toBe(tenant.id);
    await expect(invoices.findDetail(invoice.id, owner)).rejects.toBeInstanceOf(NotFoundException);
    expect((await invoices.findDetail(invoice.id, tenant) as any).id).toBe(invoice.id);
    expect((await invoices.findAll(outsider) as any).items).toHaveLength(0);
    const owned = fixture(false);
    expect((await invoices.create(accountant, dto(owned, { payerResidentId: owner.id })) as any).payerResidentId).toBe(owner.id);
  });

  it('uses catalog prices, area and completed service prices; freezes financial history', async () => {
    const apartmentId = fixture(), requestId = candidate(apartmentId);
    await expect(invoices.create(accountant, dto(apartmentId, { items: [
      { feeTypeId: fixedId, name: 'spoofed', quantity: 1, unitPrice: 1 },
    ] }))).rejects.toBeInstanceOf(ConflictException);
    const invoice = await invoices.create(accountant, dto(apartmentId, { items: [
      { feeTypeId: fixedId, name: 'spoofed', quantity: 99, unitPrice: 50000 },
      { feeTypeId: areaId, name: 'spoofed', quantity: 1, unitPrice: 1000 },
    ], serviceRequestIds: [requestId] })) as any;
    expect(invoice.totalAmount).toBe(370000);
    expect(invoice.items.map((item: any) => [item.quantity, item.unitPrice])).toEqual(expect.arrayContaining([[1, 50000], [70, 1000], [2, 125000]]));
    requests.get(requestId)!.unitPrice = 999999;
    await db.feeType.update({ where: { id: fixedId }, data: { defaultUnitPrice: 80000 } });
    const historical = await invoices.findDetail(invoice.id, accountant) as any;
    expect(historical.totalAmount).toBe(370000); expect(historical.items.find((i: any) => i.serviceRequestId === requestId).unitPrice).toBe(125000);
    await db.feeType.update({ where: { id: fixedId }, data: { defaultUnitPrice: 50000 } });
  });

  it('uses a unique local service claim to stop concurrent double billing', async () => {
    const apartmentId = fixture(), requestId = candidate(apartmentId);
    const results = await Promise.allSettled([
      invoices.create(accountant, dto(apartmentId, { serviceRequestIds: [requestId] })),
      invoices.create(accountant, dto(apartmentId, { billingMonth: '2030-02-01', serviceRequestIds: [requestId] })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    expect(failure.reason).toBeInstanceOf(ConflictException);
    expect(await db.invoiceItem.count({ where: { activeServiceRequestId: requestId } })).toBe(1);
    expect(await db.invoice.count({ where: { apartmentId } })).toBe(1);
  });

  it('releases cancelled service claims while preserving the old invoice and request code', async () => {
    const apartmentId = fixture(), requestId = candidate(apartmentId);
    const invoice = await invoices.create(accountant, dto(apartmentId, { serviceRequestIds: [requestId] })) as any;
    const internal = new BillingInternalController(prisma());
    expect((await internal.links({ requestIds: [requestId] })).items).toHaveLength(0);
    expect(await db.invoiceItem.count({ where: { activeServiceRequestId: requestId } })).toBe(1);
    await locks.run(invoice.id, () => invoices.publish(invoice.id, accountant));
    expect((await internal.links({ requestIds: [requestId] })).items[0].invoiceId).toBe(invoice.id);
    await locks.run(invoice.id, () => invoices.cancel(invoice.id, accountant));
    const historic = await db.invoiceItem.findFirstOrThrow({ where: { invoiceId: invoice.id, serviceRequestId: requestId } });
    expect(historic.activeServiceRequestId).toBeNull(); expect(historic.serviceRequestCode).toBe(requests.get(requestId)!.code);
    const retry = await invoices.create(accountant, dto(apartmentId, { billingMonth: '2030-02-01', serviceRequestIds: [requestId] })) as any;
    expect(retry.items.some((item: any) => item.serviceRequestId === requestId)).toBe(true);
    expect((await internal.links({ requestIds: [requestId] })).items).toHaveLength(0);
    await invoices.publish(retry.id, accountant);
    const links = await new BillingInternalController(prisma()).links({ requestIds: [requestId] });
    expect(links.items).toHaveLength(1); expect(links.items[0].invoiceId).toBe(retry.id);
    expect((await invoices.findDetail(invoice.id, accountant) as any).items.find((i: any) => i.serviceRequestId === requestId).serviceRequestCode).toBe(historic.serviceRequestCode);
  });

  it('rolls publishing back if the durable notification intent cannot be recorded', async () => {
    const invoice = await invoices.create(accountant, dto(fixture())) as any;
    const failing = new InvoicesService(prisma(), { notifyUser: async () => { throw new Error('outbox unavailable'); } } as unknown as BillingNotifications,
      access, directory as unknown as DirectoryClient);
    await expect(failing.publish(invoice.id, accountant)).rejects.toThrow('outbox unavailable');
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('DRAFT');
    expect(await outboxCount(invoice.id)).toBe(0);
  });

  it('serializes transfer submissions, rejection, resubmission and confirmation across instances', async () => {
    const invoice = await invoices.create(accountant, dto(fixture(), { publish: true })) as any;
    await expect(invoices.submitPayment(invoice.id, owner, { proofUrl: 'https://homie-test.example.invalid/storage/v1/proof.jpg' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(invoices.submitPayment(invoice.id, tenant, { proofUrl: 'https://elsewhere.invalid/proof.jpg' })).rejects.toBeInstanceOf(ConflictException);
    const proof = { proofUrl: 'https://homie-test.example.invalid/storage/v1/proof.jpg' };
    const results = await Promise.allSettled([locks.run(invoice.id, () => invoices.submitPayment(invoice.id, tenant, proof)),
      locks2.run(invoice.id, () => invoices.submitPayment(invoice.id, tenant, proof))]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await db.payment.count({ where: { invoiceId: invoice.id, status: 'PENDING' } })).toBe(1);
    await locks.run(invoice.id, () => invoices.rejectPayment(invoice.id, accountant, { note: 'Biên lai cần đối chiếu lại' }));
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('UNPAID');
    await locks.run(invoice.id, () => invoices.submitPayment(invoice.id, tenant, proof));
    const confirmed = await Promise.allSettled([locks.run(invoice.id, () => invoices.confirmPayment(invoice.id, accountant)),
      locks2.run(invoice.id, () => invoices.confirmPayment(invoice.id, accountant))]);
    expect(confirmed.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await db.payment.count({ where: { invoiceId: invoice.id, status: 'CONFIRMED' } })).toBe(1);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('PAID');
    await expect(invoices.cancel(invoice.id, accountant)).rejects.toBeInstanceOf(ConflictException);
  });

  it('validates VNPAY checksum/amount and handles repeated callbacks once with an atomic outbox', async () => {
    const invoice = await invoices.create(accountant, dto(fixture(), { publish: true })) as any;
    const payment = await locks.run(invoice.id, () => vnpay.createPaymentUrl(invoice.id, tenant, '127.0.0.1')) as any;
    const params = { vnp_Amount: String(invoice.totalAmount * 100), vnp_ResponseCode: '00', vnp_TransactionStatus: '00',
      vnp_TmnCode: 'HOMIETEST', vnp_TxnRef: payment.transactionReference, vnp_TransactionNo: '123456' };
    expect((await vnpay.processCallback({ ...params, vnp_SecureHash: 'bad' })).RspCode).toBe('97');
    expect((await vnpay.processCallback(sign({ ...params, vnp_Amount: '1' }))).RspCode).toBe('04');
    expect((await vnpay.processReturn(sign(params))).awaitingConfirmation).toBe(true);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('UNPAID');
    const previous = await outboxCount(invoice.id);
    const results = await Promise.all([vnpay.processCallback(sign(params)), vnpay.processCallback(sign(params))]);
    expect(results.every((r) => r.successful)).toBe(true);
    expect(results.map((r) => r.RspCode).sort()).toEqual(['00', '02']);
    expect(await outboxCount(invoice.id)).toBe(previous + 1);
    expect(await db.payment.count({ where: { invoiceId: invoice.id, status: 'CONFIRMED' } })).toBe(1);
  });

  it('keeps public Billing routes and protects finance/internal actions', async () => {
    const base = await httpApp();
    const token = new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: tenant.id, roles: ['ADMIN'] });
    const headers = { authorization: 'Bearer ' + token };
    expect((await fetch(base + '/api/invoices')).status).toBe(401);
    expect((await fetch(base + '/api/invoices', { headers })).status).toBe(200);
    expect((await fetch(base + '/api/invoices/fee-types', { headers })).status).toBe(403);
    expect((await fetch(base + '/api/invoices/not-a-uuid', { headers })).status).toBe(400);
    expect((await fetch(base + '/api/internal/billing/service-links', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"requestIds":[]}' })).status).toBe(401);
  }, 30000);

  it('allows only Admin to change fees and rejects invalid/duplicate catalog input', async () => {
    const base = await httpApp();
    const headers = (person: Actor) => ({ 'content-type': 'application/json', authorization: 'Bearer ' + new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: person.id, roles: ['ADMIN'] }) });
    const draft = { code: ' test_catalog ', name: 'Catalog test', calculationType: 'by_quantity', defaultUnitPrice: 150000, isActive: true };
    const call = (person: Actor, method: string, path = '', body?: object) => fetch(base + '/api/invoices/fee-types' + path, { method, headers: headers(person), ...(body ? { body: JSON.stringify(body) } : {}) });
    for (const person of [accountant, owner, manager, receptionist, security, technician]) {
      expect((await call(person, 'GET', '/catalog')).status).toBe(403);
      expect((await call(person, 'POST', '', draft)).status).toBe(403);
      expect((await call(person, 'PATCH', '/' + fixedId, draft)).status).toBe(403);
    }
    expect((await fetch(base + '/api/invoices/fee-types/catalog')).status).toBe(401);
    const response = await call(administrator, 'POST', '', draft);
    expect(response.status).toBe(201);
    const fee = await response.json() as any;
    expect(fee).toMatchObject({ code: 'TEST_CATALOG', isActive: true, hasInvoiceItems: false });
    expect((await call(administrator, 'POST', '', draft)).status).toBe(409);
    for (const bad of [{ ...draft, code: 'bad code' }, { ...draft, defaultUnitPrice: -1 }, { ...draft, defaultUnitPrice: 1.5 }, { ...draft, isActive: 'false' }]) {
      expect((await call(administrator, 'POST', '', bad)).status).toBe(400);
    }
    const { code: _code, ...update } = draft;
    expect((await call(administrator, 'PATCH', '/' + randomUUID(), update)).status).toBe(404);
    expect((await call(administrator, 'GET', '/catalog')).status).toBe(200);
    expect((await call(administrator, 'DELETE', '/' + fee.id)).status).toBe(404);
  });

  it('preserves invoice snapshots when Admin renames, reprices or stops a fee', async () => {
    const base = await httpApp();
    const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: administrator.id }) };
    const data = { name: 'Historical management fee', calculationType: 'by_area', defaultUnitPrice: 1000, isActive: true };
    const created = await fetch(base + '/api/invoices/fee-types', { method: 'POST', headers, body: JSON.stringify({ ...data, code: 'HISTORY' }) });
    const fee = await created.json() as any;
    const body = { items: [{ feeTypeId: fee.id, name: 'ignored', quantity: 9, unitPrice: 1000 }] };
    const invoice = await invoices.create(accountant, dto(fixture(), { ...body, publish: true })) as any;
    expect(invoice.totalAmount).toBe(70000);
    const revised = { ...data, name: 'New management fee', defaultUnitPrice: 2000, isActive: false };
    expect((await fetch(base + '/api/invoices/fee-types/' + fee.id, { method: 'PATCH', headers, body: JSON.stringify(revised) })).status).toBe(200);
    const history = await invoices.findDetail(invoice.id, accountant) as any;
    expect(history).toMatchObject({ totalAmount: 70000, status: 'unpaid' });
    expect(history.items[0]).toMatchObject({ name: data.name, quantity: 70, unitPrice: 1000, amount: 70000 });
    expect((await invoices.findFeeTypes() as any).items.some((item: any) => item.id === fee.id)).toBe(false);
    await expect(invoices.create(accountant, dto(fixture(), body))).rejects.toBeInstanceOf(ConflictException);
    expect((await fetch(base + '/api/invoices/fee-types/' + fee.id, { method: 'PATCH', headers, body: JSON.stringify({ ...revised, calculationType: 'fixed' }) })).status).toBe(409);
    expect((await fetch(base + '/api/invoices/fee-types/' + fee.id, { method: 'PATCH', headers, body: JSON.stringify({ ...revised, isActive: true }) })).status).toBe(200);
    await expect(invoices.create(accountant, dto(fixture(), body))).rejects.toBeInstanceOf(ConflictException);
    const next = await invoices.create(accountant, dto(fixture(), { items: [{ ...body.items[0], unitPrice: 2000 }] })) as any;
    expect(next.totalAmount).toBe(140000);
  });

  it('rejects manual, duplicate and empty charges while allowing service-only invoices', async () => {
    await expect(invoices.create(accountant, dto(fixture(), { items: [{ name: 'Uncataloged parking', quantity: 1, unitPrice: 1000 }] }))).rejects.toBeInstanceOf(ConflictException);
    const duplicate = { feeTypeId: fixedId, name: 'Fixed', quantity: 1, unitPrice: 1 };
    await expect(invoices.create(accountant, dto(fixture(), { items: [duplicate, duplicate] }))).rejects.toBeInstanceOf(ConflictException);
    await expect(invoices.create(accountant, dto(fixture(), { items: [] }))).rejects.toBeInstanceOf(ConflictException);
    const apartmentId = fixture(), requestId = candidate(apartmentId);
    const invoice = await invoices.create(accountant, dto(apartmentId, { items: [], serviceRequestIds: [requestId] })) as any;
    expect(invoice.items).toHaveLength(1); expect(invoice.totalAmount).toBe(250000);
    const fractional = await db.feeType.create({ data: { code: 'ROUND', name: 'Rounded VND', calculationType: 'BY_QUANTITY', defaultUnitPrice: 105 } });
    const rounded = await invoices.create(accountant, dto(fixture(), { items: [{ feeTypeId: fractional.id, name: 'ignored', quantity: 0.1, unitPrice: 105 }] })) as any;
    expect(rounded.totalAmount).toBe(11); expect(rounded.items[0].amount).toBe(11);
  });
});
