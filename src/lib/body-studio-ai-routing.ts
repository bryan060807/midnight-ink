import { createHash } from 'node:crypto';
import { ApiError } from './errors';
export type AiOperation='generate'|'edit'|'regenerate'|'isolate';
export type AiTier='draft'|'standard'|'premium';
export type AiSelection={operation:AiOperation;tier:AiTier;sourceAssetId?:string;referenceIds:string[]};
export type AiRoute={provider:'openai'|'fal'|'removebg'|'local'|'cloudflare';model:string;quality:'low'|'medium'|'high'};
export type AiQuote=AiRoute&{tier:AiTier;operation:AiOperation;estimatedMaxCostUsd:number;quoteId:string;currency:'USD';priceValidUntil:string;reconciliation:'operator-evidence-required'};
export const CLOUDFLARE_IMAGE_MODEL='@cf/black-forest-labs/flux-2-klein-4b';
type Env=Record<string,string|undefined>;
export function listBodyTiers(){return [{id:'draft' as const,label:'Draft'},{id:'standard' as const,label:'Standard'},{id:'premium' as const,label:'Premium'}];}
export function defaultBodyTier(env:Env=process.env):AiTier {if(env.BODY_STUDIO_IMAGE_PROVIDER==='cloudflare')return 'standard';const tier=env.AI_DEFAULT_TIER??'draft';return tier==='premium'?'premium':tier==='standard'?'standard':'draft';}
/** Explicit provider selection only. Never fall back or escalate on failure. */
export function bodyOperationRoute(input:AiSelection,env:Env=process.env):AiRoute {
 const provider=input.operation==='isolate'?env.BODY_STUDIO_SEGMENTATION_PROVIDER:env.BODY_STUDIO_IMAGE_PROVIDER==='cloudflare'?'cloudflare':input.tier==='premium'?(env.BODY_STUDIO_PREMIUM_PROVIDER??env.BODY_STUDIO_IMAGE_PROVIDER):env.BODY_STUDIO_IMAGE_PROVIDER;
 const quality=input.tier==='premium'?'high':input.tier==='standard'?'medium':'low';
 if(input.operation==='isolate'){
   if(provider==='local')return {provider,model:'u2netp',quality:'low'};
   if(provider==='fal')return {provider,model:'fal-ai/birefnet/v2',quality:'low'};
   if(provider==='removebg')return {provider,model:'remove.bg/graphic-alpha',quality:'low'};
   throw new ApiError(503,'Configure a supported segmentation provider; local isolation remains free.');
 }
 if(provider==='cloudflare'){
   if(input.tier!=='standard')throw new ApiError(400,'FLUX.2 Klein uses one fixed quality. Select Standard.');
   if((env.BODY_STUDIO_IMAGE_MODEL??CLOUDFLARE_IMAGE_MODEL)!==CLOUDFLARE_IMAGE_MODEL)throw new ApiError(503,'The configured Cloudflare image model is not verified by this adapter.');
   return {provider,model:CLOUDFLARE_IMAGE_MODEL,quality:'medium'};
 }
 if(provider==='fal'){
   if(input.operation!=='generate'||input.referenceIds.length||input.sourceAssetId)throw new ApiError(400,'The FLUX schnell adapter generates concepts without references. Choose an explicitly configured editing provider; no automatic escalation occurs.');
   if(input.tier!=='draft')throw new ApiError(400,'FLUX schnell is available at Draft quality only. Select another provider explicitly for refinement.');
   return {provider,model:'fal-ai/flux/schnell',quality:'low'};
 }
 if(provider==='openai'){
   const model=(input.tier==='premium'?env.BODY_STUDIO_PREMIUM_MODEL:env.BODY_STUDIO_IMAGE_MODEL)||'gpt-image-2.6-flare';
   // Retired / imminent-retirement IDs are deliberately excluded from new requests.
   if(!['gpt-image-2.6-flare','gpt-image-2.6-sunburst'].includes(model))throw new ApiError(503,'The configured image model is not verified by this adapter. Review model availability before activation.');
   return {provider,model,quality};
 }
 throw new ApiError(503,'Configure an image provider; the local editor remains free and fully available.');
}
/** Historical ledger tooling only. Runtime requests use bodyOperationRoute and never require a quote. */
export function quoteBodyOperation(input:AiSelection,env:Env=process.env,now=Date.now()):AiQuote {
 if(!['draft','standard','premium'].includes(input.tier)||!['generate','edit','regenerate','isolate'].includes(input.operation))throw new ApiError(400,'Choose a supported operation and tier.');
 const route=bodyOperationRoute(input,env);
 if(route.provider==='local'){const quoteId=createHash('sha256').update(JSON.stringify({input,...route,estimatedMaxCostUsd:0})).digest('hex');return {...route,tier:input.tier,operation:input.operation,estimatedMaxCostUsd:0,quoteId,currency:'USD',priceValidUntil:'local-no-provider-charge',reconciliation:'operator-evidence-required'};}
 const key='BODY_STUDIO_'+input.tier.toUpperCase()+'_'+input.operation.toUpperCase()+'_MAX_COST_USD';
 const raw=env[key];const amount=raw===undefined?NaN:Number(raw);
 const expiry=Date.parse(env.BODY_STUDIO_AI_PRICE_VALID_UNTIL??'');
 if(!Number.isFinite(amount)||amount<=0||amount>100||!Number.isFinite(expiry)||expiry<=now||expiry>now+31*86400_000)throw new ApiError(503,'Paid operations are locked until an operator verifies an all-input cost ceiling and a price expiry within 31 days.');
 const estimatedMaxCostUsd=Math.ceil(amount*1_000_000)/1_000_000;
 const quoteId=createHash('sha256').update(JSON.stringify({input,...route,estimatedMaxCostUsd,expiry})).digest('hex');
 return {...route,tier:input.tier,operation:input.operation,estimatedMaxCostUsd,quoteId,currency:'USD',priceValidUntil:new Date(expiry).toISOString(),reconciliation:'operator-evidence-required'};
}
