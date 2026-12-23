import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { ApiError } from './errors';
import { type BodyProject } from './body-studio';
import { BODY_STUDIO_MAX_UPLOAD, normalizeBodyStudioImage } from './body-studio-images';
import { BodyProviderError, type BodyStudioProvider, type GenerationInput, type GenerationResult, unavailableProvider } from './body-studio-provider';
import { promptApprovalSchema, type PromptApproval } from './body-studio-optimizer';
import { sniffImageType } from './uploads';
import { segmentLocalArtwork } from './body-studio-local-segmentation';
import { createFalDraftProvider, segmentFalArtwork } from './body-studio-fal';
import { bodyOperationRoute, defaultBodyTier, CLOUDFLARE_IMAGE_MODEL, type AiRoute } from './body-studio-ai-routing';

const MAX_RESPONSE = 15 * 1024 * 1024;
const models = ['gpt-image-2.6-flare','gpt-image-2.6-sunburst'] as const;
const capabilities = {optimization:false,generation:true,editing:true,references:true,transparency:true,masks:false,evaluation:false};
type Environment = Record<string,string|undefined>;

/** Cloudflare's hosted Klein adapter uses a fixed model and binary multipart
 * references. Resize only temporary outbound copies; saved artwork is untouched. */
function createCloudflareProvider(account:string,credential:string,fetcher:typeof fetch):BodyStudioProvider {
  return {
    id:`cloudflare/${CLOUDFLARE_IMAGE_MODEL}`,
    capabilities:{optimization:false,generation:true,editing:true,references:true,transparency:false,masks:false,evaluation:false},
    async generate(input:GenerationInput):Promise<GenerationResult>{
      if(input.background==='transparent'||input.planning||input.references.length>4||input.references.some(bytes=>!bytes.length||bytes.length>BODY_STUDIO_MAX_UPLOAD))throw new BodyProviderError('unsupported');
      if((input.operation==='edit'||input.operation==='regenerate')&&!input.references.length)throw new BodyProviderError('unsupported');
      if(input.signal?.aborted)throw new BodyProviderError('cancelled');
      const size=input.size??'1024x1024';
      if(!['1024x1024','1024x1536','1536x1024'].includes(size))throw new BodyProviderError('unsupported');
      const [width,height]=size.split('x').map(Number);
      const form=new FormData();
      form.set('prompt',input.approval.optimized);
      form.set('width',String(width));
      form.set('height',String(height));
      for(const [i,bytes] of input.references.entries()){
        let resized:Buffer;
        try{
          const mime=sniffImageType(bytes);
          if(!mime)throw new Error('Unsupported reference');
          const normalized=await normalizeBodyStudioImage(bytes,mime);
          if(normalized.width*normalized.height>10_000_000)throw new Error('Reference too large');
          resized=await sharp(normalized.bytes,{limitInputPixels:10_000_000}).resize(496,496,{fit:'inside',withoutEnlargement:true}).flatten({background:'#ffffff'}).png().toBuffer();
        }catch{throw new BodyProviderError('unsupported');}
        form.set(`input_image_${i}`,new Blob([new Uint8Array(resized)],{type:'image/png'}),`reference-${i}.png`);
      }
      if(input.signal?.aborted)throw new BodyProviderError('cancelled');
      const response=await fetcher(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${CLOUDFLARE_IMAGE_MODEL}`,{
        method:'POST',headers:{Authorization:`Bearer ${credential}`},body:form,signal:input.signal,redirect:'error'
      });
      if(response.status===429){
        let dailyQuota=false;
        try{
          const failure=z.object({errors:z.array(z.object({code:z.union([z.number(),z.string()])}))}).safeParse(JSON.parse(new TextDecoder().decode(await boundedResponse(response,64*1024))));
          dailyQuota=failure.success&&failure.data.errors.some(error=>String(error.code)==='3036');
        }catch{/* Preserve the safe generic rate-limit error. */}
        throw new BodyProviderError('rate_limited',dailyQuota?'provider_daily_quota':'provider_limit');
      }
      await requireSuccess(response);
      let parsed:unknown;
      try{parsed=JSON.parse(new TextDecoder().decode(await boundedResponse(response,MAX_RESPONSE)));}
      catch(error){if(error instanceof BodyProviderError)throw error;throw new BodyProviderError('invalid_output');}
      const result=z.object({success:z.literal(true).optional(),result:z.object({image:z.string().min(1).max(14*1024*1024)})}).safeParse(parsed);
      if(!result.success)throw new BodyProviderError('invalid_output');
      const encoded=result.data.result.image;
      if(!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)||encoded.length%4!==0)throw new BodyProviderError('invalid_output');
      let output:Buffer;
      try{
        const bytes=Buffer.from(encoded,'base64'),mime=sniffImageType(bytes);
        if(!mime)throw new Error('Unsupported output');
        const normalized=await normalizeBodyStudioImage(bytes,mime);
        if(normalized.width!==width||normalized.height!==height)throw new Error('Unexpected dimensions');
        output=await sharp(normalized.bytes,{limitInputPixels:10_000_000}).flatten({background:'#ffffff'}).png().toBuffer();
        if(!output.length||output.length>BODY_STUDIO_MAX_UPLOAD)throw new Error('Output too large');
      }catch{throw new BodyProviderError('invalid_output');}
      return {bytes:output,mimeType:'image/png',provenance:'provider',evaluation:{status:'artist-review-required',findings:['FLUX reference edits can change unrequested colors, lines and details. Compare the result with the source. Use local background isolation for transparency.']}};
    }
  };
}

/** Deliberately fixed HTTPS destinations: a configured URL cannot exfiltrate private assets or keys. */
export function configuredBodyProvider(env:Environment=process.env,fetcher:typeof fetch=fetch,route?:AiRoute):BodyStudioProvider {
  const providerId=route?.provider??env.BODY_STUDIO_IMAGE_PROVIDER;
  if(providerId==='cloudflare'){
    const account=env.CLOUDFLARE_ACCOUNT_ID?.trim(),credential=env.CLOUDFLARE_WORKERS_AI_TOKEN?.trim();
    const model=route?.model??env.BODY_STUDIO_IMAGE_MODEL??CLOUDFLARE_IMAGE_MODEL;
    return account&&/^[a-f0-9]{32}$/i.test(account)&&credential&&model===CLOUDFLARE_IMAGE_MODEL?createCloudflareProvider(account,credential,fetcher):unavailableProvider;
  }
  if(providerId==='fal')return env.FAL_KEY?createFalDraftProvider(env.FAL_KEY,fetcher):unavailableProvider;
  if(providerId!=='openai'||!env.OPENAI_API_KEY)return unavailableProvider;
  const model=route?.model??env.BODY_STUDIO_IMAGE_MODEL??'gpt-image-2.6-flare';
  const quality=route?.quality??'low';
  if(!models.includes(model as typeof models[number]))return unavailableProvider;
  const key=env.OPENAI_API_KEY;
  return {id:`openai/${model}`,capabilities,async generate(input:GenerationInput):Promise<GenerationResult>{
    if(input.references.length>4||input.references.some(bytes=>!bytes.length||bytes.length>BODY_STUDIO_MAX_UPLOAD))throw new BodyProviderError('unsupported');
    const editing=input.operation==='edit'||input.operation==='regenerate'||input.references.length>0;
    if((input.operation==='edit'||input.operation==='regenerate')&&!input.references.length)throw new BodyProviderError('unsupported');
    const background=input.background??'transparent';
    const complexity=input.planning??(quality==='low'?'low':'medium');
    let requestBody:BodyInit;
    const requestHeaders:Record<string,string>={Authorization:`Bearer ${key}`};
    if(editing){
      const form=new FormData();form.set('model',model);form.set('prompt',input.approval.optimized);form.set('n','1');form.set('size',input.size??'1024x1024');form.set('quality',quality);form.set('complexity',complexity);form.set('background',background);form.set('output_format','png');
      for(const [i,bytes] of input.references.entries())form.append('image[]',new Blob([new Uint8Array(bytes)],{type:'image/png'}),`reference-${i}.png`);
      requestBody=form;
    }else{
      requestHeaders['Content-Type']='application/json';
      requestBody=JSON.stringify({model,prompt:input.approval.optimized,n:1,size:input.size??'1024x1024',quality,complexity,background,output_format:'png'});
    }
    const response=await fetcher(`https://api.openai.com/v1/images/${editing?'edits':'generations'}`,{method:'POST',headers:requestHeaders,body:requestBody,signal:input.signal,redirect:'error'});
    await requireSuccess(response);
    let parsed:unknown;try{parsed=JSON.parse(new TextDecoder().decode(await boundedResponse(response,MAX_RESPONSE)));}catch(error){if(error instanceof BodyProviderError)throw error;throw new BodyProviderError('invalid_output');}
    const result=z.object({data:z.array(z.object({b64_json:z.string().min(1).max(14*1024*1024)})).length(1)}).safeParse(parsed);
    if(!result.success)throw new BodyProviderError('invalid_output');
    const encoded=result.data.data[0].b64_json;
    if(!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)||encoded.length%4!==0)throw new BodyProviderError('invalid_output');
    const image=await validateProviderPng(Buffer.from(encoded,'base64'),background);
    return {bytes:image,mimeType:'image/png',provenance:'provider',evaluation:{status:'artist-review-required',findings:['AI-generated pixels may change lettering, thin lines, colors and design details. Compare with the original before use.']}};
  }};
}

