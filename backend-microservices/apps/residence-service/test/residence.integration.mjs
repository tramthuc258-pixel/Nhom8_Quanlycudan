import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { Pool } from 'pg';
const require=createRequire(import.meta.url);
const {PrismaService}=require('../../../dist/apps/residence-service/src/database/prisma.service.js');
const {ResidenceUnitOfWork}=require('../../../dist/apps/residence-service/src/database/residence-unit-of-work.js');
const {BuildingAccessService}=require('../../../dist/apps/residence-service/src/building-access/building-access.service.js');
const {PeopleService}=require('../../../dist/apps/residence-service/src/people/people.service.js');
const {NotificationsService}=require('../../../dist/apps/residence-service/src/notifications/notifications.service.js');
const {ResidentsService}=require('../../../dist/apps/residence-service/src/residents/residents.service.js');
const {HousingService}=require('../../../dist/apps/residence-service/src/housing/housing.service.js');
const {ApartmentsService}=require('../../../dist/apps/residence-service/src/apartments/apartments.service.js');
const {InternalController}=require('../../../dist/apps/residence-service/src/internal/internal.controller.js');

const connectionString=process.env.RESIDENCE_TEST_DATABASE_URL;
if(!connectionString)throw Error('Set RESIDENCE_TEST_DATABASE_URL to the isolated test database.');
const schema='residence_test_'+randomUUID().replaceAll('-','');
const adminPool=new Pool({connectionString,max:2});
const database=(await adminPool.query('SELECT current_database() AS name')).rows[0].name;
if(database!=='homie_compact_test')throw Error('This test only runs in homie_compact_test.');
await adminPool.query(`CREATE SCHEMA "${schema}"`);
const tx=await adminPool.connect();
try{await tx.query(`SET search_path="${schema}"`);await tx.query(await fs.readFile(new URL('../database/001-initial.sql',import.meta.url),'utf8'));}finally{tx.release();}
process.env.RESIDENCE_DATABASE_URL=connectionString;
process.env.RESIDENCE_DATABASE_SCHEMA=schema;
process.env.INTERNAL_SERVICE_TOKEN??='isolated-test-token-at-least-24-characters';
const db=new PrismaService();
const work=new ResidenceUnitOfWork(db);
const actors=new Map();
const makeActor=(roles=['RESIDENT'])=>{const actor={id:randomUUID(),email:randomUUID()+'@example.test',fullName:'Người dùng thử nghiệm',phone:null,status:'ACTIVE',roles,mustChangePassword:false,deleted:false};actors.set(actor.id,actor);return actor;};
const admin=makeActor(['ADMIN']),owner=makeActor(),tenant=makeActor(),customer=makeActor(),otherCustomer=makeActor(),staff=makeActor(['TECHNICIAN']);
const directory={
  actor:async id=>{const actor=actors.get(id);if(!actor)throw Error('Unknown actor');return actor;},
  post:async (_service,_path,filter)=>({items:[...actors.values()].filter(actor=>
    (!filter.ids||filter.ids.includes(actor.id))&&(!filter.emails||filter.emails.includes(actor.email))&&
    (!filter.roleCodes||actor.roles.some(role=>filter.roleCodes.includes(role)))&&(!filter.status||actor.status===filter.status))}),
};
const people=new PeopleService(directory),access=new BuildingAccessService(work),notifications=new NotificationsService(work);
const residents=new ResidentsService(work,people,notifications,access),housing=new HousingService(work,people,notifications,access),apartments=new ApartmentsService(work,access);
const internal=new InternalController(work,directory,people);
let checks=0;
const check=(value,message)=>{assert.ok(value,message);checks++;};
const expectError=async (action,pattern)=>{await assert.rejects(action,pattern);checks++;};
try{
  await db.$connect();
  const tables=await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname=${schema}`;
  check(tables.length===12,'Only10business tables and2justified technical tables');
  check(!tables.some(row=>['users','roles','user_roles','directory_users','projection_state'].includes(row.tablename)),'No remote replica tables');
  const building=await db.building.create({data:{code:'TEST-A',name:'Tòa thử nghiệm',address:'Địa chỉ thử nghiệm',floors:10}});
  const buildingB=await db.building.create({data:{code:'TEST-B',name:'Tòa khác',address:'Địa chỉ khác',floors:10}});
  const createApartment=code=>db.apartment.create({data:{buildingId:building.id,code,floor:1,area:60,bedrooms:2,status:'VACANT'}});
  const apartment=await createApartment('A101');
  const membershipDto=user=>({residentId:user.id,apartmentId:apartment.id,email:user.email,fullName:user.fullName,phone:'0900000000',type:'OWNER',startDate:'2026-01-01'});
  const concurrent=await Promise.allSettled([residents.createMembership(membershipDto(owner),admin),residents.createMembership(membershipDto(customer),admin)]);
  check(concurrent.filter(result=>result.status==='fulfilled').length===1,'Concurrent owners cannot occupy one slot');
  check(await db.apartmentMembership.count({where:{apartmentId:apartment.id,status:'ACTIVE'}})===1,'One active owner');
  check((await db.apartment.findUnique({where:{id:apartment.id}})).status==='OCCUPIED','Apartment status updated with membership');
  const winning=await db.apartmentMembership.findFirst({where:{apartmentId:apartment.id,status:'ACTIVE'}});
  await expectError(()=>work.transaction(()=>apartments.update(apartment.id,{buildingName:building.name,code:apartment.code,floor:1,area:60,bedrooms:2,status:'VACANT'},admin)),/còn cư dân/);
  await residents.endMembership(winning.id,admin);
  await residents.endMembership(winning.id,admin);
  check((await db.apartment.findUnique({where:{id:apartment.id}})).status==='VACANT','Ending last membership vacates apartment idempotently');

  const listingApartment=await createApartment('A102');
  await db.apartmentMembership.createMany({data:[{apartmentId:listingApartment.id,userId:owner.id,type:'OWNER',startDate:new Date('2026-01-01')},{apartmentId:listingApartment.id,userId:tenant.id,type:'TENANT',startDate:new Date('2026-01-01')}]});
  await expectError(()=>work.transaction(()=>residents.createHouseholdMember({apartmentId:listingApartment.id,fullName:'Thành viên',relationship:'Con',startDate:'2026-01-01'},owner)),/người thuê/);
  const member=await work.transaction(()=>residents.createHouseholdMember({apartmentId:listingApartment.id,fullName:'Thành viên',relationship:'Con',startDate:'2026-01-01'},tenant));
  check(member.createdById===tenant.id,'Tenant controls personal household while tenancy is active');
  await db.staffBuildingAssignment.create({data:{userId:staff.id,buildingId:buildingB.id,assignedById:admin.id}});
  await expectError(()=>access.assertApartmentAccess(staff,listingApartment.id),/không được phân công/);

  const listing=await db.housingListing.create({data:{apartmentId:listingApartment.id,submittedById:owner.id,title:'Căn hộ thử nghiệm',description:'Mô tả',transactionType:'PURCHASE',price:1000000000,availableFrom:new Date('2026-01-01'),status:'AVAILABLE'}});
  const application=await db.housingApplication.create({data:{code:'HS-TEST-1',listingId:listing.id,applicantId:customer.id,preferredStartDate:new Date('2026-12-01')}});
  const rejected=await db.housingApplication.create({data:{code:'HS-TEST-2',listingId:listing.id,applicantId:otherCustomer.id,preferredStartDate:new Date('2026-12-01')}});
  const complete={contractNumber:'HD-TEST-1',contractSignedAt:'2026-01-01',effectiveDate:'2026-01-02'};
  await db.$executeRawUnsafe("CREATE FUNCTION reject_outbox() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'simulated durable event failure'; END$$");
  await db.$executeRawUnsafe('CREATE TRIGGER reject_outbox BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION reject_outbox()');
  await expectError(()=>work.transaction(()=>housing.completeApplication(application.id,admin,complete)),/simulated durable event failure/);
  check(await db.apartmentMembership.count({where:{apartmentId:listingApartment.id,status:'ACTIVE'}})===2,'Failure rolls back ending previous residents');
  check((await db.householdMember.findUnique({where:{id:member.id}})).status==='ACTIVE','Failure rolls back household changes');
  check(await db.housingContract.count()===0,'Failure leaves no partial contract');
  check((await db.housingApplication.findUnique({where:{id:application.id}})).status==='PENDING','Failure leaves application pending');
  await db.$executeRawUnsafe('DROP TRIGGER reject_outbox ON outbox_events');
  await db.$executeRawUnsafe('DROP FUNCTION reject_outbox()');
  const result=await work.transaction(()=>housing.completeApplication(application.id,admin,complete));
  check(result.status==='completed','Purchase completes locally');
  check(result.applicantFullName===customer.fullName,'Response composes Auth details without replica');
  check(await db.apartmentMembership.count({where:{apartmentId:listingApartment.id,userId:customer.id,type:'OWNER',status:'ACTIVE'}})===1,'Purchase creates new owner');
  check(await db.apartmentMembership.count({where:{apartmentId:listingApartment.id,status:'ENDED'}})===2,'Purchase ends previous owner and tenant');
  check((await db.householdMember.findUnique({where:{id:member.id}})).status==='ENDED','Purchase ends old household');
  check((await db.housingListing.findUnique({where:{id:listing.id}})).status==='CLOSED','Listing closes in same transaction');
  check((await db.housingApplication.findUnique({where:{id:rejected.id}})).status==='REJECTED','Competing application closes in same transaction');
  const contract=await db.housingContract.findUnique({where:{applicationId:application.id}});
  check(Number(contract.agreedPrice)===1000000000&&contract.ownerId===owner.id&&contract.customerId===customer.id,'Contract preserves agreed value and parties');
  const events=await db.$queryRaw`SELECT payload FROM outbox_events WHERE delivered_at IS NULL`;
  check(events.some(row=>row.payload.kind==='auth.ensure-resident'&&row.payload.userId===customer.id),'Role effect is durable');
  check(events.filter(row=>row.payload.kind==='notification').length>=3,'All completion notifications durable');
  await expectError(()=>work.transaction(()=>housing.completeApplication(application.id,admin,complete)),/đã được xử lý/);

  const operation={operationId:randomUUID(),userId:staff.id,assignedById:admin.id,buildingIds:[building.id]};
  const provisioned=await internal.provision(operation);
  check(provisioned.items.some(row=>row.buildingId===building.id),'Staff provisioning committed');
  const replay=await internal.provision(operation);
  check(replay.items.length===provisioned.items.length,'Lost acknowledgement can replay safely');
  check(await db.staffBuildingAssignment.count({where:{userId:staff.id,buildingId:building.id}})===1,'No duplicate assignments');
  await expectError(()=>internal.provision({...operation,buildingIds:[buildingB.id]}),/nội dung khác/);
  await expectError(()=>internal.provision({...operation,operationId:randomUUID(),buildingIds:[randomUUID()]}),/không tồn tại/);
  check((await internal.access({userId:customer.id})).apartmentIds.includes(listingApartment.id),'Access derives from owned membership');
  const accountant=makeActor(['ACCOUNTANT']),otherAccountant=makeActor(['ACCOUNTANT']);
  await db.staffBuildingAssignment.createMany({data:[{userId:accountant.id,buildingId:building.id},{userId:otherAccountant.id,buildingId:buildingB.id}]});
  check((await residents.findMemberships(accountant)).items.some(item=>item.apartmentId===listingApartment.id&&item.residentId===customer.id),'Accountant can select the payer in their assigned building');
  check((await residents.findResidents(accountant)).items.some(item=>item.id===customer.id),'Accountant can read the assigned payer directory');
  check((await residents.findMemberships(otherAccountant)).items.length===0,'Accountant cannot read memberships in another building');
  check((await residents.findResidents(otherAccountant)).items.length===0,'Accountant cannot read residents in another building');
  await expectError(()=>work.transaction(()=>residents.createHouseholdMember({apartmentId:listingApartment.id,fullName:'Not permitted',relationship:'Con',startDate:'2026-01-01'},accountant)),/quyền|cư trú/);
  const priorStatus=customer.status;customer.status='LOCKED';
  await expectError(()=>internal.access({userId:customer.id}),/không được phép/);customer.status=priorStatus;

  const unused=await createApartment('A103');
  const originalFetch=globalThis.fetch;
  try{
    globalThis.fetch=async()=>new Response(JSON.stringify({items:[{apartmentId:unused.id,used:true}]}),{status:200,headers:{'content-type':'application/json'}});
    await expectError(()=>work.transaction(()=>apartments.remove(unused.id,admin)),/lịch sử liên quan/);
    globalThis.fetch=async()=>new Response(JSON.stringify({items:[{apartmentId:unused.id,used:false}]}),{status:200,headers:{'content-type':'application/json'}});
    await work.transaction(()=>apartments.remove(unused.id,admin));
    check((await internal.apartments({ids:[unused.id]})).items.length===0,'Retired apartment excluded from fresh lookup');
    check((await internal.apartments({ids:[unused.id],includeDeleted:true})).items.length===1,'Historical ID remains available');
  }finally{globalThis.fetch=originalFetch;}
  console.log(JSON.stringify({service:'residence',checks,passed:true,businessTables:10,technicalTables:2}));
}finally{
  await db.$disconnect();
  if(!/^residence_test_[a-f0-9]{32}$/.test(schema))throw Error('Invalid cleanup schema');
  await adminPool.query(`DROP SCHEMA "${schema}" CASCADE`);
  await adminPool.end();
}
