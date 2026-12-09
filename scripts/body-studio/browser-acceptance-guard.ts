import path from 'node:path';
import { acceptanceTarget, AcceptanceGateError, validateAcceptanceTarget } from './postgres-acceptance-guard';

export const browserAcceptanceConstants = Object.freeze({
  appOrigin: 'http://localhost:3117', appBind: '127.0.0.1', appPort: 3117,
  issuerOrigin: 'http://127.0.0.1:3227', issuerBind: '127.0.0.1', issuerPort: 3227,
  ownershipHeader: 'x-body-studio-acceptance-run',
  viewports: Object.freeze([
    Object.freeze({ name: 'desktop', width: 1440, height: 900 }),
    Object.freeze({ name: 'tablet', width: 834, height: 1112 }),
    Object.freeze({ name: 'mobile', width: 390, height: 844 }),
  ]),
});

function requireBrowser(condition: unknown, category: string): asserts condition {
  if (!condition) throw new AcceptanceGateError(category);
}
function record(value: unknown): Record<string, unknown> {
  requireBrowser(value !== null && typeof value === 'object' && !Array.isArray(value), 'browser_manifest_rejected');
  return value as Record<string, unknown>;
}
function runIdentifier(runId: unknown): asserts runId is string {
  requireBrowser(typeof runId === 'string' && /^[a-f0-9]{32}$/.test(runId), 'browser_run_id_rejected');
}
export function browserRunPaths(runId: string) {
  runIdentifier(runId);
  const runRoot = path.win32.join(acceptanceTarget.run, 'evidence', `browser-acceptance-${runId}`);
  return {
    runRoot,
    sourceRoot: path.win32.join(runRoot, 'source'),
    dataRoot: path.win32.join(runRoot, 'data'),
    fixturesRoot: path.win32.join(runRoot, 'fixtures'),
    downloadsRoot: path.win32.join(runRoot, 'downloads'),
    outputRoot: path.win32.join(runRoot, 'playwright-output'),
    manifestPath: path.win32.join(runRoot, 'manifest.json'),
  };
}
export function assertBrowserSchema(schema: unknown, runId: string): asserts schema is string {
  runIdentifier(runId);
  requireBrowser(schema === `test_bs_browser_${runId}`, 'browser_schema_rejected');
}
export type BrowserManifest = ReturnType<typeof browserRunPaths> & {
  version: 1; phase: 'prepared' | 'servers-ready'; runId: string; schema: string;
  appOrigin: string; appPort: 3117; issuerOrigin: string; issuerPort: 3227;
  appPid: number | null; issuerPid: number | null; ownershipHeader: string; ownershipValue: string;
  trace: 'off'; screenshots: 'off'; retries: 0; workers: 1; sourceHead: string; sourceHash: string;
};
const manifestKeys = [
  'version','phase','runId','schema','runRoot','sourceRoot','dataRoot','fixturesRoot','downloadsRoot','outputRoot','manifestPath',
  'appOrigin','appPort','issuerOrigin','issuerPort','appPid','issuerPid','ownershipHeader','ownershipValue',
  'trace','screenshots','retries','workers','sourceHead','sourceHash',
].sort();
function sameWindowsPath(actual: unknown, expected: string) {
  return typeof actual === 'string' && !actual.includes('\0') && path.win32.isAbsolute(actual) &&
    path.win32.resolve(actual).toLowerCase() === path.win32.resolve(expected).toLowerCase();
}
export function validateBrowserManifest(input: unknown, requireReady = true): BrowserManifest {
  const manifest = record(input);
  requireBrowser(JSON.stringify(Object.keys(manifest).sort()) === JSON.stringify(manifestKeys), 'browser_manifest_fields_rejected');
  runIdentifier(manifest.runId);
  assertBrowserSchema(manifest.schema, manifest.runId);
  requireBrowser(manifest.version === 1 && (manifest.phase === 'prepared' || manifest.phase === 'servers-ready'), 'browser_manifest_rejected');
  const expectedPaths = browserRunPaths(manifest.runId);
  for (const [name, expected] of Object.entries(expectedPaths)) {
    requireBrowser(sameWindowsPath(manifest[name], expected), 'browser_manifest_path_rejected');
  }
  requireBrowser(manifest.appOrigin === browserAcceptanceConstants.appOrigin && manifest.appPort === 3117 &&
    manifest.issuerOrigin === browserAcceptanceConstants.issuerOrigin && manifest.issuerPort === 3227,
    'browser_endpoint_rejected');
  requireBrowser(manifest.ownershipHeader === browserAcceptanceConstants.ownershipHeader && manifest.ownershipValue === manifest.runId,
    'browser_server_ownership_rejected');
  requireBrowser(manifest.trace === 'off' && manifest.screenshots === 'off' && manifest.retries === 0 && manifest.workers === 1,
    'browser_evidence_policy_rejected');
  requireBrowser(typeof manifest.sourceHead === 'string' && /^[a-f0-9]{40}$/.test(manifest.sourceHead) &&
    typeof manifest.sourceHash === 'string' && /^[a-f0-9]{64}$/.test(manifest.sourceHash), 'browser_source_identity_rejected');
  if (manifest.phase === 'prepared') {
    requireBrowser(!requireReady && manifest.appPid === null && manifest.issuerPid === null, 'browser_servers_not_ready');
  } else {
    requireBrowser(typeof manifest.appPid === 'number' && Number.isSafeInteger(manifest.appPid) && manifest.appPid > 0 &&
      typeof manifest.issuerPid === 'number' && Number.isSafeInteger(manifest.issuerPid) && manifest.issuerPid > 0 &&
      manifest.appPid !== manifest.issuerPid, 'browser_server_ownership_rejected');
  }
  return manifest as BrowserManifest;
}

