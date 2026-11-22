'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { emptyBodyDocument, printPixels, type BodyAsset, type BodyDocument, type BodyLayer, type BodyProject } from '@/lib/body-studio';
import { optimizePrompt, approveOptimization, applyPlacementRevision } from '@/lib/body-studio-optimizer';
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
  const [projects, setProjects] = useState<BodyProject[]>([]);
  const [project, setProject] = useState<BodyProject | null>(null);
  const [doc, setDoc] = useState<BodyDocument>(emptyBodyDocument);
  const [title, setTitle] = useState('Untitled body study');
  const [past, setPast] = useState<BodyDocument[]>([]), [future, setFuture] = useState<BodyDocument[]>([]);
  const [selected, setSelected] = useState(''), [mark, setMark] = useState(false), [compare, setCompare] = useState(false);
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [original, setOriginal] = useState(''), [optimized, setOptimized] = useState('');
  const [optimization, setOptimization] = useState<ReturnType<typeof optimizePrompt> | null>(null);
  const [approved, setApproved] = useState(false), [consent, setConsent] = useState(false);
  const [optimizationEnabled, setOptimizationEnabled] = useState(true), [revision, setRevision] = useState('');
  const [promptDirty, setPromptDirty] = useState(false);
  const [promptHistory, setPromptHistory] = useState<{id:string;original:string;optimized:string}[]>([]);
  const [savedRevisions, setSavedRevisions] = useState<{id:string;version:number;title:string}[]>([]);
  const [threshold, setThreshold] = useState(110), [contrast, setContrast] = useState(1.4), [mirror, setMirror] = useState(false), [printMm, setPrintMm] = useState(100);
  const [knownMm, setKnownMm] = useState(100), [knownPixels, setKnownPixels] = useState(500);
  const [zoom, setZoom] = useState(1);
  const svg = useRef<SVGSVGElement>(null);
  const gesture = useRef<{ before: BodyDocument; start: { x: number; y: number }; layer?: string } | null>(null);
  const assets = project?.assets ?? [], photo = assets.find(a => a.id === doc.photoAssetId), layer = doc.layers.find(l => l.id === selected);
  const width = photo?.width ?? 1000, height = photo?.height ?? 1000;
  async function list() { const result = await request<BodyProject[] | { projects: BodyProject[] }>('/api/body-studio'); setProjects(Array.isArray(result) ? result : result.projects); }
  useEffect(() => { void list().catch(cause => setError(cause.message)); }, []);
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) { if (dirty || promptDirty) event.preventDefault(); }
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, promptDirty]);
  function commit(next: BodyDocument, before = doc) { setPast(values => [...values.slice(-49), before]); setFuture([]); setDoc(next); setDirty(true); }
  function updateLayer(patch: Partial<BodyLayer>) { if (layer) commit({ ...doc, layers: doc.layers.map(item => item.id === layer.id ? { ...item, ...patch } : item) }); }
  function undo() { const previous = past.at(-1); if (previous) { setFuture(values => [doc, ...values]); setPast(values => values.slice(0, -1)); setDoc(previous); setDirty(true); } }
  function redo() { const next = future[0]; if (next) { setPast(values => [...values, doc]); setFuture(values => values.slice(1)); setDoc(next); setDirty(true); } }
  async function run(action: () => Promise<void>) { setBusy(true); setError(''); setNotice(''); try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The operation failed.'); } finally { setBusy(false); } }
  async function open(id: string) {
    if ((dirty || promptDirty) && !confirm('Open another project and discard unsaved changes?')) return;
    resetPrompt();
    await run(async () => { const value = await request<BodyProject>(`/api/body-studio/${id}`); setProject(value); setDoc(value.document); setTitle(value.title); setPast([]); setFuture([]); setSelected(''); setDirty(false); setOptimization(null); setApproved(false); setPromptHistory([]); setSavedRevisions([]); });
  }
  async function create() {
    if ((dirty || promptDirty) && !confirm('Create another project and discard unsaved changes?')) return;
    resetPrompt();
    await run(async () => { const value = await request<BodyProject>('/api/body-studio', json('POST', { title: title.trim() || 'Untitled body study' })); setProject(value); setDoc(value.document); setPast([]); setFuture([]); setDirty(false); setSelected(''); setApproved(false); setOptimization(null); setPromptHistory([]); setSavedRevisions([]); await list(); });
  }
  function resetPrompt() { setOriginal(''); setOptimized(''); setOptimization(null); setApproved(false); setConsent(false); setRevision(''); setPromptHistory([]); setSavedRevisions([]); setPromptDirty(false); }
  async function save() { if (!project) return; await run(async () => { const value = await request<BodyProject>(`/api/body-studio/${project.id}`, json('PATCH', { title, document: doc, expectedVersion: project.version })); setProject(value); setDirty(false); await list(); setNotice('Editable project saved. Previous saved revisions remain recoverable.'); }); }
  async function upload(file: File | undefined, kind: BodyAsset['kind']) {
    if (!file || !project) return;
    await run(async () => {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Choose a PNG, JPEG, or WebP up to 10 MB.');
      const form = new FormData(); form.set('file', file); form.set('kind', kind);
      const result = await request<BodyAsset>(`/api/body-studio/${project.id}/assets`, { method: 'POST', body: form });
      setProject({ ...project, assets: [...assets, result] }); setApproved(false);
      if (kind === 'body') commit({ ...doc, photoAssetId: result.id });
      else if (kind === 'artwork') { const id = crypto.randomUUID(); commit({ ...doc, layers: [...doc.layers, { id, assetId: result.id, name: `Artwork ${doc.layers.length + 1}`, x: .5, y: .5, width: .4, height: Math.min(1, .4 * width / height * result.height / result.width), rotation: 0, opacity: .85, visible: true, skewX: 0, skewY: 0 }] }); setSelected(id); }
      setNotice('Private asset uploaded. Save the placement changes.');
    });
  }
  function point(event: PointerEvent<SVGSVGElement>) { const bounds = svg.current!.getBoundingClientRect(); return { x: unit((event.clientX - bounds.left) / bounds.width), y: unit((event.clientY - bounds.top) / bounds.height) }; }
  function down(event: PointerEvent<SVGSVGElement>) {
    if (busy || compare || !photo || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId); const p = point(event);
    const target = (event.target as Element).closest('[data-layer]')?.getAttribute('data-layer') || selected;
    gesture.current = { before: doc, start: p, layer: mark ? undefined : target };
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const active = gesture.current; if (!active) return; const p = point(event);
    if (mark) setDoc({ ...active.before, region: { x: Math.min(active.start.x, p.x), y: Math.min(active.start.y, p.y), width: Math.max(.001, Math.abs(p.x - active.start.x)), height: Math.max(.001, Math.abs(p.y - active.start.y)) } });
    else if (active.layer) setDoc({ ...active.before, layers: active.before.layers.map(item => item.id === active.layer ? { ...item, x: unit(item.x + p.x - active.start.x), y: unit(item.y + p.y - active.start.y) } : item) });
  }
  function up() { if (gesture.current) { commit(doc, gesture.current.before); gesture.current = null; } }
  async function exportImage(mode: 'preview' | 'artwork' | 'stencil') {
    await run(async () => {
      if (mode !== 'preview' && !layer) throw new Error('Select an artwork layer first.');
      const canvas = document.createElement('canvas');
      if (mode === 'preview') { canvas.width = width; canvas.height = height; }
      else { const source = assets.find(a => a.id === layer!.assetId)!; canvas.width = mode === 'stencil' ? printPixels(printMm) : source.width; canvas.height = Math.round(canvas.width * source.height / source.width); }
      if (canvas.width * canvas.height > 40_000_000) throw new Error('Export exceeds the 40 megapixel limit. Choose a smaller print size.');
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
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height), gray = new Float32Array(canvas.width * canvas.height);
          for (let i = 0; i < gray.length; i++) gray[i] = Math.max(0, Math.min(255, ((pixels.data[i * 4] * .2126 + pixels.data[i * 4 + 1] * .7152 + pixels.data[i * 4 + 2] * .0722) - 128) * contrast + 128));
          for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) { const i = y * canvas.width + x; const edge = x > 0 && y > 0 && (Math.abs(gray[i] - gray[i - 1]) + Math.abs(gray[i] - gray[i - canvas.width])) > threshold; const value = edge ? 0 : 255; pixels.data.set([value, value, value, 255], i * 4); }
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.putImageData(pixels, 0, 0);
        }
      }
      download(await png(canvas), `midnight-${mode}${mode === 'stencil' ? `-candidate-${printMm}mm-300dpi` : ''}.png`);
      setNotice(mode === 'stencil' ? `Edge-based stencil candidate exported at ${printMm} mm / 300 DPI. Set that width explicitly in print software; PNG viewer scaling is not verified. Manual cleanup and artist approval required.` : `${mode === 'preview' ? 'Saved-transform placement preview' : 'Separate original-resolution artwork'} exported.`);
    });
  }
  function printCalibration() {
    const page = window.open('', '_blank'); if (!page) { setError('Allow the print window to open.'); return; }
    page.document.title = 'Midnight Ink print calibration';
    const style = page.document.createElement('style'); style.textContent = '@page{margin:15mm}body{font:14px sans-serif;color:black}.ruler{width:100mm;height:10mm;border:1px solid black;box-sizing:border-box}'; page.document.head.append(style);
    const text = page.document.createElement('p'); text.textContent = 'Print at 100%, disable fit to page. Measure the rectangle: it must be exactly 100 mm wide. Correct printer scaling before printing artwork at its labeled width. Physical sizing is unverified until measured.'; page.document.body.append(text);
    const ruler = page.document.createElement('div'); ruler.className = 'ruler'; page.document.body.append(ruler); page.print();
  }
  async function approveRequest() {
    if (!project) { setError('Create or open a project to retain the original request and approval history.'); return; }
    await run(async () => {
      const review = optimizePrompt({original,referenceIds:assets.filter(a => a.kind === 'reference').map(a => a.id)});
      const approval = approveOptimization(review, optimized, optimizationEnabled);
      await request(`/api/body-studio/${project.id}/prompts`,json('POST',approval));
      setApproved(true); setPromptDirty(false); setNotice('Original request, reviewed prompt and approval saved to private history.');
    });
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
          <h3>Layers</h3>{photo && <p className="body-note">Photo master · locked pixels. Upload normalization removes metadata and corrects orientation; placement never repaints this master.</p>}{doc.layers.map(item => <div className={`body-layer ${selected === item.id ? 'active' : ''}`} key={item.id}><input aria-label={`Show ${item.name}`} type="checkbox" checked={item.visible} onChange={e => commit({ ...doc, layers: doc.layers.map(l => l.id === item.id ? { ...l, visible: e.target.checked } : l) })} /><button onClick={() => setSelected(item.id)}>{item.name}</button></div>)}
          {layer && <button className="btn" onClick={() => { commit({ ...doc, layers: doc.layers.filter(l => l.id !== selected) }); setSelected(''); }}>Remove layer</button>}
          <details><summary>Private asset deletion</summary>{assets.map(asset => <button className="btn" key={asset.id} disabled={busy || asset.id === doc.photoAssetId || doc.layers.some(l => l.assetId === asset.id)} onClick={() => void run(async () => { await request(`/api/body-studio/${project.id}/assets/${asset.id}`, { method: 'DELETE' }); setProject({ ...project, assets: assets.filter(a => a.id !== asset.id) }); setNotice('Unused asset deleted.'); })}>Delete {asset.kind} · {asset.width}×{asset.height}</button>)}<p className="body-note">Assets retained by saved revisions or approved requests cannot be deleted individually. Delete the project to erase its complete private image and revision history.</p></details>
          <details><summary>Recover saved revisions</summary><button className="btn" onClick={() => void run(async () => { const result = await request<{revisions:typeof savedRevisions}>(`/api/body-studio/${project.id}/revisions`); setSavedRevisions(result.revisions); })}>Load saved history</button>{savedRevisions.map(item => <button key={item.id} className="btn" onClick={() => void run(async () => { if (!confirm('Restore this saved revision? Unsaved changes will be discarded; current saved history remains recoverable.')) return; const value = await request<BodyProject>(`/api/body-studio/${project.id}/revisions/${item.id}/restore`, json('POST', {expectedVersion:project.version})); setProject(value); setDoc(value.document); setTitle(value.title); setDirty(false); setPast([]); setFuture([]); setSelected(''); })}>Restore revision {item.version}</button>)}</details>
        </>}
      </aside>
      <section className="panel body-panel body-canvas-panel"><h2>Placement canvas</h2><div className="body-tools"><button className="btn" disabled={busy || !photo} aria-pressed={mark} onClick={() => setMark(!mark)}>Mark Placement</button><button className="btn" disabled={!past.length || busy} onClick={undo}>Undo</button><button className="btn" disabled={!future.length || busy} onClick={redo}>Redo</button><button className="btn" aria-pressed={compare} onClick={() => setCompare(!compare)}>Compare original</button><button className="btn btn-primary" disabled={!project || busy || !dirty} onClick={() => void save()}>Save</button></div>
        <div className="body-stage">{photo ? <svg ref={svg} viewBox={`0 0 ${width} ${height}`} style={{ minWidth: `${zoom * 100}%` }} role="img" aria-label="Body placement canvas. Select a layer and drag, or use numeric placement controls." tabIndex={0} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={event => { if (!busy && layer && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); updateLayer({ x: unit(layer.x + (event.key === 'ArrowLeft' ? -.005 : event.key === 'ArrowRight' ? .005 : 0)), y: unit(layer.y + (event.key === 'ArrowUp' ? -.005 : event.key === 'ArrowDown' ? .005 : 0)) }); } }}><image href={photo.url} width={width} height={height} />{!compare && doc.layers.filter(l => l.visible).map(item => { const asset = assets.find(a => a.id === item.assetId); return asset && <g key={item.id} data-layer={item.id} opacity={item.opacity} transform={`translate(${item.x * width} ${item.y * height}) rotate(${item.rotation}) matrix(1 ${Math.tan(item.skewY * Math.PI / 180) * height / width} ${Math.tan(item.skewX * Math.PI / 180) * width / height} 1 0 0)`} onPointerDown={() => setSelected(item.id)}><defs><clipPath id={`body-mask-${item.id}`}><rect x={((item.mask?.x ?? 0) - .5) * item.width * width} y={((item.mask?.y ?? 0) - .5) * item.height * height} width={(item.mask?.width ?? 1) * item.width * width} height={(item.mask?.height ?? 1) * item.height * height} /></clipPath></defs><image clipPath={`url(#body-mask-${item.id})`} href={asset.url} x={-item.width * width / 2} y={-item.height * height / 2} width={item.width * width} height={item.height * height} preserveAspectRatio="none" />{selected === item.id && <rect x={-item.width * width / 2} y={-item.height * height / 2} width={item.width * width} height={item.height * height} fill="none" stroke="#e7bd81" strokeWidth={Math.max(width / 500, 1)} />}</g>; })}{!compare && doc.region && <rect x={doc.region.x * width} y={doc.region.y * height} width={doc.region.width * width} height={doc.region.height * height} fill="#b84e4c22" stroke="#e7bd81" strokeWidth={width / 350} strokeDasharray={`${width / 100} ${width / 100}`} pointerEvents="none" />}</svg> : <p className="body-empty">Create a project, then upload a private body photograph. Import artwork to begin manual placement without AI credentials.</p>}</div>
        <div className="body-stack">{input('Canvas zoom (scroll to pan)', zoom, 1, 3, .1, setZoom)}{layer && <><h3>{layer.name} · deterministic transforms</h3>{doc.calibration && <p className="body-note">Approximate width at the reference plane: {(layer.width * width * doc.calibration.knownMm / doc.calibration.pixels).toFixed(1)} mm. Verify directly; curvature and perspective affect this estimate.</p>}{input('Horizontal position', layer.x, 0, 1, .005, x => updateLayer({ x }))}{input('Vertical position', layer.y, 0, 1, .005, y => updateLayer({ y }))}{input('Width', layer.width, .01, 1, .005, width => updateLayer({ width }))}{input('Height', layer.height, .01, 1, .005, height => updateLayer({ height }))}{input('Rotation', layer.rotation, -180, 180, 1, rotation => updateLayer({ rotation }))}{input('Opacity', layer.opacity, 0, 1, .01, opacity => updateLayer({ opacity }))}{input('Perspective horizontal', layer.skewX, -45, 45, 1, skewX => updateLayer({ skewX }))}{input('Perspective vertical', layer.skewY, -45, 45, 1, skewY => updateLayer({ skewY }))}{input('Mask inset (non-destructive)', layer.mask?.x ?? 0, 0, .45, .01, inset => updateLayer({ mask: {x:inset,y:inset,width:1-inset*2,height:1-inset*2} }))}</>}
          <details><summary>Physical calibration</summary><label>Known reference length in mm<input className="field" type="number" min="1" max="3000" value={knownMm} onChange={e => setKnownMm(Number(e.target.value))} /></label><label>Corresponding pixels in original photograph<input className="field" type="number" min="1" max="20000" value={knownPixels} onChange={e => setKnownPixels(Number(e.target.value))} /></label><button className="btn" onClick={() => { if (knownMm > 0 && knownMm <= 3000 && knownPixels > 0 && knownPixels <= 20000) commit({ ...doc, calibration: { knownMm, pixels: knownPixels } }); }}>Save reference calibration</button><p className="body-note">Measure a known reference in the same plane. Perspective and body curvature still make this approximate; verify physical dimensions directly with the artist.</p></details>
          <h3>Export</h3><div className="body-tools"><button className="btn" disabled={!photo || busy} onClick={() => void exportImage('preview')}>Placement PNG</button><button className="btn" disabled={!layer || busy} onClick={() => void exportImage('artwork')}>Selected artwork PNG</button></div><p className="body-note">Selected artwork exports original pixels, independently of placement transforms. Alpha is preserved when available; opaque imports stay opaque. Placement exports include all visible layers without selection guides.</p>
          <details><summary>Stencil candidate & print</summary>{input('Edge threshold', threshold, 10, 255, 1, setThreshold)}{input('Contrast', contrast, .5, 3, .1, setContrast)}<label>Print width (mm, 300 DPI)<input className="field" type="number" min="1" max="1000" value={printMm} onChange={e => setPrintMm(Number(e.target.value))} /></label><label className="body-check"><input type="checkbox" checked={mirror} onChange={e => setMirror(e.target.checked)} />Mirror stencil candidate</label><div className="body-tools"><button className="btn" disabled={!layer || busy} onClick={() => void exportImage('stencil')}>Edge linework PNG</button><button className="btn" onClick={printCalibration}>Print calibration ruler</button></div><p className="body-note">Edge extraction is a candidate for manual cleanup, not artist-verified transfer artwork. Check contours, remove unwanted details, and measure the calibration ruler before printing.</p></details>
        </div><p className="body-note">{dirty ? 'Unsaved changes' : project ? `Saved revision ${project.version}` : 'No project selected'} · Undo history stays available during this editing session.</p>
      </section>
      <aside className="panel body-panel body-prompt body-stack"><h2>Prompt optimizer</h2><label>Original Request<textarea className="field" maxLength={4000} value={original} onChange={e => { setOriginal(e.target.value); setApproved(false); setPromptDirty(true); }} placeholder="Describe the artwork, references, colors and what must remain unchanged." /></label><div className="body-tools"><button className="btn" disabled={!original.trim()} onClick={() => { const value = optimizePrompt({ original, referenceIds: assets.filter(a => a.kind === 'reference').map(a => a.id) }); setOptimization(value); setOptimized(value.optimized); setOptimizationEnabled(true); setApproved(false); }}>Optimize Prompt</button><button className="btn" disabled={!original.trim()} onClick={() => { setOptimized(original); setOptimization(null); setOptimizationEnabled(false); setApproved(false); }}>Use Original</button></div>
        <label className="body-check"><input type="checkbox" checked={optimizationEnabled} onChange={e => { setOptimizationEnabled(e.target.checked); setApproved(false); }} />Use optimization (disable to approve the exact original)</label><label>Optimized Request<textarea className="field" value={optimized} onChange={e => { setOptimized(e.target.value); setApproved(false); setPromptDirty(true); }} /></label>{optimization && <><h3>Detected Requirements</h3><pre>{JSON.stringify(optimization.requirements, null, 2)}</pre><h3>Potential Issues</h3><pre>{JSON.stringify(optimization.issues, null, 2)}</pre><details><summary>Structured specification</summary><pre>{JSON.stringify(optimization.spec, null, 2)}</pre></details></>}
        <label className="body-check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />I consent to sending selected references and instructions to a third-party AI provider when generation is configured.</label><button className="btn" disabled={!original.trim() || !(optimizationEnabled ? optimized.trim() : original.trim())} onClick={() => void approveRequest()}>Approve request</button><button className="btn btn-primary" disabled={busy || !approved || !consent || !project} onClick={() => void run(async () => { const review = optimizePrompt({ original, referenceIds: assets.filter(a => a.kind === 'reference').map(a => a.id) }); const approval = approveOptimization(review, optimized, optimizationEnabled); await request(`/api/body-studio/${project!.id}/generate`, json('POST', { approval, consent })); setNotice('Provider request completed. Review any returned artwork before adding a layer.'); })}>Approve and Generate</button><p className="body-note">Image generation and editing are currently unavailable. Manual placement works without AI credentials. The local optimizer conservatively organizes exact artist wording; it does not analyze photographs or verify reference identity.</p>
        <h3>Placement-only revision</h3><label>Instruction<input className="field" value={revision} onChange={e => setRevision(e.target.value)} placeholder="Make it smaller / move it left" /></label><button className="btn" disabled={!layer || !revision.trim()} onClick={() => { try { commit(applyPlacementRevision(doc, selected, revision)); setNotice('Placement changed without image generation. Save to retain this revision.'); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Use the manual controls.'); } }}>Apply placement instruction</button>
        {project && <details><summary>Original request history</summary><button className="btn" onClick={() => void run(async () => { const result = await request<{prompts:typeof promptHistory}>(`/api/body-studio/${project.id}/prompts`); setPromptHistory(result.prompts); })}>Load request history</button>{promptHistory.map(item => <div key={item.id}><p className="body-note">Original Request</p><pre>{item.original}</pre><p className="body-note">Approved Request</p><pre>{item.optimized}</pre></div>)}</details>}
      </aside>
    </div></fieldset>
  </div>;
}
