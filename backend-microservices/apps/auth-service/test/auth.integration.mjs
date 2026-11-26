import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import bcrypt from 'bcryptjs';

// Deliberately requires an explicitly named disposable test database.
const configured = process.env.AUTH_TEST_DATABASE_URL;
if (!configured) throw new Error('Set AUTH_TEST_DATABASE_URL to a disposable database containing "test" in its name.');
const connection = new URL(configured);
if (!/(?:^|_)test(?:_|$)/i.test(connection.pathname.slice(1))) throw new Error('Refusing a non-test database.');
const schema = 'auth_e2e_' + randomUUID().replaceAll('-','');
const adminPool = new pg.Pool({connectionString:configured,max:2});
let app, directory;
let checks = 0;
const check = (condition,message) => { assert.ok(condition,message); checks++; };
const save = {...process.env};
try {
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  connection.searchParams.set('options',`-c search_path=${schema}`);
  process.env.AUTH_DATABASE_URL = connection.toString();
  process.env.DATABASE_URL = connection.toString();
  process.env.JWT_SECRET = 'auth-integration-test-only-secret-longer-than-32-characters';
  process.env.INTERNAL_SERVICE_TOKEN = 'auth-integration-internal-only-token';
  process.env.NODE_ENV = 'test';
  process.env.APP_NAME = 'auth-service';
  const pool = new pg.Pool({connectionString:connection.toString(),max:2});
  try {
    await pool.query(await readFile(new URL('../database/001-initial.sql',import.meta.url),'utf8'));
    const roles = ['ADMIN','RESIDENT','MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN'];
    const roleIds = Object.fromEntries(roles.map(role=>[role,randomUUID()]));
    for (const role of roles) await pool.query('INSERT INTO roles(id,code,name) VALUES($1,$2,$2)',[roleIds[role],role]);
    const administrator = randomUUID(), resident = randomUUID(), deleted = randomUUID();
    const originalPassword = 'Old-Test-Password!123';
    const passwordHash = await bcrypt.hash(originalPassword,4);
    for (const [id,email,role,isDeleted] of [[administrator,'admin@example.test','ADMIN',false],[resident,'resident@example.test','RESIDENT',false],[deleted,'deleted@example.test','RESIDENT',true]]) {
      await pool.query('INSERT INTO users(id,email,password_hash,full_name,deleted) VALUES($1,$2,$3,$4,$5)',[id,email,passwordHash,'Người dùng kiểm thử',isDeleted]);
      await pool.query('INSERT INTO user_roles(id,user_id,role_id) VALUES($1,$2,$3)',[randomUUID(),id,roleIds[role]]);
    }
    const building = {id:randomUUID(),code:'TEST-A',name:'Tòa kiểm thử'};
    const assignments = [];
    let provisionFails = false;
    directory = createServer(async (req,res)=> {
      if (req.headers['x-internal-token']!==process.env.INTERNAL_SERVICE_TOKEN) {res.writeHead(401).end();return;}
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
      res.setHeader('content-type','application/json');
      if (req.url==='/api/internal/residence/access') return res.end(JSON.stringify({primaryApartmentCode:'TEST-A101',buildingIds:[building.id],apartmentIds:[],allBuildings:false}));
      if (req.url==='/api/internal/residence/staff-directory') return res.end(JSON.stringify({buildings:[building],assignments}));
      if (req.url==='/api/internal/residence/provision-assignments') {
        if(provisionFails){res.writeHead(503).end('{}');return;}
        for(const buildingId of body.buildingIds)assignments.push({id:randomUUID(),userId:body.userId,buildingId,isActive:true,startDate:new Date().toISOString(),endDate:null,createdAt:new Date().toISOString()});
        return res.end(JSON.stringify({items:assignments.filter(x=>x.userId===body.userId)}));
      }
      res.writeHead(404).end('{}');
    });
    await new Promise(resolve=>directory.listen(0,'127.0.0.1',resolve));
    process.env.RESIDENCE_SERVICE_URL = `http://127.0.0.1:${directory.address().port}`;
    const require=createRequire(import.meta.url);
    const {Test}=require('@nestjs/testing');
    const {ValidationPipe}=require('@nestjs/common');
    const {AppModule}=require('../../../dist/apps/auth-service/src/app.module.js');
    const {AuthMailService}=require('../../../dist/apps/auth-service/src/services/auth-mail.service.js');
    const {EventPublisher}=require('../../../dist/libs/common/src/events.js');
    const module=await Test.createTestingModule({imports:[AppModule]})
      .overrideProvider(AuthMailService).useValue({sendRegistrationVerificationCode:async()=>false,sendPasswordResetCode:async()=>false,sendStaffInvitation:async()=>false})
      .overrideProvider(EventPublisher).useValue({})
      .compile();
    app=module.createNestApplication({logger:false});
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
    await app.listen(0,'127.0.0.1');
    const base=await app.getUrl();
    async function request(path,body,expected=200,token,internal=false,method='POST') {
      const response=await fetch(base+'/api/'+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...(internal?{'x-internal-token':process.env.INTERNAL_SERVICE_TOKEN}:{})},...(method==='GET'?{}:{body:JSON.stringify(body??{})})});
      const value=response.status===204?null:await response.json();
      assert.equal(response.status,expected,`${method} ${path}: unexpected status`);checks++;
      return value;
    }
    await request('health',null,200,undefined,false,'GET');
    await request('internal/auth/actor',{userId:resident},401);
    await request('internal/auth/actor',{userId:deleted},401,undefined,true);
    const summaries=await request('internal/auth/users/lookup',{ids:[resident,deleted]},201,undefined,true);
    check(summaries.items.length===2 && summaries.items.some(x=>x.deleted),'Historical lookups retain deleted records.');
    check(!JSON.stringify(summaries).includes('password') && !JSON.stringify(summaries).includes(passwordHash),'Directory never returns credential material.');
    const active=await request('internal/auth/users/lookup',{},201,undefined,true);
    check(active.items.length===2,'Default directory excludes deleted users.');
    const emailLookup=await request('internal/auth/users/lookup',{emails:['RESIDENT@example.test']},201,undefined,true);
    check(emailLookup.items[0].id===resident,'Email lookup is case insensitive.');
    const effectId=randomUUID();
    await request('internal/auth/roles/ensure-resident',{operationId:effectId,userId:administrator},201,undefined,true);
    await request('internal/auth/roles/ensure-resident',{operationId:effectId,userId:administrator},201,undefined,true);
    await request('internal/auth/roles/ensure-resident',{operationId:effectId,userId:resident},409,undefined,true);
    const adminActor=await request('internal/auth/actor',{userId:administrator},201,undefined,true);
    check(adminActor.roles.join(',')==='ADMIN','Residence side effect never demotes a privileged account.');
    await request('internal/auth/profile-effects',{operationId:randomUUID(),userId:resident,fillPhone:'0900000001'},201,undefined,true);
    await request('internal/auth/profile-effects',{operationId:randomUUID(),userId:resident,fillPhone:'0900000002'},201,undefined,true);
    check((await request('internal/auth/actor',{userId:resident},201,undefined,true)).phone==='0900000001','Fill-only profile effect preserves existing phone.');
    await request('internal/auth/profile-effects',{operationId:randomUUID(),userId:resident,setPhone:'0900000003'},201,undefined,true);
    let session=await request('auth/login',{email:'resident@example.test',password:originalPassword});
    check(session.user.apartmentCode==='TEST-A101','Public login enriches the residence label.');
    await request('auth/admin-check',null,403,session.accessToken,false,'GET');
    const concurrent=await Promise.all([fetch(base+'/api/auth/refresh',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({refreshToken:session.refreshToken})}),fetch(base+'/api/auth/refresh',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({refreshToken:session.refreshToken})})]);
    check(concurrent.map(r=>r.status).sort().join(',')==='200,401','Only one concurrent refresh succeeds.');
    const rotated=await concurrent.find(r=>r.status===200).json();
    await Promise.all(concurrent.filter(r=>r.status!==200).map(r=>r.arrayBuffer()));
    const reset=await request('auth/forgot-password',{email:'resident@example.test'});
    await request('auth/reset-password',{email:'resident@example.test',code:'000000',newPassword:'New-Test-Password!123'},400);
    const challenge=(await pool.query('SELECT attempts FROM password_reset_challenges WHERE user_id=$1',[resident])).rows[0];
    check(challenge.attempts===1,'Wrong OTP consumes an attempt durably.');
    await request('auth/reset-password',{email:'resident@example.test',code:reset.developmentCode,newPassword:'New-Test-Password!123'},204);
    await request('auth/refresh',{refreshToken:rotated.refreshToken},401);
    await request('auth/login',{email:'resident@example.test',password:originalPassword},401);
    session=await request('auth/login',{email:'resident@example.test',password:'New-Test-Password!123'});
    const changed=await request('auth/change-password',{currentPassword:'New-Test-Password!123',newPassword:'Changed-Test-Password!123'},200,session.accessToken);
    await request('auth/refresh',{refreshToken:session.refreshToken},401);
    await request('auth/logout',{refreshToken:changed.refreshToken},204);
    await request('auth/refresh',{refreshToken:changed.refreshToken},401);
    const registration=await request('auth/register',{email:'new@example.test',fullName:'Cư dân kiểm thử',phone:'0900000005',password:'Registration-Password!123'},201);
    const registered=await request('auth/register/verify',{email:'new@example.test',code:registration.developmentCode});
    check(registered.user.roles.join(',')==='RESIDENT','OTP registration assigns the resident role.');
    await request('auth/register/verify',{email:'new@example.test',code:registration.developmentCode},400);
    const adminSession=await request('auth/login',{email:'admin@example.test',password:originalPassword});
    const staff=await request('staff-building-assignments/staff',{email:'staff@example.test',fullName:'Nhân viên kiểm thử',role:'TECHNICIAN',buildingIds:[building.id]},201,adminSession.accessToken);
    check(staff.item.mustChangePassword && staff.item.buildings.length===1,'Staff provisioning preserves forced password change and building assignment.');
    const staffSession=await request('auth/login',{email:'staff@example.test',password:staff.invitation.developmentTemporaryPassword});
    const staffChanged=await request('auth/change-password',{currentPassword:staff.invitation.developmentTemporaryPassword,newPassword:'Staff-Changed-Password!123'},200,staffSession.accessToken);
    check(!staffChanged.user.mustChangePassword,'Changing the temporary password completes staff setup.');
    await request(`staff-building-assignments/staff/${staff.item.id}/status`,{status:'LOCKED'},200,adminSession.accessToken,false,'PATCH');
    await request('auth/refresh',{refreshToken:staffChanged.refreshToken},401);
    await request('auth/profile',null,401,staffChanged.accessToken,false,'GET');
    provisionFails=true;
    await request('staff-building-assignments/staff',{email:'failedstaff@example.test',fullName:'Nhân viên thất bại',role:'TECHNICIAN',buildingIds:[building.id]},503,adminSession.accessToken);
    const failed=(await pool.query("SELECT status FROM users WHERE email='failedstaff@example.test'")).rows[0];
    check(failed.status==='INACTIVE','Ambiguous assignment failure disables the newly provisioned staff account.');
    const outbox=(await pool.query("SELECT count(*)::integer AS count FROM outbox_events WHERE payload->>'kind'='devices.revoke-user'")).rows[0];
    check(outbox.count>=5,'Password/status changes durably enqueue device revocation.');
    const tables=(await pool.query("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() ORDER BY tablename")).rows.map(x=>x.tablename);
    check(tables.length===8 && !tables.some(x=>x.includes('identity_')||x.includes('projection')||x.includes('import')),'Auth has six normalized business tables and two justified technical tables.');
    console.log(JSON.stringify({service:'auth-service',checks,status:'passed',businessTables:6,technicalTables:2}));
  } finally { await app?.close(); await pool.end(); }
} finally {
  if(directory)await new Promise(resolve=>directory.close(resolve));
  await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(()=>{});
  await adminPool.end();
  for(const key of Object.keys(process.env))if(!(key in save))delete process.env[key];
  Object.assign(process.env,save);
}
