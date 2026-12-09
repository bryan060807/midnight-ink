import test from 'node:test';
import assert from 'node:assert/strict';
import {runExistingDaemon} from './pm2-existing-daemon-29-v9-20261129.mjs';
import {runPm2Child} from './pm2-safe-child-v9-20261129.mjs';
import {assertNoReleaseArtifacts,assertRecoveredAttempt,switchBuild,isQuiescent} from './release-safety-20261129.mjs';
const repo='C:/Users/bryan/aibry/projects/midnight-ink';
function proof(){return {status:'PIPE_OWNER_PROVEN',daemonPidVerified:true,pipeServerPid:12052,rpcConnectionOwnerVerified:true,
 app:{name:'midnight-ink',pm_id:29,pid:9876,pm2_env:{status:'online',pm_cwd:repo,pm_exec_path:repo+'/scripts/server.mjs',exec_mode:'fork_mode',watch:false}}};}
test('read and scoped mutations use only the native verified-handle helper',()=>{
 for(const action of ['read','stop29','restart29']){
  let calls=0;
  const result=runExistingDaemon(action,true,(exe,args)=>{calls++;assert.match(exe,/powershell\.exe$/);assert.ok(args.some(a=>a.endsWith('pm2-rpc-owner-only-v9-20261129.ps1')));assert.equal(args[args.indexOf('-Action')+1],action);assert.equal(args.includes('-ApprovedPm229Operation'),action!=='read');return JSON.stringify(proof());});
  assert.equal(calls,1);assert.ok(action==='read'?result[0].rpcConnectionOwnerVerified:result.rpcConnectionOwnerVerified);
 }
});
for(const [name,edit] of [
 ['wrong pipe owner',p=>{p.pipeServerPid=7732;}],
 ['unbound socket',p=>{p.rpcConnectionOwnerVerified=false;}],
 ['changed daemon identity',p=>{p.daemonPidVerified=false;}],
 ['wrong application id',p=>{p.app.pm_id=30;}],
 ['wrong working directory',p=>{p.app.pm2_env.pm_cwd='C:/other';}],
 ['wrong entrypoint',p=>{p.app.pm2_env.pm_exec_path=repo+'/other.mjs';}],
 ['watch enabled',p=>{p.app.pm2_env.watch=true;}],
 ['wrong execution mode',p=>{p.app.pm2_env.exec_mode='cluster_mode';}],
 ['unexpected process state',p=>{p.app.pm2_env.status='launching';}],
 ['stopped state with live pid',p=>{p.app.pm2_env.status='stopped';}]
])test('rejects '+name,()=>{const p=proof();edit(p);assert.throws(()=>runExistingDaemon('read',false,()=>JSON.stringify(p)));});
test('unauthorized or wrong-id actions never execute',()=>{for(const a of ['stop30','restart30','stop29','restart29'])assert.throws(()=>runExistingDaemon(a,false,()=>assert.fail('executed')));});
test('failed mutations are uncertain, never retried',()=>{
 for(const a of ['stop29','restart29']){
  let calls=0;assert.throws(()=>runExistingDaemon(a,true,()=>{calls++;throw Error('TIMEOUT');}),/PM2_MUTATION_UNCERTAIN/);assert.equal(calls,1);
  assert.throws(()=>runPm2Child(['helper.mjs',a],{}, {},()=>{throw Error('TIMEOUT')}),/PM2_MUTATION_UNCERTAIN/);
 }
});
test('uncertain stop or restart prohibits all further lifecycle operations',async()=>{
 for(const failure of ['stop','start']){
  const calls=[];const ops={};
  for(const name of ['validate','stop','quiet','preserve','install','start','ready','validateOriginal','quarantine','restore'])ops[name]=async()=>{calls.push(name);if(name===failure)throw Error('PM2_MUTATION_UNCERTAIN');};
  const r=await switchBuild(ops);assert.equal(r.rollbackStatus,'MANUAL_RECOVERY_REQUIRED');assert.equal(calls.at(-1),failure);assert.equal(calls.filter(v=>v===failure).length,1);
 }
});
for(const [name,state] of [
 ['old process still alive',{oldPidAlive:true}],['wrong listener or occupied port',{listenersEmpty:false}],['port probe not closed',{portClosed:false}],['unknown process state',{status:'unknown'}]
])test(name+' prevents swapping or restarting',async()=>{
 const calls=[];const snapshot={status:'stopped',pid:0,oldPidAlive:false,listenersEmpty:true,portClosed:true,...state};
 const ops={validate:async()=>{},stop:async()=>{calls.push('stop')},quiet:async()=>{assert.equal(isQuiescent(snapshot),false);throw Error('NOT_QUIET')},preserve:async()=>assert.fail('swapped'),start:async()=>assert.fail('restarted')};
 const r=await switchBuild(ops);assert.equal(r.rollbackStatus,'MANUAL_RECOVERY_REQUIRED');assert.deepEqual(calls,['stop']);
});
test('existing rollback, failed candidate, receipt or lock blocks invocation and repeat',()=>{
 for(const artifact of ['rollback','failed','receipt','lock'])for(let invocation=0;invocation<2;invocation++)assert.throws(()=>assertNoReleaseArtifacts(['rollback','failed','receipt','lock'],p=>p===artifact),/PRIOR_SWITCH_ARTIFACTS_EXIST/);
 assert.doesNotThrow(()=>assertNoReleaseArtifacts(['rollback','failed','receipt','lock'],()=>false));
});
test('continuation requires completed recovery and unchanged original/candidate inventories',()=>{
 const old='a'.repeat(64),candidate='b'.repeat(64);
 const prior={status:'BODY_STUDIO_PM2_29_CUTOVER_STOPPED',targetPm2Id:29,productionModified:false,pm2Modified:true,checks:{stopVerification:{status:'stopped',pid:0},originalManifest:{digest:old},candidateVerified:{sha256:candidate}}};
 const recovered={status:'ORIGINAL_BUILD_RECOVERED_AND_VERIFIED',productionAssetsModified:false,pm2Target:29,daemonPid:12052,appPid:18668,quiescenceVerified:true,restartRpcCompleted:true,buildId:'x8V01e-IRV1k-prgW5MQC',listener:'192.168.1.82:3031',originalManifest:{digest:old},candidate:{sha256:candidate}};
 assert.equal(assertRecoveredAttempt(prior,recovered,old,candidate),18668);
 for(const mutation of [r=>{r.status='MANUAL_RECOVERY_REQUIRED'},r=>{r.daemonPid=7732},r=>{r.pm2Target=30},r=>{r.originalManifest.digest='c'.repeat(64)},r=>{r.candidate.sha256='c'.repeat(64)},r=>{r.restartRpcCompleted=false},r=>{r.appPid=0}]){
  const r=structuredClone(recovered);mutation(r);assert.throws(()=>assertRecoveredAttempt(prior,r,old,candidate),/RECOVERED_ATTEMPT_NOT_VERIFIED/);
 }
 assert.throws(()=>assertRecoveredAttempt({...prior,productionModified:true},recovered,old,candidate));
});
