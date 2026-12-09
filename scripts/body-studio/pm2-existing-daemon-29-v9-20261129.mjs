import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
// The native helper verifies and uses ONE handle. No PM2 client, daemon launch,
// automatic reconnect, or mutation retry is available here.
export function runExistingDaemon(action, approved, execute=execFileSync) {
  if(!['read','stop29','restart29'].includes(action)|| (action!=='read'&&!approved)) throw Error('RPC_MODE_REJECTED');
  let stdout;
  try {
    stdout=execute('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
      ['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('./pm2-rpc-owner-only-v9-20261129.ps1',import.meta.url)),
       '-Action',action,...(action==='read'?[]:['-ApprovedPm229Operation'])],
      {encoding:'utf8',windowsHide:true,timeout:75000,maxBuffer:16384,stdio:['ignore','pipe','pipe']});
  } catch {throw Error(action==='read'?'PM2_PIPE_IDENTITY_OR_RPC_FAILED':'PM2_MUTATION_UNCERTAIN');}
  const invalid=()=>Error(action==='read'?'PM2_PIPE_IDENTITY_OR_RPC_FAILED':'PM2_MUTATION_UNCERTAIN');
  let proof; try {proof=JSON.parse(stdout);} catch {throw invalid();}
  if(proof.status!=='PIPE_OWNER_PROVEN'||proof.daemonPidVerified!==true||proof.pipeServerPid!==12052||proof.rpcConnectionOwnerVerified!==true) throw invalid();
  if(action!=='read') return {status:'RPC_COMPLETE',pipeServerPid:proof.pipeServerPid,rpcConnectionOwnerVerified:true};
  const v=proof.app,e=v?.pm2_env;
  const repo='C:\\Users\\bryan\\aibry\\projects\\midnight-ink';
  const equal=(a,b)=>typeof a==='string'&&path.win32.resolve(a).toLowerCase()===path.win32.resolve(b).toLowerCase();
  if(v?.name!=='midnight-ink'||v?.pm_id!==29||!Number.isInteger(v.pid)||!e||!['online','stopped'].includes(e.status)||e.exec_mode!=='fork_mode'||e.watch!==false||
     !equal(e.pm_cwd,repo)||!equal(e.pm_exec_path,path.win32.join(repo,'scripts/server.mjs'))||
     (e.status==='online'?v.pid<=0:v.pid!==0)) throw Error('PM2_TARGET_DRIFT');
  return [{name:v.name,pm_id:v.pm_id,pid:v.pid,pm2_env:{status:e.status,pm_cwd:e.pm_cwd,pm_exec_path:e.pm_exec_path,exec_mode:e.exec_mode,watch:e.watch},pipeServerPid:12052,rpcConnectionOwnerVerified:true}];
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  try {
    const action=process.argv[2];
    if(process.platform!=='win32'||(action==='read'?process.argv.length!==3:process.argv.length!==4||process.argv[3]!=='--approved-pm2-29-operation')) throw Error('RPC_MODE_REJECTED');
    console.log(JSON.stringify(runExistingDaemon(action,process.argv[3]==='--approved-pm2-29-operation')));
  } catch(e) {
    console.log(JSON.stringify({step:'read_target',error:['RPC_MODE_REJECTED','PM2_TARGET_DRIFT','PM2_MUTATION_UNCERTAIN'].includes(e.message)?e.message:'PM2_PIPE_IDENTITY_UNPROVEN'}));process.exitCode=1;
  }
}
