import {existsSync,lstatSync,readdirSync,rmSync,realpathSync} from 'node:fs';
import {resolve,relative,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
function remove(file,recursive=false){
  if(!existsSync(file))return;
  const path=relative(root,resolve(file));
  if(!path||path==='..'||path.startsWith('..'+sep)||isAbsolute(path)||lstatSync(file).isSymbolicLink())throw new Error('Refusing to clean outside the backend build output.');
  rmSync(file,{recursive,force:true});
}
remove(resolve(root,'dist'),true);
function cleanInfo(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){
  if(['node_modules','generated','migration-evidence','secrets'].includes(entry.name))continue;
  const file=resolve(dir,entry.name);
  if(entry.isDirectory())cleanInfo(file);else if(entry.name.endsWith('.tsbuildinfo'))remove(file);
}}
cleanInfo(root);
console.log('Cleaned dist and incremental build metadata; source and database evidence retained.');
