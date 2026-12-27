/** Local pixel operations. Input pixels and alpha are preserved unless transparency is requested. */
export function stencilPixels(source: Uint8ClampedArray, width: number, height: number, threshold: number, edges = false, transparent = false, thickness = 0, denoise = false) {
  if (!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||source.length !== width * height * 4 || width * height > 20_000_000||!Number.isFinite(threshold)) throw new Error('Invalid image dimensions.');
  const gray = new Float32Array(width * height);
  for (let p = 0; p < gray.length; p++) gray[p] = (source[p * 4] * .299 + source[p * 4 + 1] * .587 + source[p * 4 + 2] * .114) * source[p * 4 + 3] / 255 + 255 - source[p * 4 + 3];
  if(denoise){const blurred=new Float32Array(gray.length);for(let y=0;y<height;y++)for(let x=0;x<width;x++){let total=0;for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)total+=gray[Math.max(0,Math.min(height-1,y+j))*width+Math.max(0,Math.min(width-1,x+i))];blurred[y*width+x]=total/9;}gray.set(blurred);}
  const ink = new Uint8Array(gray.length);
  const sample = (x: number, y: number) => gray[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = gray[y * width + x];
    if (edges) { const gx = -sample(x-1,y-1)+sample(x+1,y-1)-2*sample(x-1,y)+2*sample(x+1,y)-sample(x-1,y+1)+sample(x+1,y+1); const gy = -sample(x-1,y-1)-2*sample(x,y-1)-sample(x+1,y-1)+sample(x-1,y+1)+2*sample(x,y+1)+sample(x+1,y+1); ink[y*width+x] = Math.hypot(gx,gy) > threshold ? 1 : 0; }
    else ink[y * width + x] = value < threshold ? 1 : 0;
  }
  const result = new Uint8ClampedArray(source.length), radius = Math.max(0, Math.min(3, Math.round(thickness)));
  for (let y=0;y<height;y++) for(let x=0;x<width;x++) { let black=ink[y*width+x]; if(radius&&!black) for(let j=-radius;j<=radius;j++) for(let i=-radius;i<=radius;i++) if(y+j>=0&&y+j<height&&x+i>=0&&x+i<width&&ink[(y+j)*width+x+i]) black=1; const p=(y*width+x)*4;result[p]=result[p+1]=result[p+2]=black?0:255;result[p+3]=transparent&&!black?0:255; }
  return result;
}
/** Opt-in contour engine. Legacy stencilPixels remains unchanged for existing callers. */
export function contourStencilPixels(source: Uint8ClampedArray, width: number, height: number, threshold: number, transparent = false, thickness = 0, minComponent = 4) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 20_000_000 || source.length !== width * height * 4 || !Number.isFinite(threshold) || !Number.isFinite(thickness) || !Number.isFinite(minComponent)) throw new Error('Invalid contour settings.');
  const n = width * height, gray = new Float32Array(n), magnitude = new Float32Array(n), direction = new Uint8Array(n);
  for (let p = 0; p < n; p++) gray[p] = (source[p*4]*.299 + source[p*4+1]*.587 + source[p*4+2]*.114)*source[p*4+3]/255 + 255-source[p*4+3];
  const sample = (x:number,y:number) => gray[Math.max(0,Math.min(height-1,y))*width+Math.max(0,Math.min(width-1,x))];
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const gx=sample(x+1,y-1)+2*sample(x+1,y)+sample(x+1,y+1)-sample(x-1,y-1)-2*sample(x-1,y)-sample(x-1,y+1);
    const gy=sample(x-1,y+1)+2*sample(x,y+1)+sample(x+1,y+1)-sample(x-1,y-1)-2*sample(x,y-1)-sample(x+1,y-1);
    const p=y*width+x;
    magnitude[p]=Math.hypot(gx,gy);
    direction[p]=Math.round((Math.atan2(gy,gx)+Math.PI)*4/Math.PI)%4;
  }
  const high=Math.max(1,Math.min(1020,threshold)), low=high*.45, mask=new Uint8Array(n), queue=new Int32Array(n);
  const dx=[1,1,0,-1], dy=[0,1,1,1];
  const mag=(x:number,y:number)=>x<0||y<0||x>=width||y>=height?0:magnitude[y*width+x];
  let tail=0;
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const p=y*width+x, m=magnitude[p], d=direction[p];
    if(m<low || m<=mag(x-dx[d],y-dy[d]) || m<mag(x+dx[d],y+dy[d])) continue;
    mask[p]=m>=high?2:1;
    if(mask[p]===2) queue[tail++]=p;
  }
  // Recover a one-pixel NMS gap only between a strong and a weaker contour.
  // Require actual gradient evidence and alignment with the weak contour's tangent.
  // Mark separately so recovered pixels cannot seed additional bridges.
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const p=y*width+x;
    if(mask[p]!==0 || magnitude[p]<low) continue;
    for(let d=0;d<4;d++){
      const ax=x-dx[d], ay=y-dy[d], bx=x+dx[d], by=y+dy[d];
      if(ax<0||ay<0||ax>=width||ay>=height||bx<0||by<0||bx>=width||by>=height) continue;
      const a=ay*width+ax, b=by*width+bx;
      const weak=mask[a]===1&&mask[b]===2?a:mask[b]===1&&mask[a]===2?b:-1;
      if(weak>=0 && (direction[weak]+2)%4===d){mask[p]=4;break;}
    }
  }
  const visit=(p:number,fn:(q:number)=>void)=>{
    const x=p%width,y=Math.floor(p/width);
    for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) if((i||j)&&x+i>=0&&x+i<width&&y+j>=0&&y+j<height) fn((y+j)*width+x+i);
  };
  for(let head=0;head<tail;head++) visit(queue[head],q=>{if(mask[q]===1||mask[q]===4){mask[q]=2;queue[tail++]=q;}});
  const minimum=Math.max(1,Math.min(n,Math.round(minComponent)));
  for(let p=0;p<n;p++) if(mask[p]===2){
    let count=1;queue[0]=p;mask[p]=3;
    for(let head=0;head<count;head++) visit(queue[head],q=>{if(mask[q]===2){mask[q]=3;queue[count++]=q;}});
    if(count<minimum) for(let i=0;i<count;i++) mask[queue[i]]=0;
  }
  const result=new Uint8ClampedArray(source.length), radius=Math.max(0,Math.min(3,Math.round(thickness)));
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    let black=false;
    for(let j=-radius;j<=radius&&!black;j++) for(let i=-radius;i<=radius;i++) if(x+i>=0&&x+i<width&&y+j>=0&&y+j<height&&mask[(y+j)*width+x+i]===3){black=true;break;}
    const p=(y*width+x)*4;
    result[p]=result[p+1]=result[p+2]=black?0:255;
    result[p+3]=transparent&&!black?0:255;
  }
  return result;
}
/** Suppress high-frequency texture before finding structural contours. */
function structureGray(source: Uint8ClampedArray, width: number, height: number, radius: number) {
  const gray = new Float32Array(width * height);
  const temp = new Float32Array(gray.length);
  for (let p = 0; p < gray.length; p++) {
    const i = p * 4;
    gray[p] = (source[i] * .299 + source[i+1] * .587 + source[i+2] * .114) * source[i+3] / 255 + 255 - source[i+3];
  }
  if (radius > 0) {
    const diameter = radius * 2 + 1;
    // Two separable sliding box passes approximate a Gaussian, in linear time.
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < height; y++) {
        const row = y * width;
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += gray[row + Math.max(0, Math.min(width-1,k))];
        for (let x = 0; x < width; x++) {
          temp[row+x] = sum / diameter;
          sum += gray[row+Math.min(width-1,x+radius+1)] - gray[row+Math.max(0,x-radius)];
        }
      }
      for (let x = 0; x < width; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += temp[Math.max(0,Math.min(height-1,k))*width+x];
        for (let y = 0; y < height; y++) {
          gray[y*width+x] = sum / diameter;
          sum += temp[Math.min(height-1,y+radius+1)*width+x] - temp[Math.max(0,y-radius)*width+x];
        }
      }
    }
  }
  const result = new Uint8ClampedArray(source.length);
  for (let p = 0; p < gray.length; p++) {
    const i = p * 4;
    result[i] = result[i+1] = result[i+2] = gray[p];
    result[i+3] = 255;
  }
  return result;
}

