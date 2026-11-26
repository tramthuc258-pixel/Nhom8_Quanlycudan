import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,readdirSync,mkdirSync,realpathSync,statSync,existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {parse} from 'dotenv';
import {databaseOptions} from './database-config.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const ownership=JSON.parse(readFileSync(path.join(root,'database/ownership.json'),'utf8'));
const evidenceRoot=path.join(root,'migration-evidence');
const oldProject='backend-microservices';
const targetProject='homie-compact';
const q=value=>{if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value))throw new MigrationError('Invalid SQL identifier.');return '"'+value+'"';};
const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
const sha=value=>createHash('sha256').update(value).digest('hex');
class MigrationError extends Error{}
function fail(message){throw new MigrationError(message);}
function stable(value){if(Array.isArray(value))return value.map(stable);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));return value;}
const json=value=>JSON.stringify(stable(value));
function print(value){console.log(JSON.stringify(value));}
function docker(args,input,context='Docker operation'){
  try{return execFileSync('docker',args,{input,stdio:['pipe','pipe','pipe'],windowsHide:true,maxBuffer:256*1024*1024,timeout:300000});}
  catch{fail(`${context} failed; no source database was modified.`);}
}
function sourceContainer(id){return `${oldProject}-${ownership.sources[id].service}-1`;}
function sourceSql(id,sql){const source=ownership.sources[id];
  const buffer=docker(['exec','-i',sourceContainer(id),'psql','-X','-q','-t','-A','-v','ON_ERROR_STOP=1','-U','homie','-d',source.database],
    `SET default_transaction_read_only=on; SET timezone='UTC'; SET statement_timeout='90s';\n${sql}\n`, `Read source ${id}`);
  try{return JSON.parse(buffer.toString('utf8').trim());}catch{fail(`Unexpected metadata response from source ${id}.`);}
}
function containers(){return docker(['ps','-a','--format','{{json .}}'],undefined,'Container inventory').toString('utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));}
function runningWriters(items=containers()){
  return items.filter(item=>item.State==='running'&&(item.Names.startsWith(oldProject+'-')||item.Names.startsWith(targetProject+'-')))
    .filter(item=>!/(?:^|-)postgres-\d+$/.test(item.Names)&&!/-rabbitmq-\d+$/.test(item.Names)).map(item=>item.Names);
}
function assertStopped(){const running=runningWriters();if(running.length)fail('Stop Homie writer containers before backup/apply: '+running.join(', '));}
function assertOwnership(){
  const entries=Object.entries(ownership.domains).flatMap(([domain,config])=>config.tables.map(table=>({domain,...table})));
  if(entries.length!==35||ownership.businessTableCount!==35)fail('Expected35business ownership mappings.');
  const used=new Set();const old=JSON.parse(readFileSync(path.join(root,'database/legacy-ownership.json'),'utf8'));
  const previous=[...old.business_entities,...old.additional_business_entities].map(item=>item.canonical);
  for(const entry of entries){const database=ownership.sources[entry.source]?.database;const table=entry.sourceTable??entry.name;
    if(!database||!previous.some(item=>item.database===database&&item.table===table))fail(`Unknown canonical source for ${entry.domain}.${entry.name}.`);
    const key=database+'.'+table;if(used.has(key))fail('Duplicate canonical source mapping: '+key);used.add(key);
  }
  for(const [domain,config] of Object.entries(ownership.domains)){
    if(config.database!==`homie_core_${domain}`||config.role!==`homie_${domain}`)fail('Unexpected target database or role.');
    if(!existsSync(path.join(root,'apps',config.app,'database/001-initial.sql')))fail('Missing schema for '+domain);
  }
}
function metadataSql(schema='public'){return `SELECT coalesce(jsonb_object_agg(tablename,columns),'{}') FROM (
 SELECT c.relname AS tablename,jsonb_agg(jsonb_build_object('name',a.attname,'type',t.typname,'format',format_type(a.atttypid,a.atttypmod),'nullable',NOT a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) AS columns
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
 JOIN pg_type t ON t.oid=a.atttypid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
 WHERE n.nspname=${literal(schema)} AND c.relkind IN ('r','p') GROUP BY c.relname) x;`;}
function rowsExpression(table,columns,schema='public'){
  const cast=columns.filter(column=>['numeric','int8','date','timestamp','timestamptz','time','timetz'].includes(column.type));
  const extras=cast.length?' || jsonb_build_object('+cast.flatMap(column=>[literal(column.name),`t.${q(column.name)}::text`]).join(',')+')':'';
  return `(SELECT coalesce(jsonb_agg(row_data ORDER BY row_data::text COLLATE "C"),'[]'::jsonb) FROM (SELECT to_jsonb(t)${extras} AS row_data FROM ${q(schema)}.${q(table)} t) x)`;
}
function fingerprintSql(tables){return `SELECT jsonb_build_object(${tables.flatMap(table=>[literal(table.schema+'.'+table.name),
  `(SELECT jsonb_build_object('count',count(*),'sha256',encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C"),'[]'::jsonb)::text,'UTF8')),'hex')) FROM ${q(table.schema)}.${q(table.name)} t)`]).join(',')});`;}
function databaseFingerprint(id){const tables=sourceSql(id,"SELECT coalesce(jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname) ORDER BY n.nspname,c.relname),'[]') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','homie_legacy_archive') AND c.relkind IN ('r','p');");
  return tables.length?sourceSql(id,fingerprintSql(tables)):{};
}
const auxiliary={billing:['service_requests'],audit:['users'],announcement:['announcement_revisions','announcement_delivery_outbox'],notification:['push_deliveries','announcement_notification_versions']};
export function readSources(){
  const result={};
  for(const id of Object.keys(ownership.sources)){
    const meta=sourceSql(id,metadataSql());
    const selected=new Set(Object.values(ownership.domains).flatMap(domain=>domain.tables.filter(table=>table.source===id).map(table=>table.sourceTable??table.name)));
    for(const table of auxiliary[id]??[])if(meta[table])selected.add(table);
    for(const table of selected)if(!meta[table])fail(`Missing canonical or auxiliary table ${id}.${table}.`);
    const tables=selected.size?sourceSql(id,`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT jsonb_build_object(${[...selected].flatMap(table=>[literal(table),rowsExpression(table,meta[table])]).join(',')}); COMMIT;`):{};
    const pending=[];
    for(const [table,columns] of Object.entries(meta)){
      if(!/(outbox|journal|jobs)$/.test(table))continue;
      const names=new Set(columns.map(column=>column.name));
      const delivered=['delivered_at','published_at','sent_at','applied_at'].find(name=>names.has(name));
      const where=delivered?`${q(delivered)} IS NULL`:names.has('status')?"status IN ('PENDING','RUNNING','PROCESSING','RETRY')":null;
      if(!where)fail(`Unrecognized pending-work state ${id}.${table}.`);
      const count=sourceSql(id,`SELECT count(*)::integer FROM public.${q(table)} WHERE ${where}`);
      if(count)pending.push({table,count,transformable:table==='announcement_delivery_outbox'});
    }
    result[id]={tables,meta,pending};
  }
  return result;
}
function sourceHash(snapshot){return sha(json(Object.fromEntries(Object.entries(snapshot).map(([id,value])=>[id,{tables:value.tables,pending:value.pending}]))));}
function get(snapshot,source,table){const rows=snapshot[source]?.tables[table];if(!Array.isArray(rows))fail(`Missing extracted rows ${source}.${table}.`);return rows;}
function requireFields(row,fields,table){for(const field of fields)if(row[field]===undefined||row[field]===null)fail(`Missing required value in ${table}.${field}.`);return row;}
export function transformSources(snapshot){
  const datasets={};const auditUsers=new Map(get(snapshot,'audit','users').map(user=>[user.id,user]));
  const authUsers=new Map(get(snapshot,'auth','identity_users').map(user=>[user.id,user.record]));
  const invoiceStatus=new Map(get(snapshot,'billing','invoices').map(invoice=>[invoice.id,invoice.status]));
  const claims=new Map();
  const billingRequests=new Map(get(snapshot,'billing','service_requests').map(row=>[row.id,row]));
  for(const request of get(snapshot,'billing','service_requests'))if(request.billed_invoice_item_id){
    if(claims.has(request.billed_invoice_item_id))fail('Duplicate source service charge claim.');claims.set(request.billed_invoice_item_id,request);
  }
  const revisions=new Map((snapshot.announcement.tables.announcement_revisions??[]).map(item=>[item.announcement_id,item.revision]));
  const delivered=new Map((snapshot.notification.tables.announcement_notification_versions??[]).map(item=>[item.announcement_id,item.revision]));
  const announcements=new Set(get(snapshot,'announcement','announcements').map(item=>item.id));
  const scheduled=snapshot.announcement.tables.announcement_delivery_outbox??[];
  if(scheduled.some(item=>!item.delivered_at&&!announcements.has(item.announcement_id)))fail('Pending announcement cleanup has no canonical announcement; drain old Announcement first.');
  if(scheduled.some(item=>!item.delivered_at&&Number(item.phase)===0))fail('Pending immediate announcement update must drain before migration.');
  for(const [domain,config] of Object.entries(ownership.domains)){
    datasets[domain]={};
    for(const table of config.tables){
      const rows=get(snapshot,table.source,table.sourceTable??table.name);
      datasets[domain][table.name]=rows.map(original=>{
        let row={...original};
        if(table.transform==='identity-user'){
          const record=original.record;
          row={id:original.id,email:original.email,password_hash:record.password_hash,full_name:record.full_name,phone:record.phone??null,
            date_of_birth:record.date_of_birth??null,contact_address:record.contact_address??null,avatar_url:record.avatar_url??null,google_subject:record.google_subject??null,
            must_change_password:record.must_change_password??false,status:record.status??'ACTIVE',deleted:record.deleted??false,created_at:record.created_at,updated_at:record.updated_at};
          requireFields(row,['id','email','password_hash','full_name','created_at','updated_at'],'users');
        }else if(table.transform==='identity-role'){
          const record=original.record;row={id:original.id,code:original.code,name:record.name,description:record.description??null,is_active:record.is_active??true};
          requireFields(row,['id','code','name'],'roles');
        }else if(table.transform==='identity-assignment'){
          row={id:original.id,user_id:original.user_id,role_id:original.role_id,assigned_at:original.record.assigned_at};
          requireFields(row,['assigned_at'],'user_roles');
        }else if(table.transform==='billing-claim'){
          const claim=claims.get(row.id);row.service_request_id=claim?.id??null;row.service_request_code=claim?.code??null;
          row.active_service_request_id=claim&&invoiceStatus.get(row.invoice_id)!=='CANCELLED'?claim.id:null;
        }else if(table.transform==='audit-actor'){
          const actor=auditUsers.get(row.actor_id)??authUsers.get(row.actor_id);
          row.actor_full_name=actor?.full_name??null;row.actor_email=actor?.email??null;
        }else if(table.transform==='announcement-schedule'){
          const revision=Number(revisions.get(row.id)??1);
          const pending=scheduled.filter(event=>event.announcement_id===row.id&&!event.delivered_at&&Number(event.revision)===revision);
          const pendingAt=pending.map(event=>event.not_before).sort((a,b)=>Date.parse(a)-Date.parse(b))[0];
          const now=Date.now();
          row.delivery_revision=String(revision);row.delivered_revision=String(delivered.get(row.id)??revision);
          row.next_delivery_at=pendingAt??(row.is_published&&row.published_at&&Date.parse(row.published_at)>now?row.published_at:
            row.is_published&&row.expires_at&&Date.parse(row.expires_at)>now?row.expires_at:null);
        }
        if(domain==='residence'&&table.name==='apartments')row.deleted_at=null;
        if(domain==='operations'&&table.name==='service_requests'){
          if(row.billed_invoice_item_id&&row.billed_invoice_item_id!==billingRequests.get(row.id)?.billed_invoice_item_id)fail('Service charge link differs between canonical Billing and Operations; reconcile before migration.');
          // Billing now owns this link in invoice_items; Operations queries its API.
          delete row.billed_invoice_item_id;
        }
        return row;
      });
    }
  }
  datasets.communication.push_deliveries=(snapshot.notification.tables.push_deliveries??[]).map(row=>row.state==='PENDING'?{...row,lease_id:null,lease_until:null}:{...row});
  const receiptMap=new Map(datasets.communication.announcement_read_receipts.map(row=>[row.user_id+'/'+row.announcement_id,row]));
  for(const notification of datasets.communication.notifications)if(notification.reference_type==='announcement'&&notification.reference_id&&notification.read_at){
    const key=notification.user_id+'/'+notification.reference_id;const old=receiptMap.get(key);
    if(!old||Date.parse(notification.read_at)<Date.parse(old.read_at))receiptMap.set(key,{user_id:notification.user_id,announcement_id:notification.reference_id,read_at:notification.read_at});
  }
  datasets.communication.announcement_read_receipts=[...receiptMap.values()];
  return datasets;
}
export function normalizeTemporal(value,type){
  if(value===null||value===undefined)return value;
  if(type==='date')return String(value).slice(0,10);
  const input=value instanceof Date?value.toISOString():String(value);
  const match=/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d(?::?\d\d)?)?$/.exec(input);
  if(!match)fail('Invalid timestamp encountered during normalized verification.');
  const fraction=(match[3]??'').padEnd(6,'0');if(fraction.length>6&&/[1-9]/.test(fraction.slice(6)))fail('Timestamp precision exceeds PostgreSQL microseconds.');
  const zone=match[4]??(type==='timestamptz'?'Z':'');
  const seconds=zone?new Date(match[1]+'T'+match[2]+(zone.length===3?zone+':00':zone)).toISOString().slice(0,19):match[1]+'T'+match[2];
  return seconds+'.'+fraction.slice(0,6)+(type==='timestamptz'?'Z':'');
}
function normalize(value,type){
  if(value===undefined||value===null)return null;
  if(['date','timestamp','timestamptz'].includes(type))return normalizeTemporal(value,type);
  if(type==='numeric'){
    const string=String(value);if(!/^-?\d+(?:\.\d+)?$/.test(string))fail('Unsupported decimal representation.');
    return string.replace(/\.0+$/,'').replace(/(\.\d*?)0+$/,'$1').replace(/^(-?)0+(?=\d)/,'$1').replace(/^-0$/,'0');
  }
  if(type==='int8')return String(value);
  return stable(value);
}
export function tableFingerprint(rows,columns,metadata){
  const types=new Map(metadata.map(column=>[column.name,column.type]));
  const normalized=rows.map(row=>Object.fromEntries([...columns].sort().map(column=>[column,normalize(row[column],types.get(column))]))).map(json).sort();
  return {count:rows.length,sha256:sha('['+normalized.join(',')+']'),columns:[...columns].sort()};
}
function privateDirectory(input,create=false){
  const ignore=readFileSync(path.join(root,'../.gitignore'),'utf8');if(!ignore.includes('/backend-microservices/migration-evidence/*'))fail('Migration evidence must be ignored by Git.');
  if(!existsSync(evidenceRoot))mkdirSync(evidenceRoot,{recursive:true,mode:0o700});
  const directory=path.resolve(input??path.join(evidenceRoot,new Date().toISOString().replaceAll(':','-')));
  const base=realpathSync(evidenceRoot);const relative=path.relative(base,directory);
  if(!relative||relative.startsWith('..')||path.isAbsolute(relative))fail('Evidence directory must be inside backend-microservices/migration-evidence.');
  if(create)mkdirSync(directory,{recursive:true,mode:0o700});
  const resolved=realpathSync(directory);if(!resolved.startsWith(base+path.sep))fail('Evidence directory resolves outside its root.');return resolved;
}
function save(directory,name,value){writeFileSync(path.join(directory,name),JSON.stringify(value,null,2)+'\n',{mode:0o600});}
function loadBackup(directory){
  directory=privateDirectory(directory);const manifest=JSON.parse(readFileSync(path.join(directory,'backup.json'),'utf8'));
  if(manifest.formatVersion!==1||manifest.sources.length!==14)fail('Expected a verified14-database backup manifest.');
  const seen=new Set();
  for(const item of manifest.sources){
    if(seen.has(item.id)||!ownership.sources[item.id]||item.file!==item.id+'.dump')fail('Unexpected backup entry.');seen.add(item.id);
    const dump=readFileSync(path.join(directory,item.file));if(dump.length!==item.bytes||sha(dump)!==item.sha256||dump.subarray(0,5).toString()!=='PGDMP')fail('Backup checksum failed for '+item.id);
    const toc=docker(['exec','-i',sourceContainer(item.id),'pg_restore','--list'],dump,'Validate backup '+item.id);
    if(sha(toc)!==item.tocSha256)fail('Backup catalog changed for '+item.id);
  }
  return {directory,manifest};
}
function targetPool(domain){
  const config=ownership.domains[domain];const env=parse(readFileSync(path.join(root,'.env')));
  return new Pool({...databaseOptions(domain,env),max:2,connectionTimeoutMillis:10000,query_timeout:90000,options:'-c timezone=UTC'});
}
export async function targetMetadata(client,schema='public'){return (await client.query(metadataSql(schema))).rows[0].coalesce;}
export async function targetRows(client,table,metadata,schema='public'){return (await client.query('SELECT '+rowsExpression(table,metadata,schema)+' AS items')).rows[0].items;}
function payloadColumns(rows){return [...new Set(rows.flatMap(row=>Object.keys(row)))].sort();}
export async function insertDataset(client,table,rows,metadata,schema='public'){
  if(!rows.length)return;
  const columns=payloadColumns(rows);const allowed=new Set(metadata.map(column=>column.name));
  for(const column of columns)if(!allowed.has(column))fail(`Target ${table} is missing preserved column ${column}.`);
  for(let start=0;start<rows.length;start+=250){const sql=`INSERT INTO ${q(schema)}.${q(table)} (${columns.map(q).join(',')}) SELECT ${columns.map(q).join(',')} FROM jsonb_populate_recordset(NULL::${q(schema)}.${q(table)},$1::jsonb)`;
    await client.query(sql,[JSON.stringify(rows.slice(start,start+250))]);}
}
export async function fingerprints(client,dataset,meta,schema='public'){const result={};
  for(const [table,rows] of Object.entries(dataset)){
    if(!meta[table])fail('Missing target table '+table);
    const columns=rows.length?payloadColumns(rows):meta[table].map(column=>column.name);
    const expected=tableFingerprint(rows,columns,meta[table]);const actual=tableFingerprint(await targetRows(client,table,meta[table],schema),columns,meta[table]);
    if(expected.count!==actual.count||expected.sha256!==actual.sha256)fail('Conservation check failed for '+table);
    result[table]=actual;
  }
  return result;
}
function assertPending(snapshot){const blocked=Object.entries(snapshot).flatMap(([source,value])=>value.pending.filter(item=>!item.transformable).map(item=>({source,...item})));
  if(blocked.length)fail('Pending old work must drain first: '+blocked.map(item=>`${item.source}.${item.table}=${item.count}`).join(', '));
  transformSources(snapshot);
}
function summary(datasets){return Object.fromEntries(Object.entries(datasets).map(([domain,tables])=>[domain,Object.fromEntries(Object.entries(tables).map(([table,rows])=>[table,rows.length]))]));}
async function plan(){
  const snapshot=readSources();let datasets;let transformError;try{datasets=transformSources(snapshot);}catch(error){transformError=error instanceof MigrationError?error.message:'Transformation blocked.';}
  const targets={};
  for(const [domain,config] of Object.entries(ownership.domains)){
    const pool=targetPool(domain);try{const meta=await targetMetadata(pool);const counts={};for(const table of Object.keys(meta))counts[table]=Number((await pool.query(`SELECT count(*)::int AS count FROM public.${q(table)}`)).rows[0].count);targets[domain]={database:config.database,tables:counts};}catch{targets[domain]={database:config.database,unavailable:true};}finally{await pool.end();}
  }
  print({mode:'plan',readOnly:true,businessTables:35,targetApplicationTables:43,runningWriters:runningWriters(),
    sources:Object.fromEntries(Object.entries(snapshot).map(([id,data])=>[id,{ownedTables:Object.fromEntries(Object.entries(data.tables).map(([table,rows])=>[table,rows.length])),pending:data.pending}])),
    targets,expected:datasets?summary(datasets):undefined,transformError});
}
async function backup(){
  assertStopped();const snapshot=readSources();const directory=privateDirectory(undefined,true);const sources=[];
  for(const [id,config] of Object.entries(ownership.sources)){
    const before=databaseFingerprint(id);
    const dump=docker(['exec',sourceContainer(id),'pg_dump','-U','homie','-d',config.database,'-Fc','--no-owner','--no-acl'],undefined,'Backup '+id);
    if(dump.subarray(0,5).toString()!=='PGDMP')fail('Invalid custom archive '+id);
    const toc=docker(['exec','-i',sourceContainer(id),'pg_restore','--list'],dump,'Validate backup '+id);
    const after=databaseFingerprint(id);if(json(before)!==json(after))fail('Source changed during backup: '+id);
    const file=id+'.dump';writeFileSync(path.join(directory,file),dump,{mode:0o600});
    sources.push({id,database:config.database,file,bytes:dump.length,sha256:sha(dump),tocSha256:sha(toc),fingerprints:before});
    print({backup:id,verified:true,bytes:dump.length});
  }
  assertStopped();const after=readSources();if(sourceHash(snapshot)!==sourceHash(after))fail('Source changed across backup snapshots.');
  const manifest={formatVersion:1,createdAt:new Date().toISOString(),sourceHash:sourceHash(snapshot),sources};save(directory,'backup.json',manifest);
  print({mode:'backup',verified:true,databaseCount:sources.length,directory});
}
function schemas(domain){return readdirSync(path.join(root,'apps',ownership.domains[domain].app,'database')).filter(name=>/^\d.*\.sql$/.test(name)).sort().map(name=>readFileSync(path.join(root,'apps',ownership.domains[domain].app,'database',name),'utf8'));}
async function apply(backupDirectory,resumeDirectory){
  assertStopped();const {directory,manifest}=loadBackup(backupDirectory);const snapshot=readSources();assertPending(snapshot);
  if(sourceHash(snapshot)!==manifest.sourceHash)fail('Source changed since backup; take a fresh backup.');
  for(const item of manifest.sources)if(json(databaseFingerprint(item.id))!==json(item.fingerprints))fail('Source database changed since backup: '+item.id);
  const datasets=transformSources(snapshot);const runDirectory=resumeDirectory?privateDirectory(resumeDirectory):privateDirectory(undefined,true);
  let journal=resumeDirectory?JSON.parse(readFileSync(path.join(runDirectory,'apply.json'),'utf8')):{formatVersion:1,createdAt:new Date().toISOString(),backupDirectory:directory,sourceHash:manifest.sourceHash,targets:{},status:'preparing'};
  if(journal.backupDirectory!==directory||journal.sourceHash!==manifest.sourceHash)fail('Resume evidence does not match backup.');
  save(runDirectory,'apply.json',journal);
  const opened=[];
  try{
    for(const [domain,config] of Object.entries(ownership.domains)){
      const pool=targetPool(domain);const client=await pool.connect();const state={domain,pool,client,committed:false};opened.push(state);
      const database=(await client.query('SELECT current_database() AS name')).rows[0].name;if(database!==config.database)fail('Unexpected target database.');
      await client.query('BEGIN');await client.query("SET LOCAL lock_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='10min'");
      await client.query('SELECT pg_advisory_xact_lock(553590,1)');
      let meta=await targetMetadata(client);const existingTables=Object.keys(meta);const expectedTables=[...config.tables.map(table=>table.name),...config.technicalTables].sort();
      if(existingTables.length&&json(existingTables.sort())!==json(expectedTables))fail('Unexpected target schema in '+domain);
      let occupied=false;for(const table of existingTables)if(Number((await client.query(`SELECT count(*)::int AS count FROM public.${q(table)}`)).rows[0].count)>0)occupied=true;
      if(occupied){
        if(!resumeDirectory||!journal.targets[domain]?.expected)fail('Target must initially be empty: '+domain);
        const actual=await fingerprints(client,datasets[domain],meta);if(json(actual)!==json(journal.targets[domain].expected))fail('Resume target was changed: '+domain);
        for(const table of config.technicalTables)if(!(table in datasets[domain])&&Number((await client.query(`SELECT count(*)::int AS count FROM public.${q(table)}`)).rows[0].count)!==0)fail('Target technical work exists; cannot resume: '+domain);
        await client.query('ROLLBACK');state.committed=true;journal.targets[domain].status='committed';save(runDirectory,'apply.json',journal);continue;
      }
      if(!existingTables.length)for(const sql of schemas(domain))await client.query(sql);
      meta=await targetMetadata(client);
      if(json(Object.keys(meta).sort())!==json(expectedTables))fail('Unexpected created schema in '+domain);
      for(const [table,rows] of Object.entries(datasets[domain]))await insertDataset(client,table,rows,meta[table]);
      const expected=await fingerprints(client,datasets[domain],meta);
      journal.targets[domain]={database:config.database,status:'prepared',expected};save(runDirectory,'apply.json',journal);
    }
    assertStopped();if(sourceHash(readSources())!==manifest.sourceHash)fail('Source changed before target commit.');
    journal.status='committing';save(runDirectory,'apply.json',journal);
    for(const state of opened)if(!state.committed){
      journal.targets[state.domain].status='commit-requested';save(runDirectory,'apply.json',journal);
      await state.client.query('COMMIT');state.committed=true;journal.targets[state.domain].status='committed';save(runDirectory,'apply.json',journal);
    }
    journal.status='complete';journal.completedAt=new Date().toISOString();save(runDirectory,'apply.json',journal);
    print({mode:'apply',passed:true,businessTables:35,applicationTables:43,targets:summary(datasets),directory:runDirectory});
  }catch(error){
    journal.status='incomplete';journal.failedAt=new Date().toISOString();save(runDirectory,'apply.json',journal);
    print({mode:'apply',passed:false,directory:runDirectory,resumeRequired:true,committed:Object.entries(journal.targets).filter(([,value])=>value.status==='committed').map(([domain])=>domain)});
    throw error;
  }finally{for(const state of opened){if(!state.committed)await state.client.query('ROLLBACK').catch(()=>{});state.client.release();await state.pool.end();}}
}
async function verify(){
  const snapshot=readSources();const datasets=transformSources(snapshot);const verified={};
  for(const [domain,config] of Object.entries(ownership.domains)){const pool=targetPool(domain);try{
    const meta=await targetMetadata(pool);verified[domain]={database:config.database,tables:await fingerprints(pool,datasets[domain],meta)};
  }finally{await pool.end();}}
  print({mode:'verify',passed:true,businessTables:35,targets:verified});
}
export async function main(args=process.argv.slice(2)){
  assertOwnership();const modes=args.filter(arg=>['--plan','--backup','--apply','--verify'].includes(arg));if(modes.length>1)fail('Choose one migration operation.');
  const arg=name=>{const index=args.indexOf(name);return index<0?undefined:args[index+1];};
  const mode=modes[0]??'--plan';if(mode==='--plan')return plan();if(mode==='--backup')return backup();if(mode==='--verify')return verify();
  const backupDirectory=arg('--backup-dir');if(!backupDirectory)fail('--apply requires --backup-dir with verified backups.');return apply(backupDirectory,arg('--resume-dir'));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){main().catch(error=>{
  print({passed:false,error:error instanceof MigrationError?error.message:'Migration stopped without exposing private row data.',code:typeof error.code==='string'?error.code:undefined});process.exitCode=1;
});}
