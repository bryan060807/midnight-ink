import { beforeEach,describe,expect,it,vi } from 'vitest';
import { emptyBodyDocument } from '../src/lib/body-studio';
const mocks=vi.hoisted(()=>({query:vi.fn(),getBody:vi.fn()}));
vi.mock('../src/lib/database',()=>({getDatabase:()=>({query:mocks.query,transaction:async(fn:(tx:{query:typeof mocks.query})=>unknown)=>fn({query:mocks.query})})}));
vi.mock('../src/lib/body-studio-store',()=>({getBodyProject:mocks.getBody,readBodyAsset:vi.fn()}));
import { designToBody } from '../src/lib/design-studio-store';
const designId='00000000-0000-4000-8000-000000000001',revisionId='00000000-0000-4000-8000-000000000002',projectId='00000000-0000-4000-8000-000000000003',layerId='00000000-0000-4000-8000-000000000004',assetId='00000000-0000-4000-8000-000000000005';
const layer={id:layerId,assetId,name:'placed',x:.23,y:.69,width:.3,height:.17,rotation:47,opacity:.8,visible:true,skewX:4,skewY:-2};
beforeEach(()=>{vi.clearAllMocks();mocks.getBody.mockResolvedValue({id:projectId});mocks.query.mockImplementation(async(sql:string,values:unknown[]=[])=>{
 if(sql.includes('to_regclass'))return {rows:[{artwork:true,revision:true,sheet:true,link:true,request:true}]};
 if(sql.startsWith('SELECT id FROM "Profile"'))return {rows:[{id:'alice'}]};
 if(sql.startsWith('SELECT * FROM "DesignArtwork"'))return {rows:[{id:designId,name:'Rose',style:'Blackwork',category:'',tags:[],favorite:false,version:1,currentRevisionId:revisionId,createdAt:'',updatedAt:''}]};
 if(sql.startsWith('SELECT id,kind,width,height,provenance'))return {rows:[{id:revisionId,kind:'original',width:300,height:600,provenance:{},createdAt:''}]};
 if(sql.startsWith('SELECT bytes,width,height'))return {rows:[{bytes:Buffer.from([1,2,3]),width:300,height:600}]};
 if(sql.startsWith('SELECT title,document,version'))return {rows:values[1]==='alice'?[{title:'Placement',version:4,document:{...emptyBodyDocument(),layers:[layer]}}]:[]};
 if(sql.startsWith('SELECT COALESCE'))return {rows:[{size:100,count:1}]};
 return {rows:[]};
 });});
describe('atomic artwork transfer with mocked SQL',()=>{
 it('imports an updated revision without changing existing placement transforms',async()=>{await designToBody('alice',designId,{projectId,layerId,expectedVersion:4});const update=mocks.query.mock.calls.find(c=>c[0].startsWith('UPDATE "BodyStudioProject"'));const document=JSON.parse(update?.[1][0]);expect(document.layers[0]).toMatchObject({...layer,assetId:expect.any(String)});expect(document.layers[0].assetId).not.toBe(assetId);const link=mocks.query.mock.calls.find(c=>c[0].startsWith('INSERT INTO "DesignBodyLink"'));expect(link?.[1]).toEqual(['alice',projectId,layerId,designId,revisionId,document.layers[0].assetId]);expect(mocks.query.mock.calls.some(c=>c[0].startsWith('INSERT INTO "BodyStudioRevision"'))).toBe(true);});
 it('requires the existing project version before adding artwork',async()=>{await expect(designToBody('alice',designId,{projectId})).rejects.toMatchObject({status:409});expect(mocks.query.mock.calls.some(c=>c[0].startsWith('INSERT INTO "BodyStudioAsset"'))).toBe(false);});
 it('denies a project owned by another profile before asset insertion',async()=>{await expect(designToBody('bob',designId,{projectId,expectedVersion:4})).rejects.toMatchObject({status:404});expect(mocks.query.mock.calls.some(c=>c[0].startsWith('INSERT INTO "BodyStudioAsset"'))).toBe(false);});
});
