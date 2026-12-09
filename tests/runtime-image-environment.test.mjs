import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {observeCapabilities,imageEnvironmentKeys} from '../scripts/runtime-image-environment.mjs';

test('stale inherited Next processed flag cannot hide runtime file settings or lose them on reset',()=>{
 const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'midnight-env-fixture-'));
 const file=path.join(fixture,'.env.production.local');
 const bytes='OPENAI_API_KEY=fixture-file-key\nBODY_STUDIO_IMAGE_PROVIDER=openai\nBODY_STUDIO_IMAGE_MODEL=gpt-image-2.6-flare\nBODY_STUDIO_STANDARD_EDIT_MAX_COST_USD=1.50\n';fs.writeFileSync(file,bytes);
 const runtimeModuleUrl=pathToFileURL(path.resolve('scripts/runtime-image-environment.mjs')).href;
 const code=`import assert from 'node:assert/strict';import env from '@next/env';import {loadRuntimeEnvironment} from ${JSON.stringify(runtimeModuleUrl)};env.loadEnvConfig(${JSON.stringify(fixture)},false);assert.equal(process.env.BODY_STUDIO_IMAGE_PROVIDER,undefined);const loaded=loadRuntimeEnvironment(${JSON.stringify(fixture)},false);assert.equal(loaded.productionFileLoaded,true);assert.equal(process.env.BODY_STUDIO_IMAGE_PROVIDER,'openai');assert.equal(process.env.BODY_STUDIO_STANDARD_EDIT_MAX_COST_USD,'1.50');assert.equal(process.env.OPENAI_API_KEY,'fixture-inherited-key');env.resetEnv();assert.equal(process.env.BODY_STUDIO_IMAGE_PROVIDER,'openai');assert.equal(process.env.BODY_STUDIO_STANDARD_EDIT_MAX_COST_USD,'1.50');assert.equal(process.env.OPENAI_API_KEY,'fixture-inherited-key');`;
 const environment={...process.env,NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',OPENAI_API_KEY:'fixture-inherited-key'};for(const key of imageEnvironmentKeys)if(key!=='OPENAI_API_KEY')delete environment[key];
 const child=spawnSync(process.execPath,['--input-type=module','-e',code],{env:environment,encoding:'utf8',timeout:15000});assert.equal(child.status,0,'isolated environment regression process must pass');assert.equal(fs.readFileSync(file,'utf8'),bytes);
 fs.unlinkSync(file);fs.rmdirSync(fixture);
});

test('capability observer preserves streamed response bytes/callbacks and emits only safe metadata',()=>{
 class Response extends EventEmitter {statusCode=200;chunks=[];write(chunk,encoding,callback){this.chunks.push(chunk);callback?.();return false;}end(chunk,encoding,callback){if(chunk)this.chunks.push(chunk);callback?.();this.emit('finish');return this;}}
 const response=new Response(),events=[];observeCapabilities({method:'GET',url:'/api/body-studio/00000000-0000-4000-8000-000000000001/capabilities?private=fixture'},response,event=>events.push(event));
 const body={provider:'openai/gpt-image-2.6-flare',capabilities:{generation:true,editing:true},premiumProvider:'openai/gpt-image-2.6-sunburst',tiers:['draft','standard','premium'].map(id=>({id,available:true})),budget:{currency:'USD',limitUsd:5,remainingUsd:5},privateFixture:'credential-fixture-not-for-logs'};const text=JSON.stringify(body);let callbacks=0;
 assert.equal(response.write(text.slice(0,30),'utf8',()=>callbacks++),false);assert.equal(response.end(text.slice(30),'utf8',()=>callbacks++),response);assert.equal(response.chunks.join(''),text);assert.equal(callbacks,2);
 assert.equal(events[0].providerIsOpenAI,true);assert.deepEqual(events[0].tiers,{draft:true,standard:true,premium:true});assert.equal('budgetValid' in events[0],false);assert.ok(!JSON.stringify(events).includes(body.privateFixture));assert.ok(!JSON.stringify(events).includes('private=fixture'));assert.ok(!JSON.stringify(events).includes('00000000-0000-4000-8000-000000000001'));
});
