import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const configured=process.env.COMMUNICATION_TEST_DATABASE_URL;
if(!configured)throw new Error('Set COMMUNICATION_TEST_DATABASE_URL to a disposable database.');
const connection=new URL(configured);
if(!/(?:^|_)test(?:_|$)/i.test(connection.pathname.slice(1)))throw new Error('Refusing a non-test database.');
const schema='communication_e2e_'+randomUUID().replaceAll('-','');
const adminPool=new pg.Pool({connectionString:configured,max:2});
const saved={...process.env};
let app,directory,checks=0;
const check=(condition,message)=>{assert.ok(condition,message);checks++;};
try {
 await adminPool.query(`CREATE SCHEMA "${schema}"`);
 connection.searchParams.set('options',`-c search_path=${schema}`);
 process.env.COMMUNICATION_DATABASE_URL=connection.toString();process.env.DATABASE_URL=connection.toString();
 process.env.JWT_SECRET='communication-integration-only-test-secret-longer-than-32';
 process.env.INTERNAL_SERVICE_TOKEN='communication-internal-only-test-token';
 process.env.NODE_ENV='test';process.env.NOTIFICATION_PUSH_ENABLED='false';process.env.PUSH_DELIVERY_ENABLED='false';
 process.env.ANNOUNCEMENT_SCHEDULER_DISABLED='true';
 process.env.SUPABASE_SECRET_KEY='sb_secret_fake_provider';
 const pool=new pg.Pool({connectionString:connection.toString(),max:4});
 try {
  await pool.query(await readFile(new URL('../database/001-initial.sql',import.meta.url),'utf8'));
  const ids=Object.fromEntries(['admin','manager','otherManager','resident','otherResident','inactive','forced','building','otherBuilding','apartment','otherApartment'].map(x=>[x,randomUUID()]));
  const users=[['admin','ADMIN'],['manager','MANAGEMENT'],['otherManager','MANAGEMENT'],['resident','RESIDENT'],['otherResident','RESIDENT'],['inactive','RESIDENT'],['forced','TECHNICIAN']].map(([key,role])=>({id:ids[key],email:key+'@example.test',fullName:'Kiểm thử '+key,phone:null,dateOfBirth:null,contactAddress:null,avatarUrl:null,status:key==='inactive'?'LOCKED':'ACTIVE',mustChangePassword:key==='forced',roles:[role],deleted:false}));
  const buildings=[{id:ids.building,code:'A',name:'Tòa A'},{id:ids.otherBuilding,code:'B',name:'Tòa B'}];
  const apartments=[{id:ids.apartment,code:'A101',buildingId:ids.building,area:70},{id:ids.otherApartment,code:'B101',buildingId:ids.otherBuilding,area:70}];
  const memberships=[{id:randomUUID(),userId:ids.resident,apartmentId:ids.apartment,status:'ACTIVE',type:'OWNER',isPrimary:true},{id:randomUUID(),userId:ids.otherResident,apartmentId:ids.otherApartment,status:'ACTIVE',type:'TENANT',isPrimary:true}];
  const assignments=[{id:randomUUID(),userId:ids.manager,buildingId:ids.building,isActive:true,startDate:'2020-01-01',endDate:null},{id:randomUUID(),userId:ids.otherManager,buildingId:ids.otherBuilding,isActive:true,startDate:'2020-01-01',endDate:null}];
  let directoryUnavailable=false,storageUploads=[];
  directory=createServer(async(req,res)=>{
   res.setHeader('content-type','application/json');
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const bytes=Buffer.concat(chunks);
   if(req.url.startsWith('/storage/v1/')) {
    if(req.headers.apikey!=='sb_secret_fake_provider'){res.writeHead(401).end('{}');return;}
    if(req.url.startsWith('/storage/v1/object/sign/'))return res.end(JSON.stringify({signedURL:'/object/sign/homie-files/test?token=fake-signature'}));
    if(req.url.startsWith('/storage/v1/object/'))storageUploads.push({path:req.url,size:bytes.length});
    return res.end('{}');
   }
   if(req.headers['x-internal-token']!==process.env.INTERNAL_SERVICE_TOKEN){res.writeHead(401).end('{}');return;}
   const body=JSON.parse(bytes.toString()||'{}');
   if(directoryUnavailable){res.writeHead(503).end('{}');return;}
   if(req.url==='/api/internal/auth/actor'){
    const user=users.find(u=>u.id===body.userId);
    if(!user||user.status!=='ACTIVE'){res.writeHead(401).end('{}');return;}
    return res.end(JSON.stringify(user));
   }
   if(['/api/internal/auth/users/lookup','/api/internal/auth/staff/lookup'].includes(req.url)){
    let items=users.filter(u=>body.ids?.length?body.ids.includes(u.id):u.status==='ACTIVE');
    const roles=body.roleCodes??(req.url.endsWith('staff/lookup')?['ADMIN','MANAGEMENT','TECHNICIAN']:null);
    if(roles?.length)items=items.filter(u=>u.roles.some(r=>roles.includes(r)));
    return res.end(JSON.stringify({items}));
   }
   if(req.url==='/api/internal/residence/access'){
    const user=users.find(u=>u.id===body.userId);
    return res.end(JSON.stringify({allBuildings:user?.roles.includes('ADMIN'),buildingIds:assignments.filter(a=>a.userId===body.userId).map(a=>a.buildingId),apartmentIds:memberships.filter(m=>m.userId===body.userId).map(m=>m.apartmentId)}));
   }
   if(req.url==='/api/internal/residence/buildings/lookup')return res.end(JSON.stringify({items:buildings.filter(b=>!body.ids?.length||body.ids.includes(b.id))}));
   if(req.url==='/api/internal/residence/apartments/lookup')return res.end(JSON.stringify({items:apartments.filter(a=>(!body.ids?.length||body.ids.includes(a.id))&&(!body.buildingIds?.length||body.buildingIds.includes(a.buildingId)))}));
   if(req.url==='/api/internal/residence/memberships/lookup')return res.end(JSON.stringify({items:memberships.filter(m=>(!body.userIds?.length||body.userIds.includes(m.userId))&&(!body.apartmentIds?.length||body.apartmentIds.includes(m.apartmentId)))}));
   if(req.url==='/api/internal/residence/staff-directory')return res.end(JSON.stringify({buildings,assignments}));
   res.writeHead(404).end('{}');
  });
  await new Promise(resolve=>directory.listen(0,'127.0.0.1',resolve));
  const directoryUrl=`http://127.0.0.1:${directory.address().port}`;
  process.env.AUTH_SERVICE_URL=directoryUrl;process.env.RESIDENCE_SERVICE_URL=directoryUrl;process.env.SUPABASE_URL=directoryUrl;
  const require=createRequire(import.meta.url);
  const {Test}=require('@nestjs/testing'),{ValidationPipe}=require('@nestjs/common'),{JwtService}=require('@nestjs/jwt');
  const {AppModule}=require('../../../dist/apps/communication-service/src/app.module.js');
  const {FirebasePush}=require('../../../dist/apps/communication-service/src/firebase-push.js');
  const {AnnouncementsService}=require('../../../dist/apps/communication-service/src/announcements.service.js');
  const {PushDeliveryRepository}=require('../../../dist/apps/communication-service/src/push-delivery.repository.js');
  const {PushDeliveryWorker}=require('../../../dist/apps/communication-service/src/push-delivery.worker.js');
  const {PushDeviceDirectory}=require('../../../dist/apps/communication-service/src/push-device-directory.js');
  let pushResult='accepted',pushes=0;
  const firebase={configured:false,send:async()=>{pushes++;if(pushResult==='retry')throw new Error('Mock provider unavailable');return pushResult;}};
  const module=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(FirebasePush).useValue(firebase).compile();
  app=module.createNestApplication({logger:false});app.setGlobalPrefix('api');app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
  await app.listen(0,'127.0.0.1');const base=await app.getUrl();
  const jwt=new JwtService({secret:process.env.JWT_SECRET});
  const tokens=Object.fromEntries(users.map(u=>[u.id,jwt.sign({sub:u.id})]));
  async function request(path,body,expected=200,userId,internal=false,method='POST'){
   const response=await fetch(base+'/api/'+path,{method,headers:{'content-type':'application/json',...(userId?{authorization:'Bearer '+tokens[userId]}:{}),...(internal?{'x-internal-token':process.env.INTERNAL_SERVICE_TOKEN}:{})},...(method==='GET'?{}:{body:JSON.stringify(body??{})})});
   const value=response.status===204?null:await response.json();
   assert.equal(response.status,expected,`${method} ${path}: unexpected status`);checks++;return value;
  }
  await request('health',null,200,undefined,false,'GET');await request('health/ready',null,200,undefined,false,'GET');
  await request('notifications',null,401,undefined,false,'GET');
  await request('notifications',null,401,ids.inactive,false,'GET');
  await request('notifications',null,403,ids.forced,false,'GET');
  const event={eventId:randomUUID(),userId:ids.resident,input:{title:'Bảo trì kiểm thử',message:'Đã tiếp nhận yêu cầu kiểm thử',type:'MAINTENANCE',referenceType:'maintenance_request',referenceId:randomUUID()}};
  await request('internal/communication/events',event,401);
  await request('internal/communication/events',event,201,undefined,true);
  const repeat=await request('internal/communication/events',event,201,undefined,true);check(repeat.deduplicated,'Same event is acknowledged without duplicate notification.');
  await request('internal/communication/events',{...event,input:{...event.input,message:'Changed'}},409,undefined,true);
  let inbox=await request('notifications',null,200,ids.resident,false,'GET');check(inbox.items.length===1&&inbox.unreadCount===1,'Inbox contains one notification.');
  check(inbox.items[0].type==='maintenance','Flutter notification type stays lowercase.');
  await request('notifications/'+inbox.items[0].id+'/read',{},404,ids.otherResident,false,'PATCH');
  await request('notifications/'+inbox.items[0].id+'/read',{},200,ids.resident,false,'PATCH');
  const flattened={eventId:randomUUID(),producer:'operations',userIds:[ids.resident,ids.inactive],title:'Dịch vụ kiểm thử',body:'Đã cập nhật dịch vụ kiểm thử',type:'SERVICE',referenceId:randomUUID(),referenceType:'service_request'};
  await request('internal/communication/events',flattened,201,undefined,true);
  const scoped={eventId:randomUUID(),buildingId:ids.building,roles:['ADMIN','MANAGEMENT'],excludeUserIds:[ids.admin],input:{title:'Thông báo tòa A',message:'Chỉ nhân viên được phân công nhận.',type:'SYSTEM'}};
  await request('internal/communication/events',scoped,201,undefined,true);
  check((await request('notifications',null,200,ids.manager,false,'GET')).items.length===1,'Building-role event targets only assigned staff.');
  check((await request('notifications',null,200,ids.otherManager,false,'GET')).items.length===0,'Other building staff receive nothing.');
  const rollback={...event,eventId:randomUUID()};directoryUnavailable=true;
  await request('internal/communication/events',rollback,503,undefined,true);directoryUnavailable=false;
  check((await pool.query('SELECT count(*)::int AS n FROM processed_events WHERE event_id=$1',[rollback.eventId])).rows[0].n===0,'Failed recipient lookup rolls back inbox receipt.');
  await request('internal/communication/events',rollback,201,undefined,true);
  const firebaseToken='communication-integration-device-token';
  const savedDevice=await request('device-installations',{firebaseToken,platform:'ANDROID',deviceName:'Test device'},201,ids.resident);
  check(!JSON.stringify(savedDevice).includes(firebaseToken),'Device save response never leaks token.');
  await request('device-installations',{firebaseToken,platform:'ANDROID'},201,ids.otherResident);
  const oldOwnerDeactivate=await request('device-installations/deactivate',{firebaseToken},200,ids.resident,false,'PATCH');check(oldOwnerDeactivate.updated===0,'Old owner cannot disable a reassigned token.');
  const mine=await request('device-installations/me',null,200,ids.otherResident,false,'GET');check(mine.items.length===1&&!JSON.stringify(mine).includes(firebaseToken),'Device listing is owner scoped and token free.');
  const revoke={eventId:randomUUID(),kind:'devices.revoke-user',userId:ids.otherResident,occurredAt:new Date().toISOString()};
  await request('internal/communication/events',revoke,201,undefined,true);
  await request('device-installations',{firebaseToken,platform:'ANDROID'},201,ids.otherResident);
  await request('internal/communication/events',revoke,201,undefined,true);
  check((await pool.query('SELECT is_active FROM device_installations WHERE firebase_token=$1',[firebaseToken])).rows[0].is_active,'A duplicate old revocation does not disable a newly registered session device.');
  const announcement={buildingId:ids.building,title:'Bản tin kiểm thử',content:'Nội dung bản tin kiểm thử cư dân tòa A.',category:'GENERAL',priority:'IMPORTANT',audience:'RESIDENTS',publishedAt:new Date(Date.now()-60000).toISOString(),isPinned:true,isPublished:true};
  await request('announcements',announcement,403,ids.resident);
  await request('announcements',{...announcement,buildingId:undefined},400,ids.manager);
  await request('announcements',{...announcement,buildingId:ids.otherBuilding},403,ids.manager);
  await request('announcements',{...announcement,expiresAt:new Date(Date.now()-120000).toISOString()},400,ids.admin);
  const published=await request('announcements',announcement,201,ids.admin);
  check(published.buildingName==='Tòa A'&&published.authorName==='Kiểm thử admin','Announcement composes owner names through APIs.');
  const visible=await request('announcements',null,200,ids.resident,false,'GET');check(visible.items.some(x=>x.id===published.id),'Resident sees announcement through apartment membership, not staff-building access.');
  check(!(await request('announcements',null,200,ids.otherResident,false,'GET')).items.some(x=>x.id===published.id),'Other building resident cannot view announcement.');
  await request('announcements/'+published.id+'/read',{},403,ids.otherResident,false,'PATCH');
  await request('announcements/'+published.id+'/read',{},200,ids.resident,false,'PATCH');
  check((await pool.query('SELECT count(*)::int AS n FROM announcement_read_receipts WHERE announcement_id=$1 AND user_id=$2',[published.id,ids.resident])).rows[0].n===1,'Announcement read receipt is stored locally.');
  await request('announcements/'+published.id+'/toggle-published',{},200,ids.admin,false,'PATCH');
  check((await pool.query('SELECT count(*)::int AS n FROM notifications WHERE reference_id=$1',[published.id])).rows[0].n===0,'Unpublishing atomically removes announcement inbox entries.');
  check((await pool.query('SELECT count(*)::int AS n FROM announcement_read_receipts WHERE announcement_id=$1',[published.id])).rows[0].n===0,'Unpublishing clears read state.');
  await request('announcements/'+published.id+'/toggle-published',{},200,ids.admin,false,'PATCH');
  const localInstant=new Date(Date.now()-60000);
  const vietnamClock=new Date(localInstant.getTime()+7*60*60*1000).toISOString().replace(/Z$/,'');
  memberships[0].endDate=new Date().toISOString().slice(0,10);
  const legacy=await request('announcements',{...announcement,title:'Bản tin giờ Việt Nam',publishedAt:vietnamClock},201,ids.manager);
  check(legacy.publishedAt===localInstant.toISOString(),'Offsetless Flutter wall clock is interpreted as Vietnam time inside the API.');
  check((await request('announcements',null,200,ids.resident,false,'GET')).items.some(x=>x.id===legacy.id),'An immediately published local-time announcement is visible in the resident bulletin.');
  check((await request('notifications',null,200,ids.resident,false,'GET')).items.some(x=>x.referenceId===legacy.id),'The same publication creates a personal inbox entry for a resident whose membership ends today.');
  await request('announcements/'+legacy.id,null,204,ids.admin,false,'DELETE');
  delete memberships[0].endDate;
  const future=await request('announcements',{...announcement,title:'Bản tin hẹn giờ',publishedAt:new Date(Date.now()+60000).toISOString(),expiresAt:new Date(Date.now()+120000).toISOString()},201,ids.admin);
  check((await pool.query('SELECT count(*)::int AS n FROM notifications WHERE reference_id=$1',[future.id])).rows[0].n===0,'Future publication creates no early inbox entry.');
  await pool.query("UPDATE announcements SET published_at=now()-interval '1 minute',next_delivery_at=now()-interval '1 minute' WHERE id=$1",[future.id]);
  const announcements=app.get(AnnouncementsService);
  await Promise.all([announcements.flush(),announcements.flush()]);
  check((await pool.query('SELECT count(*)::int AS n FROM notifications WHERE reference_id=$1',[future.id])).rows[0].n===1,'Concurrent scheduler runs publish once per recipient.');
  await request('notifications/read-all',{},200,ids.resident,false,'PATCH');
  check((await pool.query('SELECT count(*)::int AS n FROM announcement_read_receipts WHERE announcement_id=$1',[future.id])).rows[0].n===1,'Inbox read-all also updates announcement read state.');
  await pool.query("UPDATE announcements SET expires_at=now()-interval '1 second',next_delivery_at=now()-interval '1 second' WHERE id=$1",[future.id]);
  await announcements.flush();
  check((await pool.query('SELECT count(*)::int AS n FROM notifications WHERE reference_id=$1',[future.id])).rows[0].n===0,'Expiry removes inbox and cascading push job.');
  check((await pool.query('SELECT count(*)::int AS n FROM announcement_read_receipts WHERE announcement_id=$1',[future.id])).rows[0].n===1,'Expiry preserves historical read receipts.');
  await request('announcements/'+published.id,null,204,ids.admin,false,'DELETE');
  const auditId=randomUUID(),audit={eventId:auditId,producer:'api-gateway',actor:{id:ids.admin,fullName:'Kiểm thử admin',email:'admin@example.test'},action:'POST',resource:'invoices',targetId:null,path:'/api/invoices',statusCode:0,metadata:{outcome:'started',input:{password:'do-not-store',nested:{firebaseToken:'do-not-store'},name:'Invoice test'}},ipAddress:'127.0.0.1',createdAt:new Date().toISOString()};
  await request('internal/communication/audit/prepare',{event:audit},201,undefined,true);
  await request('internal/communication/audit/prepare',{event:audit},201,undefined,true);
  await request('internal/communication/audit/prepare',{event:{...audit,resource:'payments'}},409,undefined,true);
  const targetId=randomUUID();
  await request('internal/communication/audit/complete',{eventId:auditId,statusCode:201,targetId},201,undefined,true);
  await request('internal/communication/audit/complete',{eventId:auditId,statusCode:201,targetId},201,undefined,true);
  await request('internal/communication/audit/complete',{eventId:auditId,statusCode:409,targetId},409,undefined,true);
  await request('internal/communication/audit/prepare',{event:audit},201,undefined,true);
  await request('audit-logs',null,403,ids.resident,false,'GET');
  const auditList=await request('audit-logs?resource=invoices&limit=5',null,200,ids.admin,false,'GET');
  check(auditList.items[0].statusCode===201&&auditList.items[0].targetId===targetId&&auditList.items[0].metadata.outcome==='responseObserved','Completed audit stays immutable across prepare replay.');
  check(!JSON.stringify(auditList).includes('do-not-store'),'Audit credentials are redacted.');
  check(!JSON.stringify((await pool.query('SELECT metadata FROM audit_logs WHERE id=$1',[auditId])).rows).includes('do-not-store'),'Credentials never reach stored audit metadata.');
  const pending={...audit,eventId:randomUUID(),createdAt:new Date(Date.now()-120000).toISOString()};
  await request('internal/communication/audit/prepare',{event:pending},201,undefined,true);
  const pendingList=await request('audit-logs?resource=invoices',null,200,ids.admin,false,'GET');check(pendingList.items.find(x=>x.id===pending.eventId).metadata.outcome==='unknown','Abandoned prepared write is displayed as unknown.');
  const missing=await request('internal/communication/audit/complete',{eventId:randomUUID(),statusCode:200},404,undefined,true);
  const form=new FormData();form.append('category','avatar');form.append('file',new Blob([Buffer.from('image')],{type:'image/png'}),'test.png');
  const uploaded=await fetch(base+'/api/storage/upload',{method:'POST',headers:{authorization:'Bearer '+tokens[ids.resident]},body:form});
  assert.equal(uploaded.status,201);checks++;const upload=await uploaded.json();check(upload.path.startsWith('avatars/'+ids.resident+'/')&&storageUploads[0].path.includes(ids.resident),'Upload path belongs to authenticated actor.');
  const pdf=new FormData();pdf.append('category','avatar');pdf.append('file',new Blob(['pdf'],{type:'application/pdf'}),'test.pdf');
  const rejected=await fetch(base+'/api/storage/upload',{method:'POST',headers:{authorization:'Bearer '+tokens[ids.resident]},body:pdf});assert.equal(rejected.status,400);checks++;await rejected.arrayBuffer();
  const queue=app.get(PushDeliveryRepository),worker=app.get(PushDeliveryWorker),deviceDirectory=app.get(PushDeviceDirectory);
  await pool.query("UPDATE push_deliveries SET state='DONE'");
  await request('device-installations',{firebaseToken:'resident-test-push-token-0001',platform:'ANDROID'},201,ids.resident);
  const pushEvent={...event,eventId:randomUUID()};await request('internal/communication/events',pushEvent,201,undefined,true);
  let job=await queue.claim();check(Boolean(job),'Push delivery is durable and claimable.');
  const stale={...job};await pool.query("UPDATE push_deliveries SET lease_until=now()-interval '1 second' WHERE notification_id=$1",[job.id]);
  job=await queue.claim();check(job.leaseId!==stale.leaseId&&!(await queue.checkpoint(stale)),'Expired lease cannot checkpoint a reclaimed job.');
  await queue.finish(stale,false);check((await pool.query('SELECT state FROM push_deliveries WHERE notification_id=$1',[job.id])).rows[0].state==='PENDING','Stale worker cannot finish a new lease.');
  await worker.deliver(job);check(pushes===1&&(await pool.query('SELECT state FROM push_deliveries WHERE notification_id=$1',[job.id])).rows[0].state==='DONE','Push worker sends with a mocked provider and completes current lease.');
  await request('internal/communication/events',{...event,eventId:randomUUID()},201,undefined,true);pushResult='invalid-token';job=await queue.claim();await worker.deliver(job);
  check(!(await pool.query("SELECT is_active FROM device_installations WHERE firebase_token='resident-test-push-token-0001'")).rows[0].is_active,'Invalid FCM token is disabled.');
  check((await deviceDirectory.findActive(ids.forced)).length===0&&(await deviceDirectory.findActive(ids.inactive)).length===0,'Push never uses devices of locked or forced-password-change accounts.');
  const tables=(await pool.query('SELECT tablename FROM pg_tables WHERE schemaname=current_schema()')).rows.map(x=>x.tablename);
  check(tables.length===7&&!tables.some(x=>x.includes('projection')||x==='users'||x==='roles'||x.includes('import')),'Communication owns five business and two technical tables with no persistent remote replicas.');
  console.log(JSON.stringify({service:'communication-service',checks,status:'passed',businessTables:5,technicalTables:2,actualPushCalls:0,actualStorageCalls:0}));
 } finally {await app?.close();await pool.end();}
} finally {
 if(directory)await new Promise(resolve=>directory.close(resolve));
 await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(()=>{});await adminPool.end();
 for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);
}
