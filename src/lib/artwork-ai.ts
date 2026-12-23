import { z } from 'zod';
import { ApiError } from './errors';
import { bodyOperationRoute, listBodyTiers, type AiTier } from './body-studio-ai-routing';
import { BodyProviderError, generateArtwork, type GenerationInput } from './body-studio-provider';
import { bodyProviderConfiguration, claimProviderRequest, configuredBodyProvider } from './body-studio-provider-server';

/** Shared standalone artwork boundary. Callers authenticate and authorize every selected asset first. */
export type ArtworkAiInput=GenerationInput&{owner:string;tier:AiTier;requestId:string};
const requests=new Map<string,number>();
export function artworkAiCapabilities(env:Record<string,string|undefined>=process.env){
  return {...bodyProviderConfiguration(env),sizes:['1024x1024','1024x1536','1536x1024'] as const,
    tiers:listBodyTiers().map(tier=>{try{const route=bodyOperationRoute({operation:'generate',tier:tier.id,referenceIds:[]},env),provider=configuredBodyProvider(env,fetch,route);return {...tier,available:provider.capabilities.generation,provider:provider.id,references:provider.capabilities.references,transparency:provider.capabilities.transparency,planning:route.provider==='openai'};}catch{return {...tier,available:false,provider:'unavailable',references:false,transparency:false,planning:false};}})};
}
/** One explicit request, one provider call. No quotes, ledger access, retries, fallback or escalation. */
export async function runArtworkAi(input:ArtworkAiInput,env:Record<string,string|undefined>=process.env,fetcher:typeof fetch=fetch){
  z.string().uuid().parse(input.requestId);
  if(!input.owner)throw new ApiError(401,'Sign in to create artwork.');
  if(input.references.length&&!input.consent)throw new BodyProviderError('consent_required');
  if(input.size&&!['1024x1024','1024x1536','1536x1024'].includes(input.size))throw new BodyProviderError('unsupported');
  const route=bodyOperationRoute({operation:input.operation??'generate',tier:input.tier,referenceIds:input.references.map((_,index)=>String(index))},env);
  const provider=configuredBodyProvider(env,fetcher,route);
  if(!provider.capabilities.generation)throw new BodyProviderError('unavailable');
  if(input.background==='transparent'&&!provider.capabilities.transparency)throw new BodyProviderError('unsupported');
  if(input.planning&&route.provider!=='openai')throw new BodyProviderError('unsupported');
  const now=Date.now();
  for(const [key,expires] of requests)if(expires<=now)requests.delete(key);
  const key=`${input.owner}:${input.requestId}`;
  if(requests.has(key))throw new ApiError(409,'This generation request was already submitted. Review its outcome before explicitly generating again.');
  if(requests.size>=5000)throw new BodyProviderError('rate_limited','server_capacity');
  const release=claimProviderRequest(input.owner);
  requests.set(key,now+24*60*60_000);
  console.info(JSON.stringify({event:'artwork_ai_request',operation:input.operation??'generate',quality:input.tier,references:input.references.length,status:'submitted'}));
  try{
    const result=await generateArtwork(provider,input,120_000);
    console.info(JSON.stringify({event:'artwork_ai_request',status:'completed'}));
    return {...result,provider:provider.id};
  }catch(error){
    console.info(JSON.stringify({event:'artwork_ai_request',status:'failed',category:error instanceof BodyProviderError?error.category:'processing_failure',rateLimitReason:error instanceof BodyProviderError?error.rateLimitReason:undefined}));
    throw error;
  }finally{release();}
}
