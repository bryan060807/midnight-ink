/** Identity-only connection. No fixture imports, migrations, Docker calls or database writes. */
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';

const marker = 'b253861e-7b07-4c1f-a503-7c8c3d2168ad';
const image = 'docker.io/library/postgres@sha256:9d4105e2fcb1308961d4ee01f0ebc14fdd0497b11243982a4a0935fdb1a8f8dc';
const receiptPath = 'C:/Users/bryan/aibry/projects/.validation/midnight-ink-bs-acceptance-20261121/evidence/operator-bootstrap-receipt.json';
let client;
let connected = false;
let category = 'protected_configuration_unavailable';
try {
  const receipt = JSON.parse((await readFile(receiptPath, 'utf8')).replace(/^\uFEFF/, ''));
  if (receipt.version !== 1 || receipt.marker !== marker || receipt.image !== image || receipt.operatorValidated !== true ||
      receipt.containerName !== 'midnight-ink-bs-pg-acceptance-20261121' || receipt.networkName !== 'midnight-ink-bs-net-20261121' ||
      receipt.endpoint !== '127.0.0.1:55439' || receipt.database !== 'midnight_ink_body_studio_test' || receipt.role !== 'mi_bs_test' ||
      !/^[a-f0-9]{64}$/.test(receipt.containerId) || !/^[a-f0-9]{64}$/.test(receipt.networkId) || !receipt.engineId ||
      !/^sha256:[a-f0-9]{64}$/.test(receipt.imageId) || !Number.isFinite(Date.parse(receipt.validatedAt))) throw new Error();
  category = 'test_endpoint_rejected';
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || url.port !== '55439' || url.hash ||
      url.pathname !== '/midnight_ink_body_studio_test' || url.username !== 'mi_bs_test' || !/^[a-f0-9]{64}$/.test(url.password) ||
      url.search !== '?sslmode=disable') throw new Error();
  category = 'connection_unavailable';
  client = new Client({ connectionString: url.href, ssl: false, connectionTimeoutMillis: 5000,
    query_timeout: 5000, statement_timeout: 5000, application_name: 'midnight-ink-acceptance-readonly' });
  client.on('error', () => { /* Never expose driver details or the private connection config. */ });
  await client.connect();
  connected = true;
  await client.query('BEGIN READ ONLY');
  await client.query("SET LOCAL statement_timeout = '5s'");
  category = 'database_identity_rejected';
  const identity = (await client.query(`SELECT current_database() AS database,current_user AS role,session_user AS session_role,
    inet_server_port() AS port,current_setting('server_version_num')::integer AS version,
    current_setting('transaction_read_only') AS read_only`)).rows[0];
  const guard = (await client.query('SELECT environment_id,purpose FROM acceptance_guard.identity')).rows;
  const role = (await client.query(`SELECT rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls
    FROM pg_roles WHERE rolname=current_user`)).rows[0];
  if (identity.database !== 'midnight_ink_body_studio_test' || identity.role !== 'mi_bs_test' || identity.session_role !== 'mi_bs_test' ||
      identity.port !== 5432 || identity.version < 170000 || identity.version >= 180000 || identity.read_only !== 'on' ||
      guard.length !== 1 || guard[0].environment_id !== marker || guard[0].purpose !== 'midnight-ink-body-studio-disposable-only' ||
      !role || Object.values(role).some(flag => flag !== false)) throw new Error();
  await client.query('ROLLBACK');
  console.log(JSON.stringify({ status: 'READ_ONLY_DATABASE_IDENTITY_PASSED', postgresMajor: 17,
    credentials: 'limited-test-role', dockerReceipt: 'operator-attested-not-independently-verified',
    migrationsExecuted: false, databaseAcceptance: 'not-established' }));
} catch (error) {
  const safeCodes = { ECONNREFUSED: 'connection_refused', ETIMEDOUT: 'connection_timeout', EACCES: 'local_access_denied',
    EPERM: 'local_access_denied', '28P01': 'test_authentication_failed', '42501': 'test_authorization_denied',
    '3D000': 'test_database_missing' };
  console.log(JSON.stringify({ status: 'BLOCKED', category: safeCodes[error?.code] ?? category }));
  process.exitCode = 1;
} finally {
  if (client) {
    if (connected) await client.query('ROLLBACK').catch(() => {});
    await client.end().catch(() => {});
  }
}
