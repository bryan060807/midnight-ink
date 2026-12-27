'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { emptyBodyDocument, printPixels, type BodyAsset, type BodyDocument, type BodyLayer, type BodyProject } from '@/lib/body-studio';
import { applyPlacementRevision } from '@/lib/body-studio-optimizer';
import { defaultShortcuts, readShortcuts, shortcutConflicts, shortcutForEvent, isTypingTarget, type ShortcutBindings, type ShortcutAction } from '@/lib/body-studio-shortcuts';
import BodyStudioIsolation from './body-studio-isolation';
import { blackworkContourPixels, contourStencilPixels, cleanStructurePixels } from '@/lib/design-studio-pixels';
import './body-studio.css';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  const result = await response.json();
  if (response.status === 401) window.dispatchEvent(new Event('midnight-session-expired'));
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
}
const unit = (n: number) => Math.max(0, Math.min(1, n));
const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function image(url: string) {
  const img = new Image();
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('A private asset could not be loaded.')); img.src = url; });
  return img;
}
async function png(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('This browser could not export PNG.');
  return blob;
}

export default function BodyStudio() {
  const router=useRouter();
  const [projects, setProjects] = useState<BodyProject[]>([]);
  const [project, setProject] = useState<BodyProject | null>(null);
  const [doc, setDoc] = useState<BodyDocument>(emptyBodyDocument);
  const [title, setTitle] = useState('Untitled body study');
  const [past, setPast] = useState<BodyDocument[]>([]), [future, setFuture] = useState<BodyDocument[]>([]);
  const [selected, setSelected] = useState(''), [mark, setMark] = useState(false), [compare, setCompare] = useState(false);
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [consent, setConsent] = useState(false), [revision, setRevision] = useState('');
  const [promptHistory, setPromptHistory] = useState<{id:string;original:string;optimized:string}[]>([]);
  const [savedRevisions, setSavedRevisions] = useState<{id:string;version:number;title:string}[]>([]);
  const [threshold, setThreshold] = useState(110), [stencilMode,setStencilMode]=useState<'blackwork'|'contour'|'structure'>('blackwork'), [stencilThickness,setStencilThickness]=useState(0), [stencilMinimum,setStencilMinimum]=useState(4), [mirror, setMirror] = useState(false), [printMm, setPrintMm] = useState(100);
  const [knownMm, setKnownMm] = useState(100), [knownPixels, setKnownPixels] = useState(500);
  const [zoom, setZoom] = useState(1);
  const [isolationAsset,setIsolationAsset]=useState<BodyAsset|null>(null);
  const [isolationLayer,setIsolationLayer]=useState('');
  const [isolationMask,setIsolationMask]=useState<Uint8ClampedArray|undefined>(undefined);
  const [tool,setTool]=useState<'select'|'pan'|'rotate'|'scale'>('select');
  const [aspectLock,setAspectLock]=useState(true),[snap,setSnap]=useState(false);
  const [bindings,setBindings]=useState<ShortcutBindings>({...defaultShortcuts});
  const [shortcutDraft,setShortcutDraft]=useState<ShortcutBindings>({...defaultShortcuts});
  const stage=useRef<HTMLDivElement>(null);
  const [capabilities,setCapabilities]=useState<{segmentation:boolean;segmentationProvider:string}|null>(null);
  const [library,setLibrary]=useState<{id:string;name:string;url:string;currentRevisionId:string}[]>([]);
  const [libraryLoaded,setLibraryLoaded]=useState(false);
  const projectId=project?.id;
  useEffect(()=>{if(!projectId)return;let cancelled=false;let raw:string|null=null;try{raw=localStorage.getItem('midnight-body-shortcuts:'+projectId);}catch{}const restored=readShortcuts(raw);setBindings(restored);setShortcutDraft(restored);void request<NonNullable<typeof capabilities>>('/api/body-studio/'+projectId+'/capabilities').then(value=>{if(!cancelled){setCapabilities(value);}}).catch(()=>{if(!cancelled){setCapabilities(null);setError('AI capabilities could not be loaded. Reload this project to retry. Local editing remains available.');}});return()=>{cancelled=true;};},[projectId]);
  useEffect(()=>{const viewport=stage.current;if(!viewport)return;function wheel(event:WheelEvent){if(!(event.ctrlKey||event.metaKey))return;event.preventDefault();if(busy)return;setZoom(value=>Math.max(1,Math.min(4,value-event.deltaY*.002)));}viewport.addEventListener('wheel',wheel,{passive:false});return()=>viewport.removeEventListener('wheel',wheel);},[busy]);
  const svg = useRef<SVGSVGElement>(null);
  const gesture = useRef<{ before: BodyDocument; latest: BodyDocument; pointerId:number; start: { x: number; y: number }; client:{x:number;y:number}; scroll:{x:number;y:number}; mode:string; layer?: string } | null>(null);
  const assets = project?.assets ?? [], photo = assets.find(a => a.id === doc.photoAssetId), layer = doc.layers.find(l => l.id === selected);
  const width = photo?.width ?? 1000, height = photo?.height ?? 1000;
  async function list() { const result = await request<BodyProject[] | { projects: BodyProject[] }>('/api/body-studio'); setProjects(Array.isArray(result) ? result : result.projects); }
  useEffect(() => { let active=true;void request<{projects:BodyProject[]}>('/api/body-studio').then(value=>{if(active)setProjects(value.projects);}).catch(cause=>{if(active)setError(cause.message);});const id=new URLSearchParams(window.location.search).get('project');if(id)void request<BodyProject>('/api/body-studio/'+id).then(value=>{if(active){setProject(value);setDoc(value.document);setTitle(value.title);}}).catch(cause=>{if(active)setError(cause.message);});return()=>{active=false;}; }, []);
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) { if (dirty) event.preventDefault(); }
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function commit(next: BodyDocument, before = doc) { setPast(values => [...values.slice(-49), before]); setFuture([]); setDoc(next); setDirty(true); }
  function updateLayer(patch: Partial<BodyLayer>) { if (layer) commit({ ...doc, layers: doc.layers.map(item => item.id === layer.id ? { ...item, ...patch } : item) }); }
  function undo() { const previous = past.at(-1); if (previous) { setFuture(values => [doc, ...values]); setPast(values => values.slice(0, -1)); setDoc(previous); setDirty(true); } }
  function redo() { const next = future[0]; if (next) { setPast(values => [...values, doc]); setFuture(values => values.slice(1)); setDoc(next); setDirty(true); } }
  async function run(action: () => Promise<void>) { setBusy(true); setError(''); setNotice(''); try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The operation failed.'); } finally { setBusy(false); } }
  async function open(id: string) {
    if ((dirty) && !confirm('Open another project and discard unsaved changes?')) return;
    resetPrompt();
    await run(async () => { const value = await request<BodyProject>(`/api/body-studio/${id}`); setProject(value); setDoc(value.document); setTitle(value.title); setPast([]); setFuture([]); setSelected(''); setDirty(false); setPromptHistory([]); setSavedRevisions([]); });
  }
  async function importDesign(id:string,layerId?:string) { if(!project||dirty)return; await run(async()=>{const value=await request<BodyProject>('/api/design-studio/designs/'+id+'/body-studio',json('POST',{projectId:project.id,layerId,expectedVersion:project.version}));setProject(value);setDoc(value.document);setPast([]);setFuture([]);setDirty(false);await list();setNotice(layerId?'Artwork updated; placement transforms preserved.':'Artwork imported as a placement layer.');}); }
  async function editArtwork() { if(!project||!layer||dirty)return;await run(async()=>{const value=await request<{id:string}>('/api/design-studio/from-body-studio',json('POST',{projectId:project.id,assetId:layer.assetId,name:layer.name}));router.push('/design?design='+encodeURIComponent(value.id)+'&bodyProject='+encodeURIComponent(project.id)+'&bodyLayer='+encodeURIComponent(layer.id));}); }
  async function create() {
    if ((dirty) && !confirm('Create another project and discard unsaved changes?')) return;
    resetPrompt();
    await run(async () => { const value = await request<BodyProject>('/api/body-studio', json('POST', { title: title.trim() || 'Untitled body study' })); setProject(value); setDoc(value.document); setPast([]); setFuture([]); setDirty(false); setSelected(''); setPromptHistory([]); setSavedRevisions([]); await list(); });
  }
  function resetPrompt() { setCapabilities(null);setIsolationAsset(null);setIsolationMask(undefined);setConsent(false);setRevision('');setPromptHistory([]);setSavedRevisions([]); }
  async function save() { if (!project) return; await run(async () => { const value = await request<BodyProject>(`/api/body-studio/${project.id}`, json('PATCH', { title, document: doc, expectedVersion: project.version })); setProject(value); setDirty(false); await list(); setNotice('Editable project saved. Previous saved revisions remain recoverable.'); }); }
  async function upload(file: File | undefined, kind: BodyAsset['kind']) {
    if (!file || !project) return;
    await run(async () => {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Choose a PNG, JPEG, or WebP up to 10 MB.');
      const form = new FormData(); form.set('file', file); form.set('kind', kind);
      const result = await request<BodyAsset>(`/api/body-studio/${project.id}/assets`, { method: 'POST', body: form });
      setProject({ ...project, assets: [...assets, result] });
      if (kind === 'body') commit({ ...doc, photoAssetId: result.id });
      else if (kind === 'artwork') { const id = crypto.randomUUID(); commit({ ...doc, layers: [...doc.layers, { id, assetId: result.id, name: `Artwork ${doc.layers.length + 1}`, x: .5, y: .5, width: .4, height: Math.min(1, .4 * width / height * result.height / result.width), rotation: 0, opacity: .85, visible: true, skewX: 0, skewY: 0 }] }); setSelected(id); }
      setNotice('Private asset uploaded. Save the placement changes.');
    });
  }
  async function applyIsolation(file:File){if(!project||!isolationLayer)return;const form=new FormData();form.set('kind','artwork');form.set('file',file);const result=await request<BodyAsset>(`/api/body-studio/${project.id}/assets`,{method:'POST',body:form});setProject(previous=>previous?{...previous,assets:[...previous.assets,result]}:previous);commit({...doc,layers:doc.layers.map(item=>item.id===isolationLayer?{...item,assetId:result.id}:item)});setIsolationAsset(null);setNotice('Isolated PNG placed. Original asset retained; Undo restores its placement. Save to retain the change.');}
  async function isolateAi(){if(!project||!layer)return;if(capabilities?.segmentationProvider!=='local/u2netp'&&!consent)return;await run(async()=>{const result=await request<{asset:BodyAsset}>(`/api/body-studio/${project.id}/isolate`,json('POST',{assetId:layer.assetId,consent:capabilities?.segmentationProvider==='local/u2netp'||consent}));setProject(previous=>previous?{...previous,assets:[...previous.assets,result.asset]}:previous);const sourceAsset=assets.find(asset=>asset.id===layer.assetId);if(!sourceAsset)throw new Error('Original artwork unavailable.');const sourceImage=await image(sourceAsset.url),segmentedImage=await image(result.asset.url);const maskCanvas=document.createElement('canvas');maskCanvas.width=sourceAsset.width;maskCanvas.height=sourceAsset.height;const maskContext=maskCanvas.getContext('2d',{willReadFrequently:true});if(!maskContext)throw new Error('Canvas unavailable.');maskContext.drawImage(sourceImage,0,0);const originalPixels=maskContext.getImageData(0,0,maskCanvas.width,maskCanvas.height).data;maskContext.clearRect(0,0,maskCanvas.width,maskCanvas.height);maskContext.drawImage(segmentedImage,0,0);const isolatedPixels=maskContext.getImageData(0,0,maskCanvas.width,maskCanvas.height).data;const mask=new Uint8ClampedArray(maskCanvas.width*maskCanvas.height);for(let i=0;i<mask.length;i++)mask[i]=originalPixels[i*4+3]?Math.min(255,Math.round(isolatedPixels[i*4+3]*255/originalPixels[i*4+3])):0;setIsolationMask(mask);setIsolationLayer(layer.id);setIsolationAsset(sourceAsset);setNotice('AI segmentation ready. Refine the mask and preview before applying; your original remains in the library.');});}
  function point(event: {clientX:number;clientY:number}) {
    const matrix=svg.current?.getScreenCTM();if(!matrix)return {x:0,y:0};
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());return {x:p.x/width,y:p.y/height};
  }
  function cancelGesture(){if(gesture.current){setDoc(gesture.current.before);gesture.current=null;}else setSelected('');}
  function down(event: PointerEvent<SVGSVGElement>) {
    if(busy||compare||event.button!==0||gesture.current)return;
    const element=event.target as Element,target=element.closest('[data-layer]')?.getAttribute('data-layer')??undefined;
    const handle=element.closest('[data-handle]')?.getAttribute('data-handle');
    if(target)setSelected(target);else if(tool!=='pan'&&!mark)setSelected('');
    event.currentTarget.focus();event.currentTarget.setPointerCapture(event.pointerId);
    const mode=tool==='pan'?'pan':mark?'mark':handle??tool;
    gesture.current={before:doc,latest:doc,pointerId:event.pointerId,start:point(event),client:{x:event.clientX,y:event.clientY},scroll:{x:stage.current?.scrollLeft??0,y:stage.current?.scrollTop??0},mode,layer:target};
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const active=gesture.current;if(!active||active.pointerId!==event.pointerId)return;const p=point(event);
    if(active.mode==='pan'){if(stage.current){stage.current.scrollLeft=active.scroll.x+active.client.x-event.clientX;stage.current.scrollTop=active.scroll.y+active.client.y-event.clientY;}return;}
    let next=active.before;
    if(active.mode==='mark')next={...active.before,region:{x:unit(Math.min(active.start.x,p.x)),y:unit(Math.min(active.start.y,p.y)),width:Math.max(.001,Math.min(1,Math.abs(p.x-active.start.x))),height:Math.max(.001,Math.min(1,Math.abs(p.y-active.start.y)))}};
    else if(active.layer)next={...active.before,layers:active.before.layers.map(item=>{
      if(item.id!==active.layer)return item;
      if(active.mode==='rotate'){const a=Math.atan2((p.y-item.y)*height,(p.x-item.x)*width),b=Math.atan2((active.start.y-item.y)*height,(active.start.x-item.x)*width);let rotation=item.rotation+(a-b)*180/Math.PI;if(snap)rotation=Math.round(rotation/15)*15;return {...item,rotation:((rotation+540)%360)-180};}
      if(active.mode==='scale'||active.mode.startsWith('resize')){const r=-item.rotation*Math.PI/180;const dx=(p.x-item.x)*width,dy=(p.y-item.y)*height;const localX=dx*Math.cos(r)-dy*Math.sin(r),localY=dx*Math.sin(r)+dy*Math.cos(r);let w=Math.max(.01,Math.min(1,Math.abs(localX)*2/width)),h=Math.max(.01,Math.min(1,Math.abs(localY)*2/height));if(aspectLock){const factor=Math.max(w/item.width,h/item.height);const bounded=Math.min(factor,1/item.width,1/item.height);w=item.width*bounded;h=item.height*bounded;}return {...item,width:w,height:h};}
      const quantize=(n:number)=>unit(snap?Math.round(n*100)/100:n);return {...item,x:quantize(item.x+p.x-active.start.x),y:quantize(item.y+p.y-active.start.y)};
    })};
    active.latest=next;setDoc(next);
  }
  function up(event:PointerEvent<SVGSVGElement>){const active=gesture.current;if(active&&active.pointerId!==event.pointerId)return;gesture.current=null;if(active&&JSON.stringify(active.latest)!==JSON.stringify(active.before))commit(active.latest,active.before);}
  function duplicate(){if(!layer||doc.layers.length>=30)return;const id=crypto.randomUUID();commit({...doc,layers:[...doc.layers,{...layer,id,name:layer.name+' copy',x:unit(layer.x+.02),y:unit(layer.y+.02)}]});setSelected(id);}
  useEffect(()=>{
    function key(event:KeyboardEvent){if(isolationAsset||isTypingTarget(event.target)||event.isComposing||event.defaultPrevented||event.repeat&&['save','duplicate','remove'].includes(shortcutForEvent(event,bindings)??''))return;const action=shortcutForEvent(event,bindings);if(!action||busy)return;event.preventDefault();if(action==='cancel'){cancelGesture();return;}if(gesture.current)return;
      if(['select','pan','rotate','scale'].includes(action)){setTool(action as typeof tool);setMark(false);}
      else if(action==='undo')undo();else if(action==='redo')redo();else if(action==='save')void save();else if(action==='duplicate')duplicate();
      else if(action==='remove'&&layer){commit({...doc,layers:doc.layers.filter(item=>item.id!==selected)});setSelected('');}
      else if(action==='fit'){setZoom(1);stage.current?.scrollTo(0,0);}
      else if(action==='zoomIn'||action==='zoomOut')setZoom(value=>Math.max(1,Math.min(4,value+(action==='zoomIn'?.1:-.1))));
      else if(layer&&['left','right','up','down'].includes(action)){const step=event.shiftKey?.025:.0025;updateLayer({x:unit(layer.x+(action==='left'?-step:action==='right'?step:0)),y:unit(layer.y+(action==='up'?-step:action==='down'?step:0))});}
    }
    window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
  });
  async function exportImage(mode: 'preview' | 'artwork' | 'stencil') {
    await run(async () => {
      if (mode !== 'preview' && !layer) throw new Error('Select an artwork layer first.');
      const canvas = document.createElement('canvas');
      if (mode === 'preview') { canvas.width = width; canvas.height = height; }
      else { const source = assets.find(a => a.id === layer!.assetId)!; canvas.width = mode === 'stencil' ? printPixels(printMm) : source.width; canvas.height = Math.round(canvas.width * source.height / source.width); }
      if (canvas.width * canvas.height > (mode==='stencil'?20_000_000:40_000_000)) throw new Error('Export is too large. Choose a smaller print size.');
      const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Canvas is unavailable.');
      if (mode === 'preview') {
        if (!photo) throw new Error('Upload a body photograph first.');
        ctx.drawImage(await image(photo.url), 0, 0, width, height);
        for (const item of doc.layers.filter(l => l.visible)) { const asset = assets.find(a => a.id === item.assetId); if (!asset) continue; ctx.save(); ctx.translate(item.x * width, item.y * height); ctx.rotate(item.rotation * Math.PI / 180); ctx.transform(1, Math.tan(item.skewY * Math.PI / 180) * height / width, Math.tan(item.skewX * Math.PI / 180) * width / height, 1, 0, 0); ctx.globalAlpha = item.opacity; if (item.mask) { ctx.beginPath(); ctx.rect((item.mask.x - .5) * item.width * width, (item.mask.y - .5) * item.height * height, item.mask.width * item.width * width, item.mask.height * item.height * height); ctx.clip(); } ctx.drawImage(await image(asset.url), -item.width * width / 2, -item.height * height / 2, item.width * width, item.height * height); ctx.restore(); }
      } else {
        const asset = assets.find(a => a.id === layer!.assetId)!;
        if (mode === 'stencil') { ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
        if (mode === 'stencil' && mirror) { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); }
        ctx.drawImage(await image(asset.url), 0, 0, canvas.width, canvas.height);
        if (mode === 'stencil') {
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const result = stencilMode==='blackwork' ? blackworkContourPixels(pixels.data,canvas.width,canvas.height,threshold,false,stencilThickness,stencilMinimum) : stencilMode==='contour' ? contourStencilPixels(pixels.data,canvas.width,canvas.height,threshold,false,stencilThickness,stencilMinimum) : cleanStructurePixels(pixels.data,canvas.width,canvas.height,threshold,false,stencilThickness,stencilMinimum,2,false);
          pixels.data.set(result);
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.putImageData(pixels, 0, 0);
        }
      }
      download(await png(canvas), `midnight-${mode}${mode === 'stencil' ? `-candidate-${printMm}mm-300dpi` : ''}.png`);
      setNotice(mode === 'stencil' ? `Artwork-only stencil candidate exported at ${printMm} mm / 300 DPI. Set that width explicitly in print software; PNG viewer scaling is not verified. Manual cleanup and artist approval required.` : `${mode === 'preview' ? 'Saved-transform placement preview' : 'Separate original-resolution artwork'} exported.`);
    });
  }
  function printCalibration() {
    const page = window.open('', '_blank'); if (!page) { setError('Allow the print window to open.'); return; }
    page.document.title = 'Midnight Ink print calibration';
    const style = page.document.createElement('style'); style.textContent = '@page{margin:15mm}body{font:14px sans-serif;color:black}.ruler{width:100mm;height:10mm;border:1px solid black;box-sizing:border-box}'; page.document.head.append(style);
    const text = page.document.createElement('p'); text.textContent = 'Print at 100%, disable fit to page. Measure the rectangle: it must be exactly 100 mm wide. Correct printer scaling before printing artwork at its labeled width. Physical sizing is unverified until measured.'; page.document.body.append(text);
    const ruler = page.document.createElement('div'); ruler.className = 'ruler'; page.document.body.append(ruler); page.print();
  }
  const input = (label: string, value: number, min: number, max: number, step: number, change: (n: number) => void) => <label>{label}<input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={e => change(Number(e.target.value))} /><output>{Number(value.toFixed(3))}</output></label>;
  return <div className="body-studio">
    <header><p className="eyebrow">ARTIST FIRST · PRIVATE WORKSPACE</p><h1 className="page-title">Body Studio</h1><p className="muted">Independent artwork. Reversible placement. Your approval at every creative step.</p></header>
    <p className="body-note">Conceptual placement preview; a single photograph cannot verify anatomical dimensions or healed results. Professional review remains required. Rook and Academy practice guidance remains on paper and synthetic skin.</p>
    {error && <div role="alert" className="body-status body-error">{error}</div>}{notice && <div role="status" className="body-status">{notice}</div>}
    <fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}><div className="body-layout">
      <aside className="panel body-panel body-stack"><h2>Projects & assets</h2><label>Project title<input className="field" maxLength={120} value={title} onChange={e => { setTitle(e.target.value); setDirty(true); }} /></label><button className="btn" disabled={busy} onClick={() => void create()}>New Project</button>
        {projects.map(item => <div className="body-project" key={item.id}><button className="btn" disabled={busy} onClick={() => void open(item.id)}>{item.title}</button></div>)}
        {project && <><button className="btn" disabled={busy} onClick={() => void run(async () => { if (!confirm('Permanently delete this project and its private images?')) return; await request(`/api/body-studio/${project.id}`, { method: 'DELETE' }); setProject(null); setDoc(emptyBodyDocument()); setDirty(false); resetPrompt(); await list(); setNotice('Project deleted.'); })}>Delete project</button>
          {(['body', 'artwork', 'reference'] as const).map(kind => <label key={kind}>{kind === 'body' ? 'Upload Body Photo' : kind === 'artwork' ? 'Import Design' : 'Add reference'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e => { void upload(e.target.files?.[0], kind); e.target.value = ''; }} /></label>)}
          <h3>Layers</h3>{photo && <p className="body-note">Photo master · locked pixels. Upload normalization removes metadata and corrects orientation; placement never repaints this master.</p>}{doc.layers.map(item => <div className={`body-layer ${selected === item.id ? 'active' : ''}`} key={item.id}><input aria-label={`Show ${item.name}`} type="checkbox" checked={item.visible} onChange={e => commit({ ...doc, layers: doc.layers.map(l => l.id === item.id ? { ...l, visible: e.target.checked } : l) })} /><button onClick={() => {setSelected(item.id);}}>{item.name}</button></div>)}
          {layer && <button className="btn" onClick={() => { commit({ ...doc, layers: doc.layers.filter(l => l.id !== selected) }); setSelected(''); }}>Remove layer</button>}
          <details><summary>Private asset deletion</summary>{assets.map(asset => <button className="btn" key={asset.id} disabled={busy || asset.id === doc.photoAssetId || doc.layers.some(l => l.assetId === asset.id)} onClick={() => void run(async () => { await request(`/api/body-studio/${project.id}/assets/${asset.id}`, { method: 'DELETE' }); setProject({ ...project, assets: assets.filter(a => a.id !== asset.id) }); setNotice('Unused asset deleted.'); })}>Delete {asset.kind} · {asset.width}×{asset.height}</button>)}<p className="body-note">Assets retained by saved revisions or approved requests cannot be deleted individually. Delete the project to erase its complete private image and revision history.</p></details>
          <details><summary>Recover saved revisions</summary><button className="btn" onClick={() => void run(async () => { const result = await request<{revisions:typeof savedRevisions}>(`/api/body-studio/${project.id}/revisions`); setSavedRevisions(result.revisions); })}>Load saved history</button>{savedRevisions.map(item => <button key={item.id} className="btn" onClick={() => void run(async () => { if (!confirm('Restore this saved revision? Unsaved changes will be discarded; current saved history remains recoverable.')) return; const value = await request<BodyProject>(`/api/body-studio/${project.id}/revisions/${item.id}/restore`, json('POST', {expectedVersion:project.version})); setProject(value); setDoc(value.document); setTitle(value.title); setDirty(false); setPast([]); setFuture([]); setSelected(''); })}>Restore revision {item.version}</button>)}</details>
        </>}
      </aside>
      <section className="panel body-panel body-canvas-panel"><h2>Placement canvas</h2><div className="body-tools"><button className="btn" disabled={busy || !photo} aria-pressed={mark} onClick={() => setMark(!mark)}>Mark Placement</button><button className="btn" disabled={!past.length || busy} onClick={undo}>Undo</button><button className="btn" disabled={!future.length || busy} onClick={redo}>Redo</button><button className="btn" aria-pressed={compare} onClick={() => setCompare(!compare)}>Compare original</button><button className="btn btn-primary" disabled={!project || busy || !dirty} onClick={() => void save()}>Save</button></div>
        <div className="body-workspace"><div ref={stage} className="body-stage">{photo ? <svg ref={svg} viewBox={`0 0 ${width} ${height}`} style={{ minWidth: `${zoom * 100}%` }} role="img" aria-label="Body placement canvas. Select a layer and drag, or use numeric placement controls." tabIndex={0} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={event=>{if(gesture.current?.pointerId===event.pointerId)cancelGesture();}} onLostPointerCapture={event=>{if(gesture.current?.pointerId===event.pointerId)cancelGesture();}}><image href={photo.url} width={width} height={height} />{!compare && doc.layers.filter(l => l.visible).map(item => { const asset = assets.find(a => a.id === item.assetId); return asset && <g key={item.id} data-layer={item.id} opacity={item.opacity} transform={`translate(${item.x * width} ${item.y * height}) rotate(${item.rotation}) matrix(1 ${Math.tan(item.skewY * Math.PI / 180) * height / width} ${Math.tan(item.skewX * Math.PI / 180) * width / height} 1 0 0)`} onPointerDown={() => setSelected(item.id)}><defs><clipPath id={`body-mask-${item.id}`}><rect x={((item.mask?.x ?? 0) - .5) * item.width * width} y={((item.mask?.y ?? 0) - .5) * item.height * height} width={(item.mask?.width ?? 1) * item.width * width} height={(item.mask?.height ?? 1) * item.height * height} /></clipPath></defs><image clipPath={`url(#body-mask-${item.id})`} href={asset.url} x={-item.width * width / 2} y={-item.height * height / 2} width={item.width * width} height={item.height * height} preserveAspectRatio="none" />{selected === item.id && <g opacity={1}><rect x={-item.width * width / 2} y={-item.height * height / 2} width={item.width * width} height={item.height * height} fill="none" stroke="#e7bd81" strokeWidth={Math.max(width / 500, 1)} />{[-1,1].flatMap(x=>[-1,1].map(y=><rect key={`${x}:${y}`} data-handle="resize" x={x*item.width*width/2-width/100} y={y*item.height*height/2-width/100} width={width/50} height={width/50} fill="#e7bd81" stroke="#101111" cursor="nwse-resize" />))}<line x1={0} y1={-item.height*height/2} x2={0} y2={-item.height*height/2-width/25} stroke="#e7bd81" strokeWidth={width/500}/><circle data-handle="rotate" cx={0} cy={-item.height*height/2-width/25} r={width/70} fill="#e7bd81" stroke="#101111" cursor="grab" /></g>}</g>; })}{!compare && doc.region && <rect x={doc.region.x * width} y={doc.region.y * height} width={doc.region.width * width} height={doc.region.height * height} fill="#b84e4c22" stroke="#e7bd81" strokeWidth={width / 350} strokeDasharray={`${width / 100} ${width / 100}`} pointerEvents="none" />}</svg> : <p className="body-empty">Create a project, then upload a private body photograph. Import artwork to begin manual placement without AI credentials.</p>}</div>
        <div className="body-stack body-placement-controls"><div className="body-tools" role="toolbar" aria-label="Placement tools">{(['select','pan','rotate','scale'] as const).map(value=><button className="btn" key={value} aria-pressed={tool===value} onClick={()=>{setTool(value);setMark(false);}}>{value}</button>)}<button className="btn" onClick={()=>{setZoom(1);stage.current?.scrollTo(0,0);}}>Fit canvas</button>{layer&&<button className="btn" disabled={doc.layers.length>=30} onClick={duplicate}>Duplicate</button>}</div><label className="body-check"><input type="checkbox" checked={aspectLock} onChange={event=>setAspectLock(event.target.checked)}/>Lock aspect ratio</label><label className="body-check"><input type="checkbox" checked={snap} onChange={event=>setSnap(event.target.checked)}/>Snap movement (1%) and rotation (15°)</label><p className="body-note">Drag a corner to resize, the round handle to rotate. Ctrl/Command + wheel zooms. Pan tool drags the viewport. Escape cancels an active gesture.</p><details><summary>Keyboard shortcuts</summary><p className="body-note">Settings are saved in this browser for this private project. Mod means Ctrl on Windows/Linux or Command on macOS. Shortcuts pause while typing. Shift + arrows nudges farther.</p>{(Object.keys(defaultShortcuts)as ShortcutAction[]).map(action=><label key={action}>{action}<input className="field" value={shortcutDraft[action]} onChange={event=>setShortcutDraft({...shortcutDraft,[action]:event.target.value})}/></label>)}{shortcutConflicts(shortcutDraft).map(message=><p role="status" key={message}>{message}</p>)}<button className="btn" disabled={!project||shortcutConflicts(shortcutDraft).length>0} onClick={()=>{setBindings({...shortcutDraft});try{if(project)localStorage.setItem('midnight-body-shortcuts:'+project.id,JSON.stringify(shortcutDraft));}catch{setNotice('Shortcuts applied for this session; browser storage is unavailable.');}}}>Save shortcuts</button><button className="btn" onClick={()=>{setShortcutDraft({...defaultShortcuts});setBindings({...defaultShortcuts});try{if(project)localStorage.removeItem('midnight-body-shortcuts:'+project.id);}catch{}}}>Restore defaults</button></details>{input('Canvas zoom (scroll to pan)', zoom, 1, 3, .1, setZoom)}{layer && <><h3>{layer.name} · deterministic transforms</h3>{doc.calibration && <p className="body-note">Approximate width at the reference plane: {(layer.width * width * doc.calibration.knownMm / doc.calibration.pixels).toFixed(1)} mm. Verify directly; curvature and perspective affect this estimate.</p>}{input('Horizontal position', layer.x, 0, 1, .005, x => updateLayer({ x }))}{input('Vertical position', layer.y, 0, 1, .005, y => updateLayer({ y }))}{input('Width', layer.width, .01, 1, .005, width => updateLayer({ width }))}{input('Height', layer.height, .01, 1, .005, height => updateLayer({ height }))}{input('Rotation', layer.rotation, -180, 180, 1, rotation => updateLayer({ rotation }))}{input('Opacity', layer.opacity, 0, 1, .01, opacity => updateLayer({ opacity }))}<details className="body-background-tool"><summary>Isolate Artwork</summary><p className="body-note">Local color removal preserves enclosed design details. Preview, sample colors, and refine with a brush before applying. AI segmentation handles complex scenes when configured.</p><button className="btn" onClick={()=>{const asset=assets.find(value=>value.id===layer.assetId);if(asset){setIsolationMask(undefined);setIsolationAsset(asset);setIsolationLayer(layer.id);}}}>Local isolation & mask refinement</button><label className="body-check"><input type="checkbox" checked={consent} onChange={event=>setConsent(event.target.checked)}/>Allow the selected artwork to be sent for external segmentation</label><button className="btn" disabled={!capabilities?.segmentation||(capabilities.segmentationProvider!=='local/u2netp'&&!consent)} onClick={()=>void isolateAi()}>Run {capabilities?.segmentationProvider==='local/u2netp'?'local':'external'} segmentation</button><p className="body-note">Provider: {capabilities?.segmentationProvider??'unavailable'}. Originals remain unchanged.</p></details>{input('Perspective horizontal', layer.skewX, -45, 45, 1, skewX => updateLayer({ skewX }))}{input('Perspective vertical', layer.skewY, -45, 45, 1, skewY => updateLayer({ skewY }))}{input('Mask inset (non-destructive)', layer.mask?.x ?? 0, 0, .45, .01, inset => updateLayer({ mask: {x:inset,y:inset,width:1-inset*2,height:1-inset*2} }))}</>}
          <details><summary>Physical calibration</summary><label>Known reference length in mm<input className="field" type="number" min="1" max="3000" value={knownMm} onChange={e => setKnownMm(Number(e.target.value))} /></label><label>Corresponding pixels in original photograph<input className="field" type="number" min="1" max="20000" value={knownPixels} onChange={e => setKnownPixels(Number(e.target.value))} /></label><button className="btn" onClick={() => { if (knownMm > 0 && knownMm <= 3000 && knownPixels > 0 && knownPixels <= 20000) commit({ ...doc, calibration: { knownMm, pixels: knownPixels } }); }}>Save reference calibration</button><p className="body-note">Measure a known reference in the same plane. Perspective and body curvature still make this approximate; verify physical dimensions directly with the artist.</p></details>
          <h3>Export</h3><div className="body-tools"><button className="btn" disabled={!photo || busy} onClick={() => void exportImage('preview')}>Placement PNG</button><button className="btn" disabled={!layer || busy} onClick={() => void exportImage('artwork')}>Selected artwork PNG</button></div><p className="body-note">Selected artwork exports the chosen artwork asset (including any transparent PNG you create), independently of placement transforms. Placement exports include all visible layers without selection guides.</p>
          <details><summary>Stencil candidate & print</summary><label>Conversion<select className="field" value={stencilMode} onChange={e=>{setStencilMode(e.target.value as typeof stencilMode);setThreshold(110);}}><option value="blackwork">Blackwork Contour</option><option value="contour">Smart Contour</option><option value="structure">Clean Structure</option></select></label>{input(stencilMode==='blackwork'?'Ink darkness':'Edge strength', threshold, 1, stencilMode==='blackwork'?255:1020, 1, setThreshold)}{input('Line thickness',stencilThickness,0,3,1,setStencilThickness)}{input('Minimum component size',stencilMinimum,1,100,1,setStencilMinimum)}<label>Print width (mm, 300 DPI)<input className="field" type="number" min="1" max="1000" value={printMm} onChange={e => setPrintMm(Number(e.target.value))} /></label><label className="body-check"><input type="checkbox" checked={mirror} onChange={e => setMirror(e.target.checked)} />Mirror stencil candidate</label><div className="body-tools"><button className="btn" disabled={!layer || busy} onClick={() => void exportImage('stencil')}>Export stencil PNG</button><button className="btn" onClick={printCalibration}>Print calibration ruler</button></div><p className="body-note">Only the selected artwork asset is converted. Isolate photographed artwork first; the Blackwork Contour option outlines filled ink regions and negative spaces. Manual cleanup and artist review are required. Check contours, remove unwanted details, and measure the calibration ruler before printing.</p></details>
        </div></div><p className="body-note">{dirty ? 'Unsaved changes' : project ? `Saved revision ${project.version}` : 'No project selected'} · Undo history stays available during this editing session.</p>
      </section>
      <aside className="panel body-panel body-stack body-library"><h2>Artwork library</h2><p className="body-note">Create and refine artwork in Design Studio, then fit it to the body here.</p><Link className="btn" href="/design">Open Design Studio</Link><button className="btn" onClick={()=>void run(async()=>{const value=await request<{designs:typeof library}>('/api/design-studio/designs');setLibrary(value.designs);setLibraryLoaded(true);})}>Browse My Designs</button>{libraryLoaded&&!library.length&&<p>No saved artwork yet.</p>}{library.map(item=><div className="body-library-item" key={item.id}><img src={item.url} alt={item.name}/><strong>{item.name}</strong><Link className="btn" href={'/design?design='+item.id}>Edit design</Link><button className="btn" disabled={!project||dirty} onClick={()=>void importDesign(item.id)}>Add artwork layer</button>{layer&&<button className="btn" disabled={!project||dirty} onClick={()=>void importDesign(item.id,layer.id)}>Use latest revision on selected layer</button>}</div>)}{dirty&&<p className="body-note">Save placement changes before importing artwork.</p>}{layer&&<button className="btn" disabled={!project||dirty} onClick={()=>void editArtwork()}>Edit selected artwork in Design Studio</button>}<h3>Placement instruction</h3><label>Instruction<input className="field" value={revision} onChange={e=>setRevision(e.target.value)} placeholder="Make it smaller / move it left"/></label><button className="btn" disabled={!layer||!revision.trim()} onClick={()=>{try{commit(applyPlacementRevision(doc,selected,revision));setNotice('Placement updated. Save to retain this revision.');}catch(cause){setError(cause instanceof Error?cause.message:'Use the manual controls.');}}}>Apply placement instruction</button><details><summary>Saved request history</summary><button className="btn" disabled={!project} onClick={()=>void run(async()=>{if(!project)return;const value=await request<{prompts:typeof promptHistory}>(`/api/body-studio/${project.id}/prompts`);setPromptHistory(value.prompts);})}>Load history</button>{promptHistory.map(item=><div key={item.id}><p>Original request</p><pre>{item.original}</pre><p>Approved request</p><pre>{item.optimized}</pre></div>)}</details></aside>
    </div></fieldset>
    {isolationAsset&&<BodyStudioIsolation key={isolationAsset.id} asset={isolationAsset} initialMask={isolationMask} onApply={applyIsolation} onClose={()=>setIsolationAsset(null)}/>}
  </div>;
}
