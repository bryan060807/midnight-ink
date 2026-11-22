import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks=vi.hoisted(()=>({identity:vi.fn(),list:vi.fn(),read:vi.fn(),asset:vi.fn()}));
vi.mock('../src/lib/auth',()=>({getRequestIdentity:mocks.identity}));
vi.mock('../src/lib/body-studio-store',async()=>{
  const actual=await vi.importActual<typeof import('../src/lib/body-studio-store')>('../src/lib/body-studio-store');
  return {...actual,listBodyProjects:mocks.list,getBodyProject:mocks.read,readBodyAsset:mocks.asset};
});
import { GET, POST } from '../src/app/api/body-studio/[[...path]]/route';
import { ApiError } from '../src/lib/errors';
import { approveOptimization, optimizePrompt } from '../src/lib/body-studio-optimizer';
const project='12345678-1234-4234-8234-123456789abc',asset='12345678-1234-4234-8234-123456789abd';
const context=(path:string[]=[])=>({params:Promise.resolve({path})});
describe('Body Studio authenticated boundary',()=>{
  beforeEach(()=>{vi.clearAllMocks();mocks.identity.mockResolvedValue({mode:'authenticated',profileId:'server-owner'});});
  it('rejects demo before any project lookup',async()=>{
    mocks.identity.mockResolvedValue({mode:'demo',profileId:'local-demo'});
    expect((await GET(new Request('http://localhost/api/body-studio'),context())).status).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it('preserves authentication and Origin failures',async()=>{
    mocks.identity.mockRejectedValue(new ApiError(403,'Cross-origin changes are not allowed.'));
    expect((await POST(new Request('http://localhost/api/body-studio',{method:'POST'}),context())).status).toBe(403);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it('uses server owner and disables private response caching',async()=>{
    mocks.list.mockResolvedValue([]);
    const response=await GET(new Request('http://localhost/api/body-studio?profileId=other'),context());
    expect(response.status).toBe(200);expect(mocks.list).toHaveBeenCalledWith('server-owner');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
  });
  it('does not reveal unauthorized asset bytes',async()=>{
    mocks.asset.mockRejectedValue(new ApiError(404,'Body Studio asset not found.'));
    const response=await GET(new Request(`http://localhost/api/body-studio/${project}/assets/${asset}`),context([project,'assets',asset]));
    expect(response.status).toBe(404);expect(mocks.asset).toHaveBeenCalledWith('server-owner',project,asset);
  });
  it('rejects generation without explicit specification approval',async()=>{
    const response=await POST(new Request(`http://localhost/api/body-studio/${project}/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({approved:false})}),context([project,'generate']));
    expect(response.status).toBe(400);expect(mocks.read).not.toHaveBeenCalled();
  });
  it('reports unavailable generation honestly after owner validation',async()=>{
    mocks.read.mockResolvedValue({id:project});
    const approval=approveOptimization(optimizePrompt({original:'A black botanical sprig'}));
    const response=await POST(new Request(`http://localhost/api/body-studio/${project}/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({approval,consent:true})}),context([project,'generate']));
    expect(response.status).toBe(503);expect(mocks.read).toHaveBeenCalledWith('server-owner',project);
    expect(await response.json()).toMatchObject({category:'unavailable'});
  });
  it('does not expose database errors or private details',async()=>{
    mocks.list.mockRejectedValue(new Error('private connection details'));
    const response=await GET(new Request('http://localhost/api/body-studio'),context());
    expect(response.status).toBe(500);expect(await response.text()).not.toContain('private connection details');
  });
});
