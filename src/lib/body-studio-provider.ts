import { promptApprovalSchema, type PromptApproval } from './body-studio-optimizer';
export type ProviderCapabilities={optimization:boolean;generation:boolean;editing:boolean;references:boolean;transparency:boolean;masks:boolean;evaluation:boolean};
export type GenerationInput={approval:PromptApproval;consent:boolean;references:Uint8Array[];operation?:'generate'|'edit'|'regenerate';size?:'1024x1024'|'1024x1536'|'1536x1024';background?:'transparent'|'opaque'|'auto';planning?:'low'|'medium'|'high';signal?:AbortSignal};
export type GenerationResult={bytes:Uint8Array;mimeType:'image/png';provenance:'demo'|'provider';evaluation:{status:'artist-review-required';findings:string[]}};
export interface BodyStudioProvider {id:string;capabilities:ProviderCapabilities;generate(input:GenerationInput):Promise<GenerationResult>}
export type ImageRateLimitReason='active_request'|'hourly_limit'|'server_capacity'|'provider_limit'|'provider_daily_quota';
export class BodyProviderError extends Error {
 constructor(public readonly category:'unavailable'|'approval_required'|'consent_required'|'unsupported'|'cancelled'|'timeout'|'provider_failure'|'rate_limited'|'invalid_output',public readonly rateLimitReason?:ImageRateLimitReason){super(category);this.name='BodyProviderError';}
 rateLimitMessage(){
  switch(this.rateLimitReason){
   case 'active_request':return 'Another image request is running in Midnight Ink. Wait for it to finish, then review My Designs before trying again.';
   case 'hourly_limit':return 'Midnight Ink’s six-request-per-hour safety limit has been reached. Wait for the limit to reset before trying again.';
   case 'server_capacity':return 'Midnight Ink is temporarily at its request capacity. Wait before trying again.';
   case 'provider_daily_quota':return 'Cloudflare Workers AI reached its daily free allocation. Try again after 00:00 UTC. No automatic retry or paid fallback was sent.';
   case 'provider_limit':return 'The image provider rejected the request (HTTP 429). Check your provider rate limits, available credits, billing or usage quota. No automatic retry was sent.';
   default:return 'An image request limit was reached. Check your provider usage and try again later. No automatic retry was sent.';
  }
 }
}
export const unavailableProvider:BodyStudioProvider={id:'unavailable',capabilities:{optimization:false,generation:false,editing:false,references:false,transparency:false,masks:false,evaluation:false},async generate(){throw new BodyProviderError('unavailable');}};
/** Explicit test/demo adapter accepts only caller-supplied fixture bytes. Never selected by runtime configuration. */
export function createDemoProvider(fixture:Uint8Array):BodyStudioProvider {return {id:'demo-fixture',capabilities:{optimization:false,generation:true,editing:false,references:false,transparency:true,masks:false,evaluation:false},async generate(input){if(input.signal?.aborted)throw new BodyProviderError('cancelled');return {bytes:fixture,mimeType:'image/png',provenance:'demo',evaluation:{status:'artist-review-required',findings:['Demonstration fixture; no AI generation or reference comparison was performed.']}};}};}
/** No automatic retries: ambiguous paid/provider outcomes require explicit artist retry. */
export async function generateArtwork(provider:BodyStudioProvider,input:GenerationInput,timeoutMs=60_000):Promise<GenerationResult>{
 if(!input.approval?.approved)throw new BodyProviderError('approval_required');
 if(!promptApprovalSchema.safeParse(input.approval).success)throw new BodyProviderError('approval_required');
 if(!input.approval.optimized.trim())throw new BodyProviderError('approval_required');
 if(!provider.capabilities.generation)throw new BodyProviderError('unavailable');
 if(!input.consent&&provider.id!=='demo-fixture')throw new BodyProviderError('consent_required');
 if(input.references.length&&!provider.capabilities.references)throw new BodyProviderError('unsupported');
 if(input.signal?.aborted)throw new BodyProviderError('cancelled');
 const controller=new AbortController();
 const onAbort=()=>controller.abort();input.signal?.addEventListener('abort',onAbort,{once:true});
 const abortPromise=new Promise<never>((_,reject)=>controller.signal.addEventListener('abort',()=>reject(new BodyProviderError(input.signal?.aborted?'cancelled':'timeout')),{once:true}));
 const timer=setTimeout(()=>controller.abort(),Math.max(1,Math.min(timeoutMs,120_000)));
 try{return await Promise.race([provider.generate({...input,signal:controller.signal}),abortPromise]);}
 catch(e){if(e instanceof BodyProviderError)throw e;throw new BodyProviderError('provider_failure');}
 finally{clearTimeout(timer);input.signal?.removeEventListener('abort',onAbort);}
}
