import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {parse} from 'dotenv';
import nodemailer from 'nodemailer';
import pg from 'pg';
import {JwtService} from '@nestjs/jwt';
import {cert,initializeApp,deleteApp} from 'firebase-admin/app';
import {getMessaging} from 'firebase-admin/messaging';
import {databaseOptions} from './database-config.mjs';

const root=new URL('../',import.meta.url);
const env={...parse(await readFile(new URL('.env',root),'utf8')),...process.env};
const args=process.argv.slice(2);
assert.ok(args.every(arg=>arg==='--upload'||arg.startsWith('--email=')||arg.startsWith('--push-email=')||arg.startsWith('--push-device=')||/^--only=(smtp|storage|firebase|vnpay)$/.test(arg)),'Use --upload, --email=recipient, --push-email=recipient, --push-device=id or --only=provider.');
const recipient=args.find(arg=>arg.startsWith('--email='))?.slice(8);
const pushRecipient=args.find(arg=>arg.startsWith('--push-email='))?.slice(13);
const pushDevice=args.find(arg=>arg.startsWith('--push-device='))?.slice(14);
assert.ok(pushDevice===undefined||(pushRecipient&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pushDevice)),'Specify a device UUID together with --push-email.');
assert.ok(recipient===undefined||/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient),'Specify one valid email recipient.');
assert.ok(pushRecipient===undefined||/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(pushRecipient),'Specify one valid push account.');
Object.assign(process.env,env);
const require=createRequire(import.meta.url);
const result={capturedAt:new Date().toISOString(),smtp:{},storage:{},firebase:{},vnpay:{}};
// Provider errors can embed credentials, device tokens or signed URLs. Never log them.
const reason=error=>String(error?.code??'CONNECTION_OR_CONFIGURATION_FAILED').replace(/[^a-zA-Z0-9/_-]/g,'').slice(0,100);

async function smtp(){
 if(!env.SMTP_HOST||!env.SMTP_USER||!env.SMTP_PASSWORD)return {status:'blocked',reason:'MISSING_SMTP_CONFIGURATION'};
 const transport=nodemailer.createTransport({host:env.SMTP_HOST,port:Number(env.SMTP_PORT??587),secure:env.SMTP_SECURE==='true',auth:{user:env.SMTP_USER,pass:env.SMTP_PASSWORD},connectionTimeout:15000,greetingTimeout:15000,socketTimeout:20000});
 try{
  await transport.verify();
  if(!recipient)return {status:'passed',connectionAndAuthentication:true,delivery:'not-requested'};
  const info=await transport.sendMail({from:env.SMTP_FROM?.trim()||env.SMTP_USER,to:recipient,subject:'Homie — kiểm tra kết nối email',text:'Đây là email kiểm thử kết nối của project Homie. Không có mã OTP, mật khẩu hoặc dữ liệu cư dân trong thư này.'});
  assert.equal(info.accepted?.length,1,'The SMTP server did not accept the recipient.');
  return {status:'passed',connectionAndAuthentication:true,delivery:'accepted-by-smtp',inboxReceipt:'requires-recipient-confirmation'};
 }finally{transport.close();}
}

