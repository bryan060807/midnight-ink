import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDatabase, type Queryable } from './database';
import { ApiError } from './errors';
import { assetIds, bodyDocumentSchema, emptyBodyDocument, type BodyDocument, type BodyAsset, type BodyProject } from './body-studio';
import { BODY_STUDIO_MAX_UPLOAD, normalizeBodyStudioImage } from './body-studio-images';
import { promptApprovalSchema } from './body-studio-optimizer';

const titleSchema = z.string().trim().min(1).max(120);
export const saveBodyProjectSchema = z.object({ title: titleSchema, expectedVersion: z.number().int().positive(), document: bodyDocumentSchema }).strict();
export const createBodyProjectSchema = z.object({ title: titleSchema }).strict();
export const bodyAssetKindSchema = z.enum(['body','artwork','reference']);
const assetColumns = 'id,kind,"mimeType",width,height,size';
const quota = 200 * 1024 * 1024;
export const bodyPromptApprovalSchema=promptApprovalSchema;

export async function bodyStudioReady(db: Queryable = getDatabase()) {
  const row = (await db.query(`SELECT to_regclass('"BodyStudioProject"') AS project,to_regclass('"BodyStudioAsset"') AS asset,to_regclass('"BodyStudioRevision"') AS revision,to_regclass('"BodyStudioPrompt"') AS prompt`)).rows[0];
  if (!row?.project || !row.asset || !row.revision || !row.prompt) throw new ApiError(503, 'Body Studio storage is not installed. An operator must review and apply the staged Body Studio SQL migration.');
}

