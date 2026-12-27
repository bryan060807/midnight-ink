import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { applyAlphaMask, blackworkPhotoMask, isolateBackground, paintIsolationMask } from '../src/lib/body-studio-isolation';
function raster(width:number,height:number,color:number[]){const pixels=new Uint8ClampedArray(width*height*4);for(let p=0;p<width*height;p++)pixels.set(color,p*4);return pixels;}
const options={color:[255,255,255] as [number,number,number],tolerance:10,feather:20};
describe('pixel-preserving artwork isolation',()=>{
 it('removes border white but preserves enclosed white and one-pixel ink',()=>{const input=raster(5,5,[255,255,255,255]);for(const p of [6,7,8,11,13,16,17,18])input.set([0,0,0,255],p*4);const copy=input.slice();const output=isolateBackground(input,5,5,options);expect(output[3]).toBe(0);expect(output[12*4+3]).toBe(255);expect(output[7*4+3]).toBe(255);expect(input).toEqual(copy);});
 it('supports black and custom backgrounds with independent foreground regions',()=>{for(const color of [[0,0,0],[33,100,150]]){const input=raster(5,3,[...color,255]);input.set([255,100,0,255],6*4);input.set([255,100,0,255],8*4);const output=isolateBackground(input,5,3,{...options,color:color as [number,number,number]});expect(output[3]).toBe(0);expect(output[6*4+3]).toBe(255);expect(output[8*4+3]).toBe(255);}});
 it('feathers matching edge colors and never increases original transparency',()=>{const input=raster(3,1,[235,235,235,128]);input.set([0,0,0,32],4);const output=isolateBackground(input,3,1,options);expect(output[3]).toBe(64);expect(output[7]).toBe(32);expect(output[0]).toBe(235);});
 it('supports explicit interior region seeds without largest-object assumptions',()=>{const input=raster(5,5,[0,0,0,255]);input.set([255,255,255,255],12*4);expect(isolateBackground(input,5,5,options)[51]).toBe(255);expect(isolateBackground(input,5,5,{...options,seeds:[12]})[51]).toBe(0);});
 it('refines multicolor scenes through explicit manual masks and restores original alpha',()=>{const source=new Uint8ClampedArray([20,30,40,255,200,80,20,128,2,4,6,255]);let mask:Uint8ClampedArray=new Uint8ClampedArray([255,255,255]);mask=paintIsolationMask(mask,3,1,1,0,1,0);expect(Array.from(applyAlphaMask(source,mask))).toEqual([20,30,40,0,200,80,20,0,2,4,6,0]);mask=paintIsolationMask(mask,3,1,1,0,1,255);expect(applyAlphaMask(source,mask)).toEqual(source);});
 it('exports real PNG alpha through the existing normalizer encoding',async()=>{const input=raster(3,3,[255,255,255,255]);input.set([0,0,0,255],16);const output=isolateBackground(input,3,3,options);const png=await sharp(Buffer.from(output),{raw:{width:3,height:3,channels:4}}).png().toBuffer();expect((await sharp(png).metadata()).hasAlpha).toBe(true);const decoded=await sharp(png).raw().toBuffer();expect(decoded[3]).toBe(0);expect(decoded[19]).toBe(255);});
 it('rejects invalid dimensions, mismatched masks and invalid settings',()=>{expect(()=>isolateBackground(new Uint8ClampedArray(4),2,2,options)).toThrow();expect(()=>isolateBackground(new Uint8ClampedArray(4),1,1,{...options,tolerance:NaN})).toThrow();expect(()=>applyAlphaMask(new Uint8ClampedArray(4),new Uint8ClampedArray(2))).toThrow();});
});

describe('blackwork photo mask',()=>{
 it('retains dark neutral tattoo pixels, removes light or saturated skin, and preserves existing alpha',()=>{
  const a=new Uint8ClampedArray([25,35,40,128,190,110,70,255,100,20,0,255,0,0,0,0]);
  const before=a.slice(),mask=blackworkPhotoMask(a,4,1,125,65,0);
  expect([...mask]).toEqual([255,0,0,0]);
  expect(applyAlphaMask(a,mask)[3]).toBe(128);expect(a).toEqual(before);
 });
 it('feathers the edge without altering source colors and rejects invalid settings',()=>{
  const a=new Uint8ClampedArray([135,135,135,255]);
  expect(blackworkPhotoMask(a,1,1,125,65,20)[0]).toBe(128);
  expect(()=>blackworkPhotoMask(a,1,1,NaN,65,20)).toThrow();
 });
});
