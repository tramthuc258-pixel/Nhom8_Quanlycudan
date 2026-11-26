import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {parse} from 'dotenv';
import pg from 'pg';
import {domains,databaseOptions} from './database-config.mjs';
const env={...parse(await readFile(new URL('../.env',import.meta.url),'utf8')),...process.env};
let checks=0;
const check=(condition,label)=>{assert.ok(condition,label);checks++;};
async function denied(options,label){
 const client=new pg.Client({...options,connectionTimeoutMillis:3000});let code;
 try{await client.connect();}catch(error){code=error.code;}finally{await client.end().catch(()=>{});}
 check(['28P01','42501','28000'].includes(code),label);
}
try{
 const passwords=domains.map(domain=>databaseOptions(domain,env).password);
 check(new Set(passwords).size===domains.length,'Database owners need different credentials.');
 check(passwords.every(password=>password!==env.POSTGRES_PASSWORD),'Service credentials must differ from the administrator.');
 for(const domain of domains){
  const options=databaseOptions(domain,env),client=new pg.Client(options);
  try{
   await client.connect();const row=(await client.query('SELECT current_user AS name,rolsuper,rolcreaterole,rolcreatedb,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
   check(row.name===options.user&&!row.rolsuper&&!row.rolcreaterole&&!row.rolcreatedb&&!row.rolbypassrls,domain+': expected ordinary owner role');
  }finally{await client.end();}
  for(const other of domains.filter(value=>value!==domain)){
   await denied({...options,database:'homie_core_'+other},domain+': cannot connect to another owner database');
   await denied({...options,user:'homie_'+other,database:'homie_core_'+other},domain+': cannot reuse its credential as another owner');
  }
 }
 const ids=execFileSync('docker',['ps','-q','--filter','label=com.docker.compose.project=homie-compact'],{encoding:'utf8',windowsHide:true}).trim().split(/\s+/).filter(Boolean);
 check(ids.length===7,'Expected the current 7-container stack.');
 const containers=JSON.parse(execFileSync('docker',['inspect',...ids],{encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024}));
 for(const container of containers){
  const app=container.Config.Labels['com.docker.compose.service'];if(app==='postgres')continue;
  const variables=Object.fromEntries(container.Config.Env.map(item=>{const split=item.indexOf('=');return [item.slice(0,split),item.slice(split+1)];}));
  check(!Object.hasOwn(variables,'POSTGRES_PASSWORD')&&!Object.hasOwn(variables,'POSTGRES_USER')&&!domains.some(domain=>Object.hasOwn(variables,domain.toUpperCase()+'_DB_PASSWORD')),app+': no administrator or other owner password environment');
  const urls=Object.keys(variables).filter(name=>name==='DATABASE_URL'||name.endsWith('_DATABASE_URL'));
  if(app==='api-gateway')check(urls.length===0,'Gateway has no database credentials');
  else{
   const domain=app.replace('-service','');
   check(urls.length===2&&urls.every(name=>{const url=new URL(variables[name]);return url.username==='homie_'+domain&&url.pathname==='/homie_core_'+domain;}),app+': only its owner database URL');
  }
  for(const [secret,owner]of [['SMTP_PASSWORD','auth-service'],['VNPAY_HASH_SECRET','billing-service'],['SUPABASE_SECRET_KEY','communication-service'],['SUPABASE_SERVICE_ROLE_KEY','communication-service'],['FIREBASE_PRIVATE_KEY','communication-service']])if(app!==owner)check(!Object.hasOwn(variables,secret),app+': unrelated provider secret absent');
 }
 const result={passed:true,checks,owners:5,containers:7,differentCredentials:true,crossDatabaseAccessDenied:true,noAdminPasswordInApplications:true};
 await mkdir(new URL('../migration-evidence/',import.meta.url),{recursive:true});await writeFile(new URL('../migration-evidence/db-isolation.json',import.meta.url),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}catch(error){console.error(JSON.stringify({passed:false,checks,error:error instanceof assert.AssertionError?error.message:'Database isolation check failed; inspect private configuration without logging credentials.'}));process.exitCode=1;}
