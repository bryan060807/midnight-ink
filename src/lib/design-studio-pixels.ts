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
