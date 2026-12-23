import { beforeEach,describe,expect,it,vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { approveOptimization,buildDesignStudioPrompt,buildDesignStudioFluxPrompt,buildDesignStudioRequestPrompt,makeDesignStudioPromptReview,optimizePrompt,usesFluxKleinPrompt } from '../src/lib/body-studio-optimizer';
import { ApiError } from '../src/lib/errors';
const mocks=vi.hoisted(()=>({query:vi.fn(),ready:vi.fn(),get:vi.fn(),asset:vi.fn(),save:vi.fn(),ai:vi.fn()}));
vi.mock('../src/lib/database',()=>({getDatabase:()=>({query:mocks.query})}));
vi.mock('../src/lib/design-studio-store',async()=>({...await vi.importActual<typeof import('../src/lib/design-studio-store')>('../src/lib/design-studio-store'),designStudioReady:mocks.ready,getDesign:mocks.get,readDesignAsset:mocks.asset,saveDesignImage:mocks.save}));
vi.mock('../src/lib/artwork-ai',()=>({runArtworkAi:mocks.ai}));
import { generateDesign } from '../src/lib/design-studio-generation';
const requestId='00000000-0000-4000-8000-000000000001',revisionId='00000000-0000-4000-8000-000000000002',designId='00000000-0000-4000-8000-000000000003';
const approval=approveOptimization(optimizePrompt({original:'Standalone blackwork rose'}));
beforeEach(()=>{vi.clearAllMocks();mocks.ready.mockResolvedValue(undefined);mocks.query.mockResolvedValue({rows:[{id:requestId}]});mocks.ai.mockResolvedValue({bytes:new Uint8Array([1,2,3]),provider:'mock-provider',evaluation:{status:'review'}});mocks.save.mockResolvedValue({id:designId,currentRevisionId:revisionId});mocks.get.mockResolvedValue({id:designId,version:1,revisions:[{id:revisionId}]});mocks.asset.mockResolvedValue({bytes:Buffer.from([1,2]),width:2,height:2});});
describe('standalone generation with mocked provider and storage',()=>{
 it('generates without a Body Studio project or monetary approval',async()=>{const result=await generateDesign('alice',{approval,consent:true,requestId});expect(result.design.id).toBe(designId);expect(mocks.get).not.toHaveBeenCalled();expect(mocks.ai).toHaveBeenCalledWith(expect.objectContaining({owner:'alice',references:[],tier:'draft'}));expect(mocks.query.mock.calls[0][0]).toContain('ON CONFLICT DO NOTHING');});
 it('forwards explicit generation controls and persists them with the revision',async()=>{await generateDesign('alice',{approval,consent:true,requestId,background:'opaque',planning:'high',tier:'premium'});expect(mocks.ai).toHaveBeenCalledWith(expect.objectContaining({background:'opaque',planning:'high',tier:'premium'}));expect(mocks.save.mock.calls[0][3].provenance).toMatchObject({background:'opaque',planning:'high'});});
 it('rejects a duplicate durable receipt before provider execution',async()=>{mocks.query.mockResolvedValue({rows:[]});await expect(generateDesign('alice',{approval,consent:true,requestId})).rejects.toMatchObject({status:409});expect(mocks.ai).not.toHaveBeenCalled();});
 it('requires explicit consent',async()=>{await expect(generateDesign('alice',{approval,consent:false,requestId})).rejects.toBeDefined();expect(mocks.ai).not.toHaveBeenCalled();});
 it('requires approved references to match selected private revisions',async()=>{await expect(generateDesign('alice',{approval,consent:true,requestId,referenceIds:[revisionId]})).rejects.toMatchObject({status:409});expect(mocks.asset).not.toHaveBeenCalled();expect(mocks.ai).not.toHaveBeenCalled();});
 it('passes the authenticated owner to every reference read',async()=>{const referenced=approveOptimization(optimizePrompt({original:'Simplify',referenceIds:[revisionId]}));await generateDesign('alice',{approval:referenced,consent:true,requestId,referenceIds:[revisionId],operation:'edit'});expect(mocks.asset).toHaveBeenCalledWith('alice',revisionId);expect(mocks.ai).toHaveBeenCalledWith(expect.objectContaining({references:[Buffer.from([1,2])]}));});
 it('denies another owners private reference before transport',async()=>{mocks.asset.mockRejectedValue(new ApiError(404,'Artwork not found.'));const referenced=approveOptimization(optimizePrompt({original:'Simplify',referenceIds:[revisionId]}));await expect(generateDesign('bob',{approval:referenced,consent:true,requestId,referenceIds:[revisionId]})).rejects.toMatchObject({status:404});expect(mocks.ai).not.toHaveBeenCalled();expect(mocks.query).not.toHaveBeenCalled();});
 it('preserves original as a separate design when it changes during generation',async()=>{mocks.get.mockResolvedValueOnce({version:1,revisions:[{id:revisionId}]}).mockResolvedValueOnce({version:2,revisions:[{id:revisionId}]});const result=await generateDesign('alice',{approval,consent:true,requestId,designId,expectedVersion:1});expect(result.savedSeparately).toBe(true);expect(mocks.save.mock.calls[0][3].designId).toBeUndefined();});
 it('retains an uncertain durable receipt after provider failure',async()=>{mocks.ai.mockRejectedValue(new Error('fixture failure'));await expect(generateDesign('alice',{approval,consent:true,requestId})).rejects.toThrow('fixture failure');expect(mocks.query.mock.calls.at(-1)?.[1]).toEqual(['uncertain',null,null,requestId,'alice']);expect(mocks.ai).toHaveBeenCalledTimes(1);expect(mocks.save).not.toHaveBeenCalled();});
});

describe('Design Studio style-aware prompt construction',()=>{
const base = { action:'generate', description:'Two crimson roses framing a vivid rainbow infinity symbol. Exact lettering: NEVER HIDE.', refinement:'', style:'Realism', complexity:'Intermediate', format:'Full color', size:'100 mm', background:'opaque', hasReference:false, negative:'' } as const;
const create = (overrides: Partial<Parameters<typeof buildDesignStudioPrompt>[0]> = {}) => buildDesignStudioPrompt({...base,...overrides});
const styles=['Blackwork','Gothic','Dark illustrative','American traditional','Neo-traditional','Fine line','Geometric','Japanese','Tribal','Realism','Lettering','Minimalist','Custom'];
const formats=['Clean linework','Black and gray','Full color','Stencil-oriented'];
const complexities=['Beginner','Intermediate','Advanced','Unrestricted'];

it('Realism + full color + intermediate uses dimensional modeling, no generic line-weight/clear-boundary instruction',()=>{
 const p=create();
 assert.ok(p.startsWith(base.description));
 assert.match(p,/photographic fidelity/); assert.match(p,/natural highlights/); assert.match(p,/nuanced hue and value transitions/);
 assert.doesNotMatch(p,/distinct line weights|clear boundaries|deliberate line-weight hierarchy/);
 assert.match(p,/instead of drawn borders/);
});
it('all realism complexity levels preserve photographic fidelity',()=>{
 for (const complexity of complexities) assert.match(create({complexity}),/photographic fidelity/);
});
it('realism grayscale retains continuous values but not color guidance',()=>{
 const p=create({format:'Black and gray'});
 assert.match(p,/continuous monochrome value range/); assert.doesNotMatch(p,/lifelike, subject-appropriate colors/);
});
it('explicit linework and stencil override photographic rendering',()=>{
 for (const format of ['Clean linework','Stencil-oriented']) {
  const p=create({format});
  assert.match(p,/observed contours/); assert.doesNotMatch(p,/photographic fidelity|soft tonal transitions|no imposed black outlines/);
 }
});
it('Traditional outlines should remain; fine line should not receive bold outlines',()=>{
 assert.match(create({style:'American traditional'}),/Bold, consistent black outlines/);
 assert.match(create({style:'Fine line'}),/Delicate, precise thin marks/);
});
it('Blackwork linework does not impose solid black fills',()=>{
 const p=create({style:'Blackwork',format:'Clean linework'}); assert.match(p,/rather than solid black fills/); assert.doesNotMatch(p,/Graphic black ink masses/);
});
it('all 208 preset combinations deterministic, no undefined and explicit subject first',()=>{
 for(const style of styles) for(const format of formats) for(const complexity of complexities){
  const settings={style,format,complexity}; const p=create(settings);
  assert.equal(p,create(settings)); assert.ok(p.startsWith(base.description)); assert.doesNotMatch(p,/undefined/); assert.ok(p.length<2000);
  assert.ok(p.includes('Tattoo style: '+style)); assert.ok(p.includes('Artwork format: '+format));
 }
});
it('edit and regenerate preserve source without unrequested style, complexity, or palette defaults',()=>{
 const p=create({action:'edit',refinement:'Change the left rose to blue only.',style:'American traditional'});
 assert.ok(p.startsWith('Change the left rose to blue only.')); assert.match(p,/Reference 1 is the source artwork/); assert.doesNotMatch(p,/Bold, consistent black outlines|Artwork format:|Use moderate detail/);
 const r=create({action:'regenerate',description:''}); assert.match(r,/Recreate the selected saved design faithfully/); assert.doesNotMatch(r,/photographic fidelity/);
});
it('selected style conversion and format conversions are explicit',()=>{
 assert.match(create({action:'edit',refinement:'Convert to Realism'}),/lifelike dimensional modeling/);
 assert.match(create({action:'edit',refinement:'Convert to black and gray'}),/Convert to black and grayscale values only/);
 assert.match(create({action:'edit',refinement:'Convert to clean linework'}),/Convert to clean deliberate contour/);
});
it('reference, background, avoid constraints are maintained',()=>{
 const p=create({hasReference:true,negative:'No extra symbols',background:'transparent'});
 assert.match(p,/supplied artwork reference only/); assert.match(p,/transparent background/); assert.match(p,/Avoid: No extra symbols$/);
 assert.match(create({background:'auto'}),/Choose a background/);
});

 it('preserves the explicitly edited approval text at the generation boundary',async()=>{
  const original=create({hasReference:true});
  const review=optimizePrompt({original,referenceIds:[revisionId]});
  const approved=approveOptimization(review,'User-approved prompt, exactly as edited.');
  await generateDesign('alice',{approval:approved,consent:true,requestId,referenceIds:[revisionId],operation:'generate'});
  expect(mocks.ai).toHaveBeenCalledWith(expect.objectContaining({approval:approved,references:[Buffer.from([1,2])]}));
  expect(mocks.save.mock.calls[0][3].provenance.approval.optimized).toBe('User-approved prompt, exactly as edited.');
 });
});

describe('FLUX-specific visual prompt construction',()=>{
const base={action:'generate',description:'create a floral design the shows support for autism',refinement:'',style:'Realism',complexity:'Intermediate',format:'Full color',size:'100 mm',background:'opaque',hasReference:false,negative:''} as const;
const create=(overrides:Partial<Parameters<typeof buildDesignStudioFluxPrompt>[0]>={})=>buildDesignStudioFluxPrompt({...base,...overrides});
const styles=['Blackwork','Gothic','Dark illustrative','American traditional','Neo-traditional','Fine line','Geometric','Japanese','Tribal','Realism','Lettering','Minimalist','Custom'];
const formats=['Clean linework','Black and gray','Full color','Stencil-oriented'];
const complexities=['Beginner','Intermediate','Advanced','Unrestricted'];

it('provider-scoped exact model ID; unavailable, unknown and other providers stay generic',()=>{
 assert.equal(usesFluxKleinPrompt('cloudflare/@cf/black-forest-labs/flux-2-klein-4b'),true);
 for(const provider of [undefined,'unavailable','cloudflare','cloudflare/@cf/other-model','openai/gpt-image-2.6-sunburst'])assert.equal(usesFluxKleinPrompt(provider),false);
});
it('realism brief and positive photo vocabulary without generic tattoo terms or invented content',()=>{
 const p=create();
 assert.ok(p.startsWith(base.description));
 assert.match(p,/Photorealistic studio photography/);
 assert.match(p,/authentic surface textures/);
 assert.doesNotMatch(p,/tattoo|flash|cartoon|vector|comic|outlined|100 mm|infinity|rose|red,/i);
 assert.ok(p.length<420);
 assert.ok(buildDesignStudioPrompt(base).length>p.length);
});
it('realism grayscale explicitly photographic monochrome',()=>{
 const p=create({format:'Black and gray'});
 assert.match(p,/black-and-white studio photography/);assert.match(p,/grayscale/);assert.doesNotMatch(p,/Lifelike colors/);
});
it('realism linework/stencil controls override photographic rendering',()=>{
 for(const format of ['Clean linework','Stencil-oriented']){
  const p=create({format});assert.match(p,/Observational contour drawing/);assert.doesNotMatch(p,/Photorealistic/);
 }
});
it('traditional and fine line retain distinct rendering vocabularies',()=>{
 assert.match(create({style:'American traditional'}),/bold black outlines/);
 assert.match(create({style:'Fine line'}),/Delicate precise fine lines/);
 assert.match(create({style:'Blackwork',format:'Clean linework'}),/clearly enclosed shapes/);
});
it('208 combinations deterministic with brief intact and no undefined text',()=>{
 for(const style of styles)for(const format of formats)for(const complexity of complexities){
  const args={style,format,complexity};const p=create(args);assert.equal(p,create(args));assert.ok(p.startsWith(base.description));assert.doesNotMatch(p,/undefined/);assert.ok(p.length<450);
 }
});
it('explicit artist text/exclusions preserved, including exact spelling and requested colors',()=>{
 const description='Tattoo design: text "AIBRY", exactly three red flowers, ink on black.';
 const p=create({description,negative:'yellow, skulls'});
 assert.ok(p.startsWith(description));assert.ok(p.endsWith('Exclude: yellow, skulls'));
 assert.match(p,/white by default/);
});
it('refinement has positive source preservation and no unsolicited render defaults',()=>{
 const p=create({action:'edit',refinement:'Change the left flower to blue only.',style:'American traditional'});
 assert.ok(p.startsWith('Change the left flower to blue only.'));
 assert.match(p,/Reference 1 is the source/);assert.match(p,/preserve all unrequested details/);assert.doesNotMatch(p,/classic American traditional flash|Balanced composition/);
});
it('explicit style and format conversions retain relevant cues',()=>{
 assert.match(create({action:'edit',refinement:'Convert to Realism'}),/Photorealistic studio photography/);
 assert.match(create({action:'edit',refinement:'Convert to black and gray'}),/Black and grayscale tonal rendering/);
 assert.match(create({action:'edit',refinement:'Convert to clean linework'}),/Precise contours/);
});
it('references, source regeneration, and background modes',()=>{
 assert.match(create({hasReference:true}),/supplied reference/);
 assert.match(create({action:'regenerate',description:''}),/Recreate the selected saved design faithfully/);
 assert.doesNotMatch(create({action:'regenerate',description:''}),/Photorealistic studio/);
 assert.match(create({background:'transparent'}),/transparent background/);
 assert.doesNotMatch(create({background:'auto'}),/backdrop/);
});

 it('uses unwrapped image-first review only for the exact FLUX provider and preserves generic review behavior',()=>{
  const provider='cloudflare/@cf/black-forest-labs/flux-2-klein-4b';
  const flux=makeDesignStudioPromptReview(base,provider,[revisionId]);
  expect(flux.optimized).toBe(buildDesignStudioFluxPrompt(base));
  expect(flux.original).toBe(flux.optimized);
  expect(flux.spec.referenceIds).toEqual([revisionId]);
  expect(flux.spec.output).toMatchObject({bodyPreview:false,transparentArtwork:false});
  for(const other of [undefined,'unavailable','openai/gpt-image-2.6-sunburst']){
   const generic=makeDesignStudioPromptReview(base,other,[]);
   expect(buildDesignStudioRequestPrompt(base,other)).toBe(buildDesignStudioPrompt(base));
   expect(generic.original).toBe(buildDesignStudioPrompt(base));
   expect(generic.optimized).toContain('Artist request and design brief:');
   expect(generic.optimized).toContain('Return only the requested finished tattoo artwork.');
  }
 });
 it('preserves manually edited FLUX approval and exact reference binding at the mocked generation boundary',async()=>{
  const input={...base,hasReference:true};
  const review=makeDesignStudioPromptReview(input,'cloudflare/@cf/black-forest-labs/flux-2-klein-4b',[revisionId]);
  const approved=approveOptimization(review,'Photorealistic flowers and a silver infinity symbol.');
  await generateDesign('alice',{approval:approved,consent:true,requestId,referenceIds:[revisionId],tier:'standard',background:'opaque',operation:'generate'});
  expect(mocks.ai).toHaveBeenCalledWith(expect.objectContaining({approval:approved,references:[Buffer.from([1,2])]}));
  expect(mocks.save.mock.calls[0][3].provenance.approval.optimized).toBe(approved.optimized);
 });
});
