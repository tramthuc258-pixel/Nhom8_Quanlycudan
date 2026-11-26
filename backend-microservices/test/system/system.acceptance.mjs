import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {existsSync,createWriteStream} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,dirname} from 'node:path';
import pg from 'pg';
import {hash} from 'bcryptjs';
import {runFeatureFlows} from './feature-flows.mjs';
import {parse} from 'dotenv';

const root=fileURLToPath(new URL('../../',import.meta.url)),project=dirname(root.replace(/[\\/]$/,''));
const runId=randomBytes(5).toString('hex'),container='homie-system-test-'+runId;
const directory=resolve(root,'migration-evidence/system-test-'+runId);
const domains=['auth','residence','operations','billing','communication'];
const roles=['ADMIN','MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN','RESIDENT'];
const passwords=Object.fromEntries(domains.map(domain=>[domain,randomBytes(24).toString('hex')]));
const people=Object.fromEntries(roles.map(role=>[role,{id:randomUUID(),email:role.toLowerCase()+'@homie-acceptance.invalid',role}]));
const sandbox=process.argv.includes('--vnpay-sandbox');
const loginPassword=sandbox?'Homie-Sandbox-Only-2026!':randomBytes(18).toString('hex');
const children=[],clients=[],streams=[],launches={};let created=false,checks=0,stage='initialization',fixture;
const check=(condition,label)=>{assert.ok(condition,label);checks++;};
const docker=args=>execFileSync('docker',args,{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:20000}).trim();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function freePort(){const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
try{
 await mkdir(directory,{recursive:true});
 let sandboxEnv;
 if(sandbox){
  sandboxEnv=parse(await readFile(resolve(root,'.env'),'utf8'));
  const endpoint=new URL(sandboxEnv.VNPAY_PAYMENT_URL||'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html');
  check(endpoint.protocol==='https:'&&endpoint.hostname==='sandbox.vnpayment.vn','Real provider acceptance requires VNPAY Sandbox.');
  check(!!sandboxEnv.VNPAY_TMN_CODE&&!!sandboxEnv.VNPAY_HASH_SECRET,'Missing private Sandbox merchant configuration.');
  const listener=createServer();await new Promise((resolvePromise,reject)=>{listener.once('error',reject);listener.listen(7358,'127.0.0.1',resolvePromise);});await new Promise(resolvePromise=>listener.close(resolvePromise));
 }
 for(const domain of [...domains,'api-gateway'])check(existsSync(resolve(root,'dist/apps/'+(domain==='api-gateway'?domain:domain+'-service')+'/src/main.js')),'Build the backend before running system acceptance.');
 const environment=['-e','POSTGRES_USER=homie_admin','-e','POSTGRES_PASSWORD='+randomBytes(24).toString('hex')];
 for(const domain of domains)environment.push('-e',domain.toUpperCase()+'_DB_PASSWORD='+passwords[domain]);
 docker(['run','--rm','-d','--name',container,'--tmpfs','/var/lib/postgresql/data','-p','127.0.0.1::5432',...environment,'-v',resolve(root,'database/init.sh')+':/docker-entrypoint-initdb.d/001-init.sh:ro','postgres:17-alpine']);created=true;
 let ready=false;
 for(let i=0;i<60;i++){if(docker(['logs',container]).includes('PostgreSQL init process complete; ready for start up.')){ready=true;break;}await sleep(250);}
 check(ready,'Temporary PostgreSQL failed to initialize.');
 const port=Number(docker(['inspect','--format','{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}',container]));
 const urls={},db={};
 for(const domain of domains){
  urls[domain]=`postgresql://homie_${domain}:${passwords[domain]}@127.0.0.1:${port}/homie_core_${domain}`;
  db[domain]=new pg.Client({connectionString:urls[domain]});await db[domain].connect();clients.push(db[domain]);
  const {readdir}=await import('node:fs/promises');
  const sqlDirectory=resolve(root,'apps/'+domain+'-service/database');
  for(const name of (await readdir(sqlDirectory)).filter(name=>/^\d.*\.sql$/.test(name)).sort())await db[domain].query(await readFile(resolve(sqlDirectory,name),'utf8'));
 }
 const passwordHash=await hash(loginPassword,10);
 for(const person of Object.values(people)){
  const roleId=randomUUID();await db.auth.query('INSERT INTO roles(id,code,name) VALUES($1,$2,$2)',[roleId,person.role]);
  await db.auth.query('INSERT INTO users(id,email,password_hash,full_name) VALUES($1,$2,$3,$4)',[person.id,person.email,passwordHash,'Acceptance '+person.role]);
  await db.auth.query('INSERT INTO user_roles(id,user_id,role_id) VALUES($1,$2,$3)',[randomUUID(),person.id,roleId]);
 }
 const buildingId=randomUUID(),apartmentId=randomUUID();
 await db.residence.query("INSERT INTO buildings(id,code,name,address,floors,updated_at) VALUES($1,'TEST','Acceptance building','Synthetic test address',3,now())",[buildingId]);
 await db.residence.query("INSERT INTO apartments(id,building_id,code,floor,area,bedrooms,status,updated_at) VALUES($1,$2,'TEST-101',1,70,2,'OCCUPIED',now())",[apartmentId,buildingId]);
 await db.residence.query("INSERT INTO apartment_memberships(id,apartment_id,user_id,type,is_primary,start_date,end_date,updated_at) VALUES($1,$2,$3,'OWNER',true,(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,now())",[randomUUID(),apartmentId,people.RESIDENT.id]);
 for(const role of roles.filter(role=>!['ADMIN','RESIDENT'].includes(role)))await db.residence.query('INSERT INTO staff_building_assignments(id,user_id,building_id,updated_at) VALUES($1,$2,$3,now())',[randomUUID(),people[role].id,buildingId]);
 const ports=Object.fromEntries(await Promise.all([...domains,'gateway'].map(async domain=>[domain,await freePort()])));
 if(sandbox)ports.gateway=7358;
 const common={...process.env,NODE_ENV:'production',JWT_SECRET:randomBytes(32).toString('hex'),INTERNAL_SERVICE_TOKEN:randomBytes(32).toString('hex'),PUSH_DELIVERY_ENABLED:'false',NOTIFICATION_PUSH_ENABLED:'false',ANNOUNCEMENT_SCHEDULER_DISABLED:'true'};
 for(const domain of domains)common[domain.toUpperCase()+'_SERVICE_URL']='http://127.0.0.1:'+ports[domain];
 for(const domain of [...domains,'gateway']){
  const app=domain==='gateway'?'api-gateway':domain+'-service';
  const env={...common,APP_NAME:app,[domain==='gateway'?'GATEWAY_PORT':domain.toUpperCase()+'_SERVICE_PORT']:String(ports[domain])};
  if(domain!=='gateway'){env[domain.toUpperCase()+'_DATABASE_URL']=urls[domain];env.DATABASE_URL=urls[domain];}
  if(sandbox&&domain==='billing')Object.assign(env,{
   VNPAY_TMN_CODE:sandboxEnv.VNPAY_TMN_CODE,VNPAY_HASH_SECRET:sandboxEnv.VNPAY_HASH_SECRET,
   VNPAY_PAYMENT_URL:'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
   VNPAY_RETURN_URL:'http://localhost:7358/api/payments/vnpay/return',
   VNPAY_SANDBOX_REFERENCE_PREFIX:'HSB'+runId.slice(0,6),VNPAY_SANDBOX_RETURN_CONFIRMATION:'true',
   HOMIE_WEB_URL:'http://localhost:7359/',
  });
  const stream=createWriteStream(resolve(directory,app+'.log'));streams.push(stream);
  const child=spawn(process.execPath,[resolve(root,'dist/apps/'+app+'/src/main.js')],{cwd:directory,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  launches[domain]={child,env,app};
  child.stdout.pipe(stream);child.stderr.pipe(stream);children.push(child);
 }
 const base='http://127.0.0.1:'+ports.gateway;ready=false;stage='service readiness';
 for(let i=0;i<40;i++){
  try{const response=await fetch(base+'/health/ready',{signal:AbortSignal.timeout(1000)});await response.arrayBuffer();if(response.ok){ready=true;break;}}catch{}
  if(children.some(child=>child.exitCode!==null))break;await sleep(250);
 }
 check(ready,'The six isolated processes did not become ready; see private logs.');
 const sessions={};
 async function request(path,role,method='GET',body,expected=200){
  const response=await fetch(base+'/api/'+path,{method,headers:{'content-type':'application/json',...(role?{authorization:'Bearer '+sessions[role].accessToken}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
  const payload=await response.json().catch(()=>null);
  check(response.status===expected,method+' '+path+' returned '+response.status+'; expected '+expected);return payload;
 }
 stage='seven role login and directory lookup';
 for(const role of roles){
  const response=await request('auth/login',null,'POST',{email:people[role].email,password:loginPassword});sessions[role]=response;
  check(response.user.roles.includes(role),'Login role mismatch.');
  check((await request('auth/profile',role)).id===people[role].id,'Profile mismatch.');
  await request('notifications',role);await request('staff-building-assignments/me',role);
 }
 stage='resident scope and role restrictions';
 check((await request('apartments','RESIDENT')).items.some(item=>item.id===apartmentId),'Resident cannot see own apartment.');
 check((await request('invoices','SECURITY')).items.length===0,'Security account must not see another user invoice.');
 await request('invoices','SECURITY','POST',{apartmentId,payerResidentId:people.RESIDENT.id,billingMonth:'2030-01-01',dueDate:'2030-01-25',publish:true,items:[{name:'Forbidden fee',quantity:1,unitPrice:5000}]},403);
 await request('staff-building-assignments/staff','RESIDENT','GET',undefined,403);
 await request('internal/auth/users/lookup','ADMIN','POST',{ids:[people.RESIDENT.id]},404);
 stage='maintenance workflow across real services';
 const maintenance=await request('maintenance-requests','RESIDENT','POST',{apartmentId,title:'Acceptance plumbing request',description:'Synthetic request used only in the isolated system acceptance.',location:'TEST-101',category:'PLUMBING',priority:'NORMAL'},201);
 const maintenanceId=maintenance.id;
 await request('maintenance-requests/'+maintenanceId+'/status','RECEPTIONIST','PATCH',{status:'RECEIVED'});
 await request('maintenance-requests/'+maintenanceId+'/assign','RECEPTIONIST','PATCH',{assigneeId:people.TECHNICIAN.id},403);
 await request('maintenance-requests/'+maintenanceId+'/assign','MANAGEMENT','PATCH',{assigneeId:people.TECHNICIAN.id});
 await request('maintenance-requests/'+maintenanceId+'/status','TECHNICIAN','PATCH',{status:'IN_PROGRESS'});
 await request('maintenance-requests/'+maintenanceId+'/status','TECHNICIAN','PATCH',{status:'WAITING_RESIDENT',note:'Acceptance work completed.'});
 await request('maintenance-requests/'+maintenanceId+'/resident-response','RESIDENT','PATCH',{decision:'CONFIRM'});
 stage='invoice publish and notification delivery';
 const baseFee=await request('invoices/fee-types','ADMIN','POST',{code:'ACCEPTANCE_FEE',name:'Acceptance fee',calculationType:'fixed',defaultUnitPrice:5000,isActive:true},201);
 for(const role of roles.filter(role=>role!=='ADMIN'))await request('invoices/fee-types/catalog',role,'GET',undefined,403);
 const invoice=await request('invoices','ACCOUNTANT','POST',{apartmentId,payerResidentId:people.RESIDENT.id,billingMonth:'2030-01-01',dueDate:'2030-01-25',publish:true,items:[{feeTypeId:baseFee.id,name:'Acceptance fee',quantity:1,unitPrice:5000}]},201);
 check((await request('invoices','RESIDENT')).items.some(item=>item.id===invoice.id),'Resident cannot see published invoice.');
 let notification;
 for(let i=0;i<50;i++){
  notification=(await request('notifications','RESIDENT')).items.find(item=>item.referenceId===invoice.id);
  if(notification)break;await sleep(100);
 }
 check(!!notification,'Invoice outbox did not reach Communication.');
 const audit=(await db.communication.query('SELECT count(*)::int n FROM audit_logs WHERE actor_id=$1',[people.ACCOUNTANT.id])).rows[0].n;
 check(audit>0,'Gateway did not journal the accounting action.');
 stage='remaining business workflows';
 const featureFlows=await runFeatureFlows({request,check,db,people,apartmentId,buildingId});
 stage='session rotation and logout';
 const old=sessions.RESIDENT.refreshToken;
 const rotated=await request('auth/refresh',null,'POST',{refreshToken:old});
 check(rotated.refreshToken!==old,'Refresh did not rotate the session.');
 await request('auth/refresh',null,'POST',{refreshToken:old},401);
 await request('auth/logout',null,'POST',{refreshToken:rotated.refreshToken},204);
 await request('auth/refresh',null,'POST',{refreshToken:rotated.refreshToken},401);
 if(process.argv.includes('--flutter')||sandbox){
  stage='Flutter widget and real Gateway acceptance';
  // Backend and UI each exercise seven sign-ins. Restart only this disposable
  // Auth process between them so its real eight-sign-in rate limit stays enabled.
  const previous=launches.auth;
  const stopped=new Promise(resolve=>previous.child.once('exit',resolve));previous.child.kill();await stopped;
  const stream=createWriteStream(resolve(directory,'auth-ui.log'));streams.push(stream);
  const auth=spawn(process.execPath,[resolve(root,'dist/apps/'+previous.app+'/src/main.js')],{cwd:directory,env:previous.env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  auth.stdout.pipe(stream);auth.stderr.pipe(stream);children.push(auth);
  let authReady=false;
  for(let i=0;i<40;i++){
   try{const response=await fetch(base+'/health/ready',{signal:AbortSignal.timeout(1000)});await response.arrayBuffer();if(response.ok){authReady=true;break;}}catch{}
   await sleep(100);
  }
  check(authReady,'Disposable Auth did not restart for UI acceptance.');
 }
 if(sandbox){
  stage='real VNPAY Sandbox checkout';
  const checkout=await request('invoices/'+invoice.id+'/vnpay/create','RESIDENT','POST',{returnPlatform:'WEB'},201);
  check(new URL(checkout.paymentUrl).hostname==='sandbox.vnpayment.vn','Refusing a non-Sandbox checkout.');
  const checkoutFile=resolve(directory,'vnpay-checkout.json');
  await writeFile(checkoutFile,JSON.stringify({paymentUrl:checkout.paymentUrl,invoiceId:invoice.id,invoiceCode:invoice.code,webUrl:'http://localhost:7359/',gateway:base},null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify({sandboxReady:true,checkoutFile,invoiceAmount:5000,temporaryDatabase:true,gateway:base,webUrl:'http://localhost:7359/'}));
  let finished=false;
  for(let i=0;i<1200;i++){
   if(existsSync(resolve(directory,'finish-vnpay'))){finished=true;break;}
   if(children.some(child=>child.exitCode!==null))break;
   await sleep(1000);
  }
  check(finished,'Sandbox UI verification was not completed before the test timeout.');
  const paid=(await db.billing.query('SELECT status FROM invoices WHERE id=$1',[invoice.id])).rows[0];
  check(paid?.status==='PAID','The isolated invoice was not marked PAID.');
  const confirmations=(await db.billing.query("SELECT count(*)::int n FROM payments WHERE invoice_id=$1 AND status='CONFIRMED'",[invoice.id])).rows[0].n;
  check(confirmations===1,'Expected exactly one confirmed VNPAY payment.');
  console.log(JSON.stringify({vnpaySandbox:'passed',invoicePaid:true,confirmedPayments:confirmations,businessDatabaseWrites:0}));
 }
 if(process.argv.includes('--flutter')){
  stage='Flutter widget and real Gateway acceptance';
  const invoiceIdsBeforeUI=(await db.billing.query('SELECT id FROM invoices')).rows.map(row=>row.id);
  fixture=resolve(directory,'flutter-fixture.json');
  await writeFile(fixture,JSON.stringify({baseUrl:base+'/api',password:loginPassword,people,apartmentId,invoiceId:invoice.id}),{mode:0o600});
  const packageConfig=JSON.parse(await readFile(resolve(project,'.dart_tool/package_config.json'),'utf8'));
  const flutterPackage=packageConfig.packages.find(item=>item.name==='flutter');
  const flutterRoot=envFlutterRoot(flutterPackage,project);
  const dart=resolve(flutterRoot,'bin/cache/dart-sdk/bin',process.platform==='win32'?'dart.exe':'dart');
  await new Promise((resolvePromise,reject)=>{
   const child=spawn(dart,[resolve(flutterRoot,'bin/cache/flutter_tools.snapshot'),'--suppress-analytics','test','--no-pub','test/system/gateway_acceptance.dart','--reporter','expanded'],{cwd:project,env:{...process.env,FLUTTER_ROOT:flutterRoot,HOMIE_ACCEPTANCE_FIXTURE:fixture},windowsHide:true,stdio:['ignore','pipe','pipe']});
   children.push(child);child.stdout.on('data',data=>process.stdout.write(data));child.stderr.on('data',data=>process.stderr.write(data));child.on('error',reject);child.on('exit',code=>code===0?resolvePromise():reject(Error('Flutter Gateway acceptance failed.')));
  });
  const uiFee=(await db.billing.query("SELECT default_unit_price,is_active FROM fee_types WHERE code='UI_FEE'")).rows[0];
  check(uiFee?.is_active===false&&Number(uiFee.default_unit_price)===30000,'Admin UI catalog changes did not persist in the isolated database.');
  const uiInvoices=(await db.billing.query('SELECT id,total_amount,status FROM invoices WHERE created_by_id=$1 AND NOT(id=ANY($2::uuid[]))',[people.ACCOUNTANT.id,invoiceIdsBeforeUI])).rows;
  check(uiInvoices.length===1&&Number(uiInvoices[0].total_amount)===5000&&uiInvoices[0].status==='UNPAID','Accountant UI did not publish exactly one catalog-based invoice.');
 }
 await writeFile(resolve(directory,'result.json'),JSON.stringify({passed:true,checks,roles:7,realApplications:6,temporaryDatabase:true,workflow:['login','profile','role-scope','maintenance','invoice','outbox-notification','audit','refresh','logout'],featureFlows,flutter:process.argv.includes('--flutter')?'passed':'not-requested',externalMessages:0,vnpaySandbox:sandbox?'passed':'not-requested'},null,2)+'\n');
 console.log(JSON.stringify({passed:true,checks,roles:7,realApplications:6,temporaryDatabase:true,flutter:process.argv.includes('--flutter')?'passed':'not-requested'}));
}catch(error){console.error(JSON.stringify({passed:false,stage,checks,error:error instanceof assert.AssertionError?error.message:'System acceptance failed; review its private log directory.'}));process.exitCode=1;}
finally{
 for(const child of children.reverse())if(child.exitCode===null)child.kill();
 await Promise.all(children.map(child=>child.exitCode!==null?Promise.resolve():new Promise(resolve=>{child.once('exit',resolve);setTimeout(resolve,3000);}))); 
 for(const stream of streams)stream.end();
 for(const db of clients)await db.end().catch(()=>{});
 if(fixture)await rm(fixture,{force:true});
 if(created)docker(['rm','-f',container]);
}
function envFlutterRoot(flutterPackage,project){
 if(process.env.FLUTTER_ROOT)return process.env.FLUTTER_ROOT;
 assert.ok(flutterPackage,'Run flutter pub get first.');
 const packageDirectory=fileURLToPath(new URL(flutterPackage.rootUri,pathToFileURL(resolve(project,'.dart_tool/package_config.json'))));
 return resolve(packageDirectory,'../..');
}