async function requireSuccess(response:Response){
  if(response.ok)return;
  await response.body?.cancel();
  throw new BodyProviderError(response.status===429?'rate_limited':response.status===401||response.status===403?'unavailable':'provider_failure',response.status===429?'provider_limit':undefined);
}
export async function boundedResponse(response:Response,limit:number){
  if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw new BodyProviderError('invalid_output');}
  if(!response.body)throw new BodyProviderError('invalid_output');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw new BodyProviderError('invalid_output');chunks.push(value);}}catch(error){await reader.cancel().catch(()=>undefined);throw error;}finally{reader.releaseLock();}
  return Buffer.concat(chunks);
}
export async function validateProviderPng(bytes:Uint8Array,background:'transparent'|'opaque'|'auto'='transparent'){
  try{
    const normalized=await normalizeBodyStudioImage(bytes,'image/png');
    if(normalized.size>BODY_STUDIO_MAX_UPLOAD)throw new Error('size');
    const metadata=await sharp(normalized.bytes).metadata();
    if(background==='transparent'&&!metadata.hasAlpha)throw new Error('alpha');
    if(metadata.hasAlpha){const statistics=await sharp(normalized.bytes).stats(),alpha=statistics.channels[3];
    if(!alpha||alpha.max===0||(background==='transparent'&&alpha.min===255)||(background==='opaque'&&alpha.min!==255))throw new Error('invalid-alpha');}
    return normalized.bytes;
  }catch{throw new BodyProviderError('invalid_output');}
}

