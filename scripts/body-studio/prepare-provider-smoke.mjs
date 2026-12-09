import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const workspace=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
/** Preparation only. This module never loads secrets, opens a database, or performs network I/O. */
export function prepareProviderSmoke(){
  const request={model:'gpt-image-2.6-flare',prompt:'A single black botanical sprig with three leaves, crisp simple linework, no text, isolated on a fully transparent background.',n:1,size:'1024x1024',quality:'low',complexity:'low',background:'transparent',output_format:'png'};
  const promptBytes=Buffer.byteLength(request.prompt,'utf8');
  if(promptBytes>1024||request.n!==1||request.quality!=='low')throw new Error('smoke_preflight_rejected');
  return {
    schemaVersion:1,operation:'synthetic-generation',provider:'openai',endpoint:'https://api.openai.com/v1/images/generations',
    request,promptBytes,referenceCount:0,requestSha256:createHash('sha256').update(JSON.stringify(request)).digest('hex'),
    maximumApprovedUsd:.10,
    pricing:{currency:'USD',imageOutputTokensEstimate:823,imageOutputUsdEstimate:.02469,textInputUsdPerMillionTokens:5,imageInputUsdPerMillionTokens:8,imageOutputUsdPerMillionTokens:30,verifiedMaximumUsd:null,maximumVerified:false,transparentSurcharge:'not separately specified in reviewed documentation',providerEnforcedDollarCap:false},
    outputLimits:{transportBytes:15*1024*1024,imageBytes:10*1024*1024,expectedWidth:1024,expectedHeight:1024,alphaRequired:true,timeoutMs:120000},
    execution:{status:'blocked',reason:'The official calculator provides an estimate, not a verified maximum charge. The Images API exposes no per-request maximum token or dollar parameter. Do not send a paid request under a strict verified-maximum requirement until that gap is resolved.',networkRequestsSent:0,automaticRetries:false},
    evidenceSources:['https://developers.openai.com/api/docs/models/gpt-image-2.6-flare','https://developers.openai.com/api/docs/guides/image-generation#calculating-costs','https://developers.openai.com/api/reference/resources/images/methods/generate','https://developers.openai.com/api/docs/deprecations'],
  };
}
export function writeProviderSmokePlan(path){
  const target=resolve(path),inside=relative(workspace,target);
  if(!inside||inside.startsWith('..')||isAbsolute(inside)||!target.endsWith('.json'))throw new Error('smoke_evidence_path_rejected');
  writeFileSync(target,JSON.stringify(prepareProviderSmoke(),null,2)+'\n',{flag:'wx',encoding:'utf8'});
  return {prepared:true,execution:'blocked',networkRequestsSent:0};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.includes('--execute'))throw new Error('paid_smoke_blocked_unverified_maximum');
  const output=process.argv.find(value=>value.startsWith('--evidence='))?.slice('--evidence='.length);
  console.log(JSON.stringify(output?writeProviderSmokePlan(output):prepareProviderSmoke()));
}
