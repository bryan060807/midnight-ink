import { describe, expect, it } from 'vitest';
import { acceptanceTarget } from '../scripts/body-studio/postgres-acceptance-guard';
import { assertBrowserIsolationEnvironment, assertBrowserSchema, assertBrowserServerOwnership, browserAcceptanceConstants,
  browserRunPaths, isAllowedBrowserSourceEntry, validateBrowserManifest, type BrowserManifest } from '../scripts/body-studio/browser-acceptance-guard';

const runId = 'a'.repeat(32);
const testUrl = `postgresql://mi_bs_test:${'b'.repeat(64)}@127.0.0.1:55439/midnight_ink_body_studio_test?sslmode=disable`;
function manifest(ready = true): BrowserManifest {
  return { version: 1, phase: ready ? 'servers-ready' : 'prepared', runId, schema: `test_bs_browser_${runId}`, ...browserRunPaths(runId),
    appOrigin: 'http://localhost:3117', appPort: 3117, issuerOrigin: 'http://127.0.0.1:3227', issuerPort: 3227,
    appPid: ready ? 101 : null, issuerPid: ready ? 102 : null, ownershipHeader: 'x-body-studio-acceptance-run', ownershipValue: runId,
    trace: 'off', screenshots: 'off', retries: 0, workers: 1, sourceHead: 'c'.repeat(40), sourceHash: 'd'.repeat(64) };
}
function environment(): Record<string, string | undefined> {
  return { NODE_ENV: 'test', BODY_STUDIO_BROWSER_APPROVED: acceptanceTarget.marker, TEST_DATABASE_URL: testUrl, ROOK_PROVIDER: 'offline' };
}

describe('Body Studio browser acceptance manifest (pure; no server or browser)', () => {
  it('accepts exact owned-ready metadata and dedicated paths', () => expect(validateBrowserManifest(manifest())).toEqual(manifest()));
  it('allows prepared null process IDs only when explicitly requested', () => {
    expect(validateBrowserManifest(manifest(false), false).phase).toBe('prepared');
    expect(() => validateBrowserManifest(manifest(false))).toThrow('browser_servers_not_ready');
  });
  it.each(['test_bs_' + runId, 'test_bs_rollback_' + runId, 'public', 'test_bs_browser_' + 'f'.repeat(32)])('rejects retained/unrelated schema %s', schema => {
    expect(() => validateBrowserManifest({ ...manifest(), schema })).toThrow('browser_schema_rejected');
  });
  it('rejects another run ID and uppercase/untrusted identifiers', () => {
    expect(() => assertBrowserSchema(`test_bs_browser_${runId}`, 'f'.repeat(32))).toThrow();
    expect(() => browserRunPaths('A'.repeat(32))).toThrow('browser_run_id_rejected');
  });
  it.each(['runRoot','sourceRoot','dataRoot','fixturesRoot','downloadsRoot','outputRoot','manifestPath'] as const)('rejects unrelated %s', key => {
    expect(() => validateBrowserManifest({ ...manifest(), [key]: 'C:/Users/bryan/aibry/projects/midnight-ink/.next' })).toThrow('browser_manifest_path_rejected');
  });
  it.each([
    ['appOrigin','http://127.0.0.1:3031'], ['appOrigin','http://0.0.0.0:3117'], ['appOrigin','https://midnight-ink.aibrylabs.com'],
    ['appPort',3031], ['appPort','3117'], ['issuerOrigin','http://localhost:3227'], ['issuerPort',3211],
  ])('rejects endpoint drift %s=%s', (key, value) => expect(() => validateBrowserManifest({ ...manifest(), [key as string]: value })).toThrow('browser_endpoint_rejected'));
  it.each([
    ['trace','retain-on-failure'], ['screenshots','only-on-failure'], ['retries',1], ['workers',2],
  ])('rejects evidence/retry policy drift %s', (key, value) => expect(() => validateBrowserManifest({ ...manifest(), [key as string]: value })).toThrow('browser_evidence_policy_rejected'));
  it('rejects credential-bearing or unknown manifest fields', () => {
    expect(() => validateBrowserManifest({ ...manifest(), databaseUrl: testUrl })).toThrow('browser_manifest_fields_rejected');
    expect(() => validateBrowserManifest({ ...manifest(), reuseExistingServer: true })).toThrow('browser_manifest_fields_rejected');
  });
  it.each([null,0,-1,1.5,'101'])('rejects invalid app process identity %s', appPid => {
    expect(() => validateBrowserManifest({ ...manifest(), appPid })).toThrow('browser_server_ownership_rejected');
  });
  it('rejects shared process IDs and prepared manifests claiming a process', () => {
    expect(() => validateBrowserManifest({ ...manifest(), issuerPid: 101 })).toThrow('browser_server_ownership_rejected');
    expect(() => validateBrowserManifest({ ...manifest(false), appPid: 101 }, false)).toThrow('browser_servers_not_ready');
  });
  it.each(['sourceHead','sourceHash'] as const)('rejects unpinned %s', key => {
    expect(() => validateBrowserManifest({ ...manifest(), [key]: 'unknown' })).toThrow('browser_source_identity_rejected');
  });
  it('fixes the desktop, tablet and mobile viewport contract', () => {
    expect(browserAcceptanceConstants.viewports).toEqual([
      { name: 'desktop', width: 1440, height: 900 }, { name: 'tablet', width: 834, height: 1112 }, { name: 'mobile', width: 390, height: 844 },
    ]);
  });
});

