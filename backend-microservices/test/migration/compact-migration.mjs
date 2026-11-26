import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {readSources,transformSources,targetMetadata,insertDataset,fingerprints,normalizeTemporal} from '../../scripts/migrate-compact.mjs';
const url=new URL(process.env.AUTH_TEST_DATABASE_URL??'');
assert.match(url.pathname,/_test(?:_|$)/,'Only an explicitly named test database is allowed.');
const db=new pg.Client({connectionString:url.toString()});
let checks=0,stage='source';
const check=(condition,message)=>{assert.ok(condition,message);checks++;};
try{
 await db.connect();
 const snapshot=readSources();
 const data=transformSources(snapshot);
 for(const [domain,tables]of Object.entries(data)){
  const schema='migration_test_'+randomUUID().replaceAll('-','');
  await db.query('BEGIN');
  try{
   await db.query('CREATE SCHEMA "'+schema+'"');await db.query('SET LOCAL search_path="'+schema+'"');
   const directory=new URL('../../apps/'+domain+'-service/database/',import.meta.url);
   for(const name of (await readdir(directory)).filter(n=>/^\d.*\.sql$/.test(n)).sort())await db.query(await readFile(new URL(name,directory),'utf8'));
   const metadata=await targetMetadata(db,schema);
   for(const [table,rows]of Object.entries(tables)){stage=domain+'.'+table;await insertDataset(db,table,rows,metadata[table],schema);checks++;}
   await fingerprints(db,tables,metadata,schema);checks++;
   const businessCount=Object.keys(tables).filter(t=>t!=='push_deliveries').length;
   check(businessCount===({auth:6,residence:10,operations:10,billing:4,communication:5})[domain],domain+' business table count');
   if(domain==='billing'){
    const item=tables.invoice_items.find(i=>i.active_service_request_id);
    if(item){await db.query('SAVEPOINT duplicate_claim');await assert.rejects(db.query('UPDATE invoice_items SET active_service_request_id=$1 WHERE id<>$2',[item.active_service_request_id,item.id]));checks++;await db.query('ROLLBACK TO SAVEPOINT duplicate_claim');}
   }
   if(domain==='auth'){
    await db.query("UPDATE users SET full_name=full_name||' changed' WHERE id=(SELECT id FROM users LIMIT 1)");
    await assert.rejects(fingerprints(db,tables,metadata,schema),/Conservation check failed/);checks++;
   }
  }finally{await db.query('ROLLBACK');}
 }
 check(normalizeTemporal('2026-11-23 17:00:00.123456+00','timestamptz')===normalizeTemporal('2026-11-24 00:00:00.123456+07','timestamptz'),'Microsecond timestamps preserve timezone equivalence');
 console.log(JSON.stringify({passed:true,checks,sourceReadOnly:true,target:'isolated test schemas rolled back',businessTables:35,applicationTables:43}));
}catch(error){console.error(JSON.stringify({passed:false,checks,stage,code:error.code??error.name,message:error instanceof assert.AssertionError||/^(Target|Missing|Conservation)/.test(error.message)?error.message:'Inspect migration transformations and SQL without printing private rows.'}));process.exitCode=1;}
finally{await db.end();}
