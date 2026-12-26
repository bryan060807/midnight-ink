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
export type StencilMode = 'threshold' | 'edges' | 'contour';
export type StencilSettings = {
  mode: StencilMode;
  threshold: number;
  transparent: boolean;
  thickness: number;
  denoise: boolean;
  minComponent: number;
};

/** Shared conversion for Design Studio preview, saved revisions and exports. */
export function renderStencilPixels(source: Uint8ClampedArray, width: number, height: number, settings: StencilSettings) {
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
