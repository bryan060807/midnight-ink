import { isIP } from 'node:net';

export const acceptanceTarget = Object.freeze({
  marker: 'b253861e-7b07-4c1f-a503-7c8c3d2168ad', database: 'midnight_ink_body_studio_test', role: 'mi_bs_test',
  image: 'docker.io/library/postgres@sha256:9d4105e2fcb1308961d4ee01f0ebc14fdd0497b11243982a4a0935fdb1a8f8dc',
  run: 'C:/Users/bryan/aibry/projects/.validation/midnight-ink-bs-acceptance-20261121',
  pgName: 'midnight-ink-bs-pg-acceptance-20261121', internalName: 'midnight-ink-bs-net-20261121',
  accessName: 'midnight-ink-bs-access-20261122', proxyName: 'midnight-ink-bs-proxy-20261122',
});
export class AcceptanceGateError extends Error {
  constructor(public readonly category: string) { super(category); }
}
function requireGate(condition: unknown, category: string): asserts condition { if (!condition) throw new AcceptanceGateError(category); }
const id = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const digest = (value: unknown) => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const object = (value: unknown): Record<string, unknown> => {
  requireGate(value !== null && typeof value === 'object' && !Array.isArray(value), 'receipt_rejected');
  return value as Record<string, unknown>;
};
export function validateAcceptanceTarget(raw: unknown): string {
  requireGate(typeof raw === 'string', 'test_endpoint_rejected');
  let url: URL;
  try { url = new URL(raw); } catch { throw new AcceptanceGateError('test_endpoint_rejected'); }
  requireGate(url.protocol === 'postgresql:' && url.hostname === '127.0.0.1' && url.port === '55439' && !url.hash &&
    url.pathname === '/' + acceptanceTarget.database && url.username === acceptanceTarget.role &&
    /^[a-f0-9]{64}$/.test(url.password) && url.search === '?sslmode=disable' && url.href === raw, 'test_endpoint_rejected');
  return url.href;
}
export function validateAcceptanceReceipts(bootstrapInput: unknown, repairInput: unknown) {
  const b = object(bootstrapInput), r = object(repairInput), v = object(r.validation);
  requireGate(b.version === 1 && b.operatorValidated === true && b.marker === acceptanceTarget.marker &&
    b.containerName === acceptanceTarget.pgName && b.networkName === acceptanceTarget.internalName && b.image === acceptanceTarget.image &&
    b.endpoint === '127.0.0.1:55439' && b.database === acceptanceTarget.database && b.role === acceptanceTarget.role &&
    id(b.containerId) && id(b.networkId) && digest(b.imageId) && typeof b.engineId === 'string' && b.engineId.length > 0 &&
    typeof b.validatedAt === 'string' && Number.isFinite(Date.parse(b.validatedAt)), 'bootstrap_receipt_rejected');
  requireGate(r.version === 1 && r.marker === acceptanceTarget.marker && r.operatorValidated === true && r.phase === 'validated' &&
    r.engineId === b.engineId && r.postgresId === b.containerId && r.internalNetworkId === b.networkId &&
    r.proxyName === acceptanceTarget.proxyName && r.accessNetworkName === acceptanceTarget.accessName &&
    r.proxyTag === 'docker.io/alpine/socat:1.8.1.3' && digest(r.proxyDigest) && r.proxyImage === 'docker.io/alpine/socat@' + r.proxyDigest &&
    digest(r.proxyImageId) && id(r.proxyId) && id(r.accessNetworkId) && id(r.postgresFingerprint) &&
    typeof r.postgresIP === 'string' && isIP(r.postgresIP) === 4 && r.postgresIP !== '0.0.0.0' &&
    typeof r.validatedAt === 'string' && Number.isFinite(Date.parse(r.validatedAt)) && Date.parse(r.validatedAt) >= Date.parse(b.validatedAt),
    'repair_receipt_rejected');
  requireGate(new Set([b.containerId, b.networkId, r.proxyId, r.accessNetworkId]).size === 4, 'repair_receipt_rejected');
  for (const key of ['postgresUnchanged','postgresInternalOnly','proxyExactlyTwoNetworks','windowsLoopbackTcp','internalPostgresTcp',
    'labelsVerified','nonroot','capabilitiesDropped','noNewPrivileges','readOnlyRoot']) requireGate(v[key] === true, 'repair_validation_rejected');
  requireGate(v.effectivePublication === '127.0.0.1:55439->15432/tcp', 'repair_validation_rejected');
  return { engineId: b.engineId as string, postgresId: b.containerId as string, internalNetworkId: b.networkId as string,
    proxyId: r.proxyId as string, accessNetworkId: r.accessNetworkId as string, postgresIP: r.postgresIP as string };
}
export function assertAcceptanceSchema(schema: string, runId: string, scratch = false) {
  requireGate(/^[a-f0-9]{32}$/.test(runId) && schema === `test_bs_${scratch ? 'rollback_' : ''}${runId}`,
    'schema_identity_rejected');
}
export interface IdentityConnection { query(sql: string, values?: unknown[]): Promise<{rows: Record<string, unknown>[]}> }
/** No mutation/fixture import. Caller must use a new explicit test-only connection. */
export async function verifyAcceptanceIdentity(client: IdentityConnection, postgresIP: string) {
  await client.query('BEGIN READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout='5s'");
    const state = (await client.query(`SELECT current_database() AS database,current_user AS role,session_user AS session_role,
      inet_server_port() AS port,host(inet_server_addr()) AS address,current_setting('server_version_num')::integer AS version,
      current_setting('transaction_read_only') AS read_only`)).rows[0];
    requireGate(state && state.database === acceptanceTarget.database && state.role === acceptanceTarget.role && state.session_role === acceptanceTarget.role &&
      state.port === 5432 && state.address === postgresIP && typeof state.version === 'number' && state.version >= 170000 && state.version < 180000 &&
      state.read_only === 'on', 'database_identity_rejected');
    const markers = (await client.query('SELECT environment_id,purpose FROM acceptance_guard.identity')).rows;
    requireGate(markers.length === 1 && markers[0].environment_id === acceptanceTarget.marker &&
      markers[0].purpose === 'midnight-ink-body-studio-disposable-only', 'database_identity_rejected');
    const role = (await client.query(`SELECT rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,rolcanlogin,rolconnlimit,
      NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)) AS no_memberships
      FROM pg_roles WHERE rolname=current_user`)).rows[0];
    requireGate(role && ['rolsuper','rolcreatedb','rolcreaterole','rolreplication','rolbypassrls'].every(k => role[k] === false) &&
      role.rolcanlogin === true && role.rolconnlimit === 12 && role.no_memberships === true, 'test_role_rejected');
    const ownership = (await client.query(`SELECT pg_get_userbyid(d.datdba) AS database_owner,
      pg_get_userbyid(n.nspowner) AS guard_schema_owner,pg_get_userbyid(c.relowner) AS guard_table_owner,
      has_database_privilege(current_user,current_database(),'CONNECT') AS can_connect,
      has_database_privilege(current_user,current_database(),'CREATE') AS can_create_schema,
      has_database_privilege(current_user,current_database(),'TEMPORARY') AS can_temp,
      has_schema_privilege(current_user,'acceptance_guard','CREATE') AS can_change_guard,
      has_table_privilege(current_user,'acceptance_guard.identity','SELECT') AS can_read_guard,
      has_table_privilege(current_user,'acceptance_guard.identity','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS can_write_guard
      FROM pg_database d JOIN pg_namespace n ON n.nspname='acceptance_guard'
      JOIN pg_class c ON c.relnamespace=n.oid AND c.relname='identity' AND c.relkind='r' WHERE d.datname=current_database()`)).rows[0];
    requireGate(ownership && ownership.database_owner === 'mi_bs_admin' && ownership.guard_schema_owner === 'mi_bs_admin' &&
      ownership.guard_table_owner === 'mi_bs_admin' && ownership.can_connect === true && ownership.can_create_schema === true && ownership.can_temp === true &&
      ownership.can_change_guard === false && ownership.can_read_guard === true && ownership.can_write_guard === false, 'test_privileges_rejected');
    return { postgresVersion: state.version as number };
  } finally {
    await client.query('ROLLBACK');
  }
}
