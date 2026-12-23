/** Dedicated harness only. No webServer/globalSetup/automatic database teardown. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import { browserAcceptanceConstants, validateBrowserManifest } from './scripts/body-studio/browser-acceptance-guard';
import { browserChildEnvironment } from './scripts/body-studio/browser-acceptance-runtime';

const filename = process.env.BODY_STUDIO_BROWSER_MANIFEST;
if (!filename) throw new Error('browser_manifest_required');
const manifest = validateBrowserManifest(JSON.parse(readFileSync(filename, 'utf8')));
if (process.env.BODY_STUDIO_BROWSER_APPROVED !== 'b253861e-7b07-4c1f-a503-7c8c3d2168ad') throw new Error('browser_approval_required');
export default defineConfig({
  testDir: fileURLToPath(new URL('./e2e/body-studio', import.meta.url)),
  testMatch: process.env.DESIGN_STUDIO_BROWSER_ACCEPTANCE === 'true' ? '**/design-studio.acceptance.ts' : '**/body-studio.acceptance.ts',
  outputDir: manifest.outputRoot,
  fullyParallel: false, workers: 1, retries: 0, forbidOnly: true, maxFailures: 6,
  timeout: 120000, expect: { timeout: 15000 },
  reporter: [[fileURLToPath(new URL('./scripts/body-studio/browser-safe-reporter.ts', import.meta.url))]],
  use: { baseURL: manifest.appOrigin, browserName: 'chromium', headless: true,
    trace: 'off', screenshot: 'off', video: 'off', acceptDownloads: true, serviceWorkers: 'block',
    launchOptions: { env: browserChildEnvironment({}) as Record<string, string> },
  },
  projects: browserAcceptanceConstants.viewports.map(viewport => ({ name: viewport.name,
    use: { viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.name !== 'desktop', hasTouch: viewport.name !== 'desktop' } })),
});

