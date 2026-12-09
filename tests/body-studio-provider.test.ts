import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { approveOptimization, optimizePrompt } from '../src/lib/body-studio-optimizer';
import { generateArtwork } from '../src/lib/body-studio-provider';
import { bodyProviderConfiguration, boundedResponse, claimProviderRequest, configuredBodyProvider, consumeGenerationGrant, generationSelectionSchema, issueGenerationGrant, segmentArtwork } from '../src/lib/body-studio-provider-server';
import { emptyBodyDocument, type BodyProject } from '../src/lib/body-studio';

const approval=approveOptimization(optimizePrompt({original:'A fine black botanical sprig with white interior lettering'}));
const env={BODY_STUDIO_IMAGE_PROVIDER:'openai',OPENAI_API_KEY:'fixture-only-not-a-key'};
const project:BodyProject={id:'00000000-0000-4000-8000-000000000001',title:'Fixture',version:1,document:emptyBodyDocument(),assets:[],createdAt:'',updatedAt:''};
const selection=generationSelectionSchema.parse({approvalId:'00000000-0000-4000-8000-000000000002',expectedVersion:1});
async function png(){return sharp({create:{width:2,height:2,channels:4,background:{r:30,g:70,b:90,alpha:.5}}}).png().toBuffer();}
afterEach(()=>vi.restoreAllMocks());