/** Merge only close, parallel boundaries surrounding a genuinely dark narrow stroke.
 * A single boundary, broad fill, bright gap or crossing is not a merge candidate.
 */
function mergeNarrowContours(edges: Uint8ClampedArray, source: Uint8ClampedArray, width: number, height: number, maxGap: number) {
  const marks = new Uint8Array(width * height);
  const ink = (p: number) => edges[p*4] === 0;
  const light = (p: number) => {
    const i = p*4, alpha = source[i+3]/255;
    return (source[i]*.299 + source[i+1]*.587 + source[i+2]*.114)*alpha + 255*(1-alpha);
  };
  for (const horizontal of [true, false]) {
    const length = horizontal ? width : height;
    const lines = horizontal ? height : width;
    const step = horizontal ? 1 : width;
    const lineStep = horizontal ? width : 1;
    for (let line = 0; line < lines; line++) {
      for (let pos = 2; pos < length-2; pos++) {
        const a = line*lineStep + pos*step;
        if (!ink(a) || marks[a]) continue;
        let gap = 1;
        while (gap <= maxGap && pos+gap < length-2 && !ink(a+gap*step)) gap++;
        if (gap < 2 || gap > maxGap || pos+gap >= length-2) continue;
        const b = a+gap*step;
        if (!ink(b) || marks[b]) continue;
        // Require evidence of two parallel neighboring contours, not just an accidental pair.
        const before = line > 0 && ink(a-lineStep) && ink(b-lineStep);
        const after = line+1 < lines && ink(a+lineStep) && ink(b+lineStep);
        if (!before && !after) continue;
        const mid = a+Math.floor(gap/2)*step;
        const surround = Math.min(light(a-2*step), light(b+2*step));
        const darkestRequired = surround-24;
        if (light(mid) > darkestRequired ||
            light(a+Math.max(1,Math.floor(gap/4))*step) > darkestRequired ||
            light(b-Math.max(1,Math.floor(gap/4))*step) > darkestRequired) continue;
        if (marks[mid]) continue;
        marks[a] = marks[b] = 1;
        marks[mid] = 2;
      }
    }
  }
  for (let p = 0; p < marks.length; p++) if (marks[p]) {
    const i = p*4;
    edges[i] = edges[i+1] = edges[i+2] = marks[p]===2 ? 0 : 255;
  }
}

