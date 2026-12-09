/** Synthetic rasters only. No client photographs, provider calls, or filesystem writes. */
import assert from 'node:assert/strict';
import sharp from 'sharp';

export type DecodedImage = { data: Buffer; width: number; height: number; channels: number };
export async function decodeImage(bytes: Buffer): Promise<DecodedImage> {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}
export function pixel(image: DecodedImage, x: number, y: number): number[] {
  assert.ok(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < image.width && y < image.height);
  const index = (y * image.width + x) * 4;
  return [...image.data.subarray(index, index + 4)];
}

export async function syntheticImageFixtures() {
  const bodyWidth = 120, bodyHeight = 160;
  const bodyRaw = Buffer.alloc(bodyWidth * bodyHeight * 3);
  for (let y = 0; y < bodyHeight; y++) for (let x = 0; x < bodyWidth; x++) {
    const rgb = x < 20 && y < 20 ? [220, 30, 25] : x > 99 && y < 20 ? [25, 200, 40] : x < 20 && y > 139 ? [25, 40, 220] : [220, 210, 200];
    bodyRaw.set(rgb, (y * bodyWidth + x) * 3);
  }
  const body = await sharp(bodyRaw, { raw: { width: bodyWidth, height: bodyHeight, channels: 3 } })
    .withMetadata({ orientation: 6 }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
  const normalizedBody = await sharp(body).rotate().png().toBuffer();
  const artworkRaw = Buffer.alloc(96 * 64 * 4);
  function rectangle(x0: number, y0: number, width: number, height: number, rgba: number[]) {
    for (let y = y0; y < y0 + height; y++) for (let x = x0; x < x0 + width; x++) artworkRaw.set(rgba, (y * 96 + x) * 4);
  }
  rectangle(8, 10, 8, 46, [0, 0, 0, 255]);
  rectangle(8, 48, 48, 8, [0, 0, 0, 255]);
  rectangle(78, 20, 8, 10, [255, 0, 0, 128]);
  rectangle(50, 5, 4, 8, [0, 0, 255, 255]);
  const artwork = await sharp(artworkRaw, { raw: { width: 96, height: 64, channels: 4 } }).png().toBuffer();
  return { body, artwork, normalizedBody, bodyWidth: 160, bodyHeight: 120, artworkWidth: 96, artworkHeight: 64 };
}

export async function assertOrientedBody(bytes: Buffer, expected: Buffer) {
  const metadata = await sharp(bytes).metadata();
  assert.equal(metadata.width, 160); assert.equal(metadata.height, 120);
  assert.equal(metadata.orientation, undefined); assert.equal(metadata.exif, undefined);
  const decoded = await decodeImage(bytes), normalized = await decodeImage(expected);
  assert.deepEqual(decoded.data, normalized.data);
  const topLeft = pixel(decoded, 5, 5), topRight = pixel(decoded, 154, 5), bottomRight = pixel(decoded, 154, 114);
  assert.ok(topLeft[2] > topLeft[0] + 100, 'Synthetic orientation marker must be blue at top left.');
  assert.ok(topRight[0] > topRight[2] + 100, 'Synthetic orientation marker must be red at top right.');
  assert.ok(bottomRight[1] > bottomRight[0] + 100, 'Synthetic orientation marker must be green at bottom right.');
}

export async function assertSourceArtwork(bytes: Buffer, source: Buffer) {
  const actual = await decodeImage(bytes), expected = await decodeImage(source);
  assert.equal(actual.width, 96); assert.equal(actual.height, 64);
  assert.equal(actual.data.length, expected.data.length);
  for (let i = 0; i < actual.data.length; i++) assert.ok(Math.abs(actual.data[i] - expected.data[i]) <= 1, 'Artwork pixels must remain independently preserved.');
  assert.equal(pixel(actual, 0, 0)[3], 0);
  assert.equal(pixel(actual, 10, 20)[3], 255);
  assert.ok(Math.abs(pixel(actual, 80, 24)[3] - 128) <= 1);
}

/** The selected fixture is placed at center, width=.6 and height=.535, opacity=1. */
export async function assertPlacementPixels(bytes: Buffer, normalizedBody: Buffer, mode: 'plain' | 'rotated' | 'masked') {
  const actual = await decodeImage(bytes), body = await decodeImage(normalizedBody);
  assert.equal(actual.width, body.width); assert.equal(actual.height, body.height);
  assert.equal(actual.width, 160); assert.equal(actual.height, 120);
  assert.deepEqual(pixel(actual, 4, 4), pixel(body, 4, 4));
  // Deep interiors avoid browser interpolation differences at raster boundaries.
  if (mode === 'plain') {
    assert.deepEqual(pixel(actual, 43, 50), [0, 0, 0, 255]);
    assert.deepEqual(pixel(actual, 80, 70), pixel(body, 80, 70));
  } else if (mode === 'rotated') {
    assert.deepEqual(pixel(actual, 90, 23), [0, 0, 0, 255]);
    assert.deepEqual(pixel(actual, 43, 50), pixel(body, 43, 50));
  } else {
    assert.deepEqual(pixel(actual, 43, 50), pixel(body, 43, 50));
    assert.deepEqual(pixel(actual, 75, 77), [0, 0, 0, 255]);
  }
}

export async function assertMirroredStencil(normalBytes: Buffer, mirrorBytes: Buffer, width = 300) {
  const normal = await decodeImage(normalBytes), mirror = await decodeImage(mirrorBytes);
  assert.equal(normal.width, width); assert.equal(normal.height, Math.round(width * 64 / 96));
  assert.equal(mirror.width, normal.width); assert.equal(mirror.height, normal.height);
  const black = (image: DecodedImage, x: number, y: number) => pixel(image, x, y)[0] === 0;
  let normalCount = 0, mirroredCount = 0, unmatched = 0, normalX = 0, mirrorX = 0;
  for (let y = 0; y < normal.height; y++) for (let x = 0; x < normal.width; x++) {
    const a = pixel(normal, x, y), b = pixel(mirror, x, y);
    for (const p of [a, b]) assert.ok(p[3] === 255 && p[0] === p[1] && p[1] === p[2] && [0, 255].includes(p[0]), 'Stencil must contain opaque binary linework.');
    if (a[0] === 0) { normalCount++; normalX += x; }
    if (b[0] === 0) { mirroredCount++; mirrorX += x; }
    if (a[0] === 0 && x > 1 && x < normal.width - 2) {
      // The current left-neighbor edge detector shifts mirrored vertical edges by one pixel.
      const target = normal.width - 1 - x;
      if (![target - 1, target, target + 1].some(mx => black(mirror, mx, y))) unmatched++;
    }
  }
  assert.ok(normalCount > 50 && mirroredCount > 50, 'Candidate must include actual edges.');
  assert.ok(unmatched / normalCount < .03, 'Mirrored candidate must reflect the decoded source edges.');
  assert.ok(Math.abs(normalCount - mirroredCount) / normalCount < .03);
  assert.ok(Math.abs(normalX / normalCount + mirrorX / mirroredCount - (normal.width - 1)) < 2);
  assert.ok(Math.abs(normalX / normalCount - (normal.width - 1) / 2) > normal.width * .05, 'Asymmetric fixture must make mirroring observable.');
}