async function storage(){
 const base=env.SUPABASE_URL?.replace(/\/$/,''),key=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY,bucket=env.SUPABASE_STORAGE_BUCKET||'homie-files';
 if(!base||!key)return {status:'blocked',reason:'MISSING_STORAGE_CONFIGURATION'};
 const headers={apikey:key,...(key.startsWith('sb_secret_')?{}:{authorization:'Bearer '+key})};
 const call=(path,init={})=>fetch(base+'/storage/v1'+path,{...init,headers:{...headers,...init.headers},redirect:'error',signal:AbortSignal.timeout(20000)});
 const bucketResponse=await call('/bucket/'+encodeURIComponent(bucket));
 if(!bucketResponse.ok){await bucketResponse.arrayBuffer();return {status:'blocked',reason:'BUCKET_ACCESS_DENIED',httpStatus:bucketResponse.status};}
 await bucketResponse.arrayBuffer();
 if(!args.includes('--upload'))return {status:'passed',bucketAccessible:true,upload:'not-requested'};
 // Only a generated 1x1 PNG is uploaded. No business/user file is read.
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9FoAAAAASUVORK5CYII=','base64');
 const auth=new pg.Client({...databaseOptions('auth',env),connectionTimeoutMillis:5000});
 let actor;
 try{
  await auth.connect();
  actor=(await auth.query("SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE r.code='ADMIN' AND r.is_active AND u.status='ACTIVE' AND NOT u.deleted AND NOT u.must_change_password ORDER BY u.id LIMIT 1")).rows[0];
 }finally{await auth.end();}
 assert.ok(actor,'An active administrator is required for the authenticated upload check.');
 const token=new JwtService({secret:env.JWT_SECRET}).sign({sub:actor.id},{expiresIn:'2m'});
 const gateway=env.ACCEPTANCE_GATEWAY_URL??'http://127.0.0.1:'+(env.GATEWAY_PORT??7000);
 let uploaded;
 try{
  const form=new FormData();form.set('category','acceptance');
  form.set('file',new Blob([bytes],{type:'image/png'}),'homie-acceptance.png');
  const upload=await fetch(gateway+'/api/storage/upload',{method:'POST',headers:{authorization:'Bearer '+token},body:form,redirect:'error',signal:AbortSignal.timeout(45000)});
  assert.equal(upload.status,201,'Upload through the running Gateway failed.');
  uploaded=await upload.json();
  assert.ok(uploaded.path.startsWith('acceptance/'+actor.id+'/'),'Unexpected upload ownership.');
  const response=await fetch(uploaded.url,{redirect:'error',signal:AbortSignal.timeout(20000)});
  assert.equal(response.status,200,'Signed download failed.');assert.ok(bytes.equals(Buffer.from(await response.arrayBuffer())),'Downloaded file differs.');
 }finally{
  if(uploaded){
   assert.match(uploaded.path,/^acceptance\/[0-9a-f-]{36}\//,'Refusing to delete a non-test object.');
   const deleted=await call('/object/'+encodeURIComponent(bucket),{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({prefixes:[uploaded.path]})});
   assert.ok(deleted.ok,'Temporary uploaded object cleanup failed.');await deleted.arrayBuffer();
  }
 }
 return {status:'passed',bucketAccessible:true,upload:'passed',uploadViaGateway:true,signedDownload:'passed',temporaryFileRemoved:true};
}

async function firebase(){
 let credential;
 if(env.FIREBASE_PROJECT_ID&&env.FIREBASE_CLIENT_EMAIL&&env.FIREBASE_PRIVATE_KEY)credential=cert({projectId:env.FIREBASE_PROJECT_ID,clientEmail:env.FIREBASE_CLIENT_EMAIL,privateKey:env.FIREBASE_PRIVATE_KEY.replace(/\\n/g,'\n')});
 else{
  const configured=env.GOOGLE_APPLICATION_CREDENTIALS;
  const file=configured&&existsSync(configured)?configured:new URL('secrets/firebase-service-account.json',root);
  if(!existsSync(file))return {status:'blocked',reason:'MISSING_FIREBASE_CONFIGURATION'};
  credential=cert(JSON.parse(await readFile(file,'utf8')));
 }
 const app=initializeApp({credential},'homie-provider-check-'+randomUUID());
 let db;
 try{
  await credential.getAccessToken();
  db=new pg.Client({...databaseOptions('communication',env),connectionTimeoutMillis:5000});await db.connect();
  let devices;
  if(pushRecipient){
   const auth=new pg.Client({...databaseOptions('auth',env),connectionTimeoutMillis:5000});
   let user;
   try{await auth.connect();user=(await auth.query("SELECT id FROM users WHERE lower(email)=lower($1) AND status='ACTIVE' AND NOT deleted",[pushRecipient])).rows[0];}finally{await auth.end();}
   if(!user)return {status:'blocked',reason:'PUSH_ACCOUNT_NOT_FOUND'};
   devices=(await db.query("SELECT firebase_token FROM device_installations WHERE is_active AND user_id=$1 AND platform='ANDROID' AND ($2::uuid IS NULL OR id=$2::uuid) ORDER BY last_seen_at DESC",[user.id,pushDevice??null])).rows;
   if(devices.length!==1)return {status:'blocked',reason:'PUSH_REQUIRES_EXACTLY_ONE_REGISTERED_ANDROID_DEVICE'};
   await getMessaging(app).send({token:devices[0].firebase_token,notification:{title:'Homie — kiểm tra thông báo',body:'Thông báo kiểm thử đã kết nối thành công. Bạn không cần thực hiện thao tác nào.'},android:{priority:'high',ttl:60000,notification:{channelId:'homie_important',tag:'homie-acceptance'}}});
   return {status:'passed',credentialAccepted:true,delivery:'accepted-by-fcm',targetedDevices:1,deviceReceipt:'requires-device-confirmation',queuedBusinessPushEnabled:env.PUSH_DELIVERY_ENABLED==='true'};
  }
  devices=(await db.query('SELECT firebase_token FROM device_installations WHERE is_active ORDER BY last_seen_at DESC LIMIT 3')).rows;
  if(!devices.length)return {status:'partial',credentialAccepted:true,delivery:'not-sent',dryRun:'needs-registered-device'};
  let invalidDevices=0;
  for(const device of devices){
   try{
    // dryRun=true asks FCM to validate; it does not deliver a message to the device.
    await getMessaging(app).send({token:device.firebase_token,data:{type:'homie_connection_check'}},true);
    return {status:'passed',credentialAccepted:true,dryRun:'accepted-by-fcm',delivery:'not-sent'};
   }catch(error){
    if(['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(error.code)){invalidDevices++;continue;}
    throw error;
   }
  }
  return {status:'partial',credentialAccepted:true,dryRun:'needs-current-device-registration',invalidDevices,delivery:'not-sent'};
 }finally{await db?.end();await deleteApp(app);}
}

async function vnpay(){
 if(!env.VNPAY_TMN_CODE||!env.VNPAY_HASH_SECRET)return {status:'blocked',reason:'MISSING_VNPAY_CONFIGURATION'};
 const endpoint=new URL(env.VNPAY_PAYMENT_URL||'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html');
 if(endpoint.protocol!=='https:'||endpoint.hostname!=='sandbox.vnpayment.vn')return {status:'blocked',reason:'PROBE_REQUIRES_VNPAY_SANDBOX'};
 const {VnpayService}=require('../dist/apps/billing-service/src/services/vnpay.service.js');
 const actor={id:randomUUID()},id=randomUUID();let created=0;
 const invoice={id,payerId:actor.id,code:'HOMIE-CONNECTION-TEST',status:'UNPAID',payments:[],totalAmount:{toNumber:()=>5000}};
 const inMemoryDatabase={invoice:{findUnique:async()=>invoice},payment:{create:async()=>{created++;return {id:randomUUID()};}}};
 const checkout=await new VnpayService(inMemoryDatabase,{}).createPaymentUrl(id,actor,'127.0.0.1');
 const url=new URL(checkout.paymentUrl);assert.equal(created,1);assert.equal(url.hostname,'sandbox.vnpayment.vn');assert.match(url.searchParams.get('vnp_SecureHash'),/^[0-9a-f]{128}$/);
 // VNPAY stores checkout state in a cookie across redirects, as a browser does.
 const cookies=new Map();let response,current=url;
 for(let redirects=0;redirects<8;redirects++){
  assert.equal(current.origin,endpoint.origin,'Refusing to send checkout session to a different provider.');
  response=await fetch(current,{redirect:'manual',headers:{cookie:[...cookies].map(([key,value])=>key+'='+value).join('; ')},signal:AbortSignal.timeout(20000)});
  for(const entry of response.headers.getSetCookie()){
   const pair=entry.split(';')[0],separator=pair.indexOf('=');cookies.set(pair.slice(0,separator),pair.slice(separator+1));
  }
  const location=response.headers.get('location');
  if(!location||![301,302,303,307,308].includes(response.status))break;
  await response.arrayBuffer();current=new URL(location,current);
 }
 const html=await response.text();
 const finalUrl=current;
 const errorCode=finalUrl.searchParams.get('code');
 const providerError=/\/error(?:[./?]|$)/i.test(finalUrl.pathname)||!!errorCode;
 if(providerError){
  await mkdir(new URL('migration-evidence/',root),{recursive:true});
  await writeFile(new URL('migration-evidence/vnpay-checkout-response.html',root),html);
 }
 return {status:response.ok&&!providerError?'passed':'blocked',signedUrlGenerated:true,sandboxReachable:response.ok,httpStatus:response.status,merchantCheckout:providerError?'provider-rejected':'page-loaded',...(errorCode?{providerErrorCode:errorCode.replace(/[^a-zA-Z0-9_-]/g,'').slice(0,40)}:{}),responseHasHtml:html.includes('<html'),businessDatabaseWrites:0,paymentSubmitted:false};
}

for(const [name,probe]of Object.entries({smtp,storage,firebase,vnpay})){
 if(args.some(arg=>arg.startsWith('--only='))&&!args.includes('--only='+name))continue;
 try{result[name]=await probe();}catch(error){result[name]={status:'blocked',reason:reason(error)};}
 console.log(JSON.stringify({provider:name,...result[name]}));
}
await mkdir(new URL('migration-evidence/',root),{recursive:true});
const previous=JSON.parse(await readFile(new URL('migration-evidence/provider-acceptance.json',root),'utf8').catch(()=>'{}'));
await writeFile(new URL('migration-evidence/provider-acceptance.json',root),JSON.stringify({...previous,...Object.fromEntries(Object.entries(result).filter(([name,value])=>name==='capturedAt'||value.status))},null,2)+'\n');
process.exitCode=Object.values(result).some(value=>value?.status==='blocked')?1:0;
