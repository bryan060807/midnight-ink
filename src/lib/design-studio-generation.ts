import { z } from 'zod';
import { ApiError } from './errors';
import { getDatabase } from './database';
import { promptApprovalSchema } from './body-studio-optimizer';
import { runArtworkAi } from './artwork-ai';
import { designMetadataSchema,designStudioReady,getDesign,readDesignAsset,saveDesignImage } from './design-studio-store';

export const designGenerationSchema=z.object({
 approval:promptApprovalSchema,consent:z.literal(true),requestId:z.string().uuid(),
 operation:z.enum(['generate','edit','regenerate']).default('generate'),tier:z.enum(['draft','standard','premium']).default('draft'),
 size:z.enum(['1024x1024','1024x1536','1536x1024']).default('1024x1024'),
 background:z.enum(['transparent','opaque','auto']).optional(),planning:z.enum(['low','medium','high']).optional(),
 referenceIds:z.array(z.string().uuid()).max(4).default([]),sourceRevisionId:z.string().uuid().optional(),
 designId:z.string().uuid().optional(),expectedVersion:z.number().int().positive().optional(),
 name:z.string().trim().min(1).max(120).default('Generated tattoo'),style:z.string().max(120).default(''),category:z.string().max(120).default(''),tags:z.array(z.string().max(50)).max(30).default([]),
}).strict();
export async function generateDesign(owner:string,input:unknown,signal?:AbortSignal){
 const p=designGenerationSchema.parse(input);await designStudioReady();
 if(p.designId){const design=await getDesign(owner,p.designId);if(design.version!==p.expectedVersion)throw new ApiError(409,'Reopen the design before generating a revision.');if(p.sourceRevisionId&&!design.revisions.some(r=>r.id===p.sourceRevisionId))throw new ApiError(400,'The source revision does not belong to this design.');}
 const ids=[...(p.sourceRevisionId?[p.sourceRevisionId]:[]),...p.referenceIds];
 if(ids.length>4||new Set(ids).size!==ids.length)throw new ApiError(400,'Select up to four distinct artwork references.');
 if(JSON.stringify([...p.approval.spec.referenceIds].sort())!==JSON.stringify([...ids].sort()))throw new ApiError(409,'Review the prompt again after changing selected references.');
 if(p.operation!=='generate'&&!ids.length)throw new ApiError(400,'Choose source artwork for refinement.');
 const references:Uint8Array[]=[];
 for(const id of ids){const asset=await readDesignAsset(owner,id);if(asset.bytes.length>10*1024*1024||Number(asset.width)*Number(asset.height)>10_000_000)throw new ApiError(413,'Provider references support at most 10 MB and 10 megapixels each.');references.push(asset.bytes);}
 // An owner-scoped unique receipt is committed BEFORE the provider call. Failed or
 // uncertain submissions remain consumed, including across process restarts.
 const claimed=await getDatabase().query('INSERT INTO "DesignAiRequest"(id,"profileId",status) VALUES($1,$2,\'submitted\') ON CONFLICT DO NOTHING RETURNING id',[p.requestId,owner]);
 if(!claimed.rows.length)throw new ApiError(409,'This generation was already submitted. Review the saved result before explicitly creating another request.');
 let saved:Awaited<ReturnType<typeof saveDesignImage>>|undefined;
 try{
  const result=await runArtworkAi({owner,requestId:p.requestId,approval:p.approval,consent:p.consent,references,operation:p.operation,tier:p.tier,size:p.size,background:p.background,planning:p.planning,signal});
  // Preserve a paid result as a separate design if the original changed mid-call.
  let append=Boolean(p.designId);if(p.designId){const latest=await getDesign(owner,p.designId);append=latest.version===p.expectedVersion;}
  const file=new File([new Uint8Array(result.bytes)],'generated.png',{type:'image/png'}),metadata=designMetadataSchema.parse({name:p.name,style:p.style,category:p.category,tags:p.tags}),provenance={provider:result.provider,operation:p.operation,sourceDesignId:p.designId,sourceRevisionId:p.sourceRevisionId,referenceIds:ids,requestId:p.requestId,approval:p.approval,background:p.background??(result.provider.startsWith('cloudflare/')?'opaque':'transparent'),...(result.provider.startsWith('cloudflare/')?{}:{planning:p.planning??(p.tier==='draft'?'low':'medium')})};
  try{saved=await saveDesignImage(owner,file,metadata,{designId:append?p.designId:undefined,expectedVersion:append?p.expectedVersion:undefined,kind:'generated',provenance});}
  catch(error){if(!(error instanceof ApiError)||error.status!==409||!append)throw error;append=false;saved=await saveDesignImage(owner,file,metadata,{kind:'generated',provenance});}
  await getDatabase().query('UPDATE "DesignAiRequest" SET status=\'completed\',"designId"=$1,"revisionId"=$2 WHERE id=$3 AND "profileId"=$4',[saved.id,saved.currentRevisionId,p.requestId,owner]);
  return {design:saved,provider:result.provider,evaluation:result.evaluation,savedSeparately:Boolean(p.designId&&!append)};
 }catch(error){await getDatabase().query('UPDATE "DesignAiRequest" SET status=$1,"designId"=$2,"revisionId"=$3 WHERE id=$4 AND "profileId"=$5',[saved?'completed':'uncertain',saved?.id??null,saved?.currentRevisionId??null,p.requestId,owner]);throw error;}
}
