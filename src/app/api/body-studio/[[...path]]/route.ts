import { z, ZodError } from 'zod';
import { getRequestIdentity } from '@/lib/auth';
import { ApiError } from '@/lib/errors';
import { DatabaseError } from '@/lib/database';
import { BODY_STUDIO_MAX_UPLOAD } from '@/lib/body-studio-images';
import { bodyPromptApprovalSchema, createBodyProject, deleteBodyAsset, deleteBodyProject, getBodyProject, listBodyProjects, listBodyPrompts, listBodyRevisions, readBodyAsset, restoreBodyRevision, saveBodyProject, saveBodyPrompt, uploadBodyAsset } from '@/lib/body-studio-store';
import { BodyProviderError, generateArtwork } from '@/lib/body-studio-provider';
import { bodyProviderConfiguration, claimProviderRequest, configuredBodyProvider, consumeGenerationGrant, generationFingerprint, generationSelectionSchema, issueGenerationGrant, segmentArtwork, selectedAssetIds, type GenerationSelection } from '@/lib/body-studio-provider-server';
import { type BodyProject } from '@/lib/body-studio';
import { bodyOperationRoute, listBodyTiers } from '@/lib/body-studio-ai-routing';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',Vary:'Cookie'};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers});
const quoteSelectionSchema=z.object({operation:z.enum(['generate','edit','regenerate','isolate']),tier:z.enum(['draft','standard','premium']).default('draft'),sourceAssetId:z.string().uuid().optional(),referenceIds:z.array(z.string().uuid()).max(4).default([])}).strict();
// Old clients may still send retired quote fields; accept and ignore them during rollout.
const qualitySelectionFields={tier:z.enum(['draft','standard','premium']).default('draft'),quoteId:z.unknown().optional(),approvedMaxCostUsd:z.unknown().optional()};
function validateQuoteAssets(project:BodyProject,input:z.infer<typeof quoteSelectionSchema>){
  const ids=[...(input.sourceAssetId?[input.sourceAssetId]:[]),...input.referenceIds];
  if(ids.length>4||new Set(ids).size!==ids.length)throw new ApiError(400,'Select up to four distinct artwork/reference assets.');
  for(const id of ids){const asset=project.assets.find(item=>item.id===id);if(!asset||asset.kind==='body')throw new ApiError(400,'Only selected artwork/reference assets are eligible for provider processing.');}
}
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
async function generationAssets(profileId:string,project:BodyProject,selection:GenerationSelection){
  const images:Uint8Array[]=[];
  for(const assetId of selectedAssetIds(selection)){
    const asset=project.assets.find(item=>item.id===assetId);
    if(!asset||asset.kind==='body')throw new ApiError(400,'Only explicitly selected artwork and references may be sent to this provider. Body photos are never sent.');
    if(asset.size>BODY_STUDIO_MAX_UPLOAD||asset.width*asset.height>10_000_000)throw new ApiError(413,'Provider artwork must be at most 10 MB and 10 megapixels.');
    images.push((await readBodyAsset(profileId,project.id,assetId)).bytes);
  }
  return images;
}
async function persistedApproval(profileId:string,id:string,approvalId:string){
  const saved=(await listBodyPrompts(profileId,id)).find(item=>item.id===approvalId);
  if(!saved)throw new ApiError(409,'Save the reviewed prompt approval before generating artwork.');
  return bodyPromptApprovalSchema.parse({original:saved.original,optimized:saved.optimized,spec:saved.spec,approved:saved.approved,optimizationEnabled:saved.optimizationEnabled});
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
    if(resource==='capabilities'&&segments.length===2&&request.method==='GET'){
      await getBodyProject(profileId,id);
      const tiers=listBodyTiers().map(tier=>({...tier,available:(['generate','edit','regenerate'] as const).some(operation=>{try{return configuredBodyProvider(undefined,undefined,bodyOperationRoute({operation,tier:tier.id,sourceAssetId:operation==='generate'?undefined:'capability-source',referenceIds:[]})).capabilities.generation;}catch{return false;}})}));
      return json({...bodyProviderConfiguration(),tiers});
    }
    if(resource==='budget'&&segments.length===2){
      await getBodyProject(profileId,id);
      return json({error:'Application spending limits have been retired. Historical records remain preserved.'},410);
    }
    if(resource==='quote'&&segments.length===2&&request.method==='POST'){
      const input=quoteSelectionSchema.parse(await body(request)),project=await getBodyProject(profileId,id);validateQuoteAssets(project,input);
      return json(bodyOperationRoute(input));
    }
    if(resource==='approve-generation'&&segments.length===2&&request.method==='POST'){
      const input=generationSelectionSchema.extend(qualitySelectionFields).parse(await body(request));
      const selection=generationSelectionSchema.parse({approvalId:input.approvalId,expectedVersion:input.expectedVersion,operation:input.operation,sourceAssetId:input.sourceAssetId,referenceIds:input.referenceIds});
      const project=await getBodyProject(profileId,id),approval=await persistedApproval(profileId,id,selection.approvalId);
      const ids=selectedAssetIds(selection);
      if(JSON.stringify([...approval.spec.referenceIds].sort())!==JSON.stringify([...ids].sort()))throw new ApiError(409,'Selected references must match the saved approved specification. Review and approve the prompt again.');
      const images=await generationAssets(profileId,project,selection);
      return json({grantId:issueGenerationGrant(profileId,project,selection,approval,images),expiresInSeconds:900});
    }
    if(resource==='generate'&&segments.length===2&&request.method==='POST'){
      const input=z.object({approval:bodyPromptApprovalSchema,consent:z.literal(true),grantId:z.string().uuid().optional(),approvalId:z.string().uuid().optional(),expectedVersion:z.number().int().positive().optional(),operation:z.enum(['generate','edit','regenerate']).default('generate'),sourceAssetId:z.string().uuid().optional(),referenceIds:z.array(z.string().uuid()).max(4).default([]),...qualitySelectionFields}).strict().parse(await body(request));
      const project=await getBodyProject(profileId,id);
      if(!process.env.BODY_STUDIO_IMAGE_PROVIDER&&!process.env.BODY_STUDIO_PREMIUM_PROVIDER)throw new BodyProviderError('unavailable');
      const quote=bodyOperationRoute({operation:input.operation,tier:input.tier,sourceAssetId:input.sourceAssetId,referenceIds:input.referenceIds});
      const provider=configuredBodyProvider(undefined,undefined,quote);
      if(!provider.capabilities.generation)throw new BodyProviderError('unavailable');
      if(!input.grantId||!input.approvalId||!input.expectedVersion)throw new ApiError(409,'Save and review a bound generation approval first.');
      const selection=generationSelectionSchema.parse({approvalId:input.approvalId,expectedVersion:input.expectedVersion,operation:input.operation,sourceAssetId:input.sourceAssetId,referenceIds:input.referenceIds});
      const approval=await persistedApproval(profileId,id,selection.approvalId),images=await generationAssets(profileId,project,selection);
      if(JSON.stringify(approval)!==JSON.stringify(input.approval))throw new ApiError(409,'The submitted prompt differs from its saved approval. Review and approve again.');
      const release=claimProviderRequest(profileId);
      try{
        const grant=consumeGenerationGrant(input.grantId,profileId,project,approval,selection,images);
        if(request.signal.aborted)throw new BodyProviderError('cancelled');
        const result=await generateArtwork(provider,{approval:grant.approval,consent:true,references:images,operation:selection.operation,signal:request.signal},120_000);
        const current=await getBodyProject(profileId,id);
        if(grant.fingerprint!==generationFingerprint(current,approval,selection,await generationAssets(profileId,current,selection)))throw new ApiError(409,'The project changed while generating. The result was not applied; review before a new paid request.');
        if(request.signal.aborted)throw new BodyProviderError('cancelled');
        const asset=await uploadBodyAsset(profileId,id,new File([new Uint8Array(result.bytes)],'ai-artwork.png',{type:'image/png'}),'artwork');
        return json({asset,provider:provider.id,provenance:selection.operation==='generate'?'ai-generated':'ai-regenerated',approvalId:selection.approvalId,sourceAssetId:selection.sourceAssetId,evaluation:result.evaluation},201);
      }finally{release();}
    }
    if(resource==='isolate'&&segments.length===2&&request.method==='POST'){
      const input=z.object({assetId:z.string().uuid(),consent:z.literal(true),...qualitySelectionFields}).strict().parse(await body(request));
      const project=await getBodyProject(profileId,id),asset=project.assets.find(item=>item.id===input.assetId);
      if(!asset||asset.kind==='body')throw new ApiError(400,'Select artwork or a reference. Body photos are never sent.');
      if(asset.width*asset.height>10_000_000||asset.size>BODY_STUDIO_MAX_UPLOAD)throw new ApiError(413,'Segmentation supports artwork up to 10 MB and 10 megapixels.');
      if(!bodyProviderConfiguration().segmentation)throw new BodyProviderError('unavailable');
      const quote=bodyOperationRoute({operation:'isolate',tier:input.tier,sourceAssetId:input.assetId,referenceIds:[]});
      const release=claimProviderRequest(profileId);
      const timeout=AbortSignal.timeout(60_000),signal=AbortSignal.any([request.signal,timeout]);
      try{
        const source=await readBodyAsset(profileId,id,input.assetId);
        if(signal.aborted)throw new BodyProviderError(request.signal.aborted?'cancelled':'timeout');
        const bytes=await segmentArtwork(source.bytes,signal,undefined,undefined,quote);
        if(signal.aborted)throw new BodyProviderError(request.signal.aborted?'cancelled':'timeout');
        const isolated=await uploadBodyAsset(profileId,id,new File([new Uint8Array(bytes)],'segmented-artwork.png',{type:'image/png'}),'artwork');
        return json({asset:isolated,provider:`${quote.provider}/${quote.model}`,provenance:'segmented',sourceAssetId:input.assetId,evaluation:{status:'artist-review-required',findings:['Provider mask applied to original RGB pixels. Fine details and multiple regions require artist review and manual mask correction.']}},201);
      }catch(error){if(signal.aborted)throw new BodyProviderError(request.signal.aborted?'cancelled':'timeout');throw error;}finally{release();}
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
    if(error instanceof BodyProviderError){
      const statuses={unavailable:503,approval_required:400,consent_required:400,unsupported:400,cancelled:499,timeout:504,provider_failure:502,rate_limited:429,invalid_output:502};
      const messages={unavailable:'This image provider is not configured or available. No automatic retry was sent.',approval_required:'Review and approve the prompt first.',consent_required:'Explicit third-party processing consent is required.',unsupported:'The selected operation or references are not supported.',cancelled:'The request was cancelled. A provider may already have processed it; check before retrying.',timeout:'The provider deadline expired. The outcome may have been charged; no automatic retry was sent.',provider_failure:'The image provider could not complete the request. No automatic retry was sent.',rate_limited:'Image request limit reached or another request is active. Wait before explicitly retrying.',invalid_output:'The provider returned an invalid or oversized image. It was not imported.'};
      return json({error:messages[error.category],category:error.category},statuses[error.category]);
    }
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
export const PUT=handle;
