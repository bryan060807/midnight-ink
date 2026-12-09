import sharp from 'sharp';
import { BodyProviderError } from './body-studio-provider';
import { BODY_STUDIO_MAX_UPLOAD } from './body-studio-images';
import { sniffImageType } from './uploads';
/** Optional operator-managed local inference. Fixed loopback only, no URL configuration or credential. */
export async function segmentLocalArtwork(bytes:Uint8Array,signal:AbortSignal,fetcher:typeof fetch=fetch){
 if(bytes.length>BODY_STUDIO_MAX_UPLOAD||sniffImageType(bytes)!=='image/png')throw new BodyProviderError('unsupported');
 const source=await sharp(bytes,{limitInputPixels:8_000_000}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const response=await fetcher('http://127.0.0.1:8199/segment',{method:'POST',headers:{'Content-Type':'image/png'},body:new Uint8Array(bytes),signal,redirect:'error'});
 if(!response.ok){await response.body?.cancel();throw new BodyProviderError(response.status===429?'rate_limited':'unavailable');}
 if(!response.body||Number(response.headers.get('content-length'))>BODY_STUDIO_MAX_UPLOAD)throw new BodyProviderError('invalid_output');
 const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>BODY_STUDIO_MAX_UPLOAD)throw new BodyProviderError('invalid_output');parts.push(part.value);}}catch(error){await reader.cancel().catch(()=>undefined);throw error;}finally{reader.releaseLock();}
 try{const maskBytes=Buffer.concat(parts);if(sniffImageType(maskBytes)!=='image/png')throw new Error('format');const mask=await sharp(maskBytes,{limitInputPixels:8_000_000}).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true});if(mask.info.width!==source.info.width||mask.info.height!==source.info.height)throw new Error('dimensions');for(let p=0;p<mask.data.length;p++)source.data[p*4+3]=Math.round(source.data[p*4+3]*mask.data[p]/255);const result=await sharp(source.data,{raw:{width:source.info.width,height:source.info.height,channels:4}}).png().toBuffer();if(result.length>BODY_STUDIO_MAX_UPLOAD)throw new Error('size');return result;}catch{throw new BodyProviderError('invalid_output');}
}
