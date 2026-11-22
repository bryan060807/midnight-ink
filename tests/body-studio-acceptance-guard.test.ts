import { describe, expect, it } from 'vitest';
import { acceptanceTarget, assertAcceptanceSchema, validateAcceptanceReceipts, validateAcceptanceTarget,
  verifyAcceptanceIdentity, type IdentityConnection } from '../scripts/body-studio/postgres-acceptance-guard';

const targetUrl = `postgresql://mi_bs_test:${'a'.repeat(64)}@127.0.0.1:55439/midnight_ink_body_studio_test?sslmode=disable`;
const runId = '1'.repeat(32);
const postgresIP = '172.25.0.2';
function receipts() {
  const bootstrap = { version: 1, operatorValidated: true, marker: acceptanceTarget.marker,
    containerName: acceptanceTarget.pgName, networkName: acceptanceTarget.internalName, image: acceptanceTarget.image,
    endpoint: '127.0.0.1:55439', database: acceptanceTarget.database, role: acceptanceTarget.role,
    containerId: 'a'.repeat(64), networkId: 'b'.repeat(64), imageId: `sha256:${'c'.repeat(64)}`,
    engineId: 'fixture-engine-only', validatedAt: '2026-11-22T10:00:00.000Z' };
  const repair = { version: 1, marker: acceptanceTarget.marker, operatorValidated: true, phase: 'validated',
    engineId: bootstrap.engineId, postgresId: bootstrap.containerId, internalNetworkId: bootstrap.networkId,
    proxyName: acceptanceTarget.proxyName, accessNetworkName: acceptanceTarget.accessName,
    proxyTag: 'docker.io/alpine/socat:1.8.1.3', proxyDigest: `sha256:${'d'.repeat(64)}`,
    proxyImage: `docker.io/alpine/socat@sha256:${'d'.repeat(64)}`, proxyImageId: `sha256:${'e'.repeat(64)}`,
    proxyId: 'f'.repeat(64), accessNetworkId: '0'.repeat(64), postgresFingerprint: '1'.repeat(64), postgresIP,
    validatedAt: '2026-11-22T10:01:00.000Z', validation: { postgresUnchanged: true, postgresInternalOnly: true,
      proxyExactlyTwoNetworks: true, windowsLoopbackTcp: true, internalPostgresTcp: true, labelsVerified: true,
      nonroot: true, capabilitiesDropped: true, noNewPrivileges: true, readOnlyRoot: true,
      effectivePublication: '127.0.0.1:55439->15432/tcp' } };
  return { bootstrap, repair };
}

type FakeOverrides = { state?: Record<string, unknown>; markers?: Record<string, unknown>[];
  role?: Record<string, unknown>; ownership?: Record<string, unknown>; failQuery?: string };
function identityFixture(overrides: FakeOverrides = {}) {
  const statements: string[] = [];
  const state = { database: acceptanceTarget.database, role: acceptanceTarget.role, session_role: acceptanceTarget.role,
    port: 5432, address: postgresIP, version: 170012, read_only: 'on', ...overrides.state };
  const markers = overrides.markers ?? [{ environment_id: acceptanceTarget.marker, purpose: 'midnight-ink-body-studio-disposable-only' }];
  const role = { rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false,
    rolcanlogin: true, rolconnlimit: 12, no_memberships: true, ...overrides.role };
  const ownership = { database_owner: 'mi_bs_admin', guard_schema_owner: 'mi_bs_admin', guard_table_owner: 'mi_bs_admin',
    can_connect: true, can_create_schema: true, can_temp: true, can_change_guard: false,
    can_read_guard: true, can_write_guard: false, ...overrides.ownership };
  const client: IdentityConnection = { async query(sql: string) {
    statements.push(sql);
    if (!/^(BEGIN READ ONLY|SET LOCAL statement_timeout='5s'|SELECT |ROLLBACK)/.test(sql)) throw new Error('Mutation forbidden in pure identity fixture.');
    if (overrides.failQuery && sql.includes(overrides.failQuery)) throw new Error('Synthetic query failure.');
    if (sql.startsWith('SELECT current_database()')) return { rows: [state] };
    if (sql.includes('FROM acceptance_guard.identity')) return { rows: markers };
    if (sql.includes('FROM pg_roles')) return { rows: [role] };
    if (sql.includes('FROM pg_database')) return { rows: [ownership] };
    return { rows: [] };
  } };
  return { client, statements };
}

