/** Narrow 006 adaptation of activate-openai-20261130.mjs; executes backup/DDL on Fedora only. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {loadRuntimeEnvironment} from '../runtime-image-environment.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),evidence=path.join(repo,'output/design-studio-20261205');
const mode=process.argv[2],sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const file=path.join(repo,'docs/design-studio/migrations/006_design_studio.sql'),sql=fs.readFileSync(file),migrationSha256=sha(sql);
let close;
try{
 if(process.argv.length!==3||!['--inspect','--migrate','--verify'].includes(mode))throw Error('MODE_REJECTED');
 const expected=JSON.parse(fs.readFileSync(path.join(evidence,'validation-summary.json'),'utf8')).migration.sha256;
 if(expected!==migrationSha256)throw Error('MIGRATION_DIGEST_DRIFT');
 loadRuntimeEnvironment(repo,false);
 const {getDatabase,closeDatabase}=await import('../../src/lib/database.ts');close=closeDatabase;
 const runtime=await getDatabase().transaction(async tx=>{await tx.query('SET TRANSACTION READ ONLY');return(await tx.query("SELECT current_database() db,current_schema() schema,current_user role,has_schema_privilege(current_user,current_schema(),'CREATE') can_create,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) ssl")).rows[0];});
 if(runtime.db!=='midnight_ink'||runtime.schema!=='public'||runtime.role!=='midnight_ink_app'||runtime.can_create||!runtime.ssl)throw Error('RUNTIME_DATABASE_IDENTITY_REJECTED');
 const sourceManifestSha256=sha(fs.readFileSync(path.join(evidence,'source-manifest.json')));
 const payload={mode:mode.slice(2),sqlBase64:sql.toString('base64'),migrationSha256,sourceManifestSha256};
 if(mode==='--migrate'){
  const validation=JSON.parse(fs.readFileSync(path.join(evidence,'operator-validation.json'),'utf8'));
  if(validation.status!=='VALIDATION_PASSED'||validation.sourceManifestSha256!==sourceManifestSha256||validation.migrationSha256!==migrationSha256||Date.now()-Date.parse(validation.completedAt)>86400000)throw Error('CURRENT_VALIDATION_RECEIPT_REQUIRED');
  const inspect=JSON.parse(fs.readFileSync(path.join(evidence,'migration-006-inspection.json'),'utf8'));
  if(inspect.status!=='MIGRATION_006_INSPECTED'||inspect.migrationSha256!==migrationSha256||inspect.identity.newTables!==0||Date.now()-Date.parse(inspect.observedAt)>3600000)throw Error('FRESH_INSPECTION_REQUIRED');
  fs.writeFileSync(path.join(evidence,'migration-006-attempt.json'),JSON.stringify({at:new Date().toISOString(),migrationSha256,sourceManifestSha256}),{flag:'wx',mode:0o600});
 }else if(mode==='--verify'){
  const receipt=path.join(evidence,'migration-006.json');
  const failures=fs.readdirSync(evidence).filter(name=>/^migration-006-failure-\d+\.json$/.test(name)).sort();
  const previous=JSON.parse(fs.readFileSync(fs.existsSync(receipt)?receipt:path.join(evidence,failures.at(-1)??'missing-migration-receipt'),'utf8'));payload.backup=previous.backup;
 }
 const python=fs.readFileSync(path.join(repo,'scripts/design-studio/operator-fedora-006.py'),'utf8').replace('__PAYLOAD_BASE64__',Buffer.from(JSON.stringify(payload)).toString('base64'));
 let output;
 try{output=execFileSync('ssh',['-o','HostName=100.93.40.10','-o','BatchMode=yes','-o','ConnectTimeout=8','aibry-fedora-direct','python3 -'],{input:python,encoding:'utf8',windowsHide:true,timeout:600000,maxBuffer:1024*1024,stdio:['pipe','pipe','pipe']});}
 catch(error){if(typeof error.stdout==='string'&&error.stdout.trim()){try{const result=JSON.parse(error.stdout);if(result.status==='MIGRATION_006_STOPPED'){fs.writeFileSync(path.join(evidence,'migration-006-failure-'+Date.now()+'.json'),JSON.stringify(result,null,2),{flag:'wx',mode:0o600});console.log(JSON.stringify(result));process.exitCode=1;}}catch{}}if(!process.exitCode)throw Error('FEDORA_OPERATOR_COMMAND_FAILED');}
 if(output){const result=JSON.parse(output);result.observedAt=new Date().toISOString();if(mode==='--inspect'){if(result.status!=='MIGRATION_006_INSPECTED')throw Error('INSPECTION_REJECTED');fs.writeFileSync(path.join(evidence,'migration-006-inspection.json'),JSON.stringify(result,null,2),{mode:0o600});}
 else{if(result.status!=='MIGRATION_006_VERIFIED'||result.migrationSha256!==migrationSha256)throw Error('MIGRATION_RESULT_REJECTED');fs.writeFileSync(path.join(evidence,'migration-006.json'),JSON.stringify(result,null,2),{mode:0o600});}console.log(JSON.stringify(result));}
}catch(error){console.log(JSON.stringify({status:'MIGRATION_006_STOPPED',category:/^[A-Z0-9_]+$/.test(error.message)?error.message:'OPERATOR_MIGRATION_FAILED',errorType:['DatabaseError','TypeError','Error'].includes(error.name)?error.name:'OtherError',...(typeof error.code==='string'&&/^[A-Z0-9_]+$/.test(error.code)?{code:error.code}:{}),...(['pool_timeout','connect_timeout','network','sqlstate','query_timeout','unknown'].includes(error.kind)?{kind:error.kind}:{})}));process.exitCode=1;}
finally{await close?.();}