/** Opt-in clean structure conversion, with texture suppression before edge detection. */
export function cleanStructurePixels(source: Uint8ClampedArray, width: number, height: number, threshold: number, transparent = false, thickness = 0, minComponent = 4, suppression = 2, mergeStrokes = true) {
  const n = width*height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width<1 || height<1 || n>20_000_000 || source.length!==n*4 || ![threshold,thickness,minComponent,suppression].every(Number.isFinite)) throw new Error('Invalid structure settings.');
  const scale = Math.max(1,Math.min(4,Math.min(width,height)/1024));
  const radius = Math.round(Math.max(0,Math.min(4,suppression))*scale);
  const smooth = structureGray(source,width,height,radius);
  const contours = contourStencilPixels(smooth,width,height,threshold,false,0,minComponent);
  if (mergeStrokes) mergeNarrowContours(contours,source,width,height,Math.min(24,Math.max(4,Math.round(6*scale)+radius)));
  const result = new Uint8ClampedArray(source.length);
  const weight = Math.max(0,Math.min(3,Math.round(thickness)));
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    let black=false;
    for (let j=-weight; j<=weight&&!black; j++) for (let i=-weight; i<=weight; i++) {
      if (y+j>=0 && y+j<height && x+i>=0 && x+i<width && contours[((y+j)*width+x+i)*4]===0) { black=true; break; }
    }
    const p=(y*width+x)*4;
    result[p]=result[p+1]=result[p+2]=black?0:255;
    result[p+3]=transparent&&!black?0:255;
  }
  return result;
}
/** In-place two-sweep chessboard distance to zero; bounded, linear time. */
function distanceToZero(distance: Uint16Array, width: number, height: number, outsideIsZero: boolean) {
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const p=y*width+x;
    let d=distance[p];
    if (outsideIsZero && (x===0 || y===0 || x===width-1 || y===height-1)) d=Math.min(d,1);
    if (x>0) d=Math.min(d,distance[p-1]+1);
    if (y>0) {
      d=Math.min(d,distance[p-width]+1);
      if (x>0) d=Math.min(d,distance[p-width-1]+1);
      if (x+1<width) d=Math.min(d,distance[p-width+1]+1);
    }
    distance[p]=d;
  }
  for (let y=height-1; y>=0; y--) for (let x=width-1; x>=0; x--) {
    const p=y*width+x;
    let d=distance[p];
    if (x+1<width) d=Math.min(d,distance[p+1]+1);
    if (y+1<height) {
      d=Math.min(d,distance[p+width]+1);
      if (x>0) d=Math.min(d,distance[p+width-1]+1);
      if (x+1<width) d=Math.min(d,distance[p+width+1]+1);
    }
    distance[p]=d;
  }
}

