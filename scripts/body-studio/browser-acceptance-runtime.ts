/** Helpers only. No connection, listener or filesystem write on import. */
import { constants } from 'node:fs';
import { lstat, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { acceptanceTarget, validateAcceptanceTarget, validateAcceptanceReceipts, verifyAcceptanceIdentity, AcceptanceGateError } from './postgres-acceptance-guard';
import { validateBrowserManifest } from './browser-acceptance-guard';

export async function assertOrdinaryBrowserPath(filename: string) {
  let cursor = path.resolve(filename);
  for (;;) {
    const entry = await lstat(cursor);
    if (entry.isSymbolicLink()) throw new AcceptanceGateError('browser_path_rejected');
    const parent = path.dirname(cursor);
    if (parent === cursor) return;
    cursor = parent;
  }
}
export async function readBrowserJson(filename: string) {
  await assertOrdinaryBrowserPath(filename);
  const before = await lstat(filename, { bigint: true });
  if (!before.isFile() || before.size > 65536n) throw new AcceptanceGateError('browser_metadata_rejected');
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = await handle.stat({ bigint: true });
    if (actual.ino !== before.ino || actual.dev !== before.dev || !actual.isFile()) throw new AcceptanceGateError('browser_metadata_rejected');
    return JSON.parse((await handle.readFile('utf8')).replace(/^\uFEFF/, '')) as unknown;
  } finally { await handle.close(); }
}
export async function loadBrowserManifest(requireReady = true) {
  const filename = process.env.BODY_STUDIO_BROWSER_MANIFEST;
  if (!filename || !/^browser-acceptance-[a-f0-9]{32}$/.test(path.basename(path.dirname(filename)))) throw new AcceptanceGateError('browser_manifest_rejected');
  const manifest = validateBrowserManifest(await readBrowserJson(filename), requireReady);
  if (path.resolve(filename) !== path.resolve(manifest.manifestPath)) throw new AcceptanceGateError('browser_manifest_rejected');
  return manifest;
}
export async function connectVerifiedBrowserDatabase(schema?: string) {
  if (schema && !/^test_bs_browser_[a-f0-9]{32}$/.test(schema)) throw new AcceptanceGateError('browser_schema_rejected');
  const url = validateAcceptanceTarget(process.env.TEST_DATABASE_URL);
  const evidence = path.join(acceptanceTarget.run, 'evidence');
  const bootstrap = await readBrowserJson(path.join(evidence, 'operator-bootstrap-receipt.json'));
  const repair = await readBrowserJson(path.join(evidence, 'operator-network-repair-receipt.json'));
  const receipts = validateAcceptanceReceipts(bootstrap, repair);
  const client = new Client({ connectionString: url, ssl: false, connectionTimeoutMillis: 5000, statement_timeout: 10000,
    query_timeout: 10000, idle_in_transaction_session_timeout: 10000,
    options: `-c search_path=${schema ?? 'pg_catalog'}`, application_name: 'midnight-ink-browser-acceptance' });
  client.on('error', () => {});
  try {
    await client.connect();
    await verifyAcceptanceIdentity(client, receipts.postgresIP);
    if (schema) {
      const row = (await client.query(`SELECT current_schema() AS schema,pg_get_userbyid(nspowner) AS owner
        FROM pg_namespace WHERE nspname=$1`, [schema])).rows[0];
      if (row?.schema !== schema || row.owner !== acceptanceTarget.role) throw new AcceptanceGateError('browser_schema_rejected');
    }
    return { client, url, bootstrap, repair, receipts };
  } catch {
    await client.end().catch(() => {});
    throw new AcceptanceGateError('browser_database_identity_failed');
  }
}
export function browserChildEnvironment(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'test' };
  for (const key of ['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, NODE_ENV: 'test', NEXT_TELEMETRY_DISABLED: '1', ...extra };
}
export async function assertNoBrowserEnvFiles(directory: string) {
  // Only copied app root is loaded by Next; never a parent/live checkout env file.
  const { readdir } = await import('node:fs/promises');
  if ((await readdir(directory)).some(name => name === '.env' || name.startsWith('.env.'))) throw new AcceptanceGateError('browser_env_file_rejected');
}
export async function readBrowserSql(root: string) {
  const sql = await readFile(path.join(root, 'docs/body-studio/migrations/004_body_studio.sql'), 'utf8');
  if ((sql.match(/^BEGIN;\s*$/gm) ?? []).length !== 1 || (sql.match(/^COMMIT;\s*$/gm) ?? []).length !== 1) throw new AcceptanceGateError('browser_migration_rejected');
  return sql;
}
