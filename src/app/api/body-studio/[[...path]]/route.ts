import { z, ZodError } from 'zod';
import { getRequestIdentity } from '@/lib/auth';
import { ApiError } from '@/lib/errors';
import { DatabaseError } from '@/lib/database';
import { BODY_STUDIO_MAX_UPLOAD } from '@/lib/body-studio-images';
import { bodyPromptApprovalSchema, createBodyProject, deleteBodyAsset, deleteBodyProject, getBodyProject, listBodyProjects, listBodyPrompts, listBodyRevisions, readBodyAsset, restoreBodyRevision, saveBodyProject, saveBodyPrompt, uploadBodyAsset } from '@/lib/body-studio-store';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',Vary:'Cookie'};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers});
async function limitedBytes(request:Request,limit:number) {
  if (Number(request.headers.get('content-length'))>limit) throw new ApiError(413,'Request is too large.');
  if (!request.body) return new Uint8Array();
  const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  while (true) {const {done,value}=await reader.read();if(done) break;size+=value.length;if(size>limit){await reader.cancel();throw new ApiError(413,'Request is too large.');}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
async function body(request:Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new ApiError(415,'Send application/json.');
  const bytes=await limitedBytes(request,512*1024);
  try{return JSON.parse(new TextDecoder().decode(bytes));}catch{throw new ApiError(400,'Invalid JSON request.');}
}
async function handle(request:Request,context:{params:Promise<{path?:string[]}>}) {
  try {
    const identity=await getRequestIdentity(request);
    if (identity.mode!=='authenticated') throw new ApiError(401,'Sign in with AIBRY ID to use Body Studio.');
    const profileId=identity.profileId,segments=(await context.params).path??[];
    const [id,resource,assetId,action]=segments;
    for(const segment of [id,assetId]) if(segment) z.string().uuid().parse(segment);
    if(!segments.length) {
      if(request.method==='GET')return json({projects:await listBodyProjects(profileId)});
      if(request.method==='POST')return json(await createBodyProject(profileId,await body(request)),201);
    }
    if(segments.length===1) {
      if(request.method==='GET')return json(await getBodyProject(profileId,id));
      if(request.method==='PATCH')return json(await saveBodyProject(profileId,id,await body(request)));
      if(request.method==='DELETE')return json(await deleteBodyProject(profileId,id));
    }
    if(resource==='prompts'&&segments.length===2){
      if(request.method==='GET')return json({prompts:await listBodyPrompts(profileId,id)});
      if(request.method==='POST')return json(await saveBodyPrompt(profileId,id,await body(request)),201);
    }
    if(resource==='generate'&&segments.length===2&&request.method==='POST'){
      z.object({approval:bodyPromptApprovalSchema,consent:z.literal(true)}).strict().parse(await body(request));
      await getBodyProject(profileId,id);
      return json({error:'AI image generation is unavailable. Import artwork to continue; no provider request was sent.',category:'unavailable'},503);
    }
    if(resource==='assets'&&segments.length===2&&request.method==='POST') {
      const type=request.headers.get('content-type')??'';
      if(!type.startsWith('multipart/form-data'))throw new ApiError(415,'Send multipart form data.');
      const bytes=await limitedBytes(request,BODY_STUDIO_MAX_UPLOAD+64*1024);
      let form:FormData;try{form=await new Response(bytes,{headers:{'content-type':type}}).formData();}catch{throw new ApiError(400,'Invalid upload form.');}
      const file=form.get('file');
      if(!(file instanceof File)||file.size>BODY_STUDIO_MAX_UPLOAD)throw new ApiError(413,'Choose an image up to 10 MB.');
      return json(await uploadBodyAsset(profileId,id,file,form.get('kind')),201);
    }
    if(resource==='assets'&&segments.length===3) {
      if(request.method==='GET'){const asset=await readBodyAsset(profileId,id,assetId);return new Response(new Uint8Array(asset.bytes),{headers:{...headers,'Content-Type':asset.mimeType,'Content-Disposition':'inline'}});}
      if(request.method==='DELETE')return json(await deleteBodyAsset(profileId,id,assetId));
    }
    if(resource==='revisions'&&segments.length===2&&request.method==='GET')return json({revisions:await listBodyRevisions(profileId,id)});
    if(resource==='revisions'&&segments.length===4&&action==='restore'&&request.method==='POST') {
      const input=z.object({expectedVersion:z.number().int().positive()}).strict().parse(await body(request));
      return json(await restoreBodyRevision(profileId,id,assetId,input.expectedVersion));
    }
    throw new ApiError(404,'Body Studio endpoint not found.');
  } catch(error) {
    if(error instanceof ApiError)return json({error:error.message},error.status);
    if(error instanceof ZodError)return json({error:'Check the Body Studio fields.',fields:error.issues.map(i=>({path:i.path.join('.'),message:i.message}))},400);
    if(error instanceof DatabaseError)return json({error:'Body Studio storage is unavailable. Check database connectivity and the staged migration.',retryable:error.retryable},503);
    return json({error:'Body Studio could not complete this operation. Reopen the project to check its saved state before retrying.'},500);
  }
}
export const GET=handle;
export const POST=handle;
export const PATCH=handle;
export const DELETE=handle;