export function assertBrowserIsolationEnvironment(environment: Record<string, string | undefined>) {
  requireBrowser(environment.NODE_ENV === 'test' && environment.BODY_STUDIO_BROWSER_APPROVED === acceptanceTarget.marker,
    'browser_environment_rejected');
  const forbidden = Object.keys(environment).some(name => {
    const key = name.toUpperCase(); // Windows environment names are case-insensitive.
    return environment[name] !== undefined && (/^PG/.test(key) ||
      /^(DATABASE_URL|DATABASE_SCHEMA|APP_ORIGIN|SESSION_SECRET|DEMO_IMPORT_TOKEN_HASH|LOCAL_DEMO_ENABLED|NODE_OPTIONS|NODE_PATH)$/.test(key) ||
      /^AIBRY_ID_/.test(key) || /^(OPENAI_|ANTHROPIC_|GOOGLE_API_KEY|AZURE_OPENAI_)/.test(key));
  });
  requireBrowser(!forbidden && (environment.ROOK_PROVIDER === undefined || environment.ROOK_PROVIDER === 'offline'), 'browser_environment_rejected');
  return validateAcceptanceTarget(environment.TEST_DATABASE_URL);
}

/** Pure comparison only. The parent must obtain these values from its OWN spawned child and response. */
export function assertBrowserServerOwnership(manifestInput: unknown, kind: 'app' | 'issuer', observed: {
  pid: unknown; origin: unknown; ownershipHeader: unknown; ownershipValue: unknown;
}) {
  const manifest = validateBrowserManifest(manifestInput);
  requireBrowser(kind === 'app' || kind === 'issuer', 'browser_server_ownership_rejected');
  requireBrowser(observed.pid === (kind === 'app' ? manifest.appPid : manifest.issuerPid) &&
    observed.origin === (kind === 'app' ? manifest.appOrigin : manifest.issuerOrigin) &&
    observed.ownershipHeader === manifest.ownershipHeader && observed.ownershipValue === manifest.runId,
    'browser_server_ownership_rejected');
}

const copyDirectories = new Set(['src','public','migrations']);
const copyFiles = new Set(['package.json','package-lock.json','tsconfig.json','next-env.d.ts','next.config.ts','postcss.config.mjs']);
/** No filesystem access. Copy callers must separately reject symlinks/junctions. */
export function isAllowedBrowserSourceEntry(relative: string) {
  if (!relative || relative.includes('\0') || path.win32.isAbsolute(relative) || path.posix.isAbsolute(relative)) return false;
  const segments = relative.replaceAll('\\', '/').split('/');
  if (segments.some(part => !part || part === '.' || part === '..' || part.toLowerCase().startsWith('.env') || part.includes(':') ||
      ['.git','.next','.data','.validation','node_modules','test-results','playwright-report'].includes(part.toLowerCase()) ||
      /\.(?:key|pem|pfx|p12|sqlite|db|dump)$/i.test(part))) return false;
  return copyDirectories.has(segments[0]) || segments.length === 1 && copyFiles.has(segments[0]);
}
