/** Optional 006 extension of the existing identity-gated disposable runner. No auto-running fixtures. */
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { createDatabase, type Database } from '../../src/lib/database';
import { normalizeBodyStudioImage } from '../../src/lib/body-studio-images';
import { approveOptimization, optimizePrompt } from '../../src/lib/body-studio-optimizer';
import { getBodyProject, readBodyAsset, saveBodyProject } from '../../src/lib/body-studio-store';
import { bodyDesignLinks, bodyToDesign, deleteDesign, designToBody, getDesign, listDesigns, listFlashSheets,
  patchDesign, readDesignAsset, restoreDesign, saveDesignImage, saveFlashSheet } from '../../src/lib/design-studio-store';
import { generateDesign } from '../../src/lib/design-studio-generation';
import type { DesignArtwork } from '../../src/lib/design-studio-types';
import type { BodyProject } from '../../src/lib/body-studio';
import { z } from 'zod';

const grant='GRANT SELECT,INSERT,UPDATE,DELETE ON "DesignArtwork","DesignArtworkRevision","DesignFlashSheet","DesignBodyLink","DesignAiRequest" TO midnight_ink_app;';
export const designRollbackCatalogTables=['DesignAiRequest','DesignArtwork','DesignArtworkRevision','DesignBodyLink','DesignFlashSheet','DesignProject'];
/** Baseline drawing storage must survive; every table added by 006 must be absent. */
export function assertDesignRollbackCatalog(tables:string[]){assert.deepEqual([...tables].sort(),['DesignProject']);}
export function prepareDesignAcceptanceSql(sql:string) {
  if((sql.match(/^BEGIN;\s*$/gm)??[]).length!==1||(sql.match(/^COMMIT;\s*$/gm)??[]).length!==1||
    sql.split(grant).length!==2||/\bmidnight_ink_app\b/.test(sql.replace(grant,'')))throw new Error('Design test SQL derivation rejected.');
  return sql.replace(grant,grant.replace('midnight_ink_app','mi_bs_test'));
}
/** Only the final failed rollback check may resume; prior evidence is never edited. */
export function validateDesignResumeReport(input:unknown,runId:string,migrations:{filename:string;sha256:string}[],resources:Record<string,unknown>){
  const prior=z.object({runId:z.literal(runId),status:z.literal('FAIL_OR_BLOCKED'),designStudioAcceptance:z.literal(true),
    phase:z.literal('standalone_migration_failure_rolls_back_ddl'),category:z.literal('acceptance_check_failed'),
    schemas:z.array(z.object({name:z.string(),state:z.literal('created-retained')})).length(2),
    checks:z.array(z.object({name:z.string(),status:z.enum(['PASS','FAIL'])})).length(34),
    migrations:z.array(z.object({filename:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/)})).length(5),
    resources:z.record(z.string(),z.unknown()),
  }).parse(input);
  assert.match(runId,/^[a-f0-9]{32}$/);
  assert.equal(prior.schemas[0].name,'test_bs_'+runId);assert.equal(prior.schemas[1].name,'test_bs_rollback_'+runId);
  assert.equal(prior.checks[33].name,'standalone_migration_failure_rolls_back_ddl');assert.equal(prior.checks[33].status,'FAIL');
  assert.ok(prior.checks.slice(0,33).every(c=>c.status==='PASS'));assert.equal(new Set(prior.checks.map(c=>c.name)).size,34);
  assert.deepEqual(prior.migrations.map(m=>({filename:m.filename,sha256:m.sha256})),migrations.map(m=>({filename:m.filename,sha256:m.sha256})));
  for(const [key,value] of Object.entries(resources))assert.equal(prior.resources[key],value);
  return prior;
}
async function denied(action:()=>Promise<unknown>,status:number){let error:unknown;try{await action();}catch(cause){error=cause;}assert.equal((error as {status?:number})?.status,status);}
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
type Context={db:Database;schema:string;evidenceDirectory:string;check:(name:string,action:()=>Promise<void>)=>Promise<void>};