describe('Browser launch environment and source-copy policy (pure)', () => {
  it('accepts only explicit test target and approval', () => expect(assertBrowserIsolationEnvironment(environment())).toBe(testUrl));
  it.each(['DATABASE_URL','database_url','DATABASE_SCHEMA','PGHOST','PGOPTIONS','PGSSLROOTCERT','OPENAI_API_KEY','AIBRY_ID_ISSUER','APP_ORIGIN','SESSION_SECRET','DEMO_IMPORT_TOKEN_HASH','LOCAL_DEMO_ENABLED','NODE_OPTIONS','NODE_PATH'])('rejects inherited %s', name => {
    expect(() => assertBrowserIsolationEnvironment({ ...environment(), [name]: 'synthetic-unsafe' })).toThrow('browser_environment_rejected');
  });
  it('rejects production mode, missing approval and a provider fallback', () => {
    expect(() => assertBrowserIsolationEnvironment({ ...environment(), NODE_ENV: 'production' })).toThrow();
    expect(() => assertBrowserIsolationEnvironment({ ...environment(), BODY_STUDIO_BROWSER_APPROVED: undefined })).toThrow();
    expect(() => assertBrowserIsolationEnvironment({ ...environment(), ROOK_PROVIDER: 'openai' })).toThrow();
  });
  it('rejects missing test configuration rather than using a production URL', () => {
    expect(() => assertBrowserIsolationEnvironment({ ...environment(), TEST_DATABASE_URL: undefined })).toThrow('test_endpoint_rejected');
  });
  it.each(['src/app/page.tsx','public/icon.svg','migrations/postgresql/001_initial.sql','package.json','next.config.ts'])('allows explicit public source entry %s', relative => expect(isAllowedBrowserSourceEntry(relative)).toBe(true));
  it('normalizes single Windows backslashes while preserving the copy boundary', () => {
    expect(isAllowedBrowserSourceEntry('src\\components\\body-studio.tsx')).toBe(true);
    expect(isAllowedBrowserSourceEntry('src\\.env.local')).toBe(false);
    expect(isAllowedBrowserSourceEntry('src\\..\\.env.local')).toBe(false);
    expect(isAllowedBrowserSourceEntry('src/invalid\0name.ts')).toBe(false);
  });
  it.each(['.env','.env.local','src/.env.production.local','src/.ENV.LOCAL','src/private.key','public/account.PEM','src/cache.db','src/../.env','../midnight-ink/src/app.ts','node_modules/pg/index.js','.next/server.js','.data/photos/a.jpg','scripts/release.ps1','playwright-report/index.html','C:/private/config','src/a:b','src//page.ts'])('rejects sensitive/unapproved source entry %s', relative => expect(isAllowedBrowserSourceEntry(relative)).toBe(false));
});

describe('Owned server evidence (pure comparisons; never attach to a listener)', () => {
  it('accepts only the owned child PID and exact run header', () => {
    expect(() => assertBrowserServerOwnership(manifest(), 'app', { pid: 101, origin: 'http://localhost:3117', ownershipHeader: 'x-body-studio-acceptance-run', ownershipValue: runId })).not.toThrow();
    expect(() => assertBrowserServerOwnership(manifest(), 'issuer', { pid: 102, origin: 'http://127.0.0.1:3227', ownershipHeader: 'x-body-studio-acceptance-run', ownershipValue: runId })).not.toThrow();
  });
  it.each([
    { pid: 999, origin: 'http://localhost:3117', ownershipHeader: 'x-body-studio-acceptance-run', ownershipValue: runId },
    { pid: 101, origin: 'http://localhost:3031', ownershipHeader: 'x-body-studio-acceptance-run', ownershipValue: runId },
    { pid: 101, origin: 'http://localhost:3117', ownershipHeader: 'server', ownershipValue: runId },
    { pid: 101, origin: 'http://localhost:3117', ownershipHeader: 'x-body-studio-acceptance-run', ownershipValue: 'another-run' },
  ])('rejects existing or unrelated server evidence %#', observed => expect(() => assertBrowserServerOwnership(manifest(), 'app', observed)).toThrow('browser_server_ownership_rejected'));
});
