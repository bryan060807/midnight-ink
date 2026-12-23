import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { artworkAiCapabilities, runArtworkAi } from '../src/lib/artwork-ai';
import { approveOptimization, optimizePrompt } from '../src/lib/body-studio-optimizer';
const env={BODY_STUDIO_IMAGE_PROVIDER:'openai',OPENAI_API_KEY:'fixture-only',BODY_STUDIO_AI_PRICE_VALID_UNTIL:'2000-12-07',MONTHLY_AI_BUDGET_USD:'0',BODY_STUDIO_DRAFT_GENERATE_MAX_COST_USD:'invalid'};
const approval=approveOptimization(optimizePrompt({original:'Standalone botanical tattoo with clear negative space'}));
async function fixture(){return sharp({create:{width:2,height:2,channels:4,background:{r:1,g:2,b:3,alpha:.5}}}).png().toBuffer();}
describe('Cloudflare FLUX.2 Klein with mocked transport',()=>{
 const cfEnv={BODY_STUDIO_IMAGE_PROVIDER:'cloudflare',BODY_STUDIO_IMAGE_MODEL:'@cf/black-forest-labs/flux-2-klein-4b',BODY_STUDIO_PREMIUM_PROVIDER:'openai',CLOUDFLARE_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',CLOUDFLARE_WORKERS_AI_TOKEN:'fixture-only'};
 const makeInput=()=>({owner:randomUUID(),requestId:randomUUID(),approval,consent:true,references:[] as Uint8Array[],tier:'standard' as const,background:'opaque' as const,size:'1024x1024' as const});
 const jpeg=()=>sharp({create:{width:1024,height:1024,channels:3,background:'white'}}).jpeg().toBuffer();
 it('exposes Standard only, with editing but without native transparency or planning, and never selects configured premium OpenAI',()=>{
  const capabilities=artworkAiCapabilities(cfEnv);
  expect(capabilities.provider).toBe('cloudflare/@cf/black-forest-labs/flux-2-klein-4b');
  expect(capabilities.defaultTier).toBe('standard');
  expect(capabilities.premiumProvider).toBe('unavailable');
  expect(capabilities.tiers.filter(tier=>tier.available)).toEqual([expect.objectContaining({id:'standard',references:true,transparency:false,planning:false})]);
  expect(artworkAiCapabilities({...cfEnv,CLOUDFLARE_WORKERS_AI_TOKEN:undefined}).tiers.every(tier=>!tier.available)).toBe(true);
  expect(artworkAiCapabilities({...cfEnv,BODY_STUDIO_IMAGE_MODEL:'arbitrary-model'}).tiers.every(tier=>!tier.available)).toBe(true);
 });
 it('generates exactly once over multipart and normalizes JPEG output to PNG',async()=>{
  const bytes=await jpeg(),fetcher=vi.fn().mockImplementation(async()=>Response.json({success:true,result:{image:bytes.toString('base64')}}));
  const input=makeInput();
  const result=await runArtworkAi(input,cfEnv,fetcher);
  const [url,options]=fetcher.mock.calls[0];
  expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/run/@cf/black-forest-labs/flux-2-klein-4b');
  expect(options.redirect).toBe('error');
  const form=options.body as FormData;
  expect(form.get('prompt')).toBe(approval.optimized);
  expect(form.get('width')).toBe('1024');expect(form.get('height')).toBe('1024');
  expect(form.get('input_image_0')).toBeNull();expect(form.get('steps')).toBeNull();
  expect(result.provider).toBe('cloudflare/@cf/black-forest-labs/flux-2-klein-4b');
  expect(await sharp(result.bytes).metadata()).toMatchObject({format:'png',width:1024,height:1024,hasAlpha:false});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('resizes temporary binary reference copies in index order, preserving original bytes',async()=>{
  const src=await sharp({create:{width:1200,height:800,channels:4,background:{r:0,g:0,b:0,alpha:.5}}}).png().toBuffer();
  const original=Buffer.from(src),bytes=await jpeg(),fetcher=vi.fn().mockImplementation(async()=>Response.json({result:{image:bytes.toString('base64')}}));
  await runArtworkAi({...makeInput(),operation:'edit',references:[src,src]},cfEnv,fetcher);
  const form=fetcher.mock.calls[0][1].body as FormData;
  for(const i of [0,1]){
   const part=form.get('input_image_'+i);
   expect(part).toBeInstanceOf(Blob);
   const metadata=await sharp(Buffer.from(await (part as Blob).arrayBuffer())).metadata();
   expect(metadata.format).toBe('png');expect(metadata.hasAlpha).toBe(false);
   expect(Math.max(metadata.width!,metadata.height!)).toBe(496);
   expect(metadata.width).toBeGreaterThan(metadata.height!);
  }
  expect(src).toEqual(original);
  expect(form.get('input_image_2')).toBeNull();
 });
 it('fails closed before transport on consent, unsupported controls, missing references and premium escalation',async()=>{
  const fetcher=vi.fn();
  await expect(runArtworkAi({...makeInput(),consent:false},cfEnv,fetcher)).rejects.toMatchObject({category:'consent_required'});
  await expect(runArtworkAi({...makeInput(),background:'transparent'},cfEnv,fetcher)).rejects.toMatchObject({category:'unsupported'});
  await expect(runArtworkAi({...makeInput(),planning:'high'},cfEnv,fetcher)).rejects.toMatchObject({category:'unsupported'});
  await expect(runArtworkAi({...makeInput(),operation:'edit'},cfEnv,fetcher)).rejects.toMatchObject({category:'unsupported'});
  await expect(runArtworkAi({...makeInput(),tier:'premium'},cfEnv,fetcher)).rejects.toMatchObject({status:400});
  expect(fetcher).not.toHaveBeenCalled();
 });
 it.each([[3036,'provider_daily_quota'],[3040,'provider_limit']] as const)('classifies Cloudflare 429 code %s and does not retry',async(code,reason)=>{
  const fetcher=vi.fn().mockImplementation(async()=>Response.json({success:false,errors:[{code,message:'private provider details'}]},{status:429}));
  const input=makeInput();
  await expect(runArtworkAi(input,cfEnv,fetcher)).rejects.toMatchObject({category:'rate_limited',rateLimitReason:reason});
  await expect(runArtworkAi(input,cfEnv,fetcher)).rejects.toMatchObject({status:409});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('rejects untrusted URL output, incorrect dimensions and malformed bytes',async()=>{
  const tiny=await fixture();
  for(const result of [{url:'https://untrusted.example/image.png'},{image:tiny.toString('base64')},{image:'YWJjZA=='}]){
   const fetcher=vi.fn().mockImplementation(async()=>Response.json({success:true,result}));
   await expect(runArtworkAi(makeInput(),cfEnv,fetcher)).rejects.toMatchObject({category:'invalid_output'});
   expect(fetcher).toHaveBeenCalledTimes(1);
  }
 });
});

describe('shared standalone artwork requests with mocked transport',()=>{
 it('ignores exhausted legacy budget and expired price policy for capabilities and generation',async()=>{
  expect(artworkAiCapabilities(env).tiers.every(tier=>tier.available)).toBe(true);
  const png=await fixture(),fetcher=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:png.toString('base64')}]}));
  const input={owner:randomUUID(),requestId:randomUUID(),approval,consent:true,references:[],tier:'draft' as const,size:'1024x1536' as const};
  const result=await runArtworkAi(input,env,fetcher);
  expect(result.provider).toBe('openai/gpt-image-2.6-flare');expect((await sharp(result.bytes).metadata()).hasAlpha).toBe(true);
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({size:'1024x1536',quality:'low',n:1});
  await expect(runArtworkAi(input,env,fetcher)).rejects.toMatchObject({status:409});expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('supports explicitly consented references at draft quality without escalation',async()=>{
  const png=await fixture(),fetcher=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:png.toString('base64')}]}));
  const input={owner:randomUUID(),requestId:randomUUID(),approval,consent:false,references:[png],tier:'draft' as const};
  await expect(runArtworkAi(input,env,fetcher)).rejects.toMatchObject({category:'consent_required'});expect(fetcher).not.toHaveBeenCalled();
  await runArtworkAi({...input,consent:true},env,fetcher);expect(fetcher.mock.calls[0][0]).toContain('/images/edits');expect((fetcher.mock.calls[0][1].body as FormData).get('quality')).toBe('low');
 });
 it('passes explicit high planning and opaque background through the configured provider',async()=>{
  const png=await sharp({create:{width:2,height:2,channels:3,background:'white'}}).png().toBuffer(),fetcher=vi.fn().mockImplementation(async()=>Response.json({data:[{b64_json:png.toString('base64')}]}));
  const input={owner:randomUUID(),requestId:randomUUID(),approval,consent:true,references:[],tier:'premium' as const,background:'opaque' as const,planning:'high' as const};
  const result=await runArtworkAi(input,env,fetcher);expect(result.provider).toContain('openai/');expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({quality:'high',complexity:'high',background:'opaque',n:1});
  await runArtworkAi({...input,requestId:randomUUID(),references:[png],operation:'edit'},env,fetcher);const form=fetcher.mock.calls[1][1].body as FormData;expect(form.get('complexity')).toBe('high');expect(form.get('background')).toBe('opaque');
 });
 it('does not retry failed provider requests and protects duplicate ambiguous submissions',async()=>{
  const fetcher=vi.fn().mockRejectedValue(new Error('private provider message'));
  const input={owner:randomUUID(),requestId:randomUUID(),approval,consent:true,references:[],tier:'standard' as const};
  await expect(runArtworkAi(input,env,fetcher)).rejects.toMatchObject({category:'provider_failure'});
  await expect(runArtworkAi(input,env,fetcher)).rejects.toMatchObject({status:409});expect(fetcher).toHaveBeenCalledTimes(1);
 });
});
