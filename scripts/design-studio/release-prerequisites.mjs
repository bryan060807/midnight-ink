import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const stageHashFiles=Object.freeze(['next.config.ts','tsconfig.json','package.json','package-lock.json','scripts/server.mjs','scripts/runtime-image-environment.mjs']);
export const hashFile=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const reject=code=>{throw Error(code);};
export function assertFreshReceipt(receipt,status,now=Date.now()){
  const at=Date.parse(receipt?.completedAt);
  if(receipt?.status!==status||!Number.isFinite(at)||at>now+60_000||now-at>24*60*60_000)reject('RELEASE_RECEIPT_NOT_FRESH');
}
export function assertValidationReceipt(receipt,manifestSha,buildId,stageHashes,now=Date.now()){
  assertFreshReceipt(receipt,'VALIDATION_PASSED',now);
  if(receipt.sourceManifestSha256!==manifestSha||receipt.buildId!==buildId||!receipt.tests||
    !Number.isInteger(receipt.tests.passed)||receipt.tests.passed<1||receipt.tests.failed!==0||
    stageHashFiles.some(file=>!/^[a-f0-9]{64}$/.test(receipt.stageHashes?.[file]??'')||receipt.stageHashes[file]!==stageHashes[file]))reject('VALIDATION_RECEIPT_MISMATCH');
}
export function assertMigrationReceipt(receipt,migrationSha,now=Date.now()){
  assertFreshReceipt(receipt,'MIGRATION_006_VERIFIED',now);
  if(receipt.migrationSha256!==migrationSha||receipt.database!=='midnight_ink'||receipt.schema!=='public'||receipt.appCanCreate!==false||
    !receipt.backup?.path?.startsWith('/home/aibry/.local/share/aibry/postgres-checkpoints/midnight-ink-006-')||
    !/^[a-f0-9]{64}$/.test(receipt.backup?.sha256??'')||receipt.backup.archiveReadable!==true)reject('MIGRATION_RECEIPT_MISMATCH');
}
export function verifySourceManifest(repo,stage,manifestFile){
  const rows=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
  if(!Array.isArray(rows)||!rows.length||rows.length>1000||new Set(rows.map(row=>row.path)).size!==rows.length)reject('SOURCE_MANIFEST_SHAPE');
  const expected=[];
  function visit(dir,relative){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const name=relative+'/'+entry.name;
      if(entry.isSymbolicLink())reject('SOURCE_LINK_REJECTED');
      if(entry.isDirectory())visit(path.join(dir,entry.name),name);
      else if(entry.isFile())expected.push(name);
      else reject('SOURCE_SPECIAL_FILE_REJECTED');
    }
  }
  visit(path.join(repo,'src'),'src');
  if(JSON.stringify(expected.sort())!==JSON.stringify(rows.map(row=>row.path).sort()))reject('SOURCE_FILESET_DRIFT');
  for(const row of rows){
    if(typeof row.path!=='string'||!/^src\/[a-zA-Z0-9_./[\]()-]+$/.test(row.path)||row.path.split('/').includes('..')||!/^[a-f0-9]{64}$/.test(row.sha256)||
      hashFile(path.join(repo,row.path))!==row.sha256||hashFile(path.join(stage,row.path))!==row.sha256)reject('SOURCE_HASH_DRIFT');
  }
  const staged=[];
  function stagedVisit(dir,relative){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const rel=relative+'/'+entry.name;if(entry.isSymbolicLink())reject('SOURCE_LINK_REJECTED');if(entry.isDirectory())stagedVisit(path.join(dir,entry.name),rel);else if(entry.isFile())staged.push(rel);else reject('SOURCE_SPECIAL_FILE_REJECTED');}}
  stagedVisit(path.join(stage,'src'),'src');
  if(JSON.stringify(expected.sort())!==JSON.stringify(staged.sort()))reject('STAGE_FILESET_DRIFT');
  return {files:rows.length,sha256:hashFile(manifestFile)};
}