/** Hollow the interior of wide ink regions, leaving narrow strokes and boundary ink. */
function reduceShadowMask(ink: Uint8Array, width: number, height: number, reduction: number) {
  const strength=Math.max(0,Math.min(4,Math.round(reduction)));
  if (strength===0) return;
  const scale=Math.max(1,Math.min(4,Math.min(width,height)/1024));
  const cutoff=Math.round([0,10,7,5,3][strength]*scale);
  const boundary=Math.max(1,Math.round(scale));
  const interior=new Uint16Array(ink.length);
  for (let p=0; p<ink.length; p++) interior[p]=ink[p]?65535:0;
  distanceToZero(interior,width,height,true);
  const coreDistance=new Uint16Array(ink.length);
  let hasCore=false;
  for (let p=0;p<ink.length;p++){
    if (interior[p]>cutoff) {coreDistance[p]=0;hasCore=true;}
    else coreDistance[p]=65535;
  }
  if (!hasCore) return;
  distanceToZero(coreDistance,width,height,false);
  for (let p=0;p<ink.length;p++) {
    if (ink[p] && interior[p]>boundary && coreDistance[p]<=cutoff) ink[p]=0;
  }
}

function renderInkMask(ink: Uint8Array, width: number, height: number, transparent: boolean, thickness: number) {
  const radius=Math.max(0,Math.min(3,Math.round(thickness)));
  const result=new Uint8ClampedArray(ink.length*4);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++){
    let black=ink[y*width+x]!==0;
    for (let j=-radius;j<=radius&&!black;j++) for (let i=-radius;i<=radius;i++){
      if (x+i>=0&&x+i<width&&y+j>=0&&y+j<height&&ink[(y+j)*width+x+i]) {black=true;break;}
    }
    const p=(y*width+x)*4;
    result[p]=result[p+1]=result[p+2]=black?0:255;
    result[p+3]=transparent&&!black?0:255;
  }
  return result;
}