describe('Body Studio acceptance target gate (pure; no PostgreSQL connection)', () => {
  it('accepts only the approved canonical limited-role loopback URL', () => expect(validateAcceptanceTarget(targetUrl)).toBe(targetUrl));
  it.each([
    ['different host', targetUrl.replace('127.0.0.1', 'localhost')],
    ['LAN host', targetUrl.replace('127.0.0.1', '192.168.1.82')],
    ['different port', targetUrl.replace(':55439/', ':5432/')],
    ['production-like database', targetUrl.replace('midnight_ink_body_studio_test', 'midnight_ink')],
    ['bootstrap admin', targetUrl.replace('mi_bs_test:', 'mi_bs_admin:')],
    ['extra connection option', targetUrl + '&options=-csearch_path=public'],
    ['TLS option drift', targetUrl.replace('sslmode=disable', 'sslmode=require')],
    ['fragment', targetUrl + '#ignored'],
    ['noncanonical whitespace', ` ${targetUrl}`],
    ['wrong scheme', targetUrl.replace('postgresql:', 'postgres:')],
    ['missing configuration', undefined],
  ])('rejects %s without a database fallback', (_name, value) => {
    expect(() => validateAcceptanceTarget(value)).toThrow('test_endpoint_rejected');
  });
});

describe('Body Studio operator receipt gate (pure metadata fixtures)', () => {
  it('binds valid operator bootstrap and repair receipts', () => {
    const { bootstrap, repair } = receipts();
    expect(validateAcceptanceReceipts(bootstrap, repair)).toMatchObject({ engineId: bootstrap.engineId,
      postgresId: bootstrap.containerId, proxyId: repair.proxyId, postgresIP });
  });
  it('rejects a different image even when it has plausible identity fields', () => {
    const { bootstrap, repair } = receipts();
    expect(() => validateAcceptanceReceipts({ ...bootstrap, image: 'postgres:17' }, repair)).toThrow('bootstrap_receipt_rejected');
  });
  it.each(['engineId', 'postgresId', 'internalNetworkId'] as const)('rejects mismatched %s', key => {
    const { bootstrap, repair } = receipts(); repair[key] = '9'.repeat(64);
    expect(() => validateAcceptanceReceipts(bootstrap, repair)).toThrow('repair_receipt_rejected');
  });
  it('rejects a partial repair', () => {
    const { bootstrap, repair } = receipts(); repair.phase = 'create-proxy';
    expect(() => validateAcceptanceReceipts(bootstrap, repair)).toThrow('repair_receipt_rejected');
  });
  it('rejects ID aliasing across resources', () => {
    const { bootstrap, repair } = receipts(); repair.proxyId = bootstrap.containerId;
    expect(() => validateAcceptanceReceipts(bootstrap, repair)).toThrow('repair_receipt_rejected');
  });
  it('rejects a repair predating its bootstrap', () => {
    const { bootstrap, repair } = receipts(); repair.validatedAt = '2026-11-21T10:00:00.000Z';
    expect(() => validateAcceptanceReceipts(bootstrap, repair)).toThrow('repair_receipt_rejected');
  });
  it.each(['postgresUnchanged', 'postgresInternalOnly', 'proxyExactlyTwoNetworks', 'windowsLoopbackTcp',
    'internalPostgresTcp', 'labelsVerified', 'nonroot', 'capabilitiesDropped', 'noNewPrivileges', 'readOnlyRoot'] as const)
  ('requires affirmative operator validation for %s', key => {
    const { bootstrap, repair } = receipts(); repair.validation[key] = false;
    expect(() => validateAcceptanceReceipts(bootstrap, repair)).toThrow('repair_validation_rejected');
  });
  it('rejects wildcard effective publication', () => {
    const { bootstrap, repair } = receipts(); repair.validation.effectivePublication = '0.0.0.0:55439->15432/tcp';
    expect(() => validateAcceptanceReceipts(bootstrap, repair)).toThrow('repair_validation_rejected');
  });
  it('rejects malformed receipt types', () => expect(() => validateAcceptanceReceipts(null, [])).toThrow('receipt_rejected'));
});