/** Mask-only segmentation keeps every source RGB sample and multiplies, never replaces, source alpha. */
export async function segmentArtwork(bytes:Uint8Array,signal:AbortSignal,env:Environment=process.env,fetcher:typeof fetch=fetch,route?:AiRoute){
  if((route?.provider??env.BODY_STUDIO_SEGMENTATION_PROVIDER)==='local')return segmentLocalArtwork(bytes,signal,fetcher);
  if((route?.provider??env.BODY_STUDIO_SEGMENTATION_PROVIDER)==='fal'){if(!env.FAL_KEY)throw new BodyProviderError('unavailable');return segmentFalArtwork(bytes,env.FAL_KEY,signal,fetcher);}
  if(env.BODY_STUDIO_SEGMENTATION_PROVIDER!=='removebg'||!env.REMOVEBG_API_KEY)throw new BodyProviderError('unavailable');
  const source=await sharp(bytes,{limitInputPixels:10_000_000}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const form=new FormData();form.set('image_file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'artwork.png');
  form.set('size','full');form.set('format','png');form.set('channels','alpha');form.set('type','graphic');form.set('crop','false');form.set('shadow_type','none');
  const response=await fetcher('https://api.remove.bg/v1.0/removebg',{method:'POST',headers:{'X-API-Key':env.REMOVEBG_API_KEY},body:form,signal,redirect:'error'});
  await requireSuccess(response);
  try{
    const maskBytes=await boundedResponse(response,BODY_STUDIO_MAX_UPLOAD);
    if(sniffImageType(maskBytes)!=='image/png')throw new BodyProviderError('invalid_output');
    const mask=await sharp(maskBytes,{limitInputPixels:10_000_000}).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true});
    if(mask.info.width!==source.info.width||mask.info.height!==source.info.height)throw new Error('dimensions');
    for(let i=0;i<mask.data.length;i++)source.data[i*4+3]=Math.round(source.data[i*4+3]*mask.data[i]/255);
    const result=await sharp(source.data,{raw:{width:source.info.width,height:source.info.height,channels:4}}).png().toBuffer();
    if(result.length>BODY_STUDIO_MAX_UPLOAD)throw new Error('size');
    return result;
  }catch(error){if(error instanceof BodyProviderError)throw error;throw new BodyProviderError('invalid_output');}
}

