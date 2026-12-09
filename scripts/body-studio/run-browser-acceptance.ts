/** MUTATION ENABLED operator entrypoint. Never import in static tests. No automatic schema cleanup. */
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdir, readdir, lstat, readFile, writeFile, copyFile, symlink, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { acceptanceTarget } from './postgres-acceptance-guard';
import { assertBrowserIsolationEnvironment, assertBrowserSchema, browserRunPaths, browserAcceptanceConstants as settings,
  isAllowedBrowserSourceEntry, validateBrowserManifest, assertBrowserServerOwnership, type BrowserManifest } from './browser-acceptance-guard';
import { assertOrdinaryBrowserPath, browserChildEnvironment, connectVerifiedBrowserDatabase, readBrowserJson, readBrowserSql } from './browser-acceptance-runtime';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manualPreview = process.env.BODY_STUDIO_MANUAL_PREVIEW === 'true';
const designAcceptance = process.env.DESIGN_STUDIO_BROWSER_ACCEPTANCE === 'true';
const runId = randomUUID().replaceAll('-', ''), schema = `test_bs_browser_${runId}`;
const paths = browserRunPaths(runId), children: ChildProcess[] = [];
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
let phase = 'configuration', evidence = false;
const report: Record<string, unknown> = { runId, schema, schemaState: 'planned', schemasRetained: true,
  cleanupRun: false, physicalPrintAccuracy: 'NOT VERIFIED', productionRuntimeAcceptance: 'NOT VERIFIED' };
async function save() {
  if (!evidence) return;
  await appendFile(path.join(paths.runRoot, 'events.jsonl'), JSON.stringify(report) + '\n');
  await writeFile(path.join(paths.runRoot, 'results.json'), JSON.stringify(report, null, 2));
}
async function vacant(port: number) {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.listen({ host: '127.0.0.1', port, exclusive: true }, resolve); });
  await new Promise<void>(resolve => socket.close(() => resolve()));
}
async function copySource(relative = '') {
  const fingerprints: string[] = [];
  for (const entry of (await readdir(path.join(root, relative))).sort()) {
    const name = path.posix.join(relative.replaceAll('\\', '/'), entry);
    if (!isAllowedBrowserSourceEntry(name)) continue;
    const original = path.join(root, name), destination = path.join(paths.sourceRoot, name);
    const stat = await lstat(original);
    if (stat.isSymbolicLink()) throw new Error();
    if (stat.isDirectory()) { await mkdir(destination); fingerprints.push(...await copySource(name)); }
    else if (stat.isFile()) { await copyFile(original, destination); fingerprints.push(`${name}:${hash(await readFile(original))}`); }
    else throw new Error();
  }
  return fingerprints;
}
function start(mode: 'app' | 'issuer', manifest: BrowserManifest, url: string) {
  const extra: Record<string, string> = { BODY_STUDIO_BROWSER_MANIFEST: paths.manifestPath, BODY_STUDIO_BROWSER_CHILD: acceptanceTarget.marker };
  if (mode === 'app') Object.assign(extra, { TEST_DATABASE_URL: url, DATABASE_URL: url, DATABASE_SCHEMA: schema,
    APP_ORIGIN: settings.appOrigin, AIBRY_ID_ISSUER: settings.issuerOrigin, AIBRY_ID_CLIENT_ID: 'midnight-ink-public-web',
    AIBRY_ID_ALLOW_HTTP_LOCALHOST: 'true', LOCAL_DEMO_ENABLED: 'false', ROOK_PROVIDER: 'offline',
    MIDNIGHT_INK_DATA_DIR: manifest.dataRoot, SESSION_SECRET: randomBytes(48).toString('hex') });
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'scripts/body-studio/run-browser-services.ts'), mode],
    { cwd: paths.sourceRoot, env: browserChildEnvironment(extra), stdio: ['pipe','pipe','pipe'], windowsHide: true });
  children.push(child); child.on('error', () => {});
  child.stdout?.resume(); child.stderr?.resume(); // Never retain framework output or authentication URLs.
  return child;
}
async function ready(child: ChildProcess, manifest: BrowserManifest, kind: 'app' | 'issuer') {
  const port = kind === 'app' ? 3117 : 3227;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || !child.pid) throw new Error();
    const response = await new Promise<{ status: number; marker?: string } | null>(resolve => {
      const req = request({ hostname: '127.0.0.1', port, path: kind === 'app' ? '/__body-studio-acceptance-ready' : '/health',
        headers: { Host: kind === 'app' ? 'localhost:3117' : '127.0.0.1:3227' }, timeout: 1000 }, res => {
        res.resume(); resolve({ status: res.statusCode ?? 0, marker: res.headers[settings.ownershipHeader] as string | undefined });
      });
      req.on('error', () => resolve(null)); req.on('timeout', () => req.destroy()); req.end();
    });
    if (response) {
      assertBrowserServerOwnership(manifest, kind, { pid: child.pid, origin: kind === 'app' ? settings.appOrigin : settings.issuerOrigin,
        ownershipHeader: settings.ownershipHeader, ownershipValue: response.marker ?? '' });
      if (response.status === 200) return;
      if (response.status !== 503) throw new Error();
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error();
}
/** Probe a real public Next.js page, not just the custom owned-server socket.
 * Route rendering can fail after app.prepare() succeeds, especially dependency compilation.
 */
