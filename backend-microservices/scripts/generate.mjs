import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
for(const app of ['residence-service','operations-service','billing-service']) {
  const config=`apps/${app}/prisma.config.ts`;
  if(!existsSync(config))throw new Error(`Missing ${config}`);
  const child=spawnSync(process.execPath,['node_modules/prisma/build/index.js','generate','--config',config],{stdio:'inherit'});
  if(child.status!==0)process.exit(child.status??1);
}