describe('bounded real image adapter with mocked transport',()=>{
  it('requires explicit configuration and supported model capabilities',()=>{
    expect(bodyProviderConfiguration({}).provider).toBe('unavailable');
    expect(configuredBodyProvider({...env,BODY_STUDIO_IMAGE_MODEL:'arbitrary-model'}).capabilities.generation).toBe(false);
    expect(bodyProviderConfiguration(env)).toMatchObject({provider:'openai/gpt-image-2.6-flare',capabilities:{editing:true,transparency:true,masks:false},segmentation:false});
    expect(configuredBodyProvider({...env,BODY_STUDIO_IMAGE_MODEL:'gpt-image-1.5'}).capabilities.generation).toBe(false);
  });
  it('requests one low-quality transparent PNG without leaking private context',async()=>{
    const bytes=await png(),fetcher=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:bytes.toString('base64')}]}));
    const result=await generateArtwork(configuredBodyProvider(env,fetcher),{approval,consent:true,references:[]});
    expect(result.provenance).toBe('provider');expect((await sharp(result.bytes).metadata()).hasAlpha).toBe(true);
    const [url,options]=fetcher.mock.calls[0];expect(url).toBe('https://api.openai.com/v1/images/generations');
    expect(JSON.parse(options.body)).toEqual({model:'gpt-image-2.6-flare',prompt:approval.optimized,n:1,size:'1024x1024',quality:'low',complexity:'low',background:'transparent',output_format:'png'});
    expect(options.redirect).toBe('error');expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('uses explicit images for edits and never falls back to generation',async()=>{
    const bytes=await png(),fetcher=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:bytes.toString('base64')}]}));
    await generateArtwork(configuredBodyProvider(env,fetcher),{approval,consent:true,references:[bytes],operation:'edit'});
    expect(fetcher.mock.calls[0][0]).toBe('https://api.openai.com/v1/images/edits');
    const form=fetcher.mock.calls[0][1].body as FormData;expect(form.getAll('image[]')).toHaveLength(1);expect(form.get('prompt')).toBe(approval.optimized);expect(form.get('model')).toBe('gpt-image-2.6-flare');expect(form.get('background')).toBe('transparent');expect(form.get('output_format')).toBe('png');expect(form.get('quality')).toBe('low');expect(form.get('size')).toBe('1024x1024');
    await expect(generateArtwork(configuredBodyProvider(env,fetcher),{approval,consent:true,references:[],operation:'edit'})).rejects.toMatchObject({category:'unsupported'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('uses an explicitly selected current Sunburst model and approved premium quality',async()=>{
    const bytes=await png(),fetcher=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:bytes.toString('base64')}]}));
    await generateArtwork(configuredBodyProvider(env,fetcher,{provider:'openai',model:'gpt-image-2.6-sunburst',quality:'high'}),{approval,consent:true,references:[]});
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({model:'gpt-image-2.6-sunburst',quality:'high',background:'transparent',output_format:'png'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([[429,'rate_limited'],[401,'unavailable'],[503,'provider_failure']] as const)('classifies HTTP %s without exposing its body or retrying',async(status,category)=>{
    const fetcher=vi.fn().mockResolvedValue(new Response('private provider response',{status}));
    await expect(generateArtwork(configuredBodyProvider(env,fetcher),{approval,consent:true,references:[]})).rejects.toMatchObject({message:category});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('rejects invalid image bytes, URL responses, no alpha and oversized transport',async()=>{
    for(const data of [{data:[{b64_json:'cHJpdmF0ZQ=='}]},{data:[{url:'https://untrusted.example/private'}]}]){
      const fetcher=vi.fn().mockResolvedValue(Response.json(data));
      await expect(generateArtwork(configuredBodyProvider(env,fetcher),{approval,consent:true,references:[]})).rejects.toMatchObject({category:'invalid_output'});
    }
    const bytes=await sharp({create:{width:2,height:2,channels:3,background:'white'}}).png().toBuffer();
    await expect(generateArtwork(configuredBodyProvider(env,vi.fn().mockResolvedValue(Response.json({data:[{b64_json:bytes.toString('base64')}]}))),{approval,consent:true,references:[]})).rejects.toMatchObject({category:'invalid_output'});
    await expect(boundedResponse(new Response('12345'),4)).rejects.toMatchObject({category:'invalid_output'});
  });
  it('requires consent before the mocked network boundary',async()=>{
    const fetcher=vi.fn();await expect(generateArtwork(configuredBodyProvider(env,fetcher),{approval,consent:false,references:[]})).rejects.toMatchObject({category:'consent_required'});expect(fetcher).not.toHaveBeenCalled();
  });
  it('bounds timeout even when a transport ignores AbortSignal',async()=>{
    const fetcher=vi.fn(()=>new Promise<Response>(()=>undefined));
    await expect(generateArtwork(configuredBodyProvider(env,fetcher),{approval,consent:true,references:[]},5)).rejects.toMatchObject({category:'timeout'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('mask-only provider segmentation',()=>{
  it('composites multicolor mask regions using untouched source RGB and existing alpha',async()=>{
    const original=Buffer.from([10,20,30,255,200,210,220,128,250,251,252,255,1,2,3,0]);
    const source=await sharp(original,{raw:{width:2,height:2,channels:4}}).png().toBuffer();
    const mask=await sharp(Buffer.from([255,128,0,255]),{raw:{width:2,height:2,channels:1}}).png().toBuffer();
    const fetcher=vi.fn().mockResolvedValue(new Response(new Uint8Array(mask)));
    const result=await segmentArtwork(source,new AbortController().signal,{BODY_STUDIO_SEGMENTATION_PROVIDER:'removebg',REMOVEBG_API_KEY:'fixture-only'},fetcher);
    const rgba=await sharp(result).ensureAlpha().raw().toBuffer();
    expect([...rgba]).toEqual([10,20,30,255,200,210,220,64,250,251,252,0,1,2,3,0]);
    expect(await sharp(source).raw().toBuffer()).toEqual(original);
    const form=fetcher.mock.calls[0][1].body as FormData;expect(form.get('channels')).toBe('alpha');expect(form.get('crop')).toBe('false');expect(form.get('type')).toBe('graphic');
  });
  it('rejects mismatched mask dimensions instead of scaling or guessing the subject',async()=>{
    const mask=await sharp({create:{width:1,height:1,channels:3,background:'white'}}).png().toBuffer();
    await expect(segmentArtwork(await png(),new AbortController().signal,{BODY_STUDIO_SEGMENTATION_PROVIDER:'removebg',REMOVEBG_API_KEY:'fixture-only'},vi.fn().mockResolvedValue(new Response(new Uint8Array(mask))))).rejects.toMatchObject({category:'invalid_output'});
  });
  it('rejects a JPEG mask even when it decodes to matching dimensions',async()=>{
    const mask=await sharp({create:{width:2,height:2,channels:3,background:'white'}}).jpeg().toBuffer();
    await expect(segmentArtwork(await png(),new AbortController().signal,{BODY_STUDIO_SEGMENTATION_PROVIDER:'removebg',REMOVEBG_API_KEY:'fixture-only'},vi.fn().mockResolvedValue(new Response(new Uint8Array(mask))))).rejects.toMatchObject({category:'invalid_output'});
  });
});

describe('owner-scoped bounded approval and request controls',()=>{
  it('binds immutable saved version, document, approval and reference hashes with one use',()=>{
    const grant=issueGenerationGrant('owner-a',project,selection,approval,[new Uint8Array([1])]);
    expect(()=>consumeGenerationGrant(grant,'owner-b',project,approval,selection,[new Uint8Array([1])])).toThrow('expired');
    expect(()=>consumeGenerationGrant(grant,'owner-a',{...project,version:2},approval,selection,[new Uint8Array([1])])).toThrow('changed');
    expect(()=>consumeGenerationGrant(grant,'owner-a',project,approval,selection,[new Uint8Array([2])])).toThrow('changed');
    expect(consumeGenerationGrant(grant,'owner-a',project,approval,selection,[new Uint8Array([1])]).approval).toEqual(approval);
    expect(()=>consumeGenerationGrant(grant,'owner-a',project,approval,selection,[new Uint8Array([1])])).toThrow('expired');
  });
  it('requires matching saved version and expires review grants',()=>{
    expect(()=>issueGenerationGrant('owner-a',{...project,version:2},selection,approval,[])).toThrow('Save and review');
    const grant=issueGenerationGrant('owner-a',project,selection,approval,[],0);
    expect(()=>consumeGenerationGrant(grant,'owner-a',project,approval,selection,[],900001)).toThrow('expired');
  });
  it('allows only one active request and six attempts per owner per hour',()=>{
    const release=claimProviderRequest('rate-fixture',0);
    expect(()=>claimProviderRequest('rate-fixture',1)).toThrow('rate_limited');release();
    for(let i=1;i<6;i++)claimProviderRequest('rate-fixture',i)();
    expect(()=>claimProviderRequest('rate-fixture',10)).toThrow('rate_limited');
    claimProviderRequest('rate-fixture',3_600_001)();
  });
});
