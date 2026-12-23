import sharp from 'sharp';
import { normalizeBodyStudioImage, BODY_STUDIO_MAX_UPLOAD } from './body-studio-images';
import { BodyProviderError, type BodyStudioProvider } from './body-studio-provider';
import { sniffImageType } from './uploads';
const MAX_JSON=15*1024*1024;
async function bounded(response:Response,limit:number){
 if(!response.ok){await response.body?.cancel();throw new BodyProviderError(response.status===429?'rate_limited':response.status===401||response.status===403?'unavailable':'provider_failure',response.status===429?'provider_limit':undefined);}
 if(Number(response.headers.get('content-length'))>limit||!response.body)throw new BodyProviderError('invalid_output');
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>limit)throw new BodyProviderError('invalid_output');chunks.push(part.value);}}catch(error){await reader.cancel().catch(()=>undefined);throw error;}finally{reader.releaseLock();}
 return Buffer.concat(chunks);
}
async function callFal(model:'fal-ai/flux/schnell'|'fal-ai/birefnet/v2',input:unknown,key:string,signal:AbortSignal|undefined,fetcher:typeof fetch){
 const response=await fetcher('https://fal.run/'+model,{method:'POST',headers:{Authorization:'Key '+key,'Content-Type':'application/json','X-Fal-Store-IO':'0','X-Fal-Object-Lifecycle-Preference':JSON.stringify({expiration_duration_seconds:3600})},body:JSON.stringify(input),signal,redirect:'error'});
 try{return JSON.parse(new TextDecoder().decode(await bounded(response,MAX_JSON))) as Record<string,unknown>;}catch(error){if(error instanceof BodyProviderError)throw error;throw new BodyProviderError('invalid_output');}
}
/** Sync data URLs avoid persisting user images to a separate upload service. Fixed CDN allowlist only. */
export async function falImageBytes(value:unknown,signal:AbortSignal|undefined,fetcher:typeof fetch=fetch){
 if(typeof value!=='string')throw new BodyProviderError('invalid_output');
 if(value.startsWith('data:image/png;base64,')){
   const encoded=value.slice(22);if(encoded.length>14*1024*1024||encoded.length%4||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))throw new BodyProviderError('invalid_output');
   const bytes=Buffer.from(encoded,'base64');if(bytes.length>BODY_STUDIO_MAX_UPLOAD||sniffImageType(bytes)!=='image/png')throw new BodyProviderError('invalid_output');return bytes;
 }
 let url:URL;try{url=new URL(value);}catch{throw new BodyProviderError('invalid_output');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||(url.hostname!=='fal.media'&&!url.hostname.endsWith('.fal.media')))throw new BodyProviderError('invalid_output');
 const bytes=await bounded(await fetcher(url,{signal,redirect:'error'}),BODY_STUDIO_MAX_UPLOAD);
 if(sniffImageType(bytes)!=='image/png')throw new BodyProviderError('invalid_output');return bytes;
}
export function createFalDraftProvider(key:string,fetcher:typeof fetch=fetch):BodyStudioProvider {
 return {id:'fal/fal-ai/flux/schnell',capabilities:{optimization:false,generation:true,editing:false,references:false,transparency:false,masks:false,evaluation:false},async generate(input){
   if(input.references.length||input.operation&&input.operation!=='generate')throw new BodyProviderError('unsupported');
   const result=await callFal('fal-ai/flux/schnell',{prompt:input.approval.optimized,image_size:{width:768,height:768},num_images:1,num_inference_steps:4,output_format:'png',sync_mode:true,enable_safety_checker:true},key,input.signal,fetcher);
   const images=result.images;if(!Array.isArray(images)||images.length!==1)throw new BodyProviderError('invalid_output');
   const url=(images[0] as {url?:unknown})?.url;
   const bytes=await falImageBytes(url,input.signal,fetcher);
   let normalized;try{normalized=await normalizeBodyStudioImage(bytes,'image/png');}catch{throw new BodyProviderError('invalid_output');}
   return {bytes:normalized.bytes,mimeType:'image/png',provenance:'provider',evaluation:{status:'artist-review-required',findings:['Budget FLUX concept; transparency and exact reference/lettering preservation are not supported. Use local isolation or separately approved segmentation.']}};
 }};
}
export async function segmentFalArtwork(bytes:Uint8Array,key:string,signal:AbortSignal,fetcher:typeof fetch=fetch){
 if(!bytes.length||bytes.length>BODY_STUDIO_MAX_UPLOAD)throw new BodyProviderError('unsupported');
 const source=await sharp(bytes,{limitInputPixels:8_000_000}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const result=await callFal('fal-ai/birefnet/v2',{image_url:'data:image/png;base64,'+Buffer.from(bytes).toString('base64'),mask_only:true,output_mask:false,refine_foreground:false,output_format:'png',operating_resolution:'1024x1024',sync_mode:true},key,signal,fetcher);
 const image=result.image as {url?:unknown}|undefined;
 const maskBytes=await falImageBytes(image?.url,signal,fetcher);
 try{
   const mask=await sharp(maskBytes,{limitInputPixels:8_000_000}).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true});
   if(mask.info.width!==source.info.width||mask.info.height!==source.info.height)throw new Error('dimensions');
   for(let p=0;p<mask.data.length;p++)source.data[p*4+3]=Math.round(source.data[p*4+3]*mask.data[p]/255);
   const output=await sharp(source.data,{raw:{width:source.info.width,height:source.info.height,channels:4}}).png().toBuffer();
   if(output.length>BODY_STUDIO_MAX_UPLOAD)throw new Error('size');return output;
 }catch{throw new BodyProviderError('invalid_output');}
}
