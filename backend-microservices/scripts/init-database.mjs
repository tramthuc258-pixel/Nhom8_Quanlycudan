import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {parse} from 'dotenv';
import pg from 'pg';
import {databaseOptions} from './database-config.mjs';
const root=new URL('../',import.meta.url);
const env={...parse(await readFile(new URL('.env',root),'utf8')),...process.env};
const design=JSON.parse(await readFile(new URL('database/ownership.json',root),'utf8'));
for(const [domain,config]of Object.entries(design.domains)){
 const db=new pg.Client(databaseOptions(domain,env));
 try{
  await db.connect();await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(553590,1)');
  const existing=(await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r=>r.tablename);
  const expected=[...config.tables.map(t=>t.name),...config.technicalTables].sort();
  if(!existing.length){const directory=new URL('apps/'+config.app+'/database/',root);for(const name of (await readdir(directory)).filter(n=>/^\d.*\.sql$/.test(n)).sort())await db.query(await readFile(new URL(name,directory),'utf8'));}
  else if(JSON.stringify(existing)!==JSON.stringify(expected))throw new Error(domain+': existing schema differs; review before changing it.');
  if(domain==='auth')for(const code of ['ADMIN','RESIDENT','MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN'])await db.query('INSERT INTO roles(id,code,name) VALUES($1,$2,$2) ON CONFLICT(code) DO NOTHING',[randomUUID(),code]);
  await db.query('COMMIT');console.log(domain+': schema ready');
 }catch(error){await db.query('ROLLBACK').catch(()=>{});console.error(error instanceof Error&&/existing schema differs/.test(error.message)?error.message:domain+': initialization failed; check private configuration.');process.exitCode=1;break;}
 finally{await db.end();}
}
