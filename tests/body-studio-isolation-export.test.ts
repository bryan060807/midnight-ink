import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { isolateBackground, applyAlphaMask } from '../src/lib/body-studio-isolation';

describe('isolation PNG round trip', () => {
  it('exports real alpha and preserves source RGB, interior white, disconnected strokes and original bytes', async () => {
    const width=9,height=9;
    const original=new Uint8ClampedArray(width*height*4).fill(255);
    // A closed black outline protects intentional white. A separate thin black stroke remains too.
    for(let y=2;y<=6;y++) for(let x=2;x<=6;x++) if(x===2||x===6||y===2||y===6) original.set([0,0,0,255],(y*width+x)*4);
    original.set([12,34,56,128],(1*width+7)*4);
    const before=new Uint8ClampedArray(original);
    const isolated=isolateBackground(original,width,height,{color:[255,255,255],tolerance:20,feather:12});
    const bytes=await sharp(Buffer.from(isolated),{raw:{width,height,channels:4}}).png().toBuffer();
    expect(bytes.subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));
    const decoded=await sharp(bytes).ensureAlpha().raw().toBuffer();
    expect(decoded[3]).toBe(0);
    expect([...decoded.subarray((4*width+4)*4,(4*width+4)*4+4)]).toEqual([255,255,255,255]);
    expect([...decoded.subarray((width+7)*4,(width+7)*4+4)]).toEqual([12,34,56,128]);
    expect(original).toEqual(before);
  });
  it('accepts an explicit multi-region mask without choosing the largest region', async () => {
    const source=new Uint8ClampedArray([255,0,0,255, 0,255,0,255, 0,0,255,128, 70,80,90,255]);
    const result=applyAlphaMask(source,new Uint8ClampedArray([255,0,255,0]));
    const bytes=await sharp(Buffer.from(result),{raw:{width:4,height:1,channels:4}}).png().toBuffer();
    const decoded=await sharp(bytes).ensureAlpha().raw().toBuffer();
    expect([decoded[3],decoded[7],decoded[11],decoded[15]]).toEqual([255,0,128,0]);
  });
});
