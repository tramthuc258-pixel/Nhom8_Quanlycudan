import {Test} from '@nestjs/testing';
import {createServer,request as httpRequest,type Server} from 'node:http';
import {AddressInfo} from 'node:net';
import {AppModule} from '../apps/api-gateway/src/app.module';
import {GatewayAuditJournal} from '../apps/api-gateway/src/gateway-audit.service';
import {resolveTarget} from '../apps/api-gateway/src/route-table';
import {allowedOrigins} from '../libs/common/src/cors';
describe('Gateway boundary and Flutter compatibility',()=>{
 let upstream:Server,app:any,base:string;const seen:{url:string;headers:Record<string,unknown>;body:string}[]=[];
 beforeAll(async()=>{
  upstream=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c));seen.push({url:req.url!,headers:req.headers,body:Buffer.concat(chunks).toString()});res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true}));});
  await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const target='http://127.0.0.1:'+(upstream.address()as AddressInfo).port;
  for(const group of ['AUTH','RESIDENCE','OPERATIONS','BILLING','COMMUNICATION'])process.env[group+'_SERVICE_URL']=target;
  const module=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(GatewayAuditJournal).useValue({prepare:async()=>null,complete:async()=>{},status:async()=>({enabled:true})}).compile();
  app=module.createNestApplication({logger:false});app.enableCors({origin:allowedOrigins('  , '),credentials:true});await app.listen(0,'127.0.0.1');base=await app.getUrl();
 });
 afterAll(async()=>{await app?.close();await new Promise<void>(resolve=>upstream?.close(()=>resolve()));for(const group of ['AUTH','RESIDENCE','OPERATIONS','BILLING','COMMUNICATION'])delete process.env[group+'_SERVICE_URL'];});
 test('keeps canonical and micro routes, including Billing nesting',async()=>{
  for(const [path,expected] of [['/api/micro/billing/invoices/fee-types','/api/invoices/fee-types'],['/api/micro/maintenance-requests?status=pending','/api/maintenance-requests?status=pending'],['/api/micro/staff-building-assignments/staff','/api/staff-building-assignments/staff'],['/api/announcements','/api/announcements']]){
   const response=await fetch(base+path);expect(response.status).toBe(200);expect(seen.at(-1)?.url).toBe(expected);
  }
 });
 test('allows local Flutter web preflight when optional CORS configuration is blank',async()=>{
  const response=await fetch(base+'/api/auth/login',{method:'OPTIONS',headers:{origin:'http://localhost:54321','access-control-request-method':'POST','access-control-request-headers':'content-type,authorization'}});
  expect(response.status).toBe(204);expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:54321');
  const denied=await fetch(base+'/api/auth/login',{method:'OPTIONS',headers:{origin:'https://outside.example','access-control-request-method':'POST'}});
  expect(denied.headers.get('access-control-allow-origin')).toBeNull();
 });
 test('never forwards caller-supplied internal credentials',async()=>{
  const response=await fetch(base+'/api/micro/notifications',{headers:{'x-internal-token':'forged','x-auth-connector-token':'forged','authorization':'Bearer public-token'}});
  expect(response.status).toBe(200);expect(seen.at(-1)?.headers['x-internal-token']).toBeUndefined();expect(seen.at(-1)?.headers['x-auth-connector-token']).toBeUndefined();expect(seen.at(-1)?.headers.authorization).toBe('Bearer public-token');
 });
 test('blocks internal namespaces and unknown routes',async()=>{
  const count=seen.length;
  for(const path of ['/api/internal/auth/users/lookup','/api/micro/internal/residence/access','/api/unknown'])expect((await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status).toBe(404);
  expect(seen.length).toBe(count);expect(()=>resolveTarget('/api/auth/%2e%2e/internal')).toThrow();
 });
 test('rejects absolute-form targets without contacting their origin',async()=>{
  let contacted=0;const foreign=createServer((_req,res)=>{contacted++;res.end('foreign');});
  await new Promise<void>(resolve=>foreign.listen(0,'127.0.0.1',resolve));
  try{
   const absolute='http://127.0.0.1:'+(foreign.address()as AddressInfo).port+'/api/notifications';
   const status=await new Promise<number>((resolve,reject)=>{const req=httpRequest(new URL(base),{path:absolute},res=>{res.resume();res.on('end',()=>resolve(res.statusCode!));});req.on('error',reject);req.end();});
   expect(status).toBe(404);expect(contacted).toBe(0);
   for(const path of [absolute,'//attacker.invalid/api/notifications','/\\attacker.invalid/api/notifications'])expect(()=>resolveTarget(path)).toThrow();
  }finally{await new Promise<void>(resolve=>foreign.close(()=>resolve()));}
 });
 test('preserves JSON and multipart upload bytes',async()=>{
  const payload={name:'Tiếng Việt',quantity:2};
  await fetch(base+'/api/micro/invoices',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});expect(JSON.parse(seen.at(-1)!.body)).toEqual(payload);
  const boundary='HomieBoundary';const raw='--'+boundary+'\r\nContent-Disposition: form-data; name="category"\r\n\r\nreceipt\r\n--'+boundary+'--\r\n';
  await fetch(base+'/api/micro/storage/upload',{method:'POST',headers:{'content-type':'multipart/form-data; boundary='+boundary},body:raw});expect(seen.at(-1)!.body).toBe(raw);
 });
});
