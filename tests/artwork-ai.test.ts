import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { artworkAiCapabilities, runArtworkAi } from '../src/lib/artwork-ai';
import { approveOptimization, optimizePrompt } from '../src/lib/body-studio-optimizer';
const env={BODY_STUDIO_IMAGE_PROVIDER:'openai',OPENAI_API_KEY:'fixture-only',BODY_STUDIO_AI_PRICE_VALID_UNTIL:'2000-12-07',MONTHLY_AI_BUDGET_USD:'0',BODY_STUDIO_DRAFT_GENERATE_MAX_COST_USD:'invalid'};
const approval=approveOptimization(optimizePrompt({original:'Standalone botanical tattoo with clear negative space'}));
async function fixture(){return sharp({create:{width:2,height:2,channels:4,background:{r:1,g:2,b:3,alpha:.5}}}).png().toBuffer();}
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
