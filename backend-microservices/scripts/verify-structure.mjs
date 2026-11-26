import assert from 'node:assert/strict';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {resolve,relative,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const root=fileURLToPath(new URL('../',import.meta.url));
const expected=['api-gateway','auth-service','billing-service','communication-service','operations-service','residence-service'];
const fromRoot=path=>resolve(root,path);
const readJson=path=>JSON.parse(readFileSync(fromRoot(path),'utf8'));
const within=(base,file)=>{const path=relative(base,file);return path!==''&&path!=='..'&&!path.startsWith('..'+sep)&&!isAbsolute(path);};
const key=file=>process.platform==='win32'?resolve(file).toLowerCase():resolve(file);
function walk(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  if(['node_modules','generated','dist','test','tests'].includes(entry.name))return [];
  const file=resolve(dir,entry.name);return entry.isDirectory()?walk(file):[file];
});}
function application(file){return within(fromRoot('apps'),file)?relative(fromRoot('apps'),file).split(sep)[0]:undefined;}
const apps=readdirSync(fromRoot('apps'),{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort();
assert.deepEqual(apps,expected,'Expected exactly 5 business services and 1 Gateway.');
const nest=readJson('nest-cli.json');
assert.deepEqual(Object.keys(nest.projects).sort(),expected,'Nest projects differ from apps/.');
for(const app of apps){
  assert.equal(nest.projects[app].root,'apps/'+app);
  for(const file of ['src/main.ts','src/app.module.ts','tsconfig.app.json'])assert.ok(existsSync(fromRoot(`apps/${app}/${file}`)),`Missing ${app}/${file}`);
}
const config=ts.readConfigFile(fromRoot('tsconfig.build.json'),ts.sys.readFile);
assert.ok(!config.error,'Cannot read TypeScript configuration.');
const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,root);
assert.equal(parsed.errors.length,0,'Invalid TypeScript configuration.');
const files=[...apps.flatMap(app=>walk(fromRoot('apps/'+app+'/src'))),...walk(fromRoot('libs'))].filter(file=>file.endsWith('.ts')&&!/\.(spec|test)\.ts$/.test(file));
const runtimeKeys=new Set(files.map(key));
const graph=new Map();let importCount=0;
for(const file of files){
  const text=readFileSync(file,'utf8'),owner=application(file);
  assert.ok(!/INTEGRATION_SERVICE_URL|LEGACY_API_URL|INTEGRATION_DATABASE_URL|projection[-_]state|references?\.refresh\(/.test(text),'Old runtime dependency: '+relative(root,file));
  const source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);const imports=[];
  function scan(node){
    if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier))imports.push(node.moduleSpecifier.text);
    if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||(ts.isIdentifier(node.expression)&&node.expression.text==='require'))&&node.arguments[0]&&ts.isStringLiteral(node.arguments[0]))imports.push(node.arguments[0].text);
    ts.forEachChild(node,scan);
  }
  scan(source);const dependencies=[];
  for(const name of imports){
    if(!name.startsWith('.'))continue;
    const target=ts.resolveModuleName(name,file,parsed.options,ts.sys).resolvedModule?.resolvedFileName;
    assert.ok(target,`Unresolved import ${name} in ${relative(root,file)}`);importCount++;
    const targetOwner=application(target);
    assert.ok(!targetOwner||targetOwner===owner,'Cross-app/shared-to-app import: '+relative(root,file));
    assert.ok(targetOwner||within(fromRoot('libs'),target),'Runtime imports archived or external project source: '+relative(root,file));
    dependencies.push(key(target));
  }
  graph.set(key(file),dependencies);
}
const reachable=new Set();
function mark(file){if(reachable.has(file))return;reachable.add(file);for(const dependency of graph.get(file)??[])mark(dependency);}
for(const app of apps)mark(key(fromRoot('apps/'+app+'/src/main.ts')));
const orphaned=files.filter(file=>!reachable.has(key(file))).map(file=>relative(root,file));
assert.deepEqual(orphaned,[],'Runtime source is unreachable from every application entry point.');
for(const file of files.filter(file=>within(fromRoot('libs/contracts'),file))){
  const source=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
  for(const node of source.statements)assert.ok(ts.isInterfaceDeclaration(node)||ts.isTypeAliasDeclaration(node)||ts.isImportDeclaration(node)&&node.importClause?.isTypeOnly||ts.isExportDeclaration(node)&&node.isTypeOnly,'Contracts must contain types, not shared business implementations: '+relative(root,file));
}
const design=readJson('database/ownership.json');
const expectedBusiness={auth:6,residence:10,operations:10,billing:4,communication:5};
let tableCount=0;
for(const [domain,count]of Object.entries(expectedBusiness)){
  const owner=design.domains[domain];assert.equal(owner.tables.length,count);
  const directory=fromRoot(`apps/${domain}-service/database`);
  const sql=readdirSync(directory).filter(name=>/^\d.*\.sql$/.test(name)).sort().map(name=>readFileSync(resolve(directory,name),'utf8')).join('\n');
  const tables=[...sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?(\w+)"?\s*\(/gi)].map(match=>match[1]);
  assert.deepEqual(tables.sort(),[...owner.tables.map(table=>table.name),...owner.technicalTables].sort(),domain+': unexpected or missing table');tableCount+=tables.length;
  const schema=fromRoot(`apps/${domain}-service/prisma/schema.prisma`);
  if(existsSync(schema)){
    const models=[...readFileSync(schema,'utf8').matchAll(/model\s+\w+\s*\{([\s\S]*?)^\}/gm)];
    assert.deepEqual(models.map(model=>/@@map\("(\w+)"\)/.exec(model[1])?.[1]).sort(),owner.tables.map(table=>table.name).sort(),domain+': Prisma models differ from owned business tables');
  }
}
assert.equal(tableCount,43,'Expected 35 business and 8 technical tables.');
const composeText=readFileSync(fromRoot('docker-compose.yml'),'utf8');
assert.ok(!/env_file\s*:\s*\.?\/?\.env\b/.test(composeText),'Applications must not inherit the complete administrator environment.');
assert.ok(!/postgresql:\/\/homie_\w+:\$\{POSTGRES_PASSWORD/.test(composeText),'Database owners must use their own credentials.');
const compose=composeText.split(/^services:\s*$/m)[1]?.split(/^volumes:\s*$/m)[0];
assert.ok(compose,'Missing Compose services.');
assert.deepEqual([...compose.matchAll(/^  ([a-z-]+):\s*$/gm)].map(match=>match[1]).sort(),[...expected,'postgres'].sort(),'Compose services differ from application entries.');
for(const command of Object.values(readJson('package.json').scripts))for(const match of command.matchAll(/\bnode\s+(?:--\S+\s+)*((?:scripts|apps|test)\/[^\s]+\.mjs)\b/g))assert.ok(existsSync(fromRoot(match[1])),'Missing npm script target: '+match[1]);
let workspace;
if(process.argv.includes('--workspace')){
  const project=resolve(root,'..');
  const projectFile=name=>resolve(project,name);
  for(const file of ['lib/main.dart','lib/app.dart','lib/dependencies.dart','pubspec.yaml','pubspec.lock','analysis_options.yaml','README.md','.vscode/launch.json','.env.test.example']){
    const target=file==='.env.test.example'?fromRoot(file):projectFile(file);
    assert.ok(existsSync(target),'Missing workspace configuration: '+file);
  }
  function collect(directory){return readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    const file=resolve(directory,entry.name);return entry.isDirectory()?collect(file):[file];
  });}
  const dartFiles=collect(projectFile('lib')).filter(file=>file.endsWith('.dart'));
  const dartTests=collect(projectFile('test')).filter(file=>file.endsWith('.dart'));
  const dartGraph=new Map();
  for(const file of [...dartFiles,...dartTests]){
    const imports=[];
    for(const match of readFileSync(file,'utf8').matchAll(/(?:import|export|part)\s+['"]([^'"]+)['"]/g)){
      const name=match[1];
      if(name.startsWith('dart:')||name.startsWith('package:')&&!name.startsWith('package:homie/'))continue;
      const target=name.startsWith('package:homie/')?projectFile('lib/'+name.slice(14)):resolve(file,'..',name);
      assert.ok(existsSync(target),'Missing Dart import '+name+' in '+relative(project,file));
      assert.ok(within(projectFile('lib'),target)||within(projectFile('test'),target),'Dart imports outside active source: '+relative(project,file));
      if(within(projectFile('lib'),file))assert.ok(within(projectFile('lib'),target),'Production Dart imports tests: '+relative(project,file));
      imports.push(key(target));
    }
    dartGraph.set(key(file),imports);
  }
  const seen=new Set();
  function markDart(file){if(seen.has(file))return;seen.add(file);for(const target of dartGraph.get(file)??[])markDart(target);}
  markDart(key(projectFile('lib/main.dart')));
  assert.deepEqual(dartFiles.filter(file=>!seen.has(key(file))).map(file=>relative(project,file)),[],'Dart source is unreachable from lib/main.dart.');
  const sourceText=dartFiles.map(file=>readFileSync(file,'utf8')).join('\n');
  const assets=collect(projectFile('assets'));
  for(const file of assets)assert.ok(sourceText.includes(relative(project,file).split(sep).join('/')),'Unused asset: '+relative(project,file));
  for(const match of sourceText.matchAll(/['"](assets\/[^'"$\s]+\.(?:png|jpe?g|webp|svg))['"]/g))assert.ok(existsSync(projectFile(match[1])),'Missing asset: '+match[1]);
  const misplacedTests=apps.flatMap(app=>collect(fromRoot('apps/'+app+'/src'))).filter(file=>/\.(spec|test)\.(ts|mjs)$/.test(file));
  assert.deepEqual(misplacedTests,[],'Put service tests in apps/<service>/test/.');
  assert.ok(!readdirSync(fromRoot('scripts')).some(file=>/^test-|^system-feature-flows/.test(file)),'Test runners belong in test/, not scripts/.');
  for(const file of collect(fromRoot('test')).filter(file=>file.endsWith('.mjs'))){
    for(const match of readFileSync(file,'utf8').matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g))assert.ok(existsSync(resolve(file,'..',match[1])),'Missing test helper import in '+relative(root,file));
  }
  const launch=JSON.parse(readFileSync(projectFile('.vscode/launch.json'),'utf8'));
  for(const configuration of launch.configurations??[]){
    if(configuration.program?.startsWith('${workspaceFolder}/'))assert.ok(existsSync(projectFile(configuration.program.slice('${workspaceFolder}/'.length))),'Missing VS Code entry point.');
  }
  workspace={dartSourceFiles:dartFiles.length,dartTestFiles:dartTests.length,referencedAssets:assets.length,misplacedTests:0};
}
let compiled=0;
if(process.argv.includes('--compiled')){
  assert.ok(existsSync(fromRoot('dist')),'Run build before compiled verification.');
  for(const file of walk(fromRoot('dist')).filter(file=>file.endsWith('.js'))){
    const source=fromRoot(relative(fromRoot('dist'),file).replace(/\.js$/,'.ts'));
    assert.ok(runtimeKeys.has(key(source)),'Stale/unexpected compiled file: '+relative(root,file));compiled++;
  }
  for(const file of files)assert.ok(existsSync(resolve(fromRoot('dist'),relative(root,file).replace(/\.ts$/,'.js'))),'Missing compiled source: '+relative(root,file));
}
console.log(JSON.stringify({applications:apps.length,businessServices:5,runtimeFiles:files.length,relativeImports:importCount,ownedTables:tableCount,orphanedFiles:0,...(compiled?{compiledFiles:compiled}:{}),...(workspace?{workspace}:{})}));
