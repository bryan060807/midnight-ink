/** Operator-only browser acceptance. This file is never selected by the ordinary e2e configurations. */
import { createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, type Page, type BrowserContext, type Locator, type Download } from '@playwright/test';
import { validateBrowserManifest } from '../../scripts/body-studio/browser-acceptance-guard';
import { expireBrowserSession } from '../../scripts/body-studio/browser-session-control';
import type { BodyAsset, BodyProject } from '../../src/lib/body-studio';
import { assertMirroredStencil, assertOrientedBody, assertPlacementPixels, assertSourceArtwork, syntheticImageFixtures } from './synthetic-fixtures';

const manifestFile = process.env.BODY_STUDIO_BROWSER_MANIFEST;
if (!manifestFile) throw new Error('Browser acceptance manifest is required.');
const manifest = validateBrowserManifest(JSON.parse(await readFile(manifestFile, 'utf8')));
if (manifest.phase !== 'servers-ready') throw new Error('Owned acceptance servers are not ready.');
const origin = 'http://localhost:3117';
const studio = (page: Page) => page.locator('.body-studio');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
/** Only allowlisted phase names reach the privacy-safe reporter. No auth, URLs, or user inputs. */
function safeStage(info: { annotations: { type: string; description?: string }[] }, stage: string) {
  if (!/^(start|sign_in|create_project|import_assets|select_layer|source_assets|placement|save_reopen|revision_restore|exports|prompt_flow|complete|prompt_enter|prompt_optimize|prompt_optimized_clicked|prompt_studio_missing|prompt_panel_missing|prompt_original_field_missing|prompt_original_field_present|prompt_original_value_changed|prompt_original_preserved|prompt_semantic_locator_ambiguous|prompt_optimized_verified|prompt_approve_optimized|prompt_verify_optimized|prompt_original|prompt_original_refilled|prompt_use_original_clicked|prompt_use_original_verified|prompt_approve_original|prompt_verify_original|prompt_consent|prompt_generate_unavailable|prompt_verify_response)$/.test(stage)) throw new Error('Unknown safe stage.');
  info.annotations.push({type:'safe-stage',description:stage});
}
async function safeCheck(action: () => Promise<void>) {
  try { await action(); } catch { throw new Error('body_studio_browser_check_failed'); }
}

