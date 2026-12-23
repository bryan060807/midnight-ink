import { describe, expect, it, vi } from 'vitest';
import { BodyProviderError, generateArtwork } from '../src/lib/body-studio-provider';
import { claimProviderRequest, configuredBodyProvider } from '../src/lib/body-studio-provider-server';
import { createFalDraftProvider } from '../src/lib/body-studio-fal';
import { approveOptimization, optimizePrompt } from '../src/lib/body-studio-optimizer';

const approval=approveOptimization(optimizePrompt({original:'A simple blackwork rose'}));
const input={approval,consent:true,references:[]};

function reasonOf(action:()=>unknown){
 try{action();}catch(error){
  expect(error).toBeInstanceOf(BodyProviderError);
  if(error instanceof BodyProviderError)return error;
  throw error;
 }
 throw new Error('Expected the request guard to reject');
}

describe('image request limit diagnostics',()=>{
 it('distinguishes the active request from the hourly limit without changing either guard',()=>{
  const owner='rate-limit-regression-active';
  const now=Date.now();
  const release=claimProviderRequest(owner,now);
  try{
   const e=reasonOf(()=>claimProviderRequest(owner,now));
   expect(e.category).toBe('rate_limited');
   expect(e.rateLimitReason).toBe('active_request');
   expect(e.rateLimitMessage()).toContain('running');
  }finally{release();}
  for(let i=1;i<6;i++)claimProviderRequest(owner,now)();
  const e=reasonOf(()=>claimProviderRequest(owner,now));
  expect(e.rateLimitReason).toBe('hourly_limit');
  expect(e.rateLimitMessage()).toContain('six-request-per-hour');
  claimProviderRequest(owner,now+3_600_000)();
 });
 it('identifies mocked OpenAI 429 as provider rejection rather than concurrency',async()=>{
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({error:{code:'insufficient_quota'}}),{status:429}));
  const provider=configuredBodyProvider({BODY_STUDIO_IMAGE_PROVIDER:'openai',OPENAI_API_KEY:'mock-test-key'},fetcher);
  await expect(generateArtwork(provider,input)).rejects.toMatchObject({category:'rate_limited',rateLimitReason:'provider_limit'});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('identifies mocked fal 429 as provider rejection with no retry',async()=>{
  const fetcher=vi.fn(async()=>new Response('{}',{status:429}));
  const provider=createFalDraftProvider('mock-test-key',fetcher);
  await expect(generateArtwork(provider,input)).rejects.toMatchObject({category:'rate_limited',rateLimitReason:'provider_limit'});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('uses accurate safe text for provider rejection, capacity and unknown limits',()=>{
  const provider=new BodyProviderError('rate_limited','provider_limit').rateLimitMessage();
  expect(provider).toContain('HTTP 429');
  expect(provider).toContain('credits');
  expect(provider).not.toContain('running');
  expect(new BodyProviderError('rate_limited','server_capacity').rateLimitMessage()).toContain('capacity');
  expect(new BodyProviderError('rate_limited').rateLimitMessage()).not.toContain('running');
 });
});
