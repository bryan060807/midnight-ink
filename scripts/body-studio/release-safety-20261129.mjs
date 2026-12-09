import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const fail = code => { throw Error(code); };
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const same = (a,b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
function manifestData(root, approvedLinks = {}) {
  if (!same(fs.realpathSync(root),root) || fs.lstatSync(root).isSymbolicLink() || !fs.lstatSync(root).isDirectory()) fail('TREE_ROOT_REJECTED');
  const rows=[], links=[];
  function walk(full, rel, ancestors) {
    let st=fs.lstatSync(full);
    if (st.isSymbolicLink()) {
      const approved=approvedLinks[rel];
      if (!approved || !same(fs.realpathSync(full), approved) ||
          !same(fs.realpathSync(approved), approved)) fail('TREE_LINK_TARGET_REJECTED');
      links.push(rel);
      st=fs.statSync(full);
      if (!st.isDirectory()) fail('TREE_LINK_SHAPE_REJECTED');
    }
    const real=fs.realpathSync(full);
    if (ancestors.some(p=>same(p,real))) fail('TREE_LINK_CYCLE');
    if (st.isDirectory()) {
      rows.push(JSON.stringify(['directory',rel]));
      for (const name of fs.readdirSync(full).sort()) walk(path.join(full,name),rel?rel+'/'+name:name,[...ancestors,real]);
    } else if (st.isFile()) rows.push(JSON.stringify(['file',rel,st.size,hash(fs.readFileSync(full))]));
    else fail('TREE_SPECIAL_FILE_REJECTED');
  }
  walk(root,'',[]);
  return {count:rows.length,digest:hash(rows.join('\n')),links,rows};
}
export function treeManifest(root, approvedLinks = {}) {
  const {rows,...manifest}=manifestData(root,approvedLinks);return manifest;
}
export function compareTrees(source, candidate, approvedLinks) {
  const expected=treeManifest(source,approvedLinks), actual=treeManifest(candidate);
  if (!expected.count || expected.count!==actual.count || expected.digest!==actual.digest) fail('RETAINED_CANDIDATE_TREE_MISMATCH');
  return {entries:actual.count,sha256:actual.digest,validatedSourceLinks:expected.links};
}
// Next 16.4.5 promotes immutable route seeds to server/route-cache at runtime.
// Verify EVERY staged entry unchanged; permit only added cache entries. Runtime
// links, missing build files, changed build files and all other additions fail.
export function compareDeployedTree(source, live, approvedLinks) {
  const expected=manifestData(source,approvedLinks),actual=manifestData(live);
  const paths=new Set(expected.rows.map(row=>JSON.parse(row)[1]));
  const runtimeCacheEntries=[];
  const releaseRows=actual.rows.filter(row=>{
    const rel=JSON.parse(row)[1];if(paths.has(rel))return true;
    if(rel==='server/route-cache'||rel.startsWith('server/route-cache/')){runtimeCacheEntries.push(rel);return false;}
    fail('UNEXPECTED_DEPLOYED_ENTRY');
  });
  if(releaseRows.length!==expected.count||hash(releaseRows.join('\n'))!==expected.digest)fail('DEPLOYED_RELEASE_CONTENT_CHANGED');
  return {entries:expected.count,sha256:expected.digest,runtimeCacheEntries};
}
export function isQuiescent(s) {
  return s.status==='stopped' && s.pid===0 && s.oldPidAlive===false && s.listenersEmpty===true && s.portClosed===true;
}
export function assertNoReleaseArtifacts(paths, exists = fs.existsSync) {
  if(paths.some(p=>exists(p))) fail('PRIOR_SWITCH_ARTIFACTS_EXIST');
}
export function assertRecoveredAttempt(prior,recovery,originalDigest,candidateDigest) {
  if(prior?.status!=='BODY_STUDIO_PM2_29_CUTOVER_STOPPED'||prior.targetPm2Id!==29||
     prior.productionModified!==false||prior.pm2Modified!==true||
     prior.checks?.stopVerification?.status!=='stopped'||prior.checks.stopVerification.pid!==0||
     recovery?.status!=='ORIGINAL_BUILD_RECOVERED_AND_VERIFIED'||recovery.productionAssetsModified!==false||
     recovery.pm2Target!==29||recovery.daemonPid!==12052||!Number.isInteger(recovery.appPid)||recovery.appPid<=0||
     recovery.quiescenceVerified!==true||recovery.restartRpcCompleted!==true||
     recovery.buildId!=='x8V01e-IRV1k-prgW5MQC'||recovery.listener!=='192.168.1.82:3031'||
     !/^[a-f0-9]{64}$/.test(originalDigest)||!/^[a-f0-9]{64}$/.test(candidateDigest)||
     prior.checks?.originalManifest?.digest!==originalDigest||recovery.originalManifest?.digest!==originalDigest||
     prior.checks?.candidateVerified?.sha256!==candidateDigest||recovery.candidate?.sha256!==candidateDigest)
    fail('RECOVERED_ATTEMPT_NOT_VERIFIED');
  return recovery.appPid;
}
// Operations are injected: tests never connect to PM2 or touch live paths.
// Every rename and restart is preceded by validated scope/quiet state.
export async function switchBuild(o) {
  let preserved=false, installed=false, stopAttempted=false;
  try {
    await o.validate();
    stopAttempted=true;
    await o.stop();
    await o.quiet();
    await o.validate();
    await o.preserve(); preserved=true;
    await o.install(); installed=true;
    await o.start();
    await o.ready('new');
    return {status:'SWITCH_PASSED',rollbackStatus:'OLD_BUILD_PRESERVED'};
  } catch (error) {
    if (!stopAttempted) throw error;
    // A timed-out or disconnected mutation may still be executing in PM2.
    // Even a transient stopped snapshot cannot prove its completion.
    if(error.message==='PM2_MUTATION_UNCERTAIN') return {
      status:'SWITCH_FAILED',failure:error.message,rollbackStatus:'MANUAL_RECOVERY_REQUIRED'
    };
    try {
      // A stop RPC timeout is uncertain; never restart blindly or repeat stop.
      if (installed) await o.stop();
      await o.quiet();
      if (preserved) {
        await o.validateOriginal();
        if (installed) await o.quarantine();
        await o.restore();
      } else await o.validate();
      await o.start();
      await o.ready('old');
      return {status:'SWITCH_FAILED',failure:error.message,rollbackStatus:'ORIGINAL_RESTORED_AND_ONLINE'};
    } catch {
      return {status:'SWITCH_FAILED',failure:error.message,rollbackStatus:'MANUAL_RECOVERY_REQUIRED'};
    }
  }
}
