/** Design Studio release adapter for the established native v9 switch/rollback procedure.
 * Run only in the interactive Windows operator context after validation and migration.
 * The native RPC helper and switchBuild state machine are imported unchanged.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import {execFileSync} from 'node:child_process';
import {runExistingDaemon} from '../body-studio/pm2-existing-daemon-29-v9-20261129.mjs';
import {treeManifest,compareTrees,compareDeployedTree,switchBuild,isQuiescent} from '../body-studio/release-safety-20261129.mjs';
import {hashFile,stageHashFiles,verifySourceManifest,assertValidationReceipt,assertMigrationReceipt} from './release-prerequisites.mjs';

const repo='C:/Users/bryan/aibry/projects/midnight-ink';
const evidence=path.join(repo,'output/design-studio-20261205'),stage=path.join(evidence,'stage'),root=path.join(evidence,'release');
const live=path.join(repo,'.next'),candidate=path.join(root,'candidate-next'),rollback=path.join(root,'rollback-next'),failed=path.join(root,'failed-next');
const manifestFile=path.join(root,'manifest.json'),receiptFile=path.join(root,'deployment.json');
const validationFile=path.join(evidence,'operator-validation.json'),migrationFile=path.join(evidence,'migration-006.json');
const sourceFile=path.join(evidence,'source-manifest.json'),sqlFile=path.join(repo,'docs/design-studio/migrations/006_design_studio.sql');
const previous=path.join(repo,'output/body-studio-capabilities-fix-20261130');
const toolFiles=['scripts/design-studio/operator-release.mjs','scripts/design-studio/release-prerequisites.mjs','scripts/body-studio/pm2-existing-daemon-29-v9-20261129.mjs','scripts/body-studio/pm2-rpc-owner-only-v9-20261129.ps1','scripts/body-studio/release-safety-20261129.mjs'];
const originalServer=path.join(root,'original-server.mjs'),originalHelper=path.join(root,'original-runtime-image-environment.mjs');
const candidateServer=path.join(root,'candidate-server.mjs'),candidateHelper=path.join(root,'candidate-runtime-image-environment.mjs');
const runtimeServer=path.join(repo,'scripts/server.mjs'),runtimeHelper=path.join(repo,'scripts/runtime-image-environment.mjs');
const mode=process.argv[2];
const result={mode,status:'NOT_STARTED',productionModified:false,pm2Modified:false,databaseModified:false,checks:{},rollbackStatus:'NOT_REQUIRED'};
const fail=code=>{throw Error(code);};
const build=dir=>fs.readFileSync(path.join(dir,'BUILD_ID'),'utf8').trim();
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const manifest=()=>read(manifestFile);
const equal=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function ps(command){return execFileSync('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:25000,stdio:['ignore','pipe','pipe']}).trim();}
function app(){
  const value=runExistingDaemon('read',false)[0];
  if(value.pm_id!==29||value.name!=='midnight-ink'||!value.rpcConnectionOwnerVerified||!Number.isInteger(value.pipeServerPid)||
    !equal(value.pm2_env.pm_cwd,repo)||!equal(value.pm2_env.pm_exec_path,runtimeServer)||value.pm2_env.watch!==false||value.pm2_env.exec_mode!=='fork_mode')fail('APP_IDENTITY_DRIFT');
  return value;
}
function owner(){const value=ps("(Get-NetTCPConnection -State Listen -LocalAddress 192.168.1.82 -LocalPort 3031 -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess) -join ','");if(!/^\d+$/.test(value))fail('LISTENER_OWNER_UNPROVEN');return Number(value);}
function alive(pid){if(!Number.isInteger(pid)||pid<=0)return false;const value=ps('$ErrorActionPreference="Stop";$p=@(Get-Process | Where-Object Id -eq '+pid+');if($p.Count -eq 0){"absent"}else{"present"}');if(!['absent','present'].includes(value))fail('PROCESS_LIVENESS_UNKNOWN');return value==='present';}
function empty(){const value=ps('$ErrorActionPreference="Stop";$p=@(Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq 3031);if($p.Count -eq 0){"empty"}else{"occupied"}');if(!['empty','occupied'].includes(value))fail('LISTENER_STATE_UNKNOWN');return value==='empty';}
async function closed(){return new Promise((resolve,reject)=>{const socket=net.connect({host:'192.168.1.82',port:3031});socket.setTimeout(3000);socket.once('connect',()=>{socket.destroy();resolve(false);});socket.once('error',error=>error.code==='ECONNREFUSED'?resolve(true):reject(Error('PORT_STATE_UNKNOWN')));socket.once('timeout',()=>{socket.destroy();reject(Error('PORT_STATE_UNKNOWN'));});});}
async function probe(expected){return new Promise(resolve=>{const request=http.get({host:'192.168.1.82',port:3031,path:'/login',headers:{Host:'midnight-ink.aibrylabs.com'},timeout:9000},response=>{let text='';response.setEncoding('utf8');response.on('data',chunk=>{text+=chunk;if(text.length>2_000_000){response.destroy();resolve(false);}});response.on('end',()=>resolve(response.statusCode===200&&text.includes(expected)));response.on('error',()=>resolve(false));});request.on('error',()=>resolve(false));request.on('timeout',()=>request.destroy());});}

function prerequisites(){
  const source=verifySourceManifest(repo,stage,sourceFile),newBuild=build(path.join(stage,'.next'));
  if(!/^[a-zA-Z0-9_-]{1,200}$/.test(newBuild))fail('CANDIDATE_BUILD_ID_REJECTED');
  const stageHashes=Object.fromEntries(stageHashFiles.map(file=>[file,hashFile(path.join(stage,file))]));
  assertValidationReceipt(read(validationFile),source.sha256,newBuild,stageHashes);
  assertMigrationReceipt(read(migrationFile),hashFile(sqlFile));
  for(const file of stageHashFiles.filter(file=>file!=='next.config.ts'))if(hashFile(path.join(repo,file))!==stageHashes[file])fail('RUNTIME_DEPENDENCY_DRIFT');
  return {newBuild,source,stageHashes,validationSha:hashFile(validationFile),migrationSha:hashFile(migrationFile),sqlSha:hashFile(sqlFile)};
}
async function databaseReady(){
  const {loadRuntimeEnvironment}=await import('../runtime-image-environment.mjs');
  loadRuntimeEnvironment(repo,false);
  const {getDatabase,closeDatabase}=await import('../../src/lib/database.ts');
  try{
    const metadata=await getDatabase().transaction(async tx=>{
      await tx.query('SET TRANSACTION READ ONLY');
      const identity=(await tx.query("SELECT current_database() AS db,current_schema() AS schema,current_user AS role,has_schema_privilege(current_user,'public','CREATE') AS can_create,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS ssl")).rows[0];
      const names=['DesignArtwork','DesignArtworkRevision','DesignFlashSheet','DesignBodyLink','DesignAiRequest'];
      const tables=(await tx.query("SELECT tablename,tableowner,(has_table_privilege(current_user,quote_ident(schemaname)||'.'||quote_ident(tablename),'SELECT') AND has_table_privilege(current_user,quote_ident(schemaname)||'.'||quote_ident(tablename),'INSERT') AND has_table_privilege(current_user,quote_ident(schemaname)||'.'||quote_ident(tablename),'UPDATE') AND has_table_privilege(current_user,quote_ident(schemaname)||'.'||quote_ident(tablename),'DELETE')) AS crud FROM pg_tables WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY tablename",[names])).rows;
      const columns=(await tx.query("SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])",[names])).rows[0].n;
      const constraints=(await tx.query("SELECT COUNT(*)::int AS n FROM pg_constraint t JOIN pg_class c ON c.oid=t.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND t.contype IN ('p','f','u','c')",[names])).rows[0].n;
      const deferred=(await tx.query("SELECT condeferrable AND condeferred AS valid FROM pg_constraint WHERE conrelid='public.\"DesignArtwork\"'::regclass AND conname='DesignArtwork_current_revision'")).rows[0]?.valid;
      if(identity.db!=='midnight_ink'||identity.schema!=='public'||identity.role!=='midnight_ink_app'||identity.can_create!==false||identity.ssl!==true||tables.length!==5||tables.some(t=>t.tableowner!=='midnight_ink_migrator'||t.crud!==true)||columns!==39||constraints!==27||deferred!==true)fail('DATABASE_READY_INVARIANT_FAILED');
      return {database:identity.db,schema:identity.schema,ssl:true,appCanCreate:false,tables:5,columns,constraints,deferredCurrentRevision:true};
    });
    result.checks.database=metadata;
  }finally{await closeDatabase();}
}
function pinned(){
  const actual=prerequisites(),saved=manifest();
  if(JSON.stringify(actual)!==JSON.stringify(saved.prerequisites)||build(live)!==saved.oldBuild||build(candidate)!==saved.newBuild)fail('PINNED_BUILD_OR_EVIDENCE_DRIFT');
  if(treeManifest(live).digest!==saved.original.digest||compareTrees(path.join(stage,'.next'),candidate).sha256!==saved.candidate.sha256)fail('PINNED_TREE_DRIFT');
  for(const file of toolFiles)if(hashFile(path.join(repo,file))!==saved.toolHashes[file])fail('RELEASE_TOOL_DRIFT');
  for(const [file,expected] of [[originalServer,saved.runtime.originalServerSha],[originalHelper,saved.runtime.originalHelperSha],[candidateServer,saved.runtime.candidateServerSha],[candidateHelper,saved.runtime.candidateHelperSha],[runtimeServer,saved.runtime.candidateServerSha],[runtimeHelper,saved.runtime.candidateHelperSha]])if(hashFile(file)!==expected)fail('RUNTIME_HASH_DRIFT');
  if([rollback,failed,receiptFile].some(file=>fs.existsSync(file)))fail('PRIOR_RELEASE_ARTIFACT');
  return saved;
}
function stop(){const value=app();if(value.pm2_env.status==='stopped'&&value.pid===0)return;if(value.pm2_env.status!=='online'||owner()!==value.pid)fail('PRESTOP_OWNER_UNPROVEN');result.pm2Modified=true;runExistingDaemon('stop29',true);}
async function quiet(oldPid){let consecutive=0;const deadline=Date.now()+45000;while(Date.now()<deadline){const value=app();const snapshot={status:value.pm2_env.status,pid:value.pid,oldPidAlive:alive(oldPid),listenersEmpty:empty(),portClosed:await closed()};result.checks.quiet=snapshot;if(isQuiescent(snapshot)){if(++consecutive===2)return;}else consecutive=0;await delay(1000);}fail('NOT_QUIESCENT');}
async function start(){const value=app();if(value.pm2_env.status!=='stopped'||value.pid!==0||!empty()||!await closed())fail('PRESTART_NOT_QUIESCENT');result.pm2Modified=true;runExistingDaemon('restart29',true);}
async function ready(expected,oldPid){const deadline=Date.now()+90000;while(Date.now()<deadline){try{const value=app();if(value.pm2_env.status==='online'&&value.pid>0&&value.pid!==oldPid&&owner()===value.pid&&build(live)===expected&&await probe(expected)){result.checks.live={buildId:expected,pid:value.pid,pm2Id:29,daemonPid:value.pipeServerPid,ownerBound:true};return;}}catch{}await delay(1500);}fail('LIVE_VERIFICATION_FAILED');}
async function preflight(){const saved=pinned();await databaseReady();const value=app();if(value.pm2_env.status!=='online'||value.pid<=0||!alive(value.pid)||owner()!==value.pid||!await probe(saved.oldBuild))fail('CURRENT_OWNER_OR_BUILD_UNPROVEN');result.checks.originalPid=value.pid;result.checks.ownerBound=true;result.checks.original=saved.original;result.checks.candidate=saved.candidate;return value.pid;}
const copyRuntime=original=>{fs.copyFileSync(original?originalServer:candidateServer,runtimeServer);fs.copyFileSync(original?originalHelper:candidateHelper,runtimeHelper);};
function writeResult(file){fs.writeFileSync(file,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});}

try{
  if(process.platform!=='win32'||process.argv.length!==3||!['--prepare','--preflight','--deploy','--rollback-preflight','--rollback'].includes(mode))fail('MODE_REJECTED');
  if(mode==='--prepare'){
    const requirements=prerequisites();await databaseReady();
    if(fs.existsSync(root))fail('RELEASE_DIRECTORY_EXISTS');
    const oldBuild=build(live),prior=read(path.join(previous,'release/manifest.json'));
    if(oldBuild!==prior.newBuild||oldBuild!=='4yr0dkg5XiCNNhEfhtWA0'||oldBuild===requirements.newBuild)fail('OLD_BUILD_DRIFT');
    if(hashFile(path.join(previous,'stage/scripts/server.mjs'))!==prior.runtime.fixedServerSha||hashFile(path.join(previous,'stage/scripts/runtime-image-environment.mjs'))!==prior.runtime.helperSha)fail('ORIGINAL_RUNTIME_PROVENANCE_REJECTED');
    compareDeployedTree(path.join(previous,'stage/.next'),live);
    const value=app();if(value.pm2_env.status!=='online'||value.pid<=0||owner()!==value.pid||!await probe(oldBuild))fail('CURRENT_OWNER_OR_BUILD_UNPROVEN');
    fs.mkdirSync(root);
    fs.cpSync(path.join(stage,'.next'),candidate,{recursive:true,dereference:false});
    fs.copyFileSync(path.join(previous,'stage/scripts/server.mjs'),originalServer);
    fs.copyFileSync(path.join(previous,'stage/scripts/runtime-image-environment.mjs'),originalHelper);
    fs.copyFileSync(path.join(stage,'scripts/server.mjs'),candidateServer);
    fs.copyFileSync(path.join(stage,'scripts/runtime-image-environment.mjs'),candidateHelper);
    const saved={oldBuild,newBuild:requirements.newBuild,prerequisites:requirements,original:treeManifest(live),candidate:compareTrees(path.join(stage,'.next'),candidate),runtime:{originalServerSha:hashFile(originalServer),originalHelperSha:hashFile(originalHelper),candidateServerSha:hashFile(candidateServer),candidateHelperSha:hashFile(candidateHelper)},toolHashes:Object.fromEntries(toolFiles.map(file=>[file,hashFile(path.join(repo,file))])),daemonPid:value.pipeServerPid,preparedAt:new Date().toISOString()};
    fs.writeFileSync(manifestFile,JSON.stringify(saved,null,2),{flag:'wx'});result.checks=saved;result.status='PREPARED';
  }else if(mode==='--preflight'){await preflight();result.status='PREFLIGHT_PASSED';}
  else if(mode==='--deploy'){
    const oldPid=await preflight(),saved=manifest();fs.writeFileSync(path.join(root,'deploy.lock'),JSON.stringify({pid:process.pid,at:new Date().toISOString()}),{flag:'wx'});
    const outcome=await switchBuild({validate:async()=>{pinned();await databaseReady();},stop,quiet:()=>quiet(oldPid),preserve:async()=>{await quiet(oldPid);fs.renameSync(live,rollback);result.productionModified=true;},install:async()=>{await quiet(oldPid);copyRuntime(false);fs.renameSync(candidate,live);},start,ready:which=>ready(which==='new'?saved.newBuild:saved.oldBuild,oldPid),validateOriginal:async()=>{if(build(rollback)!==saved.oldBuild||treeManifest(rollback).digest!==saved.original.digest)fail('ROLLBACK_CHANGED');},quarantine:async()=>fs.renameSync(live,failed),restore:async()=>{if(fs.existsSync(live))fail('RESTORE_OCCUPIED');fs.renameSync(rollback,live);copyRuntime(true);}});
    Object.assign(result,outcome);writeResult(receiptFile);if(outcome.status!=='SWITCH_PASSED')process.exitCode=1;
  }else{
    const saved=manifest(),prior=read(receiptFile);
    for(const file of toolFiles)if(hashFile(path.join(repo,file))!==saved.toolHashes[file])fail('RELEASE_TOOL_DRIFT');
    if(prior.status!=='SWITCH_PASSED'||build(rollback)!==saved.oldBuild||treeManifest(rollback).digest!==saved.original.digest||build(live)!==saved.newBuild||compareDeployedTree(path.join(stage,'.next'),live).sha256!==saved.candidate.sha256)fail('ROLLBACK_PREFLIGHT_DRIFT');
    for(const [file,expected] of [[originalServer,saved.runtime.originalServerSha],[originalHelper,saved.runtime.originalHelperSha],[candidateServer,saved.runtime.candidateServerSha],[candidateHelper,saved.runtime.candidateHelperSha],[runtimeServer,saved.runtime.candidateServerSha],[runtimeHelper,saved.runtime.candidateHelperSha]])if(hashFile(file)!==expected)fail('ROLLBACK_RUNTIME_HASH_DRIFT');
    const value=app();if(value.pm2_env.status!=='online'||owner()!==value.pid||!await probe(saved.newBuild))fail('ROLLBACK_CURRENT_OWNER_UNPROVEN');result.status='ROLLBACK_PREFLIGHT_PASSED';
    if(mode==='--rollback'){
      fs.writeFileSync(path.join(root,'rollback.lock'),String(process.pid),{flag:'wx'});const retained=path.join(root,'rolled-back-new-next');
      const outcome=await switchBuild({validate:async()=>{if(treeManifest(rollback).digest!==saved.original.digest)fail('ROLLBACK_CHANGED');},stop,quiet:()=>quiet(value.pid),preserve:async()=>{await quiet(value.pid);fs.renameSync(live,retained);result.productionModified=true;},install:async()=>{await quiet(value.pid);copyRuntime(true);fs.renameSync(rollback,live);},start,ready:which=>ready(which==='new'?saved.oldBuild:saved.newBuild,value.pid),validateOriginal:async()=>{if(compareDeployedTree(path.join(stage,'.next'),retained).sha256!==saved.candidate.sha256)fail('RETAINED_NEW_CHANGED');},quarantine:async()=>fs.renameSync(live,rollback),restore:async()=>{fs.renameSync(retained,live);copyRuntime(false);}});
      Object.assign(result,outcome);writeResult(path.join(root,'rollback.json'));if(outcome.status!=='SWITCH_PASSED')process.exitCode=1;
    }
  }
}catch(error){result.status='BLOCKED';result.failure=/^[A-Z0-9_]+$/.test(error.message)?error.message:'EXECUTION_FAILED';process.exitCode=1;}
console.log(JSON.stringify(result));