/** Select dark, sufficiently neutral ink; chromatic fills are not just grayscale shadows. */
export function colorLineworkPixels(source: Uint8ClampedArray, width: number, height: number, darkness: number, colorTolerance = 24, transparent = false, thickness = 0, shadowReduction = 0) {
  const n=width*height;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||n>20_000_000||source.length!==n*4||![darkness,colorTolerance,thickness,shadowReduction].every(Number.isFinite)) throw new Error('Invalid color linework settings.');
  const limit=Math.max(0,Math.min(255,darkness));
  const tolerance=Math.max(0,Math.min(255,colorTolerance));
  const ink=new Uint8Array(n);
  for(let p=0;p<n;p++){
    const i=p*4,alpha=source[i+3]/255;
    const max=Math.max(source[i],source[i+1],source[i+2])*alpha+255*(1-alpha);
    const spread=(Math.max(source[i],source[i+1],source[i+2])-Math.min(source[i],source[i+1],source[i+2]))*alpha;
    if(max<limit && spread<=tolerance) ink[p]=1;
  }
  reduceShadowMask(ink,width,height,shadowReduction);
  return renderInkMask(ink,width,height,transparent,thickness);
}
export type StencilMode = 'threshold' | 'edges' | 'contour' | 'structure' | 'color' | 'blackwork';
export type StencilSettings = {
  mode: StencilMode;
  threshold: number;
  transparent: boolean;
  thickness: number;
  denoise: boolean;
  minComponent: number;
  suppression?: number;
  mergeStrokes?: boolean;
  colorTolerance?: number;
  shadowReduction?: number;
};

export type StencilPreset = {id: string; label: string; settings: Omit<StencilSettings,'transparent'>};

/** Editable starting points from the artwork acceptance tests, not fixed export profiles. */
export const STENCIL_PRESETS: readonly StencilPreset[] = [
  {id:'fine-line',label:'Fine Line',settings:{mode:'threshold',threshold:160,thickness:0,denoise:false,minComponent:4,shadowReduction:0}},
  {id:'detailed-illustration',label:'Detailed Illustration',settings:{mode:'structure',threshold:23,thickness:1,denoise:false,minComponent:12,suppression:3,mergeStrokes:false}},
  {id:'black-grey',label:'Black & Grey Realism',settings:{mode:'structure',threshold:35,thickness:0,denoise:false,minComponent:18,suppression:3,mergeStrokes:false}},
  {id:'blackwork',label:'Blackwork Contour',settings:{mode:'blackwork',threshold:128,thickness:0,denoise:false,minComponent:4}},
  {id:'traditional-color',label:'Traditional Color',settings:{mode:'color',threshold:65,thickness:0,denoise:false,minComponent:4,colorTolerance:24,shadowReduction:2}},
];

/** Output preferences (transparency, mirroring, print size) do not define a conversion preset. */
export function matchingStencilPreset(settings: StencilSettings) {
  for (const preset of STENCIL_PRESETS) {
    const p=preset.settings;
    if (p.mode!==settings.mode || p.threshold!==settings.threshold || p.thickness!==settings.thickness) continue;
    if (p.mode==='threshold' && (p.denoise!==settings.denoise || (p.shadowReduction??0)!==(settings.shadowReduction??0))) continue;
    if (p.mode==='structure' && (p.minComponent!==settings.minComponent || (p.suppression??2)!==(settings.suppression??2) || (p.mergeStrokes??true)!==(settings.mergeStrokes??true))) continue;
    if (p.mode==='blackwork' && p.minComponent!==settings.minComponent) continue;
    if (p.mode==='color' && ((p.colorTolerance??24)!==(settings.colorTolerance??24) || (p.shadowReduction??0)!==(settings.shadowReduction??0))) continue;
    return preset.id;
  }
  return 'custom';
}

