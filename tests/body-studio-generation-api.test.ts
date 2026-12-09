import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
const mocks=vi.hoisted(()=>({identity:vi.fn(),project:vi.fn(),prompts:vi.fn(),asset:vi.fn(),upload:vi.fn(),reserve:vi.fn(),submitted:vi.fn(),outcome:vi.fn(),release:vi.fn(),budget:vi.fn()}));
vi.mock('../src/lib/auth',()=>({getRequestIdentity:mocks.identity}));
vi.mock('../src/lib/body-studio-store',async()=>({...await vi.importActual<typeof import('../src/lib/body-studio-store')>('../src/lib/body-studio-store'),getBodyProject:mocks.project,listBodyPrompts:mocks.prompts,readBodyAsset:mocks.asset,uploadBodyAsset:mocks.upload}));
vi.mock('../src/lib/body-studio-budget',async()=>({...await vi.importActual<typeof import('../src/lib/body-studio-budget')>('../src/lib/body-studio-budget'),reserveBodyCost:mocks.reserve,markBodyCostSubmitted:mocks.submitted,markBodyCostOutcome:mocks.outcome,releaseUnsubmittedBodyCost:mocks.release,readBodyBudget:mocks.budget}));
import { GET,POST } from '../src/app/api/body-studio/[[...path]]/route';
import { approveOptimization,optimizePrompt } from '../src/lib/body-studio-optimizer';
import { emptyBodyDocument,type BodyProject } from '../src/lib/body-studio';
import { quoteBodyOperation } from '../src/lib/body-studio-ai-routing';
import { BodyBudgetError } from '../src/lib/body-studio-budget';

