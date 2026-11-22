import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBodyDocument } from '../src/lib/body-studio';
const fixture=vi.hoisted(()=>({query:vi.fn(),transaction:vi.fn()}));
vi.mock('../src/lib/database',async importOriginal=>({...await importOriginal<typeof import('../src/lib/database')>(),getDatabase:()=>fixture}));
import { bodyStudioReady, getBodyProject, readBodyAsset, saveBodyProject, restoreBodyRevision, deleteBodyAsset } from '../src/lib/body-studio-store';
const owner='server-derived-owner',project='project-id';
const asset='11111111-1111-4111-8111-111111111111';
function mockQueries(options:{version?:number;assets?:unknown[];history?:unknown[];missingProject?:boolean;prompts?:unknown[]}={}){
  fixture.query.mockImplementation(async(sql:string)=>{
    if(sql.includes('to_regclass'))return {rows:[{project:'p',asset:'a',revision:'r',prompt:'o'}]};
    if(sql.includes('FROM "Profile"'))return {rows:[{id:owner}]};
    if(sql.includes('COUNT(*)'))return {rows:[{n:1}]};
    if(sql.includes('FROM "BodyStudioProject"'))return {rows:options.missingProject?[]:[{id:project,title:'Draft',version:options.version??1,document:emptyBodyDocument(),createdAt:'now',updatedAt:'now'}]};
    if(sql.includes('FROM "BodyStudioAsset"'))return {rows:options.assets??[]};
    if(sql.includes('FROM "BodyStudioPrompt"'))return {rows:options.prompts??[]};
    if(sql.includes('FROM "BodyStudioRevision"'))return {rows:options.history??[]};
    return {rows:[]};
  });
}
beforeEach(()=>{fixture.query.mockReset();fixture.transaction.mockReset();fixture.transaction.mockImplementation(operation=>operation(fixture));});
describe('Body Studio store guards with mocked database evidence',()=>{
  it('fails closed when staged storage is absent',async()=>{
    fixture.query.mockResolvedValue({rows:[{project:null,asset:null,revision:null}]});
    await expect(bodyStudioReady()).rejects.toMatchObject({status:503});expect(fixture.transaction).not.toHaveBeenCalled();
  });
  it('uses server owner and project predicates for private asset reads',async()=>{
    mockQueries();await expect(readBodyAsset(owner,project,asset)).rejects.toMatchObject({status:404});
    expect(fixture.query).toHaveBeenLastCalledWith(expect.stringContaining('"profileId"=$3'),[asset,project,owner]);
  });
  it('does not read assets after a project ownership miss',async()=>{
    mockQueries({missingProject:true});await expect(getBodyProject(owner,project)).rejects.toMatchObject({status:404});
    expect(fixture.query.mock.calls.some(([sql])=>sql.includes('FROM "BodyStudioAsset"'))).toBe(false);
  });
  it('rejects stale saves before any document or revision write',async()=>{
    mockQueries({version:2});await expect(saveBodyProject(owner,project,{title:'Draft',document:emptyBodyDocument(),expectedVersion:1})).rejects.toMatchObject({status:409});
    expect(fixture.query.mock.calls.some(([sql])=>/^(INSERT|UPDATE)/.test(sql))).toBe(false);
  });
  it('rejects cross-project body references before writing',async()=>{
    mockQueries();await expect(saveBodyProject(owner,project,{title:'Draft',document:{...emptyBodyDocument(),photoAssetId:asset},expectedVersion:1})).rejects.toMatchObject({status:400});
    expect(fixture.query).toHaveBeenCalledWith(expect.stringContaining('id=ANY'),[project,owner,[asset]]);
    expect(fixture.query.mock.calls.some(([sql])=>/^(INSERT|UPDATE)/.test(sql))).toBe(false);
  });
  it('rejects an artwork asset used as the body master',async()=>{
    mockQueries({assets:[{id:asset,kind:'artwork'}]});await expect(saveBodyProject(owner,project,{title:'Draft',document:{...emptyBodyDocument(),photoAssetId:asset},expectedVersion:1})).rejects.toMatchObject({status:400});
  });
  it('rejects client-selected ownership fields',async()=>{
    await expect(saveBodyProject(owner,project,{title:'Draft',document:emptyBodyDocument(),expectedVersion:1,profileId:'attacker'})).rejects.toThrow();expect(fixture.query).not.toHaveBeenCalled();
  });
  it('scopes revision recovery to owner and project',async()=>{
    mockQueries();await expect(restoreBodyRevision(owner,project,'revision',1)).rejects.toMatchObject({status:404});
    expect(fixture.query).toHaveBeenLastCalledWith(expect.stringContaining('"profileId"=$3'),['revision',project,owner]);
  });
  it('retains reference images used by approved prompt history',async()=>{mockQueries({assets:[{id:asset,kind:'reference'}],prompts:[{spec:{referenceIds:[asset]}}]});await expect(deleteBodyAsset(owner,project,asset)).rejects.toMatchObject({status:409});expect(fixture.query.mock.calls.some(([sql])=>sql.startsWith('DELETE'))).toBe(false);});
  it('preserves private bytes retained by a recoverable revision',async()=>{
    mockQueries({assets:[{id:asset,kind:'body'}],history:[{document:{...emptyBodyDocument(),photoAssetId:asset}}]});
    await expect(deleteBodyAsset(owner,project,asset)).rejects.toMatchObject({status:409});
    expect(fixture.query.mock.calls.some(([sql])=>sql.startsWith('DELETE'))).toBe(false);
  });
});
