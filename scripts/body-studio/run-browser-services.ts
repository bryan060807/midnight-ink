/** Isolated owned child only. Never started during harness preparation/static tests. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readdir } from 'node:fs/promises';
import { acceptanceTarget } from './postgres-acceptance-guard';
import { assertNoBrowserEnvFiles, connectVerifiedBrowserDatabase, loadBrowserManifest } from './browser-acceptance-runtime';
import { browserAcceptanceConstants as settings } from './browser-acceptance-guard';

const mode = process.argv[2];
let close: (() => Promise<void>) | undefined;
const stop = () => { void (close?.() ?? Promise.resolve()).finally(() => process.exit(0)); };
process.stdin.resume();
process.stdin.once('end', stop);
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
try {
  if (process.argv.length !== 3 || !['app','issuer'].includes(mode) || process.env.BODY_STUDIO_BROWSER_CHILD !== acceptanceTarget.marker ||
      process.env.NODE_ENV !== 'test') throw new Error();
  const manifest = await loadBrowserManifest(false);
  if (process.cwd().toLowerCase() !== manifest.sourceRoot.toLowerCase()) throw new Error();
  await assertNoBrowserEnvFiles(manifest.sourceRoot);
  if ((await readdir(manifest.sourceRoot)).includes('.env.local')) throw new Error();
  if (mode === 'issuer') {
    if (process.env.DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.SESSION_SECRET) throw new Error();
    const { startMockOidc } = await import('../../tests/fixtures/mock-oidc');
    const issuer = await startMockOidc({ host: settings.issuerBind, port: settings.issuerPort,
      callbackUri: `${manifest.appOrigin}/auth/aibry-id/callback`, acceptanceRunId: manifest.runId });
    close = issuer.close;
  } else {
    if (process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL || process.env.DATABASE_SCHEMA !== manifest.schema ||
        process.env.APP_ORIGIN !== manifest.appOrigin || process.env.AIBRY_ID_ISSUER !== manifest.issuerOrigin ||
        process.env.AIBRY_ID_CLIENT_ID !== 'midnight-ink-public-web' || process.env.LOCAL_DEMO_ENABLED !== 'false' ||
        process.env.ROOK_PROVIDER !== 'offline' || process.env.AIBRY_ID_ALLOW_HTTP_LOCALHOST !== 'true' ||
        process.env.MIDNIGHT_INK_DATA_DIR !== manifest.dataRoot || !process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 48) throw new Error();
    const verified = await connectVerifiedBrowserDatabase(manifest.schema);
    await verified.client.end();
    // Reserve the exact socket ourselves before Next prepares; never attach to an existing server.
    let ready = false;
    const handlers: { current?: (request: IncomingMessage, response: ServerResponse) => unknown } = {};
    const server = createServer((request, response) => {
      response.setHeader(manifest.ownershipHeader, manifest.runId);
      if (request.url === '/__body-studio-acceptance-ready') {
        response.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ status: ready ? 'owned-ready' : 'owned-starting' })); return;
      }
      if (!ready || !handlers.current) { response.writeHead(503); response.end('Owned test server starting.'); return; }
      Promise.resolve(handlers.current(request, response)).catch(() => { if (!response.headersSent) response.writeHead(500); response.end('Test application failed.'); });
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(settings.appPort, settings.appBind, resolve); });
    close = async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); };
    Object.assign(process.env, { NODE_ENV: 'development' }); // Mock HTTP OIDC is forbidden in production mode.
    const { default: next } = await import('next');
    // Webpack resolves the isolated source's node_modules junction without broadening Turbopack's filesystem root.
    // This is an owned test-only custom server; production still uses its independently managed runtime.
    const app = next({ dev: true, webpack: true, dir: manifest.sourceRoot, hostname: settings.appBind, port: settings.appPort });
    close = async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.close(); };
    await app.prepare();
    handlers.current = app.getRequestHandler();
    server.on('upgrade', app.getUpgradeHandler());
    ready = true;
  }
  // Parent keeps stdin open. Parent exit/shutdown stops only these owned services;
  // schema, source copy, downloads and evidence are never deleted.
} catch {
  await close?.().catch(() => {});
  console.log(JSON.stringify({ status: 'BROWSER_OWNED_SERVICE_STOPPED', service: mode === 'issuer' ? 'issuer' : 'app' }));
  process.exitCode = 1;
}
