/** Pixel-preserving, border-connected color isolation. Never mutates input pixels. */
export type IsolationOptions = { color: readonly [number, number, number]; tolerance: number; feather: number; seeds?: readonly number[] };
export function isolateBackground(source: Uint8ClampedArray, width: number, height: number, options: IsolationOptions): Uint8ClampedArray {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 20_000_000 || source.length !== width * height * 4) throw new Error('Invalid isolation image dimensions.');
  if (!options.color.every(v => Number.isFinite(v) && v >= 0 && v <= 255) || !Number.isFinite(options.tolerance) || !Number.isFinite(options.feather)) throw new Error('Invalid isolation settings.');
  const count = width * height, visited = new Uint8Array(count), queue = new Uint32Array(count), output = new Uint8ClampedArray(source);
  const tolerance = Math.max(0, Math.min(255, options.tolerance)), feather = Math.max(0, Math.min(128, options.feather));
  let head = 0, tail = 0;
  const distance = (p: number) => Math.max(Math.abs(source[p * 4] - options.color[0]), Math.abs(source[p * 4 + 1] - options.color[1]), Math.abs(source[p * 4 + 2] - options.color[2]));
  const enqueue = (p: number) => { if (p < 0 || p >= count || visited[p]) return; visited[p] = 1; if (!source[p * 4 + 3] || distance(p) <= tolerance + feather) queue[tail++] = p; };
  for (let x = 0; x < width; x++) { enqueue(x); enqueue((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { enqueue(y * width); enqueue(y * width + width - 1); }
  for (const seed of options.seeds ?? []) if (Number.isInteger(seed)) enqueue(seed);
  while (head < tail) {
    const p = queue[head++], d = distance(p), keep = feather ? Math.max(0, Math.min(1, (d - tolerance) / feather)) : d <= tolerance ? 0 : 1;
    output[p * 4 + 3] = Math.round(source[p * 4 + 3] * keep);
    if (p % width) enqueue(p - 1); if (p % width !== width - 1) enqueue(p + 1); if (p >= width) enqueue(p - width); if (p < count - width) enqueue(p + width);
  }
  return output;
}
/** Composite an explicit mask without changing source color channels or increasing original alpha. */
export function applyAlphaMask(source: Uint8ClampedArray, mask: Uint8ClampedArray) {
  if (source.length !== mask.length * 4) throw new Error('Mask dimensions do not match.');
  const output = new Uint8ClampedArray(source);
  for (let p = 0; p < mask.length; p++) output[p * 4 + 3] = Math.round(source[p * 4 + 3] * mask[p] / 255);
  return output;
}
export function paintIsolationMask(mask: Uint8ClampedArray, width: number, height: number, x: number, y: number, radius: number, value: 0 | 255, inPlace = false) {
  if (mask.length !== width * height || ![x,y,radius].every(Number.isFinite) || radius < 1) throw new Error('Invalid mask brush.');
  const output = inPlace ? mask : new Uint8ClampedArray(mask);
  for (let py = Math.max(0, Math.floor(y-radius)); py <= Math.min(height-1, Math.ceil(y+radius)); py++) for (let px = Math.max(0,Math.floor(x-radius)); px <= Math.min(width-1,Math.ceil(x+radius)); px++) if ((px-x)**2+(py-y)**2 <= radius**2) output[py*width+px] = value;
  return output;
}