export function bodyProviderConfiguration(env:Environment=process.env){
  const provider=configuredBodyProvider(env);
  const segmentation=env.BODY_STUDIO_SEGMENTATION_PROVIDER==='local'||(env.BODY_STUDIO_SEGMENTATION_PROVIDER==='removebg'&&!!env.REMOVEBG_API_KEY)||(env.BODY_STUDIO_SEGMENTATION_PROVIDER==='fal'&&!!env.FAL_KEY);
  let premiumProvider='unavailable';try{const premiumRoute=bodyOperationRoute({operation:'edit',tier:'premium',referenceIds:[]},env);premiumProvider=configuredBodyProvider(env,fetch,premiumRoute).id;}catch{}
  return {provider:provider.id,capabilities:provider.capabilities,defaultTier:defaultBodyTier(env),premiumProvider,segmentationProvider:segmentation?(env.BODY_STUDIO_SEGMENTATION_PROVIDER==='local'?'local/u2netp':env.BODY_STUDIO_SEGMENTATION_PROVIDER==='fal'?'fal/birefnet-v2':'remove.bg'):'unavailable',segmentation,limits:{references:4,pixels:10_000_000,requestsPerHour:6,concurrency:1},evaluation:'artist-review-required'};
}

const windows=new Map<string,{start:number;count:number;active:boolean}>();
/** Single-runtime safety cap, backed by the existing one-process PM2 deployment; not a billing quota. */
export function claimProviderRequest(owner:string,now=Date.now()){
  for(const [key,value] of windows)if(now-value.start>=3_600_000&&!value.active)windows.delete(key);
  let value=windows.get(owner);
  if(!value){if(windows.size>=2000)throw new BodyProviderError('rate_limited','server_capacity');value={start:now,count:0,active:false};windows.set(owner,value);}
  if(value.active)throw new BodyProviderError('rate_limited','active_request');
  if(value.count>=6)throw new BodyProviderError('rate_limited','hourly_limit');
  value.count++;value.active=true;
  return ()=>{value.active=false;};
}

export const generationSelectionSchema=z.object({approvalId:z.string().uuid(),expectedVersion:z.number().int().positive(),operation:z.enum(['generate','edit','regenerate']).default('generate'),sourceAssetId:z.string().uuid().optional(),referenceIds:z.array(z.string().uuid()).max(4).default([])}).strict();
export type GenerationSelection=z.infer<typeof generationSelectionSchema>;
type Grant={owner:string;project:string;expires:number;selection:GenerationSelection;approval:PromptApproval;fingerprint:string};
const grants=new Map<string,Grant>();
export const digest=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
export function selectedAssetIds(selection:GenerationSelection){
  const ids=[...(selection.sourceAssetId?[selection.sourceAssetId]:[]),...selection.referenceIds];
  if(new Set(ids).size!==ids.length||ids.length>4)throw new ApiError(400,'Choose up to four distinct artwork/reference assets.');
  if(selection.operation!=='generate'&&!selection.sourceAssetId)throw new ApiError(400,'Select original artwork to edit or regenerate.');
  return ids;
}
export function generationFingerprint(project:BodyProject,approval:PromptApproval,selection:GenerationSelection,images:Uint8Array[]){
  return digest(JSON.stringify({version:project.version,document:project.document,approval,selection,hashes:images.map(digest)}));
}
export function issueGenerationGrant(owner:string,project:BodyProject,selection:GenerationSelection,approval:PromptApproval,images:Uint8Array[],now=Date.now()){
  for(const [id,value] of grants)if(value.expires<=now)grants.delete(id);
  if(grants.size>=2000)throw new BodyProviderError('rate_limited','server_capacity');
  if(project.version!==selection.expectedVersion)throw new ApiError(409,'Save and review the current project before approving generation.');
  const token=randomUUID();
  grants.set(token,{owner,project:project.id,selection,approval:promptApprovalSchema.parse(approval),fingerprint:generationFingerprint(project,approval,selection,images),expires:now+15*60_000});
  return token;
}
export function consumeGenerationGrant(token:string,owner:string,project:BodyProject,approval:PromptApproval,selection:GenerationSelection,images:Uint8Array[],now=Date.now()){
  const grant=grants.get(token);
  if(!grant||grant.owner!==owner||grant.project!==project.id||grant.expires<=now)throw new ApiError(409,'Generation approval expired. Review and approve again.');
  if(grant.fingerprint!==generationFingerprint(project,approval,selection,images))throw new ApiError(409,'The saved project, approval or selected assets changed. Review and approve again.');
  grants.delete(token);
  return grant;
}