const projectId='00000000-0000-4000-8000-000000000001',approvalId='00000000-0000-4000-8000-000000000002',assetId='00000000-0000-4000-8000-000000000003';
const project:BodyProject={id:projectId,title:'Fixture',version:1,document:emptyBodyDocument(),assets:[],createdAt:'',updatedAt:''};
const approval=approveOptimization(optimizePrompt({original:'Black tattoo rose'}));
const selection={approvalId,expectedVersion:1,operation:'generate',referenceIds:[]};
const context=(resource:string)=>({params:Promise.resolve({path:[projectId,resource]})});
const post=(resource:string,input:unknown,signal?:AbortSignal)=>{
  let payload=input;
  if(resource==='generate'){
    const quote=quoteBodyOperation({operation:'generate',tier:'draft',referenceIds:[]});
    payload={tier:'draft',quoteId:quote.quoteId,approvedMaxCostUsd:quote.estimatedMaxCostUsd,...input as object};
  }
  return POST(new Request(`http://localhost/api/body-studio/${projectId}/${resource}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal}),context(resource));
};
let owners=0;
beforeEach(()=>{
  vi.clearAllMocks();mocks.identity.mockResolvedValue({mode:'authenticated',profileId:`owner-fixture-${owners++}`});
  mocks.project.mockResolvedValue(project);mocks.prompts.mockResolvedValue([{id:approvalId,...approval}]);
  mocks.upload.mockResolvedValue({id:assetId,kind:'artwork',mimeType:'image/png',width:2,height:2,size:100,url:'private-url'});
  vi.stubEnv('BODY_STUDIO_IMAGE_PROVIDER','openai');vi.stubEnv('OPENAI_API_KEY','fixture-only-no-real-key');
  vi.stubEnv('BODY_STUDIO_DRAFT_GENERATE_MAX_COST_USD','0.05');vi.stubEnv('BODY_STUDIO_AI_PRICE_VALID_UNTIL',new Date(Date.now()+86400000).toISOString());
  mocks.reserve.mockResolvedValue({id:assetId,reservedUsd:.05});mocks.submitted.mockResolvedValue(undefined);mocks.outcome.mockResolvedValue(undefined);mocks.release.mockResolvedValue(undefined);
  mocks.budget.mockResolvedValue({currency:'USD',limitUsd:5,warningUsd:1,usedUsd:0,remainingUsd:5,warning:false,exhausted:false});
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});

describe('authenticated image integration with mocked provider and storage',()=>{
  it('accepts a long prompt without budget prerequisites',async()=>{
    const bytes=await sharp({create:{width:2,height:2,channels:4,background:{r:1,g:2,b:3,alpha:.5}}}).png().toBuffer();const fetcher=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:bytes.toString('base64')}]}));vi.stubGlobal('fetch',fetcher);
    const longApproval={...approval,optimized:'x'.repeat(1025)};
    mocks.prompts.mockResolvedValue([{id:approvalId,...longApproval}]);
    const {grantId}=await (await post('approve-generation',selection)).json();
    const response=await post('generate',{...selection,grantId,approval:longApproval,consent:true});
    expect(response.status).toBe(201);expect(mocks.reserve).not.toHaveBeenCalled();expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('imports a generated PNG only after persisted approval and bound artist review',async()=>{
    const png=await sharp({create:{width:2,height:2,channels:4,background:{r:10,g:10,b:10,alpha:.5}}}).png().toBuffer();
    const fetcher=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:png.toString('base64')}]}));vi.stubGlobal('fetch',fetcher);
    const reviewed=await post('approve-generation',selection);expect(reviewed.status).toBe(200);const {grantId}=await reviewed.json();
    const response=await post('generate',{...selection,grantId,approval,consent:true});
    expect(response.status).toBe(201);expect(await response.json()).toMatchObject({asset:{id:assetId},provenance:'ai-generated',approvalId,provider:'openai/gpt-image-2.6-flare'});
    expect(mocks.upload).toHaveBeenCalledWith(expect.stringMatching(/^owner-fixture-/),projectId,expect.any(File),'artwork');expect(fetcher).toHaveBeenCalledTimes(1);
    expect(mocks.reserve).not.toHaveBeenCalled();expect(mocks.submitted).not.toHaveBeenCalled();expect(mocks.outcome).not.toHaveBeenCalled();
    const repeat=await post('generate',{...selection,grantId,approval,consent:true});expect(repeat.status).toBe(409);expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('never trusts a client-only approval or silently sends a body photograph',async()=>{
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    expect((await post('generate',{approval,consent:true})).status).toBe(409);
    const referenceApproval=approveOptimization(optimizePrompt({original:'Rose',referenceIds:[assetId]}));
    mocks.prompts.mockResolvedValue([{id:approvalId,...referenceApproval}]);
    mocks.project.mockResolvedValue({...project,assets:[{id:assetId,kind:'body',size:100,width:2,height:2,mimeType:'image/png',url:'private'}]});
    expect((await post('approve-generation',{...selection,referenceIds:[assetId]})).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();expect(mocks.asset).not.toHaveBeenCalled();
  });
  it('rejects grants issued to another authenticated owner',async()=>{
    const {grantId}=await (await post('approve-generation',selection)).json();
    mocks.identity.mockResolvedValue({mode:'authenticated',profileId:'different-owner'});
    expect((await post('generate',{...selection,grantId,approval,consent:true})).status).toBe(409);expect(mocks.upload).not.toHaveBeenCalled();
  });
  it('rejects changed saved documents and prompt text before transport',async()=>{
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    const {grantId}=await (await post('approve-generation',selection)).json();
    mocks.project.mockResolvedValue({...project,document:{...project.document,calibration:{knownMm:100,pixels:20}}});
    expect((await post('generate',{...selection,grantId,approval,consent:true})).status).toBe(409);
    mocks.project.mockResolvedValue(project);
    expect((await post('generate',{...selection,grantId,approval:{...approval,optimized:'Changed subject'},consent:true})).status).toBe(409);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('discards late results when the saved project changed during processing',async()=>{
    const png=await sharp({create:{width:2,height:2,channels:4,background:{r:1,g:2,b:3,alpha:.5}}}).png().toBuffer();
    vi.stubGlobal('fetch',vi.fn().mockImplementation(async()=>{mocks.project.mockResolvedValue({...project,version:2});return Response.json({data:[{b64_json:png.toString('base64')}]});}));
    const {grantId}=await (await post('approve-generation',selection)).json();
    expect((await post('generate',{...selection,grantId,approval,consent:true})).status).toBe(409);expect(mocks.upload).not.toHaveBeenCalled();
  });
  it('reports authenticated capabilities without secret values',async()=>{
    const response=await GET(new Request(`http://localhost/api/body-studio/${projectId}/capabilities`),context('capabilities'));
    expect(response.status).toBe(200);const text=await response.text();expect(text).toContain('openai/gpt-image-2.6-flare');expect(text).not.toContain('fixture-only');expect(response.headers.get('cache-control')).toBe('private, no-store');expect(mocks.budget).not.toHaveBeenCalled();expect(text).not.toContain('remainingUsd');
  });
  it('generates without monetary fields after the old price policy expired',async()=>{
    vi.stubEnv('BODY_STUDIO_AI_PRICE_VALID_UNTIL','2000-12-07');vi.stubEnv('MONTHLY_AI_BUDGET_USD','0');
    mocks.budget.mockRejectedValue(new BodyBudgetError('budget_exhausted','Historical budget exhausted.'));
    const png=await sharp({create:{width:2,height:2,channels:4,background:{r:1,g:2,b:3,alpha:.5}}}).png().toBuffer();
    const fetcher=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:png.toString('base64')}]}));vi.stubGlobal('fetch',fetcher);
    const {grantId}=await (await post('approve-generation',selection)).json();
    const response=await POST(new Request(`http://localhost/api/body-studio/${projectId}/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...selection,grantId,approval,consent:true})}),context('generate'));
    expect(response.status).toBe(201);expect(fetcher).toHaveBeenCalledTimes(1);expect(mocks.reserve).not.toHaveBeenCalled();expect(mocks.budget).not.toHaveBeenCalled();
  });
  it('does not store a result cancelled during the late saved-state check',async()=>{
    const controller=new AbortController();
    const png=await sharp({create:{width:2,height:2,channels:4,background:{r:10,g:10,b:10,alpha:.5}}}).png().toBuffer();
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({data:[{b64_json:png.toString('base64')}]})));
    const {grantId}=await (await post('approve-generation',selection)).json();
    mocks.project.mockResolvedValueOnce(project).mockImplementationOnce(async()=>{controller.abort();return project;});
    expect((await post('generate',{...selection,grantId,approval,consent:true},controller.signal)).status).toBe(499);
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it('requires a bound prompt grant even though monetary approval is retired',async()=>{
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    const response=await POST(new Request(`http://localhost/api/body-studio/${projectId}/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({approval,consent:true})}),context('generate'));
    expect(response.status).toBe(409);expect(mocks.reserve).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
  });
  it('keeps local zero-cost quotes available without a paid ledger',async()=>{
    vi.stubEnv('BODY_STUDIO_SEGMENTATION_PROVIDER','local');
    mocks.budget.mockRejectedValue(new BodyBudgetError('budget_unavailable','Ledger not installed.',503));
    mocks.project.mockResolvedValue({...project,assets:[{id:assetId,kind:'artwork',mimeType:'image/png',width:2,height:2,size:100,url:'private'}]});
    const response=await post('quote',{operation:'isolate',tier:'draft',sourceAssetId:assetId,referenceIds:[]});
    expect(response.status).toBe(200);expect(await response.json()).toMatchObject({provider:'local',model:'u2netp'});expect(mocks.budget).not.toHaveBeenCalled();expect(mocks.reserve).not.toHaveBeenCalled();
  });
  it('runs local mask isolation without accessing paid accounting or external hosts',async()=>{
    vi.stubEnv('BODY_STUDIO_SEGMENTATION_PROVIDER','local');
    const source=await sharp({create:{width:2,height:2,channels:4,background:{r:10,g:20,b:30,alpha:1}}}).png().toBuffer();
    const mask=await sharp(Buffer.from([255,0,128,255]),{raw:{width:2,height:2,channels:1}}).png().toBuffer();
    const fetcher=vi.fn().mockResolvedValue(new Response(new Uint8Array(mask)));vi.stubGlobal('fetch',fetcher);
    mocks.project.mockResolvedValue({...project,assets:[{id:assetId,kind:'artwork',mimeType:'image/png',width:2,height:2,size:source.length,url:'private'}]});mocks.asset.mockResolvedValue({bytes:source,mimeType:'image/png'});
    const quote=quoteBodyOperation({operation:'isolate',tier:'draft',sourceAssetId:assetId,referenceIds:[]});
    const response=await post('isolate',{assetId,consent:true,tier:'draft',quoteId:quote.quoteId,approvedMaxCostUsd:0});
    expect(response.status).toBe(201);expect(await response.json()).toMatchObject({provider:'local/u2netp'});
    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:8199/segment',expect.any(Object));expect(mocks.reserve).not.toHaveBeenCalled();expect(mocks.budget).not.toHaveBeenCalled();expect(mocks.submitted).not.toHaveBeenCalled();
  });
  it('does not release a submitted reservation on an ambiguous provider failure',async()=>{
    const fetcher=vi.fn().mockRejectedValue(new Error('private upstream failure'));vi.stubGlobal('fetch',fetcher);
    const {grantId}=await (await post('approve-generation',selection)).json();
    const response=await post('generate',{...selection,grantId,approval,consent:true});expect(response.status).toBe(502);expect(mocks.outcome).not.toHaveBeenCalled();expect(mocks.release).not.toHaveBeenCalled();
  });
});
