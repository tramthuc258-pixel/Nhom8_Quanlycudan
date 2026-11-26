import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {parse} from 'dotenv';
import pg from 'pg';
import {databaseOptions} from './database-config.mjs';
const env={...parse(await readFile(new URL('../.env',import.meta.url),'utf8')),...process.env};
const ownership=JSON.parse(await readFile(new URL('../database/ownership.json',import.meta.url),'utf8'));
const catalog={capturedAt:new Date().toISOString(),businessServices:5,applicationCount:6,databases:[]};
for(const domain of ['auth','residence','operations','billing','communication']){
 const client=new pg.Client(databaseOptions(domain,env));
 try{
  await client.connect();await client.query('BEGIN READ ONLY');
  const tables=(await client.query("SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows;
  for(const table of tables){
   table.columns=(await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,NOT a.attnotnull AS nullable,
    pg_get_expr(d.adbin,d.adrelid) AS "default",a.attnum AS position,col_description(a.attrelid,a.attnum) AS comment
    FROM pg_attribute a JOIN pg_class t ON t.oid=a.attrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE n.nspname='public' AND t.relname=$1 AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`,[table.name])).rows;
   table.constraints=(await client.query(`SELECT c.conname AS name,c.contype AS kind,pg_get_constraintdef(c.oid) AS definition,
    ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.ord) AS columns,
    rt.relname AS "referencedTable" FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    LEFT JOIN pg_class rt ON rt.oid=c.confrelid WHERE n.nspname='public' AND t.relname=$1 ORDER BY c.contype,c.conname`,[table.name])).rows;
   table.indexes=(await client.query('SELECT indexname AS name,indexdef AS definition FROM pg_indexes WHERE schemaname=\'public\' AND tablename=$1 ORDER BY indexname',[table.name])).rows;
  }
  const enums=(await client.query("SELECT t.typname AS name,array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS values FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' GROUP BY t.typname ORDER BY t.typname")).rows;
  catalog.databases.push({service:domain+'-service',database:'homie_core_'+domain,tables,enums});await client.query('ROLLBACK');
 }finally{await client.end();}
}
catalog.totalTables=catalog.databases.reduce((sum,db)=>sum+db.tables.length,0);catalog.totalColumns=catalog.databases.reduce((sum,db)=>sum+db.tables.reduce((n,t)=>n+t.columns.length,0),0);
await mkdir(new URL('../migration-evidence/',import.meta.url),{recursive:true});await writeFile(new URL('../migration-evidence/database-catalog.json',import.meta.url),JSON.stringify({...catalog,ownership},null,2)+'\n');
console.log(JSON.stringify({databases:catalog.databases.length,tables:catalog.totalTables,columns:catalog.totalColumns}));
