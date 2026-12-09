import { describe,expect,it,vi } from 'vitest';
import { adjustPixels,fillWhiteBackground,physicalPixels,stencilPixels } from '../src/lib/design-studio-pixels';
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
