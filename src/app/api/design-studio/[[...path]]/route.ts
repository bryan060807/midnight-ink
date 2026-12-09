import { z,ZodError } from 'zod';
import { getRequestIdentity } from '@/lib/auth';
import { ApiError } from '@/lib/errors';
import { DatabaseError } from '@/lib/database';
import { BODY_STUDIO_MAX_UPLOAD } from '@/lib/body-studio-images';
import { artworkAiCapabilities } from '@/lib/artwork-ai';
import { generateDesign } from '@/lib/design-studio-generation';
import { BodyProviderError } from '@/lib/body-studio-provider';
import { bodyDesignLinks,bodyToDesign,deleteDesign,deleteFlashSheet,designToBody,duplicateDesign,getDesign,listDesigns,listFlashSheets,patchDesign,readDesignAsset,restoreDesign,saveDesignImage,saveFlashSheet } from '@/lib/design-studio-store';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',Vary:'Cookie'};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers});
async function limitedBytes(request:Request,limit:number){if(Number(request.headers.get('content-length'))>limit)throw new ApiError(413,'Request is too large.');if(!request.body)return new Uint8Array();const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new ApiError(413,'Request is too large.');}chunks.push(value);}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;}
async function body(request:Request){if(!request.headers.get('content-type')?.startsWith('application/json'))throw new ApiError(415,'Send application/json.');try{return JSON.parse(new TextDecoder().decode(await limitedBytes(request,512*1024)));}catch(error){if(error instanceof ApiError)throw error;throw new ApiError(400,'Invalid JSON request.');}}
async function upload(request:Request,owner:string,designId?:string){const type=request.headers.get('content-type')??'';if(!type.startsWith('multipart/form-data'))throw new ApiError(415,'Send multipart form data.');const bytes=await limitedBytes(request,BODY_STUDIO_MAX_UPLOAD+128*1024);let form:FormData;try{form=await new Response(bytes,{headers:{'content-type':type}}).formData();}catch{throw new ApiError(400,'Invalid upload form.');}const file=form.get('file');if(!(file instanceof File)||!file.size||file.size>BODY_STUDIO_MAX_UPLOAD)throw new ApiError(413,'Choose an image up to 10 MB.');let tags:unknown=[];try{tags=JSON.parse(String(form.get('tags')??'[]'));}catch{throw new ApiError(400,'Invalid design tags.');}return saveDesignImage(owner,file,{name:form.get('name')??'Untitled design',style:form.get('style')??'',category:form.get('category')??'',tags},{designId:designId??(typeof form.get('designId')==='string'?String(form.get('designId')):undefined),expectedVersion:form.has('expectedVersion')?Number(form.get('expectedVersion')):undefined,kind:typeof form.get('kind')==='string'?String(form.get('kind')):undefined});}
async function handle(request:Request,context:{params:Promise<{path?:string[]}>}){
 try{
  const identity=await getRequestIdentity(request);if(identity.mode!=='authenticated')throw new ApiError(401,'Sign in with AIBRY ID to use Design Studio.');const owner=identity.profileId,segments=(await context.params).path??[],[resource,id,action]=segments;
  if(id)z.string().uuid().parse(id);
  if(resource==='capabilities'&&segments.length===1&&request.method==='GET')return json(artworkAiCapabilities());
  if(resource==='generate'&&segments.length===1&&request.method==='POST')return json(await generateDesign(owner,await body(request),request.signal),201);
  if(resource==='designs'&&segments.length===1){if(request.method==='GET')return json({designs:await listDesigns(owner)});if(request.method==='POST')return json(await upload(request,owner),201);}
  if(resource==='designs'&&segments.length===2){if(request.method==='GET')return json(await getDesign(owner,id));if(request.method==='PATCH')return json(await patchDesign(owner,id,await body(request)));if(request.method==='DELETE')return json(await deleteDesign(owner,id));}
  if(resource==='designs'&&segments.length===3&&request.method==='POST'){
   if(action==='revisions')return json(await upload(request,owner,id),201);
   if(action==='duplicate')return json(await duplicateDesign(owner,id),201);
   if(action==='body-studio')return json(await designToBody(owner,id,await body(request)),201);
   if(action==='restore'){const p=z.object({revisionId:z.string().uuid(),expectedVersion:z.number().int().positive()}).strict().parse(await body(request));return json(await restoreDesign(owner,id,p.revisionId,p.expectedVersion));}
  }
  if(resource==='assets'&&segments.length===2&&request.method==='GET'){const asset=await readDesignAsset(owner,id);return new Response(new Uint8Array(asset.bytes),{headers:{...headers,'Content-Type':'image/png','Content-Disposition':'inline'}});}
  if(resource==='from-body-studio'&&segments.length===1&&request.method==='POST')return json(await bodyToDesign(owner,await body(request)),201);
  if(resource==='body-links'&&segments.length===2&&request.method==='GET')return json({links:await bodyDesignLinks(owner,id)});
  if(resource==='flash-sheets'&&segments.length===1){if(request.method==='GET')return json({sheets:await listFlashSheets(owner)});if(request.method==='POST')return json(await saveFlashSheet(owner,await body(request)),201);}
  if(resource==='flash-sheets'&&segments.length===2){if(request.method==='GET'){const sheet=(await listFlashSheets(owner)).find(s=>s.id===id);if(!sheet)throw new ApiError(404,'Flash sheet not found.');return json(sheet);}if(request.method==='PATCH')return json(await saveFlashSheet(owner,await body(request),id));if(request.method==='DELETE')return json(await deleteFlashSheet(owner,id));}
  throw new ApiError(404,'Design Studio endpoint not found.');
 }catch(error){
  if(error instanceof BodyProviderError){const statuses={unavailable:503,approval_required:400,consent_required:400,unsupported:400,cancelled:499,timeout:504,provider_failure:502,rate_limited:429,invalid_output:502};const messages={unavailable:'This image provider is not configured or available.',approval_required:'Review and approve the prompt first.',consent_required:'Explicit reference processing consent is required.',unsupported:'The selected operation or references are unsupported.',cancelled:'The request was cancelled; check your library before explicitly retrying.',timeout:'The provider deadline expired. Check your library and provider usage before explicitly retrying.',provider_failure:'The provider could not complete this request. No automatic retry was sent.',rate_limited:'Another image request is active. Wait before explicitly trying again.',invalid_output:'The provider returned an invalid image.'};return json({error:messages[error.category],category:error.category},statuses[error.category]);}
  if(error instanceof ApiError)return json({error:error.message},error.status);
  if(error instanceof ZodError)return json({error:'Check the Design Studio fields.',fields:error.issues.map(i=>({path:i.path.join('.'),message:i.message}))},400);
  if(error instanceof DatabaseError)return json({error:'Design Studio storage is unavailable. Check database connectivity and the reviewed migration.',retryable:error.retryable},503);
  return json({error:'Design Studio could not complete this operation. Reopen your library to check its saved state before retrying.'},500);
 }
}
export const GET=handle;
export const POST=handle;
export const PATCH=handle;
export const DELETE=handle;
