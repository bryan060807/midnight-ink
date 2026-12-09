import test from 'node:test';
import assert from 'node:assert/strict';
import {assertFreshReceipt,assertValidationReceipt,assertMigrationReceipt,stageHashFiles} from './release-prerequisites.mjs';

const now=Date.parse('2026-12-05T20:00:00Z'),sha='a'.repeat(64);
const hashes=Object.fromEntries(stageHashFiles.map(file=>[file,sha]));
const validation=()=>({status:'VALIDATION_PASSED',completedAt:new Date(now).toISOString(),sourceManifestSha256:sha,buildId:'candidate',stageHashes:{...hashes},tests:{passed:60,failed:0}});
const migration=()=>({status:'MIGRATION_006_VERIFIED',completedAt:new Date(now).toISOString(),migrationSha256:sha,database:'midnight_ink',schema:'public',appCanCreate:false,backup:{path:'/home/aibry/.local/share/aibry/postgres-checkpoints/midnight-ink-006-20261205T190000Z/midnight_ink.dump',sha256:sha,archiveReadable:true}});

test('accepts matching fresh validation and additive migration evidence',()=>{
  assert.doesNotThrow(()=>assertValidationReceipt(validation(),sha,'candidate',hashes,now));
  assert.doesNotThrow(()=>assertMigrationReceipt(migration(),sha,now));
});
test('rejects missing status, stale and future evidence',()=>{
  for(const receipt of [{}, {...validation(),status:'BUILD_ONLY'}, {...validation(),completedAt:new Date(now-86_400_001).toISOString()}, {...validation(),completedAt:new Date(now+60_001).toISOString()}])assert.throws(()=>assertFreshReceipt(receipt,'VALIDATION_PASSED',now));
});
test('rejects failed or absent tests rather than substituting build success',()=>{
  for(const tests of [{passed:60,failed:1},{passed:0,failed:0},undefined])assert.throws(()=>assertValidationReceipt({...validation(),tests},sha,'candidate',hashes,now));
});
test('binds the candidate to exact source manifest and build identity',()=>{
  assert.throws(()=>assertValidationReceipt(validation(),'b'.repeat(64),'candidate',hashes,now));
  assert.throws(()=>assertValidationReceipt(validation(),sha,'different-build',hashes,now));
});
test('binds supported stage-only config and shared runtime/dependency hashes',()=>{
  for(const file of stageHashFiles){const receipt=validation();receipt.stageHashes[file]='b'.repeat(64);assert.throws(()=>assertValidationReceipt(receipt,sha,'candidate',hashes,now));}
});
test('rejects migration SQL drift and unexpected production identity',()=>{
  assert.throws(()=>assertMigrationReceipt(migration(),'b'.repeat(64),now));
  for(const changes of [{database:'midnight_ink_test'},{schema:'elsewhere'},{appCanCreate:true}])assert.throws(()=>assertMigrationReceipt({...migration(),...changes},sha,now));
});
test('requires protected readable backup with a checksum before release',()=>{
  for(const changes of [{path:'/tmp/unprotected.dump'},{sha256:'unknown'},{archiveReadable:false}]){const receipt=migration();receipt.backup={...receipt.backup,...changes};assert.throws(()=>assertMigrationReceipt(receipt,sha,now));}
});