/** Shared conversion for Design Studio preview, saved revisions and exports. */
export function renderStencilPixels(source: Uint8ClampedArray, width: number, height: number, settings: StencilSettings) {
  if (settings.mode === 'blackwork') return blackworkContourPixels(source,width,height,settings.threshold,settings.transparent,settings.thickness,settings.minComponent);
  if (settings.mode === 'color') {
    return colorLineworkPixels(source,width,height,settings.threshold,settings.colorTolerance,settings.transparent,settings.thickness,settings.shadowReduction);
  }
  if (settings.mode === 'threshold' && settings.shadowReduction !== undefined && settings.shadowReduction !== 0) {
    if (!Number.isFinite(settings.shadowReduction) || !Number.isFinite(settings.thickness)) throw new Error('Invalid shadow settings.');
    const solid=stencilPixels(source,width,height,settings.threshold,false,false,0,settings.denoise);
    const ink=new Uint8Array(width*height);
    for (let p=0;p<ink.length;p++) ink[p]=solid[p*4]===0?1:0;
    reduceShadowMask(ink,width,height,settings.shadowReduction);
    return renderInkMask(ink,width,height,settings.transparent,settings.thickness);
  }
  if (settings.mode === 'structure') {
    return cleanStructurePixels(source, width, height, settings.threshold, settings.transparent, settings.thickness, settings.minComponent, settings.suppression, settings.mergeStrokes);
  }
  if (settings.mode === 'contour') {
    return contourStencilPixels(source, width, height, settings.threshold, settings.transparent, settings.thickness, settings.minComponent);
  }
  return stencilPixels(source, width, height, settings.threshold, settings.mode === 'edges', settings.transparent, settings.thickness, settings.denoise);
}
/** Composite behind finished artwork in canvas coordinates, not artwork coordinates. */
export function fillWhiteBackground(ctx:CanvasRenderingContext2D,width:number,height:number){
 ctx.save();
 try{ctx.setTransform(1,0,0,1,0,0);ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);}
 finally{ctx.restore();}
}
export function physicalPixels(mm: number) { if(!Number.isFinite(mm)||mm<=0||mm>1000)throw new Error('Choose a physical size between 0 and 1000 mm.');return Math.round(mm/25.4*300); }
export function adjustPixels(source: Uint8ClampedArray, brightness: number, contrast: number, grayscale: boolean, invert: boolean) {
 const output=new Uint8ClampedArray(source), factor=(259*(contrast+255))/(255*(259-contrast));
 for(let p=0;p<output.length;p+=4){const gray=source[p]*.299+source[p+1]*.587+source[p+2]*.114;for(let c=0;c<3;c++){let value=factor*((grayscale?gray:source[p+c])-128)+128+brightness;if(invert)value=255-value;output[p+c]=value;}}return output;
}

/** Trace filled blackwork regions, including negative-space holes, rather than intensity gradients. */
export function blackworkContourPixels(source: Uint8ClampedArray, width: number, height: number, threshold: number, transparent = false, thickness = 0, minComponent = 4) {
  const n=width*height;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||n>20_000_000||source.length!==n*4||![threshold,thickness,minComponent].every(Number.isFinite)) throw new Error('Invalid blackwork contour settings.');
  const ink=new Uint8Array(n), queue=new Int32Array(n), limit=Math.max(0,Math.min(255,threshold));
  for(let p=0;p<n;p++){
    const i=p*4,a=source[i+3]/255;
    if((.299*source[i]+.587*source[i+1]+.114*source[i+2])*a+255*(1-a)<limit) ink[p]=1;
  }
  // Filter only genuinely small foreground islands, not enclosed negative spaces.
  const minimum=Math.max(1,Math.min(n,Math.round(minComponent)));
  for(let p=0;p<n;p++)if(ink[p]===1){
    let count=1;queue[0]=p;ink[p]=2;
    for(let head=0;head<count;head++){
      const q=queue[head],x=q%width,y=Math.floor(q/width);
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        if((!dx&&!dy)||x+dx<0||x+dx>=width||y+dy<0||y+dy>=height)continue;
        const v=(y+dy)*width+x+dx;
        if(ink[v]===1){ink[v]=2;queue[count++]=v;}
      }
    }
    if(count<minimum)for(let i=0;i<count;i++)ink[queue[i]]=0;
  }
  const boundary=new Uint8Array(n);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const p=y*width+x;
    if(ink[p]&&(x===0||x===width-1||y===0||y===height-1||!ink[p-1]||!ink[p+1]||!ink[p-width]||!ink[p+width]))boundary[p]=1;
  }
  return renderInkMask(boundary,width,height,transparent,thickness);
}
