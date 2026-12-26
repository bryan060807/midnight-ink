import { describe,expect,it,vi } from 'vitest';
import { adjustPixels,fillWhiteBackground,physicalPixels,stencilPixels,contourStencilPixels,cleanStructurePixels,renderStencilPixels } from '../src/lib/design-studio-pixels';
describe('opt-in contour engine',()=>{
 const image=(w:number,h:number,shade:(x:number,y:number)=>number,alpha=255)=>{const a=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=(y*w+x)*4;a[p]=a[p+1]=a[p+2]=shade(x,y);a[p+3]=alpha;}return a;};
 const count=(a:Uint8ClampedArray)=>a.filter((v,i)=>i%4===0&&v===0).length;
 it('produces a single thin contour for a vertical step',()=>{
  const a=image(16,16,x=>x<8?0:255);
  const b=contourStencilPixels(a,16,16,128);
  expect(count(b)).toBe(16);
  expect(count(b)).toBeLessThan(count(stencilPixels(a,16,16,128,true)));
 });
 it('produces a single thin contour for a horizontal step',()=>{expect(count(contourStencilPixels(image(16,16,(_x,y)=>y<8?0:255),16,16,128))).toBe(16);});
 it('does not invent edges on uniform or fully transparent images',()=>{
  expect(count(contourStencilPixels(image(16,16,()=>0),16,16,128))).toBe(0);
  expect(count(contourStencilPixels(image(16,16,x=>x<8?0:255,0),16,16,128))).toBe(0);
 });
 it('removes components below the selected size',()=>{
  const a=image(16,16,(x,y)=>x===8&&y===8?0:255);
  expect(count(contourStencilPixels(a,16,16,128,false,0,1))).toBeGreaterThan(0);
  expect(count(contourStencilPixels(a,16,16,128,false,0,20))).toBe(0);
 });
 it('retains connected weaker edges next to strong edges',()=>{
  const a=image(16,16,(x,y)=>x<8?(y<8?0:225):255);
  const b=contourStencilPixels(a,16,16,200,false,0,1);
  for(let y=8;y<16;y++){expect(b[(y*16+7)*4]).toBe(0);expect(b[(y*16+8)*4]).toBe(255);}
 });
 it('rejects weak contours without a strong seed',()=>{
  const a=image(16,16,x=>x<8?225:255);
  expect(count(contourStencilPixels(a,16,16,200,false,0,1))).toBe(0);
 });
 it('does not extend a strong edge into below-threshold gradients',()=>{
  const a=image(16,16,(x,y)=>x<8?(y<8?0:240):255);
  const b=contourStencilPixels(a,16,16,200,false,0,1);
  for(let y=9;y<16;y++)expect(b[(y*16+7)*4]).toBe(255);
 });
 it('preserves source and emits binary alpha and thicker lines',()=>{
  const a=image(16,16,x=>x<8?0:255),before=a.slice();
  const thin=contourStencilPixels(a,16,16,128,true);
  const thick=contourStencilPixels(a,16,16,128,true,1);
  expect(a).toEqual(before);expect(count(thick)).toBeGreaterThan(count(thin));
  expect([...thin.slice(0,4)]).toEqual([255,255,255,0]);
  expect([...thin.slice((8*16+7)*4,(8*16+7)*4+4)]).toEqual([0,0,0,255]);
 });
 it('routes both legacy modes without changing their output',()=>{
  const a=image(16,16,(x,y)=>x<8?0:y*16);
  const settings={threshold:128,transparent:true,thickness:1,denoise:true,minComponent:4};
  expect(renderStencilPixels(a,16,16,{...settings,mode:'threshold'})).toEqual(stencilPixels(a,16,16,128,false,true,1,true));
  expect(renderStencilPixels(a,16,16,{...settings,mode:'edges'})).toEqual(stencilPixels(a,16,16,128,true,true,1,true));
 });
 it('routes Smart Contour with its exact strength, cleanup and output settings',()=>{
  const a=image(16,16,(x,y)=>x<8?(y<8?0:225):255);
  const settings={mode:'contour' as const,threshold:200,transparent:true,thickness:1,denoise:false,minComponent:1};
  const result=renderStencilPixels(a,16,16,settings);
  expect(result).toEqual(contourStencilPixels(a,16,16,200,true,1,1));
  expect(renderStencilPixels(a,16,16,{...settings,minComponent:256})).toEqual(contourStencilPixels(a,16,16,200,true,1,256));
  expect(count(renderStencilPixels(a,16,16,{...settings,minComponent:256}))).toBe(0);
 });
 it('suppresses fine hatch texture while retaining the main boundary',()=>{
  const a=image(48,16,x=>x<24?(x%5===1?70:170):255);
  const raw=cleanStructurePixels(a,48,16,100,false,0,1,0,false);
  const clean=cleanStructurePixels(a,48,16,100,false,0,1,2,false);
  expect(count(raw)).toBeGreaterThan(count(clean));
  expect(count(clean)).toBe(16);
  for(let y=0;y<16;y++)expect(clean[(y*48+23)*4]).toBe(0);
 });
 it('merges a narrow dark stroke into one centerline only when enabled',()=>{
  const a=image(32,12,x=>x>=14&&x<=18?0:255);
  const paired=cleanStructurePixels(a,32,12,100,false,0,1,2,false);
  const clean=cleanStructurePixels(a,32,12,100,false,0,1,2,true);
  expect(count(paired)).toBe(24);
  expect(count(clean)).toBe(12);
  for(let y=0;y<12;y++)expect(clean[(y*32+16)*4]).toBe(0);
 });
 it('keeps the two boundaries of broad fills and bright gaps',()=>{
  for(const a of [image(48,16,x=>x>=10&&x<=27?0:255),image(48,16,x=>x>=19&&x<=23?255:0)]){
   const paired=cleanStructurePixels(a,48,16,100,false,0,1,2,false);
   expect(cleanStructurePixels(a,48,16,100,false,0,1,2,true)).toEqual(paired);
   expect(count(paired)).toBe(32);
  }
 });
 it('preserves source pixels, alpha and thickness for clean structure',()=>{
  const a=image(32,12,x=>x<16?0:255),before=a.slice();
  const thin=cleanStructurePixels(a,32,12,100,true,0,1,2);
  const thick=cleanStructurePixels(a,32,12,100,true,1,1,2);
  expect(a).toEqual(before);
  expect(count(thin)).toBe(12);
  expect(count(thick)).toBeGreaterThan(count(thin));
  expect([...thin.slice(0,4)]).toEqual([255,255,255,0]);
  expect([...thin.slice(15*4,16*4)]).toEqual([0,0,0,255]);
  expect(count(cleanStructurePixels(image(32,12,()=>0,0),32,12,100))).toBe(0);
  expect(count(cleanStructurePixels(image(32,12,()=>110),32,12,100))).toBe(0);
 });
 it('routes the clean structure settings through the shared renderer',()=>{
  const a=image(32,12,x=>x>=14&&x<=18?0:255);
  const settings={mode:'structure' as const,threshold:100,transparent:true,thickness:1,denoise:false,minComponent:1,suppression:2,mergeStrokes:false};
  expect(renderStencilPixels(a,32,12,settings)).toEqual(cleanStructurePixels(a,32,12,100,true,1,1,2,false));
  expect(()=>cleanStructurePixels(a,32,12,100,false,0,1,NaN)).toThrow();
 });
 it('rejects invalid dimensions and settings',()=>{expect(()=>contourStencilPixels(new Uint8ClampedArray(4),2,2,128)).toThrow();expect(()=>contourStencilPixels(new Uint8ClampedArray(4),1,1,NaN)).toThrow();});
});
describe('local artwork pixels',()=>{
 it('fills the complete white canvas behind artwork with the transform reset and restores drawing state',()=>{
  const events:string[]=[];
  const ctx={save:vi.fn(()=>events.push('save')),setTransform:vi.fn(()=>events.push('identity')),set globalCompositeOperation(value:string){events.push(value);},set fillStyle(value:string){events.push(value);},fillRect:vi.fn(()=>events.push('fill')),restore:vi.fn(()=>events.push('restore'))};
  fillWhiteBackground(ctx as unknown as CanvasRenderingContext2D,1181,1181);
  expect(ctx.setTransform).toHaveBeenCalledWith(1,0,0,1,0,0);expect(ctx.fillRect).toHaveBeenCalledWith(0,0,1181,1181);
  expect(events).toEqual(['save','identity','destination-over','#ffffff','fill','restore']);
 });
 it('preserves alpha and original during adjustments',()=>{const input=new Uint8ClampedArray([20,40,60,77]);const result=adjustPixels(input,20,0,false,false);expect([...result]).toEqual([40,60,80,77]);expect([...input]).toEqual([20,40,60,77]);});
 it('exports transparent black stencil without mutating source',()=>{const input=new Uint8ClampedArray([0,0,0,255,255,255,255,255]);expect([...stencilPixels(input,2,1,128,false,true)]).toEqual([0,0,0,255,255,255,255,0]);expect(input[7]).toBe(255);});
 it('distinguishes solid conversion from edges',()=>{const source=new Uint8ClampedArray(5*5*4).fill(0);for(let p=3;p<source.length;p+=4)source[p]=255;expect(stencilPixels(source,5,5,128)[(2*5+2)*4]).toBe(0);expect(stencilPixels(source,5,5,128,true)[(2*5+2)*4]).toBe(255);});
 it('computes actual 300 DPI sizing',()=>{expect(physicalPixels(25.4)).toBe(300);expect(physicalPixels(254)).toBe(3000);expect(()=>physicalPixels(0)).toThrow();});
 it('makes opaque stencil backgrounds white and thickened lines visible across transparent pixels',()=>{const input=new Uint8ClampedArray([0,0,0,255,0,0,0,0]);const opaque=stencilPixels(input,2,1,128,false,false);expect([...opaque.slice(4)]).toEqual([255,255,255,255]);const thickened=stencilPixels(input,2,1,128,false,true,1);expect([...thickened.slice(4)]).toEqual([0,0,0,255]);});
});