async function ownerLock(db: Queryable, profileId: string) {
  if (!(await db.query('SELECT id FROM "Profile" WHERE id=$1 FOR UPDATE',[profileId])).rows.length) throw new ApiError(404,'Workspace not found.');
}
async function projectRow(db: Queryable, profileId: string, id: string, lock = false) {
  const row = (await db.query(`SELECT id,title,version,document,"createdAt","updatedAt" FROM "BodyStudioProject" WHERE id=$1 AND "profileId"=$2${lock?' FOR UPDATE':''}`,[id,profileId])).rows[0];
  if (!row) throw new ApiError(404,'Body Studio project not found.');
  return row;
}
function assetSummary(row: Record<string,unknown>, projectId: string): BodyAsset {
  return {id:String(row.id),kind:row.kind as BodyAsset['kind'],mimeType:String(row.mimeType),width:Number(row.width),height:Number(row.height),size:Number(row.size),url:`/api/body-studio/${projectId}/assets/${row.id}`};
}
async function readProject(db: Queryable, profileId: string, id: string): Promise<BodyProject> {
  const row = await projectRow(db,profileId,id);
  const assets = (await db.query(`SELECT ${assetColumns} FROM "BodyStudioAsset" WHERE "projectId"=$1 AND "profileId"=$2 ORDER BY "createdAt",id`,[id,profileId])).rows.map(r=>assetSummary(r,id));
  return {id:String(row.id),title:String(row.title),version:Number(row.version),document:bodyDocumentSchema.parse(row.document),createdAt:String(row.createdAt),updatedAt:String(row.updatedAt),assets};
}
export async function listBodyProjects(profileId: string) {
  await bodyStudioReady();
  return (await getDatabase().query('SELECT id,title,version,"createdAt","updatedAt" FROM "BodyStudioProject" WHERE "profileId"=$1 ORDER BY "updatedAt" DESC LIMIT 100',[profileId])).rows;
}
export async function getBodyProject(profileId: string,id: string) {
  await bodyStudioReady();
  return getDatabase().transaction(tx=>readProject(tx,profileId,id));
}
export async function createBodyProject(profileId: string,input: unknown) {
  const {title}=createBodyProjectSchema.parse(input);
  await bodyStudioReady();
  return getDatabase().transaction(async tx=>{
    await ownerLock(tx,profileId);
    if (Number((await tx.query('SELECT COUNT(*) AS n FROM "BodyStudioProject" WHERE "profileId"=$1',[profileId])).rows[0].n)>=100) throw new ApiError(413,'This workspace supports 100 Body Studio projects.');
    const id=randomUUID(),document=emptyBodyDocument();
    await tx.query('INSERT INTO "BodyStudioProject"(id,"profileId",title,document) VALUES($1,$2,$3,$4)',[id,profileId,title,JSON.stringify(document)]);
    await tx.query('INSERT INTO "BodyStudioRevision"(id,"projectId","profileId",version,title,document) VALUES($1,$2,$3,1,$4,$5)',[randomUUID(),id,profileId,title,JSON.stringify(document)]);
    return readProject(tx,profileId,id);
  });
}
async function validateAssets(tx: Queryable,profileId: string,id: string,document: BodyDocument) {
  const ids=assetIds(document);
  if (!ids.length) return;
  const rows=(await tx.query('SELECT id,kind FROM "BodyStudioAsset" WHERE "projectId"=$1 AND "profileId"=$2 AND id=ANY($3::text[])',[id,profileId,ids])).rows;
  if (rows.length!==ids.length || document.photoAssetId && !rows.some(r=>r.id===document.photoAssetId&&r.kind==='body')) throw new ApiError(400,'The document references unavailable or invalid project assets.');
}
async function writeRevision(tx: Queryable,profileId: string,id: string,title: string,document: BodyDocument,expectedVersion: number) {
  const current=await projectRow(tx,profileId,id,true);
  if (Number(current.version)!==expectedVersion) throw new ApiError(409,'This project changed in another window. Reopen it before saving.');
  if (Number((await tx.query('SELECT COUNT(*) AS n FROM "BodyStudioRevision" WHERE "projectId"=$1 AND "profileId"=$2',[id,profileId])).rows[0].n)>=500) throw new ApiError(413,'This project has reached its 500 saved revision limit.');
  await validateAssets(tx,profileId,id,document);
  const version=expectedVersion+1;
  await tx.query('UPDATE "BodyStudioProject" SET title=$1,document=$2,version=$3,"updatedAt"=CURRENT_TIMESTAMP WHERE id=$4 AND "profileId"=$5',[title,JSON.stringify(document),version,id,profileId]);
  await tx.query('INSERT INTO "BodyStudioRevision"(id,"projectId","profileId",version,title,document) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),id,profileId,version,title,JSON.stringify(document)]);
  return readProject(tx,profileId,id);
}
export async function saveBodyProject(profileId: string,id: string,input: unknown) {
  const parsed=saveBodyProjectSchema.parse(input);
  await bodyStudioReady();
  return getDatabase().transaction(async tx=>{await ownerLock(tx,profileId);return writeRevision(tx,profileId,id,parsed.title,parsed.document,parsed.expectedVersion);});
}
export async function deleteBodyProject(profileId: string,id: string) {
  await bodyStudioReady();
  return getDatabase().transaction(async tx=>{await ownerLock(tx,profileId);await projectRow(tx,profileId,id,true);await tx.query('DELETE FROM "BodyStudioProject" WHERE id=$1 AND "profileId"=$2',[id,profileId]);return {ok:true};});
}
export async function uploadBodyAsset(profileId: string,id: string,file: File,kindInput: unknown) {
  const kind=bodyAssetKindSchema.parse(kindInput);
  if(!file.size||file.size>BODY_STUDIO_MAX_UPLOAD)throw new ApiError(413,'Choose a nonempty image up to 10 MB.');
  await bodyStudioReady();
  await projectRow(getDatabase(),profileId,id);
  const image=await normalizeBodyStudioImage(new Uint8Array(await file.arrayBuffer()),file.type);
  return getDatabase().transaction(async tx=>{
    await ownerLock(tx,profileId);await projectRow(tx,profileId,id,true);
    const usage=(await tx.query('SELECT COALESCE(SUM(size),0) AS size,COUNT(*) AS count FROM "BodyStudioAsset" WHERE "profileId"=$1',[profileId])).rows[0];
    if (Number(usage.size)+image.size>quota || Number(usage.count)>=300) throw new ApiError(413,'Body Studio supports 200 MB and 300 private assets per workspace. Delete unused projects to free space.');
    const assetId=randomUUID();
    await tx.query('INSERT INTO "BodyStudioAsset"(id,"projectId","profileId",kind,"mimeType",width,height,size,bytes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[assetId,id,profileId,kind,image.mimeType,image.width,image.height,image.size,image.bytes]);
    return assetSummary({id:assetId,kind,...image},id);
  });
}
export async function readBodyAsset(profileId: string,id: string,assetId: string) {
  await bodyStudioReady();
  const row=(await getDatabase().query('SELECT bytes,"mimeType" FROM "BodyStudioAsset" WHERE id=$1 AND "projectId"=$2 AND "profileId"=$3',[assetId,id,profileId])).rows[0];
  if (!row) throw new ApiError(404,'Body Studio asset not found.');
  return {bytes:row.bytes as Buffer,mimeType:String(row.mimeType)};
}
export async function deleteBodyAsset(profileId: string,id: string,assetId: string) {
  await bodyStudioReady();
  return getDatabase().transaction(async tx=>{
    await ownerLock(tx,profileId);await projectRow(tx,profileId,id,true);
    if (!(await tx.query('SELECT id FROM "BodyStudioAsset" WHERE id=$1 AND "projectId"=$2 AND "profileId"=$3',[assetId,id,profileId])).rows.length) throw new ApiError(404,'Body Studio asset not found.');
    const revisions=(await tx.query('SELECT document FROM "BodyStudioRevision" WHERE "projectId"=$1 AND "profileId"=$2',[id,profileId])).rows;
    if (revisions.some(r=>assetIds(bodyDocumentSchema.parse(r.document)).includes(assetId))) throw new ApiError(409,'This asset is retained by project history. Delete the project to remove its private assets and revisions together.');
    const prompts=(await tx.query('SELECT spec FROM "BodyStudioPrompt" WHERE "projectId"=$1 AND "profileId"=$2',[id,profileId])).rows;
    if(prompts.some(r=>Array.isArray(r.spec?.referenceIds)&&r.spec.referenceIds.includes(assetId)))throw new ApiError(409,'This reference is retained by approved prompt history. Delete the project to remove all private assets and history.');
    await tx.query('DELETE FROM "BodyStudioAsset" WHERE id=$1 AND "projectId"=$2 AND "profileId"=$3',[assetId,id,profileId]);
    return {ok:true};
  });
}
export async function listBodyRevisions(profileId: string,id: string) {
  await bodyStudioReady();await projectRow(getDatabase(),profileId,id);
  return (await getDatabase().query('SELECT id,version,title,"createdAt" FROM "BodyStudioRevision" WHERE "projectId"=$1 AND "profileId"=$2 ORDER BY version DESC LIMIT 500',[id,profileId])).rows;
}
export async function restoreBodyRevision(profileId: string,id: string,revisionId: string,expectedVersion: number) {
  z.number().int().positive().parse(expectedVersion);await bodyStudioReady();
  return getDatabase().transaction(async tx=>{
    await ownerLock(tx,profileId);await projectRow(tx,profileId,id,true);
    const row=(await tx.query('SELECT title,document FROM "BodyStudioRevision" WHERE id=$1 AND "projectId"=$2 AND "profileId"=$3',[revisionId,id,profileId])).rows[0];
    if (!row) throw new ApiError(404,'Revision not found.');
    return writeRevision(tx,profileId,id,String(row.title),bodyDocumentSchema.parse(row.document),expectedVersion);
  });
}
export async function saveBodyPrompt(profileId:string,id:string,input:unknown) {
  const approval=bodyPromptApprovalSchema.parse(input);await bodyStudioReady();
  return getDatabase().transaction(async tx=>{
    await ownerLock(tx,profileId);await projectRow(tx,profileId,id,true);
    if(approval.spec.referenceIds.length){const refs=(await tx.query('SELECT id FROM "BodyStudioAsset" WHERE "projectId"=$1 AND "profileId"=$2 AND id=ANY($3::text[])',[id,profileId,[...new Set(approval.spec.referenceIds)]])).rows;if(refs.length!==new Set(approval.spec.referenceIds).size)throw new ApiError(400,'The request references unavailable project assets.');}
    if(Number((await tx.query('SELECT COUNT(*) AS n FROM "BodyStudioPrompt" WHERE "projectId"=$1 AND "profileId"=$2',[id,profileId])).rows[0].n)>=500)throw new ApiError(413,'This project has reached its 500 approved request limit.');
    const promptId=randomUUID();
    await tx.query('INSERT INTO "BodyStudioPrompt"(id,"projectId","profileId",original,optimized,spec,approved,"optimizationEnabled") VALUES($1,$2,$3,$4,$5,$6,true,$7)',[promptId,id,profileId,approval.original,approval.optimized,JSON.stringify(approval.spec),approval.optimizationEnabled]);
    return {id:promptId,...approval};
  });
}
export async function listBodyPrompts(profileId:string,id:string) {
  await bodyStudioReady();await projectRow(getDatabase(),profileId,id);
  return (await getDatabase().query('SELECT id,original,optimized,spec,approved,"optimizationEnabled","createdAt" FROM "BodyStudioPrompt" WHERE "projectId"=$1 AND "profileId"=$2 ORDER BY "createdAt" DESC LIMIT 500',[id,profileId])).rows;
}

/** Account export includes private documents/metadata, never image bytes or public links. */
export async function exportBodyStudio(profileId:string) {
 const db=getDatabase();
 if(!(await db.query(`SELECT to_regclass('"BodyStudioProject"') AS project`)).rows[0]?.project)return {installed:false,projects:[]};
 await bodyStudioReady(db);
 return db.transaction(async tx=>{
  await ownerLock(tx,profileId);
  const projects=(await tx.query('SELECT id,title,version,document,"createdAt","updatedAt" FROM "BodyStudioProject" WHERE "profileId"=$1 ORDER BY id',[profileId])).rows;
  const assets=(await tx.query('SELECT id,"projectId",kind,"mimeType",width,height,size,"createdAt" FROM "BodyStudioAsset" WHERE "profileId"=$1 ORDER BY id',[profileId])).rows;
  const revisions=(await tx.query('SELECT id,"projectId",version,title,document,"createdAt" FROM "BodyStudioRevision" WHERE "profileId"=$1 ORDER BY "projectId",version',[profileId])).rows;
  const prompts=(await tx.query('SELECT id,"projectId",original,optimized,spec,approved,"optimizationEnabled","createdAt" FROM "BodyStudioPrompt" WHERE "profileId"=$1 ORDER BY "createdAt"',[profileId])).rows;
  return {installed:true,projects,assets,revisions,prompts,imageBytesIncluded:false};
 });
}