async function guardContext(context: BrowserContext) {
  await context.routeWebSocket('**/*', socket => {
    try {
      const url = new URL(socket.url());
      if (url.origin === 'ws://localhost:3117' || url.origin === 'ws://127.0.0.1:3227') socket.connectToServer();
      else socket.close({ code: 1008, reason: 'Acceptance origin rejected' });
    } catch { throw new Error('body_studio_browser_check_failed'); }
  });
  await context.route('**/*', async route => {
    await safeCheck(async () => {
    const url = new URL(route.request().url());
    if (url.protocol === 'data:' || url.protocol === 'blob:' || url.origin === origin || url.origin === 'http://127.0.0.1:3227') await route.continue();
    else await route.abort('blockedbyclient');
    });
  });
}
async function signIn(page: Page, user: 'Alice' | 'Bob') {
  await page.goto('/body-studio');
  await expect(page.getByText('Continue with AIBRY ID', { exact: true })).toBeVisible();
  await page.getByText('Continue with AIBRY ID', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Mock AIBRY ID', exact: true })).toBeVisible();
  await page.getByRole('link', { name: `Sign in as ${user}`, exact: true }).click();
  await page.waitForURL('**/body-studio');
  await expect(studio(page).getByRole('button', { name: 'New Project', exact: true })).toBeEnabled();
}
async function project(context: BrowserContext, id: string): Promise<BodyProject> {
  const response = await context.request.get(`/api/body-studio/${id}`);
  expect(response.status()).toBe(200);
  return response.json();
}
async function setRange(page: Page, label: string, value: number) {
  const control = studio(page).getByRole('slider', { name: label, exact: true });
  await control.evaluate((element, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('Native range setter is unavailable.');
    setter.call(element, String(next));
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await expect(control).toHaveValue(String(value));
}
async function save(page: Page, id: string) {
  const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && new URL(response.url()).pathname === `/api/body-studio/${id}`);
  await studio(page).getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(studio(page).getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
}
async function upload(page: Page, id: string, label: string, file: { name: string; mimeType: string; buffer: Buffer }): Promise<BodyAsset> {
  const completed = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/body-studio/${id}/assets`);
  await studio(page).getByLabel(label, { exact: true }).setInputFiles(file);
  const response = await completed; expect(response.status()).toBe(201);
  await expect(studio(page).getByLabel(label, { exact: true })).toBeEnabled();
  return response.json();
}
async function openDetails(locator: Locator) { if ((await locator.getAttribute('open')) === null) await locator.locator('summary').click(); }
async function downloadPng(page: Page, button: string, label: string, projectName: string): Promise<Buffer> {
  const pending = page.waitForEvent('download');
  await studio(page).getByRole('button', { name: button, exact: true }).click();
  const download: Download = await pending;
  const directory = path.join(manifest.downloadsRoot, projectName);
  await mkdir(directory, { recursive: true });
  const filename = path.join(directory, `${label}.png`);
  await download.saveAs(filename);
  const bytes = await readFile(filename);
  expect(bytes.length).toBeGreaterThan(8);
  return bytes;
}

test.beforeEach(async ({ context, page }) => {
  await safeCheck(async () => {
  await guardContext(context);
  // Only the known synthetic workspace's confirm/beforeunload dialogs are accepted.
  page.on('dialog', async dialog => safeCheck(async () => { if (['confirm', 'beforeunload'].includes(dialog.type())) await dialog.accept(); else await dialog.dismiss(); }));
  });
});
test.afterEach(async ({}, testInfo) => {
  // Playwright may otherwise persist raw navigation errors containing OIDC values.
  if (testInfo.errors.length) testInfo.errors.splice(0, testInfo.errors.length, { message: 'body_studio_browser_check_failed' });
});

test('creative workspace preserves private layers, revisions, prompts and decoded exports', async ({ page, context }, testInfo) => {
  await safeCheck(async () => {
  safeStage(testInfo, 'start');
  const fixtures = await syntheticImageFixtures();
  const name = `Synthetic ${testInfo.project.name} ${manifest.runId.slice(0, 8)}`;
  safeStage(testInfo, 'sign_in');
  await signIn(page, 'Alice');
  await expect(page.locator('body')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  safeStage(testInfo, 'create_project');
  const created = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/body-studio');
  await studio(page).getByLabel('Project title', { exact: true }).fill(name);
  await studio(page).getByRole('button', { name: 'New Project', exact: true }).click();
  const createdResponse = await created; expect(createdResponse.status()).toBe(201);
  const initial = await createdResponse.json() as BodyProject;
  safeStage(testInfo, 'import_assets');
  const body = await upload(page, initial.id, 'Upload Body Photo', { name: 'synthetic-oriented.jpg', mimeType: 'image/jpeg', buffer: fixtures.body });
  const artwork = await upload(page, initial.id, 'Import Design', { name: 'synthetic-alpha.png', mimeType: 'image/png', buffer: fixtures.artwork });
  await upload(page, initial.id, 'Import Design', { name: 'synthetic-independent-layer.png', mimeType: 'image/png', buffer: fixtures.artwork });
  safeStage(testInfo, 'select_layer');
  await studio(page).getByRole('checkbox', { name: 'Show Artwork 2', exact: true }).uncheck();
  await studio(page).getByRole('button', { name: 'Artwork 1', exact: true }).click();
  safeStage(testInfo, 'source_assets');
  const originalBody = await context.request.get(body.url), originalArtwork = await context.request.get(artwork.url);
  expect(originalBody.status()).toBe(200); expect(originalArtwork.status()).toBe(200);
  await assertOrientedBody(await originalBody.body(), fixtures.normalizedBody);
  const originalBodyHash = digest(await originalBody.body()), originalArtworkHash = digest(await originalArtwork.body());
  expect(originalArtwork.headers()['cache-control']).toBe('private, no-store');
  expect(originalArtwork.headers()['x-content-type-options']).toBe('nosniff');

  let generationRequests = 0;
  const countGeneration = (request: { url(): string }) => { if (/\/api\/body-studio\/[^/]+\/generate$/.test(new URL(request.url()).pathname)) generationRequests++; };
  page.on('request', countGeneration);
  safeStage(testInfo, 'placement');
  await studio(page).getByRole('button', { name: 'Mark Placement', exact: true }).click();
  const canvas = studio(page).getByRole('img', { name: /^Body placement canvas/ });
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox(); if (!box) throw new Error('Placement canvas is unavailable.');
  await page.mouse.move(box.x + box.width * .15, box.y + box.height * .2);
  await page.mouse.down(); await page.mouse.move(box.x + box.width * .8, box.y + box.height * .85, { steps: 5 }); await page.mouse.up();
  await studio(page).getByRole('button', { name: 'Mark Placement', exact: true }).click();
  // v1.1 pointer gestures: one completed gesture is one undo entry; Escape cancels.
  const horizontal = studio(page).getByRole('slider', { name: 'Horizontal position', exact: true });
  const beforeDrag = Number(await horizontal.inputValue());
  const selectedImage = canvas.locator('g[data-layer] > image').first();
  const artBox = await selectedImage.boundingBox(); if (!artBox) throw new Error('Synthetic artwork unavailable.');
  await page.mouse.move(artBox.x + artBox.width / 2, artBox.y + artBox.height / 2);
  await page.mouse.down(); await page.mouse.move(artBox.x + artBox.width / 2 + box.width * .05, artBox.y + artBox.height / 2, { steps: 8 }); await page.mouse.up();
  expect(Number(await horizontal.inputValue())).toBeGreaterThan(beforeDrag);
  await studio(page).getByRole('button', { name: 'Undo', exact: true }).click();
  expect(Number(await horizontal.inputValue())).toBeCloseTo(beforeDrag);
  const resize = canvas.locator('[data-handle="resize"]').last();
  const resizeBox = await resize.boundingBox(); if (!resizeBox) throw new Error('Resize handle unavailable.');
  const widthControl = studio(page).getByRole('slider', { name: 'Width', exact: true });
  const beforeResize = Number(await widthControl.inputValue());
  await page.mouse.move(resizeBox.x + resizeBox.width / 2, resizeBox.y + resizeBox.height / 2); await page.mouse.down();
  await page.mouse.move(resizeBox.x + resizeBox.width / 2 + box.width * .03, resizeBox.y + resizeBox.height / 2 + box.height * .03, { steps: 5 }); await page.mouse.up();
  expect(Number(await widthControl.inputValue())).toBeGreaterThan(beforeResize);
  await studio(page).getByRole('button', { name: 'Undo', exact: true }).click();
  expect(Number(await widthControl.inputValue())).toBeCloseTo(beforeResize);
  const rotationHandle = await canvas.locator('[data-handle="rotate"]').boundingBox(); if (!rotationHandle) throw new Error('Rotation handle unavailable.');
  await page.mouse.move(rotationHandle.x + rotationHandle.width / 2, rotationHandle.y + rotationHandle.height / 2); await page.mouse.down();
  await page.mouse.move(rotationHandle.x + box.width * .04, rotationHandle.y + box.height * .02, { steps: 5 });
  await page.keyboard.press('Escape'); await page.mouse.up();
  await expect(studio(page).getByRole('slider', { name: 'Rotation', exact: true })).toHaveValue('0');
  // Shift nudge and typing exclusion are exercised against the focused SVG and real input.
  await canvas.focus(); await page.keyboard.press('Shift+ArrowRight');
  expect(Number(await horizontal.inputValue())).toBeCloseTo(beforeDrag + .025);
  await studio(page).getByRole('button', { name: 'Undo', exact: true }).click();
  const shortcuts = studio(page).locator('details').filter({ has: page.locator('summary', { hasText: 'Keyboard shortcuts' }) });
  await openDetails(shortcuts);
  await shortcuts.getByLabel('select', { exact: true }).fill('H');
  await expect(shortcuts.getByRole('button', { name: 'Save shortcuts', exact: true })).toBeDisabled();
  await shortcuts.getByLabel('select', { exact: true }).fill('B');
  await shortcuts.getByRole('button', { name: 'Save shortcuts', exact: true }).click();
  // Persistence is verified again after the normal project reload below.
  for (const [label, value] of [['Horizontal position', .45], ['Vertical position', .55], ['Width', .5], ['Height', .4], ['Rotation', 25], ['Opacity', .6], ['Perspective horizontal', 12], ['Perspective vertical', -8], ['Mask inset (non-destructive)', .1]] as const) await setRange(page, label, value);
  await studio(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(studio(page).getByRole('slider', { name: 'Mask inset (non-destructive)', exact: true })).toHaveValue('0');
  await studio(page).getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(studio(page).getByRole('slider', { name: 'Mask inset (non-destructive)', exact: true })).toHaveValue('0.1');
  await studio(page).getByRole('button', { name: 'Compare original', exact: true }).click();
  await expect(canvas.locator('g[data-layer]')).toHaveCount(0);
  await studio(page).getByRole('button', { name: 'Compare original', exact: true }).click();
  await expect(canvas.locator('g[data-layer]')).toHaveCount(1);
  safeStage(testInfo, 'save_reopen');
  await save(page, initial.id);
  const saved = await project(context, initial.id);
  expect(saved.document.layers).toHaveLength(2);
  expect(saved.document.layers[0]).toMatchObject({ x: .45, y: .55, width: .5, height: .4, rotation: 25, opacity: .6, skewX: 12, skewY: -8, mask: { x: .1, y: .1, width: .8, height: .8 } });
  expect(saved.document.layers[1].visible).toBe(false);
  expect(saved.document.region?.width).toBeCloseTo(.65, 1);
  const restoreVersion = saved.version;
  await page.reload();
  await expect(studio(page).getByRole('button', { name, exact: true })).toBeEnabled();
  await studio(page).getByRole('button', { name, exact: true }).click();
  await studio(page).getByRole('button', { name: 'Artwork 1', exact: true }).click();
  await expect(studio(page).getByRole('slider', { name: 'Rotation', exact: true })).toHaveValue('25');
  const restoredShortcuts = studio(page).locator('details').filter({ has: page.locator('summary', { hasText: 'Keyboard shortcuts' }) });
  await openDetails(restoredShortcuts);
  await expect(restoredShortcuts.getByLabel('select', { exact: true })).toHaveValue('B');
  await restoredShortcuts.getByRole('button', { name: 'Restore defaults', exact: true }).click();
  await studio(page).getByLabel('Instruction', { exact: true }).fill('Make it smaller.');
  await studio(page).getByRole('button', { name: 'Apply placement instruction', exact: true }).click();
  await save(page, initial.id);
  expect((await project(context, initial.id)).document.layers[0].width).toBeCloseTo(.45);
  safeStage(testInfo, 'revision_restore');
  const history = studio(page).locator('details').filter({ has: page.locator('summary', { hasText: 'Recover saved revisions' }) });
  await openDetails(history);
  await history.getByRole('button', { name: 'Load saved history', exact: true }).click();
  const restored = page.waitForResponse(response => response.request().method() === 'POST' && /\/revisions\/[^/]+\/restore$/.test(new URL(response.url()).pathname));
  await history.getByRole('button', { name: `Restore revision ${restoreVersion}`, exact: true }).click();
  expect((await restored).status()).toBe(200);
  expect((await project(context, initial.id)).document).toEqual(saved.document);
  await studio(page).getByRole('button', { name: 'Artwork 1', exact: true }).click();

  safeStage(testInfo, 'exports');
  // Set an exact, independently checkable raster placement before validating exports.
  for (const [label, value] of [['Horizontal position', .5], ['Vertical position', .5], ['Width', .6], ['Height', .535], ['Rotation', 0], ['Opacity', 1], ['Perspective horizontal', 0], ['Perspective vertical', 0], ['Mask inset (non-destructive)', 0]] as const) await setRange(page, label, value);
  await save(page, initial.id);
  await assertSourceArtwork(await downloadPng(page, 'Selected artwork PNG', 'source-artwork', testInfo.project.name), fixtures.artwork);
  await assertPlacementPixels(await downloadPng(page, 'Placement PNG', 'plain-composite', testInfo.project.name), fixtures.normalizedBody, 'plain');
  await setRange(page, 'Rotation', 90); await save(page, initial.id);
  await assertPlacementPixels(await downloadPng(page, 'Placement PNG', 'rotated-composite', testInfo.project.name), fixtures.normalizedBody, 'rotated');
  await setRange(page, 'Rotation', 0); await setRange(page, 'Mask inset (non-destructive)', .2); await save(page, initial.id);
  await assertPlacementPixels(await downloadPng(page, 'Placement PNG', 'masked-composite', testInfo.project.name), fixtures.normalizedBody, 'masked');
  const stencil = studio(page).locator('details').filter({ has: page.locator('summary', { hasText: 'Stencil candidate & print' }) });
  await openDetails(stencil);
  await stencil.getByLabel('Print width (mm, 300 DPI)', { exact: true }).fill('25.4');
  const normal = await downloadPng(page, 'Edge linework PNG', 'stencil-normal', testInfo.project.name);
  await stencil.getByRole('checkbox', { name: 'Mirror stencil candidate', exact: true }).check();
  const mirrored = await downloadPng(page, 'Edge linework PNG', 'stencil-mirrored', testInfo.project.name);
  await assertMirroredStencil(normal, mirrored);
  const calibrationPopup = page.waitForEvent('popup');
  await stencil.getByRole('button', { name: 'Print calibration ruler', exact: true }).click();
  const calibration = await calibrationPopup;
  expect(await calibration.locator('.ruler').evaluate(element => parseFloat(getComputedStyle(element).width))).toBeCloseTo(100 / 25.4 * 96, 1);
  await expect(calibration.getByText(/Physical sizing is unverified until measured/)).toBeVisible();
  await calibration.close(); // No physical printing or physical accuracy claim.
  expect(generationRequests).toBe(0);
  expect(digest(await (await context.request.get(artwork.url)).body())).toBe(originalArtworkHash);
  expect(digest(await (await context.request.get(body.url)).body())).toBe(originalBodyHash);

  safeStage(testInfo, 'prompt_flow');
  const original = 'Keep the synthetic original logo and avoid existing tattoos.';
  safeStage(testInfo, 'prompt_enter');
  await studio(page).getByLabel('Original Request', { exact: true }).fill(original);
  safeStage(testInfo, 'prompt_optimize');
  await studio(page).getByRole('button', { name: 'Optimize Prompt', exact: true }).click();
  safeStage(testInfo, 'prompt_optimized_clicked');
  // Verify the actual input in the DOM before diagnosing a Playwright label locator.
  // Record only fixed outcome categories. Never serialize prompt text or browser errors.
  const promptState = await page.evaluate(expected => {
    const roots = document.querySelectorAll('.body-studio');
    const panels = document.querySelectorAll('.body-studio aside.body-prompt');
    const field = panels.length === 1 ? panels[0].querySelector('label > textarea') : null;
    return {
      rootCount: roots.length,
      panelCount: panels.length,
      fieldPresent: field instanceof HTMLTextAreaElement,
      originalMatches: field instanceof HTMLTextAreaElement && field.value === expected,
    };
  }, original);
  if (promptState.rootCount !== 1) { safeStage(testInfo, 'prompt_studio_missing'); throw new Error('body_studio_browser_check_failed'); }
  if (promptState.panelCount !== 1) { safeStage(testInfo, 'prompt_panel_missing'); throw new Error('body_studio_browser_check_failed'); }
  if (!promptState.fieldPresent) { safeStage(testInfo, 'prompt_original_field_missing'); throw new Error('body_studio_browser_check_failed'); }
  safeStage(testInfo, 'prompt_original_field_present');
  if (!promptState.originalMatches) { safeStage(testInfo, 'prompt_original_value_changed'); throw new Error('body_studio_browser_check_failed'); }
  if ((await studio(page).getByLabel('Original Request', { exact: true }).count()) !== 1) safeStage(testInfo, 'prompt_semantic_locator_ambiguous');
  safeStage(testInfo, 'prompt_original_preserved');
  // Use the visible prompt panel's concrete input order for this post-render check.
  expect(await studio(page).locator('aside.body-prompt > label > textarea').nth(1).inputValue()).toContain(original);
  safeStage(testInfo, 'prompt_optimized_verified');
  safeStage(testInfo, 'prompt_approve_optimized');
  const approved = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/body-studio/${initial.id}/prompts`);
  await studio(page).getByRole('button', { name: 'Approve request', exact: true }).click();
  expect((await approved).status()).toBe(201);
  safeStage(testInfo, 'prompt_verify_optimized');
  const prompts = await (await context.request.get(`/api/body-studio/${initial.id}/prompts`)).json();
  expect(prompts.prompts[0].original).toBe(original); expect(prompts.prompts[0].optimizationEnabled).toBe(true);
  safeStage(testInfo, 'prompt_original');
  const exactOriginal = 'Use this exact synthetic artist wording.';
  // After approved prompt history renders, generic label lookup can become ambiguous.
  // Address only the editable prompt input inside the dedicated panel.
  await studio(page).locator('aside.body-prompt > label > textarea').first().fill(exactOriginal);
  safeStage(testInfo, 'prompt_original_refilled');
  await studio(page).getByRole('button', { name: 'Use Original', exact: true }).click();
  safeStage(testInfo, 'prompt_use_original_clicked');
  await expect(studio(page).locator('aside.body-prompt > label.body-check > input[type="checkbox"]').first()).not.toBeChecked();
  safeStage(testInfo, 'prompt_use_original_verified');
  safeStage(testInfo, 'prompt_approve_original');
  const originalApproved = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/body-studio/${initial.id}/prompts`);
  await studio(page).getByRole('button', { name: 'Approve request', exact: true }).click();
  expect((await originalApproved).status()).toBe(201);
  safeStage(testInfo, 'prompt_verify_original');
  const disabled = await (await context.request.get(`/api/body-studio/${initial.id}/prompts`)).json();
  expect(disabled.prompts[0].optimized).toBe(exactOriginal); expect(disabled.prompts[0].optimizationEnabled).toBe(false);
  await expect(studio(page).getByRole('button', { name: 'Approve cost & generate', exact: true })).toBeDisabled();
  safeStage(testInfo, 'prompt_consent');
  await studio(page).getByRole('checkbox', { name: /^I consent to sending selected references/ }).check();
  // The isolated harness deliberately has no provider credentials. It must never issue a paid request.
  safeStage(testInfo, 'prompt_generate_unavailable');
  await expect(studio(page).getByRole('button', { name: 'Approve cost & generate', exact: true })).toBeDisabled();
  expect(generationRequests).toBe(0);
  page.off('request', countGeneration);
  safeStage(testInfo, 'complete');
  });
});

test('HTTP/session boundaries deny other owners and survive expiry, logout and sign-in restoration', async ({ browser, baseURL }, testInfo) => {
  await safeCheck(async () => {
  expect(baseURL).toBe(origin);
  const alice = await browser.newContext({ baseURL, acceptDownloads: true }), bob = await browser.newContext({ baseURL, acceptDownloads: true });
  try {
    await guardContext(alice); await guardContext(bob);
    const alicePage = await alice.newPage(), bobPage = await bob.newPage();
    expect((await alice.request.get('/api/body-studio')).status()).toBe(401);
    await signIn(alicePage, 'Alice'); await signIn(bobPage, 'Bob');
    const aliceSession = await (await alice.request.get('/api/auth/session')).json(), bobSession = await (await bob.request.get('/api/auth/session')).json();
    expect(aliceSession.mode).toBe('authenticated'); expect(bobSession.mode).toBe('authenticated'); expect(aliceSession.profile.id).not.toBe(bobSession.profile.id);
    const title = `Synthetic private ${testInfo.project.name} ${manifest.runId.slice(0, 8)}`;
    const created = await alice.request.post('/api/body-studio', { headers: { origin }, data: { title } }); expect(created.status()).toBe(201);
    const owned = await created.json() as BodyProject, fixtures = await syntheticImageFixtures();
    const uploaded = await alice.request.post(`/api/body-studio/${owned.id}/assets`, { headers: { origin }, multipart: { kind: 'artwork', file: { name: 'synthetic-alpha.png', mimeType: 'image/png', buffer: fixtures.artwork } } });
    expect(uploaded.status()).toBe(201); const asset = await uploaded.json() as BodyAsset;
    expect((await bob.request.get(`/api/body-studio/${owned.id}`)).status()).toBe(404);
    expect((await bob.request.get(asset.url)).status()).toBe(404);
    expect((await bob.request.delete(`/api/body-studio/${owned.id}`, { headers: { origin } })).status()).toBe(404);
    expect((await bob.request.patch(`/api/body-studio/${owned.id}`, { headers: { origin }, data: { title: 'Denied', document: owned.document, expectedVersion: owned.version } })).status()).toBe(404);
    const exportedAlice = await alice.request.get('/api/export'), exportedBob = await bob.request.get(`/api/export?profileId=${aliceSession.profile.id}`);
    expect(exportedAlice.status()).toBe(200); expect(exportedBob.status()).toBe(200);
    expect((await exportedAlice.text()).includes(owned.id)).toBe(true);
    expect((await exportedBob.text()).includes(owned.id)).toBe(false);
    const badOrigin = await alice.request.post('/api/body-studio', { headers: { origin: 'http://127.0.0.1:3117' }, data: { title: 'Denied origin' } }); expect(badOrigin.status()).toBe(403);
    const corrupt = await alice.request.post(`/api/body-studio/${owned.id}/assets`, { headers: { origin }, multipart: { kind: 'artwork', file: { name: 'synthetic-invalid.png', mimeType: 'image/png', buffer: Buffer.from('<svg/>') } } }); expect(corrupt.status()).toBe(400);
    await alicePage.reload(); await expect(studio(alicePage).getByRole('button', { name: title, exact: true })).toBeVisible();
    await expireBrowserSession(aliceSession.profile.id);
    await alicePage.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(alicePage.getByText('Continue with AIBRY ID', { exact: true })).toBeVisible();
    await expect(alicePage.getByRole('button', { name: title, exact: true })).toHaveCount(0);
    expect((await alice.request.get(asset.url)).status()).toBe(401);
    expect((await bob.request.get('/api/body-studio')).status()).toBe(200);
    await signIn(alicePage, 'Alice');
    await expect(studio(alicePage).getByRole('button', { name: title, exact: true })).toBeVisible();
    expect((await alice.request.get(asset.url)).status()).toBe(200);
    await alicePage.goto('/settings');
    await alicePage.getByRole('button', { name: 'Sign out', exact: true }).first().click();
    await expect(alicePage.getByText('Continue with AIBRY ID', { exact: true })).toBeVisible();
    expect((await alice.request.get('/api/body-studio')).status()).toBe(401);
    expect((await alice.request.get(asset.url)).status()).toBe(401);
    expect((await bob.request.get('/api/body-studio')).status()).toBe(200);
    await signIn(alicePage, 'Bob');
    await expect(alicePage.getByRole('button', { name: title, exact: true })).toHaveCount(0);
  } finally { await alice.close(); await bob.close(); }
  });
});