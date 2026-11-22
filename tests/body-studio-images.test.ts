import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { BODY_STUDIO_MAX_UPLOAD, normalizeBodyStudioImage } from '../src/lib/body-studio-images';

describe('private Body Studio raster normalization',()=>{
  it('preserves transparent artwork and full bounded resolution while removing metadata',async()=>{
    const original=await sharp({create:{width:1901,height:5,channels:4,background:{r:255,g:0,b:0,alpha:.25}}}).withMetadata({orientation:1}).png().toBuffer();
    const result=await normalizeBodyStudioImage(original,'image/png');
    const metadata=await sharp(result.bytes).metadata();
    expect(result).toMatchObject({mimeType:'image/png',width:1901,height:5});
    expect(metadata.hasAlpha).toBe(true);expect(metadata.exif).toBeUndefined();
    expect((await sharp(result.bytes).raw().toBuffer())[3]).toBeGreaterThan(0);
    expect((await sharp(result.bytes).raw().toBuffer())[3]).toBeLessThan(255);
  });
  it('corrects orientation without retaining EXIF',async()=>{
    const original=await sharp({create:{width:12,height:8,channels:3,background:'red'}}).withMetadata({orientation:6}).jpeg().toBuffer();
    const result=await normalizeBodyStudioImage(original,'image/jpeg');
    expect(result).toMatchObject({width:8,height:12});expect((await sharp(result.bytes).metadata()).exif).toBeUndefined();
  });
  it('rejects mislabeled bytes, executable formats, corrupt images and empty/oversized input',async()=>{
    const png=await sharp({create:{width:2,height:2,channels:4,background:'transparent'}}).png().toBuffer();
    await expect(normalizeBodyStudioImage(png,'image/jpeg')).rejects.toMatchObject({status:400});
    await expect(normalizeBodyStudioImage(Buffer.from('<svg onload="alert(1)"/>'),'image/svg+xml')).rejects.toMatchObject({status:400});
    await expect(normalizeBodyStudioImage(png.subarray(0,12),'image/png')).rejects.toMatchObject({status:400});
    await expect(normalizeBodyStudioImage(new Uint8Array(),'image/png')).rejects.toMatchObject({status:413});
    await expect(normalizeBodyStudioImage(new Uint8Array(BODY_STUDIO_MAX_UPLOAD+1),'image/png')).rejects.toMatchObject({status:413});
  });
  it('rejects a decoded image above the pixel budget',async()=>{
    const image=await sharp({create:{width:5000,height:4001,channels:3,background:'white'}}).png().toBuffer();
    await expect(normalizeBodyStudioImage(image,'image/png')).rejects.toMatchObject({status:400});
  });
});
