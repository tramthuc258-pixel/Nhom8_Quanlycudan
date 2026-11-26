import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {parse} from 'dotenv';
import {JwtService} from '@nestjs/jwt';
import pg from 'pg';
import {databaseOptions} from './database-config.mjs';
const env={...parse(await readFile(new URL('../.env',import.meta.url),'utf8')),...process.env};
const gateway=env.ACCEPTANCE_GATEWAY_URL??'http://127.0.0.1:'+(env.GATEWAY_PORT??7000);
const clients=[];let checks=0,stage='configuration';
const check=(ok,label)=>{assert.ok(ok,label);checks++;};
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ids=v=>(v?.items??[]).map(i=>i.id).sort();
const sameIds=(a,b,label)=>check(digest([...a].sort())===digest([...b].sort()),label);
try{
 const databases={};
 for(const domain of ['auth','residence','operations','billing','communication']){
  const client=new pg.Client({...databaseOptions(domain,env),connectionTimeoutMillis:8000,query_timeout:20000,keepAlive:true});
  await client.connect();clients.push(client);await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');databases[domain]=client;
 }
 stage='ownership and table inventory';
 const counts={};
 for(const [domain,db] of Object.entries(databases)){
  const tables=(await db.query("SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r=>r.name);counts[domain]=tables.length;
  if(domain!=='auth')check(!tables.some(t=>['users','roles','user_roles','identity_users'].includes(t)),domain+': no identity replicas');
  if(domain!=='residence')check(!tables.some(t=>['apartments','buildings','apartment_memberships','staff_building_assignments'].includes(t)),domain+': no residence replicas');
  check(!tables.some(t=>/projection|reference|import_state|ledger_import/.test(t)),domain+': no legacy synchronization tables');
 }
 check(Object.values(counts).reduce((a,b)=>a+b,0)===43,'Expected 35 business + 8 justified technical tables');
 const auth=databases.auth,residence=databases.residence,communication=databases.communication,billing=databases.billing;
 const people=(await auth.query("SELECT u.id,r.code AS role FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE u.status='ACTIVE' AND NOT u.deleted AND NOT u.must_change_password AND r.is_active ORDER BY u.id")).rows;
 const admin=people.find(p=>p.role==='ADMIN');check(!!admin,'Active administrator exists');
 const memberships=(await residence.query(`SELECT user_id,apartment_id FROM apartment_memberships WHERE status='ACTIVE' AND start_date<=(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AND (end_date IS NULL OR end_date>=(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)`)).rows;
 const resident=people.find(p=>p.role==='RESIDENT'&&memberships.some(m=>m.user_id===p.id));check(!!resident,'Active resident with apartment exists');
 const jwt=new JwtService({secret:env.JWT_SECRET});
 const request=async(path,actor,expected=200)=>{
  const response=await fetch(gateway+path,{headers:actor?{authorization:'Bearer '+jwt.sign({sub:actor.id},{expiresIn:'5m'})}:{},redirect:'manual',signal:AbortSignal.timeout(30000)});
  check(response.status===expected,path+': HTTP '+response.status+' expected '+expected);
  if(expected!==200){await response.arrayBuffer();return null;}return response.json();
 };
 stage='readiness';await request('/health');await request('/health/ready');
 stage='public routes and Flutter aliases';
 const paths=['apartments','buildings','residents','apartment-memberships','household-members','residence-verification/apartments','residence-verification/requests','residence-verification/me','staff-building-assignments','staff-building-assignments/staff','staff-building-assignments/me','announcements','housing/listings','housing/applications','housing/inquiries','resident-services/catalog','resident-services/requests','amenities','amenities/bookings','security-incidents','temporary-stays','maintenance-requests','notifications','device-installations/me'];
 const responses={};
 for(const path of paths){
  const current=await request('/api/'+path,admin),alias=await request('/api/micro/'+path,admin);
  check(digest(current)===digest(alias),path+': compatible alias');responses[path]=current;
 }
 for(const actor of [admin,resident])check((await request('/api/auth/profile',actor)).id===actor.id,'Auth profile matches actor');
 const invoices=await request('/api/invoices',admin);sameIds(ids(invoices),ids(await request('/api/micro/billing/invoices',admin)),'Billing alias');
 await request('/api/invoices/fee-types',admin);await request('/api/invoices/payment-options',resident);await request('/api/public/housing/listings');await request('/api/audit-logs?limit=1',admin);
 stage='canonical API data conservation';
 for(const [path,table] of [['apartments','apartments'],['buildings','buildings'],['apartment-memberships','apartment_memberships'],['household-members','household_members'],['residence-verification/requests','residence_verification_requests'],['staff-building-assignments','staff_building_assignments']]){
  const rows=(await residence.query('SELECT id FROM '+table+(table==='apartments'?' WHERE deleted_at IS NULL':''))).rows;
  sameIds(ids(responses[path]),rows.map(r=>r.id),path+': canonical IDs preserved');
 }
 sameIds(ids(invoices),(await billing.query('SELECT id FROM invoices')).rows.map(r=>r.id),'Invoice IDs preserved');
 stage='resident privacy';
 for(const actor of [admin,resident]){
  const inbox=await request('/api/notifications',actor),rows=(await communication.query('SELECT id,read_at FROM notifications WHERE user_id=$1',[actor.id])).rows;
  sameIds(ids(inbox),rows.map(r=>r.id),'Only own notifications');check(inbox.unreadCount===rows.filter(r=>!r.read_at).length,'Unread count preserved');
  const devices=await request('/api/device-installations/me',actor);check(devices.items.every(d=>!('firebaseToken'in d)&&!('firebase_token'in d)),'Device token privacy');
 }
 const residentApartments=await request('/api/apartments',resident);sameIds(ids(residentApartments),[...new Set(memberships.filter(m=>m.user_id===resident.id).map(m=>m.apartment_id))],'Resident apartment scope');
 stage='staff role workflows and building scope';
 const assignments=(await residence.query('SELECT user_id,building_id FROM staff_building_assignments WHERE is_active AND start_date<=CURRENT_TIMESTAMP AND (end_date IS NULL OR end_date>=CURRENT_TIMESTAMP)')).rows;
 const currentApartments=(await residence.query('SELECT id,building_id FROM apartments WHERE deleted_at IS NULL')).rows;
 const maintenanceRows=(await databases.operations.query('SELECT id,apartment_id,assigned_technician_id FROM maintenance_requests')).rows;
 for(const role of ['MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN']){
  const actor=people.find(person=>person.role===role);check(!!actor,'Active '+role+' exists');
  check((await request('/api/auth/profile',actor)).roles.includes(role),'Current '+role+' profile');
  const buildings=assignments.filter(item=>item.user_id===actor.id).map(item=>item.building_id);
  const apartmentsInScope=currentApartments.filter(item=>buildings.includes(item.building_id)).map(item=>item.id);
  if(['MANAGEMENT','RECEPTIONIST','TECHNICIAN'].includes(role)){
   const items=await request('/api/maintenance-requests',actor);
   const expected=maintenanceRows.filter(item=>apartmentsInScope.includes(item.apartment_id)&&(role!=='TECHNICIAN'||item.assigned_technician_id===actor.id));
   sameIds(ids(items),expected.map(item=>item.id),role+': maintenance work stays within assignment');
  }
  if(role==='ACCOUNTANT'){
   const rows=(await residence.query("SELECT id FROM apartment_memberships WHERE type IN ('OWNER','TENANT') AND apartment_id=ANY($1::uuid[])",[apartmentsInScope])).rows;
   sameIds(ids(await request('/api/apartment-memberships',actor)),rows.map(item=>item.id),'Accountant payer selection stays within building');
   await request('/api/residents',actor);await request('/api/invoices/unbilled-services',actor);
  }
  if(['MANAGEMENT','RECEPTIONIST','SECURITY'].includes(role))await request('/api/temporary-stays',actor);
  if(['MANAGEMENT','SECURITY'].includes(role))await request('/api/security-incidents',actor);
  if(['MANAGEMENT','RECEPTIONIST'].includes(role))await request('/api/amenities/bookings',actor);
  if(['RECEPTIONIST','SECURITY','TECHNICIAN'].includes(role)){
   const invoices=await request('/api/invoices',actor);
   check(invoices.items.every(item=>item.payerResidentId===actor.id),role+': no other payer financial records');
  }
  await request('/api/invoices/fee-types/catalog',actor,403);
 }
 stage='denied routes';
 for(const [path,actor,status]of [['/api/apartments',null,401],['/api/invoices',null,401],['/api/notifications',null,401],['/api/device-installations/me',null,401],['/api/residence-verification/requests',resident,403],['/api/staff-building-assignments/staff',resident,403],['/api/audit-logs?limit=1',resident,403],['/api/internal/auth/users/lookup',admin,404],['/api/micro/internal/residence/access',admin,404],['/api/unknown',admin,404]])await request(path,actor,status);
 const result={capturedAt:new Date().toISOString(),checks,applications:6,businessServices:5,businessTables:35,technicalTables:8,tableCounts:counts,readonly:true};
 await mkdir(new URL('../migration-evidence/',import.meta.url),{recursive:true});await writeFile(new URL('../migration-evidence/runtime-acceptance.json',import.meta.url),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}catch(error){console.error(JSON.stringify({stage,checks,error:error instanceof assert.AssertionError?error.message:'Verification failed; inspect private configuration and service logs.'}));process.exitCode=1;}
finally{for(const client of clients){await client.query('ROLLBACK').catch(()=>{});await client.end();}}
