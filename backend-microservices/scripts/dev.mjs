import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {parse} from 'dotenv';
import {databaseOptions} from './database-config.mjs';
const apps=['api-gateway','auth-service','residence-service','operations-service','billing-service','communication-service'];
const app=process.argv[2];if(!apps.includes(app))throw new Error('Specify an application from apps/.');
const env={...parse(readFileSync('.env')),...process.env,APP_NAME:app};
const domain=app.replace('-service','');
for(const name of ['auth','residence','operations','billing','communication']){
 const options=databaseOptions(name,env);
 const url=new URL('postgresql://'+options.host+':'+options.port+'/'+options.database);url.username=options.user;url.password=options.password;
 env[name.toUpperCase()+'_DATABASE_URL']??=url.toString();
}
if(domain!=='api-gateway')env.DATABASE_URL=env[domain.toUpperCase()+'_DATABASE_URL'];
const child=spawn(process.execPath,['node_modules/tsx/dist/cli.mjs','watch','apps/'+app+'/src/main.ts'],{stdio:'inherit',env});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
child.on('exit',code=>process.exit(code??1));
