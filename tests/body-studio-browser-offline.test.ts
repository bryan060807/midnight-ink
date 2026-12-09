import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { safeArtifactContent } from '../scripts/body-studio/browser-artifact-policy.mjs';
import { syntheticImageFixtures, assertOrientedBody, assertSourceArtwork, decodeImage, pixel } from '../e2e/body-studio/synthetic-fixtures';

describe('browser artifact privacy policy', () => {
  const output = path.resolve('synthetic-output');
  it('replaces raw automatic framework errors before they reach disk', () => {
    const result = safeArtifactContent(path.join(output, 'test', 'error-context.md'), 'private-auth-code', output);
    expect(result).not.toContain('private-auth-code');
    expect(result).toContain('withheld');
  });
  it('rejects error-context writes outside the dedicated output', () => {
    expect(() => safeArtifactContent(path.resolve('other/error-context.md'), 'private', output)).toThrow('browser_artifact_path_rejected');
  });
  it('preserves ordinary synthetic download bytes', () => {
    const bytes = Buffer.from([1, 2, 3]);
    expect(safeArtifactContent(path.join(output, 'artwork.png'), bytes, output)).toBe(bytes);
  });
  it('pins installed Playwright to the intercepted writer contract', async () => {
    const source = await readFile(new URL('../node_modules/playwright/lib/index.js', import.meta.url), 'utf8');
    expect(source).toContain('this._testInfo.outputPath("error-context.md")');
    expect(source).toContain('await import_fs.default.promises.writeFile(filePath, errorContextContent, "utf8")');
  });
});
describe('isolated Next.js compiler startup contract', () => {
  it('uses Webpack only in the guarded owned test server, not by rewriting production config', async () => {
    const service = await readFile(new URL('../scripts/body-studio/run-browser-services.ts', import.meta.url), 'utf8');
    expect(service).toContain('webpack: true');
    expect(service).toContain("dir: manifest.sourceRoot");
    expect(service).toContain("process.env.NODE_ENV !== 'test'");
    const runner = await readFile(new URL('../scripts/body-studio/run-browser-acceptance.ts', import.meta.url), 'utf8');
    expect(runner).toContain("await readyLogin(manifest, app)");
    expect(runner).toContain("path: '/login'");
    expect(runner).toContain("if (response.status === 200) return;");
  });
});
describe('synthetic raster assertions', () => {
  it('decodes deterministic photo orientation and transparent artwork', async () => {
    const fixture = await syntheticImageFixtures();
    await assertOrientedBody(fixture.normalizedBody, fixture.normalizedBody);
    await assertSourceArtwork(fixture.artwork, fixture.artwork);
    const image = await decodeImage(fixture.artwork);
    expect(pixel(image, 0, 0)[3]).toBe(0);
    expect(pixel(image, 80, 22)[3]).toBe(128);
    const altered = await sharp(fixture.artwork).flop().png().toBuffer();
    await expect(assertSourceArtwork(altered, fixture.artwork)).rejects.toThrow();
  });
});
