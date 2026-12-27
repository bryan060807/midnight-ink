import { describe,expect,it,vi } from 'vitest';
import { adjustPixels,fillWhiteBackground,physicalPixels,stencilPixels,contourStencilPixels,cleanStructurePixels,renderStencilPixels,colorLineworkPixels,blackworkContourPixels,STENCIL_PRESETS,matchingStencilPreset } from '../src/lib/design-studio-pixels';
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
describe('color linework and stencil presets',()=>{
 const colorImage=(w:number,h:number,pixel:(x:number,y:number)=>number[])=>{const a=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)a.set(pixel(x,y),(y*w+x)*4);return a;};
 const count=(a:Uint8ClampedArray)=>a.filter((v,i)=>i%4===0&&v===0).length;
 it('uses color as well as darkness to select ink',()=>{
  const a=new Uint8ClampedArray([20,20,20,255,5,40,10,255,180,25,25,255,255,255,255,255,0,0,0,0]);
  const b=colorLineworkPixels(a,5,1,65,24,true);
  expect([...b]).toEqual([0,0,0,255,255,255,255,0,255,255,255,0,255,255,255,0,255,255,255,0]);
  expect(colorLineworkPixels(a,5,1,65,40)[4]).toBe(0);
 });
 it('reduces wide shadows while preserving narrow strokes and outer boundaries',()=>{
  const a=colorImage(36,16,(x,y)=>{const ink=(x>=3&&x<=5)||(x>=15&&x<=29&&y>=3&&y<=12);return ink?[15,15,15,255]:[255,255,255,255];});
  const before=a.slice(),raw=colorLineworkPixels(a,36,16,65,24,true,0,0),clean=colorLineworkPixels(a,36,16,65,24,true,0,4);
  expect(count(raw)).toBe(198);expect(count(clean)).toBe(94);
  expect(a).toEqual(before);
  for(let y=0;y<16;y++)for(let x=3;x<=5;x++)expect(clean[(y*36+x)*4]).toBe(0);
  expect(clean[(8*36+21)*4+3]).toBe(0);
  expect(clean[(8*36+15)*4+3]).toBe(255);
  expect(count(colorLineworkPixels(a,36,16,65,24,true,1,4))).toBeGreaterThan(count(clean));
 });
 it('preserves empty and narrow images and rejects invalid color settings',()=>{
  const white=colorImage(8,8,()=>[255,255,255,255]);
  expect(count(colorLineworkPixels(white,8,8,65,24,false,0,4))).toBe(0);
  const thin=colorImage(1,8,()=>[0,0,0,255]);
  expect(count(colorLineworkPixels(thin,1,8,65,24,false,0,4))).toBe(8);
  expect(()=>colorLineworkPixels(white,8,8,65,NaN)).toThrow();
  expect(()=>colorLineworkPixels(white,8,9,65)).toThrow();
 });
 it('keeps legacy threshold output with shadow reduction disabled',()=>{
  const a=colorImage(24,24,(x,y)=>x>=4&&x<=19&&y>=4&&y<=19?[0,0,0,255]:[255,255,255,255]);
  const settings={mode:'threshold' as const,threshold:128,transparent:true,minComponent:4,thickness:0,denoise:false};
  expect(renderStencilPixels(a,24,24,{...settings,shadowReduction:0})).toEqual(stencilPixels(a,24,24,128,false,true));
  expect(count(renderStencilPixels(a,24,24,{...settings,shadowReduction:4}))).toBe(60);
  expect(renderStencilPixels(a,24,24,{...settings,mode:'edges',shadowReduction:4})).toEqual(stencilPixels(a,24,24,128,true,true));
 });
 it('routes color mode through the shared renderer with all selected options',()=>{
  const a=colorImage(24,24,(x,y)=>x>=4&&x<=19&&y>=4&&y<=19?[10,10,10,255]:[255,255,255,255]);
  const settings={mode:'color' as const,threshold:65,transparent:true,minComponent:4,thickness:1,denoise:false,colorTolerance:24,shadowReduction:4};
  expect(renderStencilPixels(a,24,24,settings)).toEqual(colorLineworkPixels(a,24,24,65,24,true,1,4));
 });
 it('defines editable presets that become custom when a relevant control changes',()=>{
  expect(STENCIL_PRESETS.map(p=>p.settings.mode)).toEqual(['threshold','structure','structure','blackwork','color']);
  for(const preset of STENCIL_PRESETS){
   const settings={...preset.settings,transparent:true};
   expect(matchingStencilPreset(settings)).toBe(preset.id);
   expect(matchingStencilPreset({...settings,transparent:false})).toBe(preset.id);
   expect(matchingStencilPreset({...settings,threshold:settings.threshold+1})).toBe('custom');
  }
  const color={...STENCIL_PRESETS.find(p=>p.id==='traditional-color')!.settings,transparent:false};
  expect(matchingStencilPreset({...color,shadowReduction:0})).toBe('custom');
  const fine={...STENCIL_PRESETS[0].settings,transparent:true};
  expect(matchingStencilPreset({...fine,denoise:true})).toBe('custom');
 });
});

describe('blackwork contours',()=>{
 it('traces the outer and inner boundaries, preserving negative spaces and rejecting isolated noise',()=>{
  const w=15,h=15,a=new Uint8ClampedArray(w*h*4).fill(255);
  for(let y=2;y<=12;y++)for(let x=2;x<=12;x++){
   if(x>=6&&x<=8&&y>=6&&y<=8)continue;
   a.set([0,0,0,255],(y*w+x)*4);
  }
  a.set([0,0,0,255],0);
  const before=a.slice(),b=blackworkContourPixels(a,w,h,128,true,0,4);
  const alpha=(x:number,y:number)=>b[(y*w+x)*4+3];
  expect(alpha(2,7)).toBe(255);expect(alpha(5,7)).toBe(255);
  expect(alpha(3,7)).toBe(0);expect(alpha(7,7)).toBe(0);expect(alpha(0,0)).toBe(0);
  expect(a).toEqual(before);
  expect(renderStencilPixels(a,w,h,{mode:'blackwork',threshold:128,transparent:true,thickness:0,denoise:false,minComponent:4})).toEqual(b);
 });
 it('ignores transparent RGB and retains narrow dark lines',()=>{
  const a=new Uint8ClampedArray(5*5*4);
  for(let y=0;y<5;y++)a[(y*5+2)*4+3]=255;
  const b=blackworkContourPixels(a,5,5,128,true,0,1);
  expect(b.filter((v,i)=>i%4===3&&v===255)).toHaveLength(5);
 });
});
