/** Split-operator validation only. No production config, migration, PM2 or provider request. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const evidence=path.join(repo,'output/design-studio-20261205'),stage=path.join(evidence,'stage');
const manifestFile=path.join(evidence,'source-manifest.json');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const stageFiles=['next.config.ts','tsconfig.json','package.json','package-lock.json','scripts/server.mjs','scripts/runtime-image-environment.mjs'];
function verify(){
 const rows=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
 if(rows.length!==65||new Set(rows.map(r=>r.path)).size!==rows.length)throw Error('SOURCE_MANIFEST_SHAPE');
 for(const row of rows){if(!/^src\/[a-zA-Z0-9_./\[\]()-]+$/.test(row.path)||row.path.split('/').includes('..')||!/^[a-f0-9]{64}$/.test(row.sha256)||sha(path.join(repo,row.path))!==row.sha256||sha(path.join(stage,row.path))!==row.sha256)throw Error('SOURCE_MANIFEST_DRIFT');}
 function sourceNames(dir,prefix='src'){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?sourceNames(path.join(dir,e.name),prefix+'/'+e.name):[prefix+'/'+e.name]);}
 if(JSON.stringify(sourceNames(path.join(repo,'src')).sort())!==JSON.stringify(rows.map(r=>r.path).sort())||JSON.stringify(sourceNames(path.join(stage,'src')).sort())!==JSON.stringify(rows.map(r=>r.path).sort()))throw Error('SOURCE_FILE_SET_DRIFT');
 for(const file of stageFiles.filter(f=>f!=='next.config.ts'))if(sha(path.join(repo,file))!==sha(path.join(stage,file)))throw Error('STAGE_RUNTIME_DEPENDENCY_DRIFT');
 for(const name of ['.env','.env.local','.env.production','.env.production.local'])if(fs.existsSync(path.join(stage,name)))throw Error('STAGE_PRIVATE_ENV_REJECTED');
 const config=fs.readFileSync(path.join(stage,'next.config.ts'),'utf8');
 const expected=fs.readFileSync(path.join(repo,'next.config.ts'),'utf8').replace('const nextConfig: NextConfig = {','const nextConfig: NextConfig = {\n  experimental: { webpackBuildWorker: false, workerThreads: true, cpus: 1 },\n  outputFileTracingRoot: process.cwd(),');
 if(config!==expected)throw Error('STAGE_CONFIG_DRIFT');
 return {sourceManifestSha256:sha(manifestFile),stageHashes:Object.fromEntries(stageFiles.map(f=>[f,sha(path.join(stage,f))]))};
}
function save(file,result){fs.writeFileSync(path.join(evidence,file),JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});}
const mode=process.argv[2];
try{
 const pinned=verify();
 if(mode==='--verify')console.log(JSON.stringify({status:'STAGE_MANIFEST_VERIFIED',files:65,...pinned}));
 else if(mode==='--verify-build'){
  const build=JSON.parse(fs.readFileSync(path.join(evidence,'build-validation.json'),'utf8'));
  const at=Date.parse(build.completedAt);
  if(process.argv.length!==3||build.status!=='BUILD_VALIDATION_PASSED'||!Number.isFinite(at)||at>Date.now()+60000||Date.now()-at>86400000||JSON.stringify(build.stageHashes)!==JSON.stringify(pinned.stageHashes)||build.sourceManifestSha256!==pinned.sourceManifestSha256||fs.readFileSync(path.join(stage,'.next/BUILD_ID'),'utf8').trim()!==build.buildId||build.tests?.mockedPassed<60||build.tests.mockedFailed!==0||build.tests.runtimePassed!==2)throw Error('BUILD_RECEIPT_DRIFT');
  console.log(JSON.stringify({status:'BUILD_RECEIPT_VERIFIED',buildId:build.buildId,buildRepeated:false}));
 }else if(mode==='--verify-postgres'){
  const runId=process.argv[3];if(process.argv.length!==4||!/^[a-f0-9]{32}$/.test(runId??''))throw Error('ACCEPTANCE_RUN_ID_REJECTED');
  const file=path.join('C:/Users/bryan/aibry/projects/.validation/midnight-ink-bs-acceptance-20261121/evidence','postgres-acceptance-'+runId,'results.json');
  const acceptance=JSON.parse(fs.readFileSync(file,'utf8')),migrationSha=sha(path.join(repo,'docs/design-studio/migrations/006_design_studio.sql'));
  if(acceptance.status!=='PASS'||acceptance.designStudioAcceptance!==true||acceptance.runId!==runId||acceptance.target?.database!=='midnight_ink_body_studio_test'||acceptance.target.role!=='mi_bs_test'||acceptance.target.host!=='127.0.0.1'||acceptance.target.port!==55439||acceptance.checks?.length!==34||acceptance.checks.some(c=>c.status!=='PASS')||!acceptance.migrations?.some(m=>m.filename==='docs/design-studio/migrations/006_design_studio.sql'&&m.sha256===migrationSha)||acceptance.rollbackProbe?.bodyRollbackVerified!==true||acceptance.rollbackProbe.designRollbackVerified!==true)throw Error('DESIGN_DATABASE_ACCEPTANCE_NOT_PASSED');
  console.log(JSON.stringify({status:'POSTGRES_RECEIPT_VERIFIED',acceptanceRunId:runId,checks:34,databaseTestsRepeated:false}));
 }else if(mode==='--run'){
  if(process.argv.length!==3||process.env.DESIGN_STUDIO_OPERATOR_VALIDATION!=='approved'||['DATABASE_URL','TEST_DATABASE_URL','OPENAI_API_KEY'].some(k=>process.env[k]))throw Error('CLEAN_OPERATOR_CONTEXT_REQUIRED');
  if(fs.existsSync(path.join(evidence,'build-validation.json')))throw Error('BUILD_RECEIPT_EXISTS_RECONCILE');
  const attempt=path.join(evidence,'operator-validation-'+Date.now());fs.mkdirSync(attempt);
  const run=(name,args,cwd=repo)=>{const result=spawnSync(process.execPath,args,{cwd,encoding:'utf8',windowsHide:true,timeout:600000,maxBuffer:16*1024*1024});fs.writeFileSync(path.join(attempt,name+'.log'),(result.stdout??'')+(result.stderr??''),{mode:0o600});if(result.error||result.status!==0)throw Error(name.toUpperCase()+'_FAILED');};
  run('typescript',['node_modules/typescript/bin/tsc','--noEmit','--incremental','false']);
  run('eslint',['node_modules/eslint/bin/eslint.js','.']);
  const testFile=path.join(attempt,'tests.json');
  run('mocked-tests',['node_modules/vitest/vitest.mjs','run','tests/artwork-ai.test.ts','tests/body-studio-provider.test.ts','tests/body-studio-generation-api.test.ts','tests/design-studio-api.test.ts','tests/design-studio-generation.test.ts','tests/design-studio-transfer.test.ts','tests/design-studio-pixels.test.ts','tests/design-studio-flash-security.test.ts','--configLoader','native','--pool','threads','--reporter=json','--outputFile='+testFile]);
  const tests=JSON.parse(fs.readFileSync(testFile,'utf8'));if(!tests.success||tests.numFailedTests||tests.numPassedTests<60)throw Error('MOCKED_TEST_COUNT_REJECTED');
  run('runtime-tests',['--test','--test-isolation=none','tests/runtime-image-environment.test.mjs']);
  run('build',['node_modules/next/dist/bin/next','build','--webpack'],stage);
  const buildId=fs.readFileSync(path.join(stage,'.next/BUILD_ID'),'utf8').trim();if(!/^[a-zA-Z0-9_-]+$/.test(buildId))throw Error('BUILD_ID_REJECTED');
  if(JSON.stringify(verify())!==JSON.stringify(pinned))throw Error('SOURCE_CHANGED_DURING_BUILD');
  const receipt={status:'BUILD_VALIDATION_PASSED',completedAt:new Date().toISOString(),...pinned,buildId,tests:{mockedPassed:tests.numPassedTests,mockedFailed:0,runtimePassed:2},logs:attempt};save('build-validation.json',receipt);console.log(JSON.stringify(receipt));
 }else if(mode==='--complete'){
  const runId=process.argv[3],browserRunId=process.argv[4];if(process.argv.length!==5||![runId,browserRunId].every(id=>/^[a-f0-9]{32}$/.test(id??'')))throw Error('ACCEPTANCE_RUN_ID_REJECTED');
  const build=JSON.parse(fs.readFileSync(path.join(evidence,'build-validation.json'),'utf8'));
  if(build.status!=='BUILD_VALIDATION_PASSED'||JSON.stringify(build.stageHashes)!==JSON.stringify(pinned.stageHashes)||build.sourceManifestSha256!==pinned.sourceManifestSha256||fs.readFileSync(path.join(stage,'.next/BUILD_ID'),'utf8').trim()!==build.buildId)throw Error('BUILD_RECEIPT_DRIFT');
  const resultFile=path.join('C:/Users/bryan/aibry/projects/.validation/midnight-ink-bs-acceptance-20261121/evidence','postgres-acceptance-'+runId,'results.json');
  const acceptance=JSON.parse(fs.readFileSync(resultFile,'utf8'));
  const migrationSha=sha(path.join(repo,'docs/design-studio/migrations/006_design_studio.sql'));
  if(acceptance.status!=='PASS'||acceptance.designStudioAcceptance!==true||acceptance.runId!==runId||acceptance.checks?.length!==34||acceptance.checks.some(c=>c.status!=='PASS')||!acceptance.migrations.some(m=>m.filename==='docs/design-studio/migrations/006_design_studio.sql'&&m.sha256===migrationSha))throw Error('DESIGN_DATABASE_ACCEPTANCE_NOT_PASSED');
  const browserFile=path.join('C:/Users/bryan/aibry/projects/.validation/midnight-ink-bs-acceptance-20261121/evidence','browser-acceptance-'+browserRunId,'results.json');
  const browser=JSON.parse(fs.readFileSync(browserFile,'utf8'));
  if(browser.status!=='BROWSER_ACCEPTANCE_PASSED'||browser.mode!=='design-browser-acceptance'||browser.runId!==browserRunId||browser.browserSummary?.status!=='passed'||browser.browserSummary.infrastructureErrors!==0||browser.browserSummary.checks?.length!==6||browser.browserSummary.checks.some(c=>c.status!=='passed')||!browser.migrationHashes?.some(m=>m.name==='006_design_studio.sql'&&m.hash===migrationSha))throw Error('DESIGN_BROWSER_ACCEPTANCE_NOT_PASSED');
  const receipt={...build,status:'VALIDATION_PASSED',completedAt:new Date().toISOString(),tests:{...build.tests,postgresPassed:acceptance.checks.length,browserPassed:6,passed:build.tests.mockedPassed+build.tests.runtimePassed+acceptance.checks.length+6,failed:0},acceptanceRunId:runId,acceptanceResultsSha256:sha(resultFile),browserRunId,browserResultsSha256:sha(browserFile),migrationSha256:migrationSha};save('operator-validation.json',receipt);console.log(JSON.stringify({status:receipt.status,buildId:receipt.buildId,tests:receipt.tests,acceptanceRunId:runId,browserRunId}));
 }else throw Error('MODE_REJECTED');
}catch(error){console.log(JSON.stringify({status:'OPERATOR_VALIDATION_STOPPED',category:/^[A-Z0-9_]+$/.test(error.message)?error.message:'VALIDATION_OPERATION_FAILED'}));process.exitCode=1;}
