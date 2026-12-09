import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {compareTrees,compareDeployedTree,treeManifest,isQuiescent,switchBuild} from './release-safety-20261129.mjs';
// Disposable fixtures only; retained to preserve validation evidence.
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'midnight-ink-release-safety-'));
function trees(name){const base=path.join(fixture,name);fs.mkdirSync(base);for(const d of ['source','candidate','dependency'])fs.mkdirSync(path.join(base,d));return {base,source:path.join(base,'source'),candidate:path.join(base,'candidate'),dependency:path.join(base,'dependency')};}
test('validated junction and dereferenced candidate compare by full contents',()=>{
 const p=trees('links');fs.writeFileSync(path.join(p.dependency,'index.js'),'dependency');fs.symlinkSync(p.dependency,path.join(p.source,'dep'),'junction');fs.mkdirSync(path.join(p.candidate,'dep'));fs.copyFileSync(path.join(p.dependency,'index.js'),path.join(p.candidate,'dep/index.js'));
 assert.equal(compareTrees(p.source,p.candidate,{dep:p.dependency}).validatedSourceLinks.length,1);
 assert.throws(()=>treeManifest(p.source),/TREE_LINK_TARGET_REJECTED/);
 assert.throws(()=>treeManifest(p.source,{dep:p.candidate}),/TREE_LINK_TARGET_REJECTED/);
 fs.writeFileSync(path.join(p.candidate,'dep/index.js'),'tampered');assert.throws(()=>compareTrees(p.source,p.candidate,{dep:p.dependency}),/TREE_MISMATCH/);
});
test('extra empty directory and extra file both invalidate comparison',()=>{
 const p=trees('extra');assert.ok(compareTrees(p.source,p.candidate,{}));fs.mkdirSync(path.join(p.candidate,'extra'));assert.throws(()=>compareTrees(p.source,p.candidate,{}),/TREE_MISMATCH/);fs.writeFileSync(path.join(p.source,'unexpected'),'x');assert.throws(()=>compareTrees(p.source,p.candidate,{}),/TREE_MISMATCH/);
});
test('candidate links are rejected even if source link was approved',()=>{
 const p=trees('candidate-link');fs.symlinkSync(p.dependency,path.join(p.source,'dep'),'junction');fs.symlinkSync(p.dependency,path.join(p.candidate,'dep'),'junction');assert.throws(()=>compareTrees(p.source,p.candidate,{dep:p.dependency}),/TREE_LINK_TARGET_REJECTED/);
});
test('deployed verification permits added route cache while pinning all build bytes',()=>{
 const p=trees('runtime-cache');
 for(const dir of [p.source,p.candidate]){fs.mkdirSync(path.join(dir,'server'));fs.writeFileSync(path.join(dir,'server/app.js'),'compiled');}
 const expected=treeManifest(p.source).digest;
 fs.mkdirSync(path.join(p.candidate,'server/route-cache/APP_ROUTE/hash'),{recursive:true});
 fs.writeFileSync(path.join(p.candidate,'server/route-cache/APP_ROUTE/hash/icon.svg.body'),'runtime icon');
 assert.equal(compareDeployedTree(p.source,p.candidate,{}).sha256,expected);
 assert.throws(()=>compareTrees(p.source,p.candidate,{}),/TREE_MISMATCH/);
 fs.writeFileSync(path.join(p.candidate,'server/app.js'),'tampered');
 assert.throws(()=>compareDeployedTree(p.source,p.candidate,{}),/DEPLOYED_RELEASE_CONTENT_CHANGED/);
});
test('deployed verification rejects unrelated additions and missing compiled files',()=>{
 const p=trees('runtime-unexpected');
 for(const dir of [p.source,p.candidate])fs.writeFileSync(path.join(dir,'app.js'),'compiled');
 fs.writeFileSync(path.join(p.candidate,'unexpected.js'),'extra');
 assert.throws(()=>compareDeployedTree(p.source,p.candidate,{}),/UNEXPECTED_DEPLOYED_ENTRY/);
 const q=trees('runtime-missing');fs.writeFileSync(path.join(q.source,'app.js'),'compiled');
 assert.throws(()=>compareDeployedTree(q.source,q.candidate,{}),/DEPLOYED_RELEASE_CONTENT_CHANGED/);
});
test('runtime cache symlinks cannot hide outside files',()=>{
 const p=trees('runtime-link');for(const dir of [p.source,p.candidate])fs.mkdirSync(path.join(dir,'server'));
 fs.symlinkSync(p.dependency,path.join(p.candidate,'server/route-cache'),'junction');
 assert.throws(()=>compareDeployedTree(p.source,p.candidate,{}),/TREE_LINK_TARGET_REJECTED/);
});
const quiet={status:'stopped',pid:0,oldPidAlive:false,listenersEmpty:true,portClosed:true};
test('every quiet condition is mandatory, unknown never means absent',()=>{
 assert.equal(isQuiescent(quiet),true);
 for(const [key,value] of Object.entries({status:'online',pid:12,oldPidAlive:true,listenersEmpty:false,portClosed:false}))assert.equal(isQuiescent({...quiet,[key]:value}),false);
 for(const key of Object.keys(quiet))assert.equal(isQuiescent({...quiet,[key]:undefined}),false);
});
function ops(failAt, recoveryFail){
 let calls=[],once=false,live='old',backup=false,quarantined=false;
 const operation=(name,fn=()=>{})=>async()=>{calls.push(name);if((name===failAt&&!once)||name===recoveryFail){once=true;throw Error('INJECTED_FAILURE')}fn();};
 return {calls,get live(){return live},get backup(){return backup},get quarantined(){return quarantined},
 validate:operation('validate'),stop:operation('stop'),quiet:operation('quiet'),
 preserve:operation('preserve',()=>{assert.equal(live,'old');live=null;backup=true}),
 install:operation('install',()=>{assert.equal(live,null);live='new'}),start:operation('start'),
 ready:async which=>{await operation('ready-'+which)();assert.equal(live,which)},
 validateOriginal:operation('validateOriginal',()=>assert.equal(backup,true)),
 quarantine:operation('quarantine',()=>{assert.equal(live,'new');live=null;quarantined=true}),
 restore:operation('restore',()=>{assert.equal(live,null);live='old';backup=false})};
}
test('success preserves original and uses only scoped injected operations',async()=>{const o=ops();assert.equal((await switchBuild(o)).status,'SWITCH_PASSED');assert.equal(o.live,'new');assert.equal(o.backup,true);assert.deepEqual(o.calls,['validate','stop','quiet','validate','preserve','install','start','ready-new']);});
test('preflight failure never stops',async()=>{const o=ops('validate');await assert.rejects(switchBuild(o));assert.deepEqual(o.calls,['validate']);});
for(const failure of ['stop','quiet','preserve','install','start','ready-new'])test('recovers original after '+failure,async()=>{const o=ops(failure);const r=await switchBuild(o);assert.equal(r.status,'SWITCH_FAILED');assert.equal(r.rollbackStatus,'ORIGINAL_RESTORED_AND_ONLINE');assert.equal(o.live,'old');});
for(const failure of ['quiet','validateOriginal','quarantine','restore'])test('recovery '+failure+' failure halts without unsafe restart',async()=>{const o=ops('ready-new',failure);const r=await switchBuild(o);assert.equal(r.rollbackStatus,'MANUAL_RECOVERY_REQUIRED');const last=o.calls.lastIndexOf(failure);assert.equal(o.calls.slice(last+1).includes('start'),false);});
test('ambiguous stop never repeats stop or restarts until quiet established',async()=>{const o=ops('stop','quiet');assert.equal((await switchBuild(o)).rollbackStatus,'MANUAL_RECOVERY_REQUIRED');assert.deepEqual(o.calls,['validate','stop','quiet']);});
console.log('Retained isolated fixtures:',fixture);
for (const failAt of [undefined,'preserve','install','start','ready-new']) test('real directory transaction '+(failAt||'success'),async()=>{
 const p=trees('transaction-'+(failAt||'success'));
 const live=path.join(p.base,'live'),backup=path.join(p.base,'backup'),retained=path.join(p.base,'failed');
 fs.mkdirSync(live);fs.writeFileSync(path.join(live,'BUILD_ID'),'old');fs.writeFileSync(path.join(p.candidate,'BUILD_ID'),'new');
 let once=false;
 const perform=(name,fn)=>async()=>{if(name===failAt&&!once){once=true;throw Error('INJECTED_FAILURE')}return fn();};
 const o={
 validate:async()=>{assert.equal(fs.readFileSync(path.join(live,'BUILD_ID'),'utf8'),'old');assert.ok(fs.existsSync(p.candidate));assert.equal(fs.existsSync(backup),false)},
 stop:async()=>{},quiet:async()=>{},
 preserve:perform('preserve',()=>fs.renameSync(live,backup)),
 install:perform('install',()=>fs.renameSync(p.candidate,live)),
 start:perform('start',()=>{}),
 ready:async which=>{await perform('ready-'+which,()=>{})();assert.equal(fs.readFileSync(path.join(live,'BUILD_ID'),'utf8'),which)},
 validateOriginal:async()=>assert.equal(fs.readFileSync(path.join(backup,'BUILD_ID'),'utf8'),'old'),
 quarantine:async()=>fs.renameSync(live,retained),restore:async()=>fs.renameSync(backup,live)};
 const outcome=await switchBuild(o);
 assert.equal(outcome.status,failAt?'SWITCH_FAILED':'SWITCH_PASSED');
 assert.equal(fs.readFileSync(path.join(live,'BUILD_ID'),'utf8'),failAt?'old':'new');
 if(!failAt)assert.equal(fs.readFileSync(path.join(backup,'BUILD_ID'),'utf8'),'old');
});