export async function runDesignPostgresAcceptanceCases({db,schema,evidenceDirectory,check}:Context){
  assert.match(schema,/^test_bs_[a-f0-9]{32}$/);assert.equal(db.schema,schema);
  const identity=(await db.query('SELECT current_database() AS db,current_schema() AS schema,current_user AS role')).rows[0];
  assert.deepEqual(identity,{db:'midnight_ink_body_studio_test',schema,role:'mi_bs_test'});
  assert.equal(process.env.DATABASE_URL,process.env.TEST_DATABASE_URL);assert.equal(process.env.DATABASE_SCHEMA,schema);
  const owner='design-acceptance-a',other='design-acceptance-b';
  const metadata={name:'Synthetic design',style:'Blackwork',category:'Acceptance fixture',tags:['synthetic'],favorite:true};
  const bytes=await sharp({create:{width:12,height:8,channels:4,background:{r:40,g:70,b:90,alpha:.5}}}).png().toBuffer();
  const changed=await sharp({create:{width:12,height:8,channels:4,background:{r:80,g:20,b:10,alpha:.25}}}).png().toBuffer();
  const file=(value=bytes)=>new File([new Uint8Array(value)],'synthetic.png',{type:'image/png'});
  let original!:DesignArtwork,current!:DesignArtwork,foreign!:DesignArtwork,project!:BodyProject;
  await check('design_006_catalog_and_deferred_owner_integrity',async()=>{
    const tables=['DesignAiRequest','DesignArtwork','DesignArtworkRevision','DesignBodyLink','DesignFlashSheet'];
    const columns=(await db.query("SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=ANY($1::text[]) ORDER BY table_name,ordinal_position",[tables])).rows;
    const constraints=(await db.query("SELECT c.relname AS table_name,t.contype AS type,t.condeferrable,t.condeferred,pg_get_constraintdef(t.oid) AS definition FROM pg_constraint t JOIN pg_class c ON c.oid=t.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname=ANY($1::text[]) ORDER BY c.relname,t.conname",[tables])).rows;
    const indexes=(await db.query('SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname=current_schema() AND tablename=ANY($1::text[]) ORDER BY indexname',[tables])).rows;
    assert.equal(columns.length,39);assert.deepEqual([...new Set(columns.map(r=>r.table_name))].sort(),tables);
    for(const [type,n]of Object.entries({p:5,f:8,u:3,c:11}))assert.equal(constraints.filter(r=>r.type===type).length,n);
    assert.equal(indexes.length,11);
    assert.ok(constraints.some(r=>r.table_name==='DesignArtwork'&&r.type==='f'&&r.condeferrable&&r.condeferred&&String(r.definition).includes('"DesignArtworkRevision"')));
    await writeFile(path.join(evidenceDirectory,'design-schema-catalog.json'),JSON.stringify({columns,constraints,indexes},null,2),{mode:0o600});
    for(const id of [owner,other])await db.query('INSERT INTO "Profile"(id,name,level,path,"createdAt","updatedAt") VALUES($1,\'Synthetic design acceptance\',\'beginner\',\'foundations\',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)',[id]);
  });
  await check('design_original_normalization_alpha_and_reopen',async()=>{
    original=await saveDesignImage(owner,file(),metadata,{kind:'original'});current=original;
    const saved=await readDesignAsset(owner,original.currentRevisionId),normalized=await normalizeBodyStudioImage(bytes,'image/png');
    assert.equal(digest(saved.bytes),digest(normalized.bytes));assert.equal((await sharp(saved.bytes).stats()).channels[3].min,128);
    const fresh=createDatabase(process.env.TEST_DATABASE_URL!,{schema});try{const row=(await fresh.query('SELECT bytes FROM "DesignArtworkRevision" WHERE id=$1 AND "profileId"=$2',[original.currentRevisionId,owner])).rows[0];assert.equal(digest(row.bytes),digest(saved.bytes));}finally{await fresh.end();}
    assert.equal((await listDesigns(owner)).length,1);assert.equal((await listDesigns(other)).length,0);
  });
  await check('design_two_owner_access_denial_before_mutation',async()=>{
    await denied(()=>getDesign(other,original.id),404);await denied(()=>readDesignAsset(other,original.currentRevisionId),404);
    await denied(()=>patchDesign(other,original.id,{name:'Denied',expectedVersion:1}),404);await denied(()=>deleteDesign(other,original.id),404);
    await denied(()=>designToBody(other,original.id,{}),404);
    foreign=await saveDesignImage(other,file(),metadata,{kind:'original'});
    await assert.rejects(()=>db.transaction(async tx=>{await tx.query('UPDATE "DesignArtwork" SET "currentRevisionId"=$1 WHERE id=$2',[foreign.currentRevisionId,original.id]);}),error=>(error as {code?:string}).code==='23503');
    assert.equal((await getDesign(owner,original.id)).version,1);
    assert.equal((await getDesign(owner,original.id)).currentRevisionId,original.currentRevisionId);
  });
  await check('design_immutable_revision_conflict_and_restore',async()=>{
    current=await saveDesignImage(owner,file(changed),metadata,{designId:original.id,expectedVersion:1,kind:'transparent'});
    assert.equal(current.revisions.length,2);assert.equal(digest((await readDesignAsset(owner,original.currentRevisionId)).bytes),digest((await normalizeBodyStudioImage(bytes,'image/png')).bytes));
    await denied(()=>saveDesignImage(owner,file(),metadata,{designId:original.id,expectedVersion:1}),409);
    current=await restoreDesign(owner,current.id,original.currentRevisionId,current.version);assert.equal(current.currentRevisionId,original.currentRevisionId);assert.equal(current.revisions.length,2);
    const results=await Promise.allSettled([patchDesign(owner,current.id,{name:'Concurrent A',expectedVersion:current.version}),patchDesign(owner,current.id,{name:'Concurrent B',expectedVersion:current.version})]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((results.find(r=>r.status==='rejected') as PromiseRejectedResult).reason.status,409);current=await getDesign(owner,current.id);
  });
  await check('design_flash_composition_private_persistence',async()=>{
    const item={id:randomUUID(),revisionId:current.currentRevisionId,url:'https://untrusted.invalid/ignored.png',xMm:10,yMm:10,widthMm:50,heightMm:40,rotation:15,mirror:true,stencil:true};
    const sheet=await saveFlashSheet(owner,{name:'Synthetic flash',document:{paper:'a4',orientation:'portrait',marginMm:10,snap:true,stencilThreshold:173,items:[item]}});
    const reopened=(await listFlashSheets(owner)).find(s=>s.id===sheet.id)!;assert.equal(reopened.document.stencilThreshold,173);
    assert.equal((reopened.document.items as {url:string}[])[0].url,'/api/design-studio/assets/'+current.currentRevisionId);assert.equal((await listFlashSheets(other)).length,0);
    await denied(()=>deleteDesign(owner,current.id),409);
    await denied(()=>saveFlashSheet(other,{name:'Denied',document:reopened.document}),400);
  });
  await check('design_body_transfer_revision_provenance_and_transform_preservation',async()=>{
    project=await designToBody(owner,current.id,{});const layer=project.document.layers[0];
    const placed={...layer,x:.3,y:.6,width:.2,height:.35,rotation:27,opacity:.7,skewX:4,skewY:-3,mask:{x:.1,y:.1,width:.8,height:.8}};
    project=await saveBodyProject(owner,project.id,{title:project.title,expectedVersion:project.version,document:{...project.document,layers:[placed]}});
    current=await saveDesignImage(owner,file(changed),metadata,{designId:current.id,expectedVersion:current.version,kind:'edited'});
    const updated=await designToBody(owner,current.id,{projectId:project.id,layerId:layer.id,expectedVersion:project.version});
    const {assetId:previousAsset,...before}=placed,{assetId:nextAsset,...after}=updated.document.layers[0];assert.deepEqual(after,before);assert.notEqual(nextAsset,previousAsset);
    assert.equal(digest((await readBodyAsset(owner,project.id,nextAsset)).bytes),digest((await readDesignAsset(owner,current.currentRevisionId)).bytes));
    assert.equal((await bodyDesignLinks(owner,project.id))[0].revisionId,current.currentRevisionId);
    await denied(()=>designToBody(other,current.id,{projectId:project.id,expectedVersion:updated.version}),404);
    await denied(()=>designToBody(other,foreign.id,{projectId:project.id,expectedVersion:updated.version}),404);
    const back=await bodyToDesign(owner,{projectId:project.id,assetId:nextAsset,name:'Derived synthetic artwork'});
    assert.equal(back.revisions[0].provenance.sourceProjectId,project.id);assert.equal(digest((await readDesignAsset(owner,back.currentRevisionId)).bytes),digest((await readDesignAsset(owner,current.currentRevisionId)).bytes));
    assert.deepEqual((await getBodyProject(owner,project.id)).document,updated.document);project=updated;
  });
  await check('design_mocked_generation_real_storage_no_budget_or_body_project',async()=>{
    const savedFetch=globalThis.fetch,savedInfo=console.info,keys=['OPENAI_API_KEY','BODY_STUDIO_IMAGE_PROVIDER','BODY_STUDIO_IMAGE_MODEL','BODY_STUDIO_AI_PRICE_VALID_UNTIL','BODY_STUDIO_AI_MONTHLY_LIMIT_USD'];
    const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));let calls=0;let providerFails=false;
    const before=Number((await db.query('SELECT COUNT(*) AS n FROM "BodyStudioProject"')).rows[0].n);
    try{
      process.env.OPENAI_API_KEY='synthetic-test-key-never-sent';process.env.BODY_STUDIO_IMAGE_PROVIDER='openai';process.env.BODY_STUDIO_IMAGE_MODEL='gpt-image-2.6-flare';process.env.BODY_STUDIO_AI_PRICE_VALID_UNTIL='2000-01-01T00:00:00Z';process.env.BODY_STUDIO_AI_MONTHLY_LIMIT_USD='0';
      globalThis.fetch=(async(url,init)=>{assert.equal(String(url),'https://api.openai.com/v1/images/generations');assert.equal(init?.method,'POST');calls++;return providerFails?new Response('{}',{status:503}):Response.json({data:[{b64_json:bytes.toString('base64')}]});}) as typeof fetch;
      console.info=()=>{};
      const approval=approveOptimization(optimizePrompt({original:'Synthetic standalone blackwork fixture'})),requestId=randomUUID();
      const result=await generateDesign(owner,{approval,consent:true,requestId,name:'Synthetic generated design'});assert.equal(result.design.revisions.length,1);assert.equal(calls,1);
      assert.equal(Number((await db.query('SELECT COUNT(*) AS n FROM "BodyStudioProject"')).rows[0].n),before);
      await denied(()=>generateDesign(owner,{approval,consent:true,requestId}),409);assert.equal(calls,1);
      const priorId=randomUUID();await db.query('INSERT INTO "DesignAiRequest"(id,"profileId",status) VALUES($1,$2,\'submitted\')',[priorId,owner]);
      await denied(()=>generateDesign(owner,{approval,consent:true,requestId:priorId}),409);assert.equal(calls,1);
      const referenced=approveOptimization(optimizePrompt({original:'Simplify synthetic reference',referenceIds:[original.currentRevisionId]}));
      await denied(()=>generateDesign(other,{approval:referenced,consent:true,requestId:randomUUID(),referenceIds:[original.currentRevisionId]}),404);assert.equal(calls,1);
      providerFails=true;const failedId=randomUUID();await assert.rejects(()=>generateDesign(owner,{approval,consent:true,requestId:failedId}));assert.equal(calls,2);
      assert.equal((await db.query('SELECT status FROM "DesignAiRequest" WHERE id=$1 AND "profileId"=$2',[failedId,owner])).rows[0].status,'uncertain');
      await denied(()=>generateDesign(owner,{approval,consent:true,requestId:failedId}),409);assert.equal(calls,2);
    }finally{globalThis.fetch=savedFetch;console.info=savedInfo;for(const key of keys){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}}
  });
}