describe('Body Studio acceptance schema guard', () => {
  it('permits only the schema derived from this exact run ID', () => {
    expect(() => assertAcceptanceSchema(`test_bs_${runId}`, runId)).not.toThrow();
    expect(() => assertAcceptanceSchema(`test_bs_rollback_${runId}`, runId, true)).not.toThrow();
  });
  it.each(['public', 'acceptance_guard', 'test_other', `test_bs_${'2'.repeat(32)}`, `test_bs_${runId};DROP SCHEMA public`])
  ('rejects unowned schema %s', schema => expect(() => assertAcceptanceSchema(schema, runId)).toThrow('schema_identity_rejected'));
  it('does not implicitly authorize a rollback schema as the primary schema', () =>
    expect(() => assertAcceptanceSchema(`test_bs_rollback_${runId}`, runId)).toThrow('schema_identity_rejected'));
});

describe('Independent identity revalidation before acceptance mutation (in-memory only)', () => {
  it('uses only a read-only transaction, identity SELECTs and rollback', async () => {
    const fake = identityFixture();
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).resolves.toEqual({ postgresVersion: 170012 });
    expect(fake.statements[0]).toBe('BEGIN READ ONLY');
    expect(fake.statements.at(-1)).toBe('ROLLBACK');
    expect(fake.statements).toHaveLength(7);
    expect(fake.statements.every(sql => /^(BEGIN READ ONLY|SET LOCAL|SELECT |ROLLBACK)/.test(sql))).toBe(true);
  });
  it.each([
    ['wrong database', { database: 'midnight_ink' }], ['wrong role', { role: 'mi_bs_admin' }],
    ['changed session role', { session_role: 'mi_bs_admin' }], ['different PostgreSQL major', { version: 180000 }],
    ['non-read-only transaction', { read_only: 'off' }], ['different server address', { address: '172.25.0.3' }],
    ['different server port', { port: 55439 }],
  ])('rejects %s and still rolls back', async (_name, state) => {
    const fake = identityFixture({ state });
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).rejects.toThrow('database_identity_rejected');
    expect(fake.statements.at(-1)).toBe('ROLLBACK');
  });
  it('rejects a missing or duplicated marker', async () => {
    const fake = identityFixture({ markers: [] });
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).rejects.toThrow('database_identity_rejected');
    const duplicated = identityFixture({ markers: [
      { environment_id: acceptanceTarget.marker, purpose: 'midnight-ink-body-studio-disposable-only' },
      { environment_id: acceptanceTarget.marker, purpose: 'midnight-ink-body-studio-disposable-only' },
    ] });
    await expect(verifyAcceptanceIdentity(duplicated.client, postgresIP)).rejects.toThrow('database_identity_rejected');
  });
  it.each(['rolsuper', 'rolcreatedb', 'rolcreaterole', 'rolreplication', 'rolbypassrls'] as const)
  ('rejects elevated %s', async key => {
    const fake = identityFixture({ role: { [key]: true } });
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).rejects.toThrow('test_role_rejected');
  });
  it('rejects a changed connection limit', async () => {
    const fake = identityFixture({ role: { rolconnlimit: 99 } });
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).rejects.toThrow('test_role_rejected');
  });
  it('rejects an inherited or SET ROLE membership despite restricted direct flags', async () => {
    const fake = identityFixture({ role: { no_memberships: false } });
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).rejects.toThrow('test_role_rejected');
    expect(fake.statements.at(-1)).toBe('ROLLBACK');
  });
  it.each(['database_owner', 'guard_schema_owner', 'guard_table_owner'] as const)
  ('rejects test ownership of %s', async key => {
    const fake = identityFixture({ ownership: { [key]: 'mi_bs_test' } });
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).rejects.toThrow('test_privileges_rejected');
  });
  it.each(['can_change_guard', 'can_write_guard'] as const)('rejects writable marker via %s', async key => {
    const fake = identityFixture({ ownership: { [key]: true } });
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).rejects.toThrow('test_privileges_rejected');
  });
  it('propagates a query failure while rolling back without any schema operation', async () => {
    const fake = identityFixture({ failQuery: 'FROM acceptance_guard.identity' });
    await expect(verifyAcceptanceIdentity(fake.client, postgresIP)).rejects.toThrow('Synthetic query failure.');
    expect(fake.statements.at(-1)).toBe('ROLLBACK');
    expect(fake.statements.some(sql => /CREATE|DROP|INSERT|DELETE|UPDATE/.test(sql))).toBe(false);
  });
});
