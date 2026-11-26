import {randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {Pool} from 'pg';
import {enqueueEvent,EventPublisher,outboxSql} from '../libs/common/src/events';
const integration=process.env.COMMUNICATION_TEST_DATABASE_URL?describe:describe.skip;
integration('Durable inter-service event delivery',()=>{
 test('retries a lost HTTP acknowledgement without duplicating receiver work',async()=>{
  const base=new URL(process.env.COMMUNICATION_TEST_DATABASE_URL!);
  if(!/(?:^|_)test(?:_|$)/i.test(base.pathname.slice(1)))throw new Error('Only disposable test databases are allowed.');
  const schema='delivery_test_'+randomUUID().replaceAll('-','');
  const admin=new Pool({connectionString:base.toString()});
  await admin.query('CREATE SCHEMA "'+schema+'"');base.searchParams.set('options','-c search_path='+schema);
  const db=new Pool({connectionString:base.toString()});let server:Server|undefined,publisher:EventPublisher|undefined;
  const saved={DATABASE_URL:process.env.DATABASE_URL,COMMUNICATION_SERVICE_URL:process.env.COMMUNICATION_SERVICE_URL,INTERNAL_SERVICE_TOKEN:process.env.INTERNAL_SERVICE_TOKEN};
  try{
   await db.query(outboxSql+' CREATE TABLE receiver_events(event_id uuid PRIMARY KEY,payload jsonb NOT NULL);');
   let calls=0;
   server=createServer(async(req,res)=>{
    expect(req.headers['x-internal-token']).toBe(process.env.INTERNAL_SERVICE_TOKEN);
    const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const body=JSON.parse(Buffer.concat(chunks).toString());
    await db.query('INSERT INTO receiver_events VALUES($1,$2) ON CONFLICT DO NOTHING',[body.eventId,body]);calls++;
    if(calls===1){req.socket.destroy();return;}res.setHeader('content-type','application/json');res.end('{"accepted":true}');
   });
   await new Promise<void>(resolve=>server!.listen(0,'127.0.0.1',resolve));
   process.env.DATABASE_URL=base.toString();process.env.INTERNAL_SERVICE_TOKEN='event-delivery-internal-token-for-test';process.env.COMMUNICATION_SERVICE_URL='http://127.0.0.1:'+(server.address()as AddressInfo).port;
   const eventId=await enqueueEvent(db,{producer:'operations',userId:randomUUID(),input:{title:'Kiểm thử',message:'Không gửi thông báo thật'}});
   publisher=new EventPublisher();await publisher.onModuleInit();await publisher.flush();
   expect((await db.query('SELECT delivered_at FROM outbox_events WHERE event_id=$1',[eventId])).rows[0].delivered_at).toBeNull();
   await db.query('UPDATE outbox_events SET available_at=now() WHERE event_id=$1',[eventId]);await publisher.flush();
   expect(calls).toBe(2);expect((await db.query('SELECT count(*)::int AS n FROM receiver_events')).rows[0].n).toBe(1);
   expect((await db.query('SELECT delivered_at FROM outbox_events WHERE event_id=$1',[eventId])).rows[0].delivered_at).not.toBeNull();
  }finally{
   await publisher?.onModuleDestroy();await new Promise<void>(resolve=>server?server.close(()=>resolve()):resolve());await db.end();
   await admin.query('DROP SCHEMA "'+schema+'" CASCADE');await admin.end();
   for(const [key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  }
 },20000);
});