async function readyLogin(manifest: BrowserManifest, child: ChildProcess) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || !child.pid) throw new Error();
    const response = await new Promise<{ status: number; marker?: string } | null>(resolve => {
      const req = request({ hostname: '127.0.0.1', port: settings.appPort, path: '/login',
        headers: { Host: 'localhost:3117' }, timeout: 30000 }, res => {
        res.resume(); resolve({ status: res.statusCode ?? 0, marker: res.headers[settings.ownershipHeader] as string | undefined });
      });
      req.on('error', () => resolve(null)); req.on('timeout', () => req.destroy()); req.end();
    });
    if (response) {
      assertBrowserServerOwnership(manifest, 'app', {
        pid: child.pid, origin: settings.appOrigin,
        ownershipHeader: settings.ownershipHeader, ownershipValue: response.marker ?? '',
      });
      if (response.status === 200) return;
      if (response.status !== 503) throw new Error();
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error();
}
try {
  assertBrowserIsolationEnvironment(process.env);
  if (process.argv.length !== 2 || path.resolve(process.cwd()) !== root) throw new Error();
  if (process.env.BODY_STUDIO_MANUAL_PREVIEW !== undefined && !manualPreview) throw new Error();
  if (process.env.DESIGN_STUDIO_BROWSER_ACCEPTANCE !== undefined && !designAcceptance || manualPreview && designAcceptance) throw new Error();
  report.mode = manualPreview ? 'manual-preview' : designAcceptance ? 'design-browser-acceptance' : 'browser-acceptance';
  if (!manualPreview) {
    const playwrightSource = await readFile(path.join(root, 'node_modules/playwright/lib/index.js'), 'utf8');
    if (!playwrightSource.includes('this._testInfo.outputPath("error-context.md")') ||
        !playwrightSource.includes('await import_fs.default.promises.writeFile(filePath, errorContextContent, "utf8")')) throw new Error();
    report.playwrightArtifactWriterHash = hash(playwrightSource);
    report.artifactPolicyHash = hash(await readFile(path.join(root, 'scripts/body-studio/browser-artifact-policy.mjs')));
  }
  await vacant(3117); await vacant(3227);
  phase = 'readonly_identity';
  const verified = await connectVerifiedBrowserDatabase();
  try {
    await assertOrdinaryBrowserPath(path.dirname(paths.runRoot));
    await mkdir(paths.runRoot); evidence = true;
    report.receiptHashes = { bootstrap: hash(JSON.stringify(verified.bootstrap)), repair: hash(JSON.stringify(verified.repair)) };
    report.harnessHashes = Object.fromEntries(await Promise.all([
      'playwright.body-studio.config.ts', designAcceptance ? 'e2e/body-studio/design-studio.acceptance.ts' : 'e2e/body-studio/body-studio.acceptance.ts', 'e2e/body-studio/synthetic-fixtures.ts',
      ...(designAcceptance ? ['scripts/body-studio/design-postgres-acceptance.ts','docs/design-studio/migrations/006_design_studio.sql'] : []),
      'scripts/body-studio/run-browser-acceptance.ts', 'scripts/body-studio/run-browser-services.ts',
      'scripts/body-studio/browser-acceptance-guard.ts', 'scripts/body-studio/browser-acceptance-runtime.ts',
      'scripts/body-studio/browser-session-control.ts', 'scripts/body-studio/browser-safe-reporter.ts',
      'scripts/body-studio/browser-artifact-policy.mjs', 'tests/fixtures/mock-oidc.ts',
    ].map(async name => [name, hash(await readFile(path.join(root, name)))])));
    report.resources = verified.receipts; await save();
    phase = 'source_isolation';
    for (const dir of [paths.sourceRoot, paths.dataRoot, paths.fixturesRoot, paths.downloadsRoot, paths.outputRoot]) await mkdir(dir);
    const fingerprints = await copySource();
    // Only immutable installed dependencies are shared. Next build/data directories are fresh.
    await symlink(path.join(root, 'node_modules'), path.join(paths.sourceRoot, 'node_modules'), 'junction');
    const configPath = path.join(paths.sourceRoot, 'next.config.ts');
    const originalConfig = await readFile(configPath, 'utf8');
    const config = originalConfig.replace('const nextConfig: NextConfig = {', "const nextConfig: NextConfig = {\n  distDir: '.next-body-studio-browser',");
    if (config === originalConfig) throw new Error();
    await writeFile(configPath, config);
    const sourceHead = execFileSync('git', ['-c', `safe.directory=${root.replaceAll('\\','/')}`, 'rev-parse', 'HEAD'],
      { cwd: root, env: browserChildEnvironment({}), encoding: 'utf8', windowsHide: true }).trim();
    const manifest: BrowserManifest = { version: 1, phase: 'prepared', runId, schema, ...paths,
      appOrigin: settings.appOrigin, appPort: 3117, issuerOrigin: settings.issuerOrigin, issuerPort: 3227,
      appPid: null, issuerPid: null, ownershipHeader: settings.ownershipHeader, ownershipValue: runId,
      trace: 'off', screenshots: 'off', retries: 0, workers: 1, sourceHead, sourceHash: hash(fingerprints.join('\n') + config) };
    validateBrowserManifest(manifest, false);
    await writeFile(paths.manifestPath, JSON.stringify(manifest, null, 2));
    report.sourceHead = sourceHead; report.sourceHash = manifest.sourceHash; report.stagedConfigHash = hash(config);
    const sql = await readBrowserSql(root);
    const { createDatabase, applyMigrations, seedDatabase, getPostgresMigrations } = await import('../../src/lib/db');
    const migrations = await getPostgresMigrations();
    if (migrations.length !== 3 || migrations.some((m, i) => m.version !== i + 1)) throw new Error();
    report.migrationHashes = [...migrations.map(m => ({ name: m.filename, hash: m.checksum })), { name: '004_body_studio.sql', hash: hash(sql) }];
    phase = 'fresh_schema'; assertBrowserSchema(schema, runId);
    if ((await verified.client.query('SELECT oid FROM pg_namespace WHERE nspname=$1', [schema])).rowCount) throw new Error();
    report.schemaState = 'creation-submitted'; await save();
    await verified.client.query(`CREATE SCHEMA "${schema}" AUTHORIZATION mi_bs_test`);
    const installed = await connectVerifiedBrowserDatabase(schema);
    try {
      report.schemaIdentity = (await installed.client.query('SELECT oid,nspname,pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname=$1', [schema])).rows[0];
      report.schemaState = 'created-retained'; await save();
      const db = createDatabase(verified.url, { schema });
      try { phase = 'baseline_installation'; await applyMigrations(db); await seedDatabase(db);
        phase = 'standalone_body_studio_installation'; await installed.client.query(sql);
        if (designAcceptance) {
          phase = 'standalone_design_studio_installation';
          const { prepareDesignAcceptanceSql } = await import('./design-postgres-acceptance');
          const original = await readFile(path.join(root, 'docs/design-studio/migrations/006_design_studio.sql'), 'utf8');
          const derived = prepareDesignAcceptanceSql(original);
          (report.migrationHashes as unknown[]).push({ name: '006_design_studio.sql', hash: hash(original), derivedHash: hash(derived), derivation: 'only final GRANT recipient midnight_ink_app replaced by existing mi_bs_test' });
          await save(); await installed.client.query(derived);
        }
      } finally { await db.end(); }
    } finally { await installed.client.end(); }
    phase = 'owned_services';
    const issuer = start('issuer', manifest, verified.url), app = start('app', manifest, verified.url);
    manifest.issuerPid = issuer.pid ?? null; manifest.appPid = app.pid ?? null; manifest.phase = 'servers-ready';
    validateBrowserManifest(manifest); await writeFile(paths.manifestPath, JSON.stringify(manifest, null, 2));
    await ready(issuer, manifest, 'issuer'); await ready(app, manifest, 'app');
    await readyLogin(manifest, app);
    if (manualPreview) {
      phase = 'manual_preview';
      report.phase = phase;
      report.status = 'MANUAL_PREVIEW_READY';
      await save();
      console.log(JSON.stringify({
        status: 'MANUAL_PREVIEW_READY', runId, origin: settings.appOrigin,
        schemasRetained: true, cleanupRun: false,
      }));
      // The operator owns the console. Closing the operator process closes stdin and stops this preview.
      // An unexpected owned service exit also stops the preview, without touching retained test resources.
      const stopped = await Promise.race([
        new Promise<'operator'>(resolve => {
          process.stdin.resume();
          process.stdin.once('data', () => resolve('operator'));
          process.stdin.once('end', () => resolve('operator'));
          process.once('SIGINT', () => resolve('operator'));
          process.once('SIGTERM', () => resolve('operator'));
        }),
        new Promise<'service_failure'>(resolve => {
          app.once('exit', () => resolve('service_failure'));
          issuer.once('exit', () => resolve('service_failure'));
        }),
      ]);
      if (stopped === 'service_failure') throw new Error();
      report.status = 'MANUAL_PREVIEW_CLOSED';
      await save();
    } else {
    phase = 'browser_checks';
    const policy = pathToFileURL(path.join(root, 'scripts/body-studio/browser-artifact-policy.mjs')).href;
    const env = browserChildEnvironment({ TEST_DATABASE_URL: verified.url, BODY_STUDIO_BROWSER_MANIFEST: paths.manifestPath,
      BODY_STUDIO_BROWSER_APPROVED: acceptanceTarget.marker, ...(designAcceptance ? { DESIGN_STUDIO_BROWSER_ACCEPTANCE: 'true' } : {}), PLAYWRIGHT_NO_COPY_PROMPT: '1',
      BODY_STUDIO_BROWSER_ARTIFACT_POLICY: 'enabled', BODY_STUDIO_BROWSER_OUTPUT: paths.outputRoot, NODE_OPTIONS: `--import=${policy}` });
    const browser = spawn(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', '--config', 'playwright.body-studio.config.ts'],
      { cwd: root, env, stdio: ['ignore','pipe','pipe'], windowsHide: true });
    children.push(browser); browser.stdout?.resume(); browser.stderr?.resume();
    const exit = await new Promise<number | null>((resolve, reject) => {
      browser.once('error', reject); browser.once('exit', resolve);
      for (const service of [app, issuer]) service.once('exit', () => reject(new Error()));
    });
    const summary = await readBrowserJson(path.join(paths.runRoot, 'playwright-summary.json')) as {
      status: string; infrastructureErrors: number; checks: { project: string; status: string }[] };
    report.browserSummary = summary;
    if (exit !== 0 || summary.status !== 'passed' || summary.infrastructureErrors !== 0 || summary.checks.length !== 6 ||
      summary.checks.some(c => c.status !== 'passed') || settings.viewports.some(v => summary.checks.filter(c => c.project === v.name).length !== 2)) throw new Error();
    report.status = 'BROWSER_ACCEPTANCE_PASSED';
    }
  } finally { await verified.client.end(); }
} catch {
  report.status = manualPreview ? 'MANUAL_PREVIEW_STOPPED' : 'BROWSER_ACCEPTANCE_STOPPED'; report.phase = phase; report.category = 'browser_acceptance_check_failed'; process.exitCode = 1;
} finally {
  // Stop ONLY children spawned by this process. Never remove schemas, files, Docker resources, or existing listeners.
  for (const child of children.reverse()) {
    child.stdin?.end();
    if (child.exitCode === null) {
      await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 3000))]);
      if (child.exitCode === null) child.kill();
    }
  }
  await save();
  console.log(JSON.stringify({ status: report.status, runId, phase, schemasRetained: true, cleanupRun: false }));
}
