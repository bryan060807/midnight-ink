/** Explicit operator entrypoint. Importing this file is not a static test: it can create test schemas. */
import { randomUUID, createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { appendFile, lstat, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { acceptanceTarget as target, AcceptanceGateError, assertAcceptanceSchema,
  validateAcceptanceReceipts, validateAcceptanceTarget, verifyAcceptanceIdentity } from './postgres-acceptance-guard';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const runId = randomUUID().replaceAll('-', '');
const designMode = process.env.DESIGN_STUDIO_ACCEPTANCE_APPROVED === target.marker;
const resumeRunId = process.env.DESIGN_STUDIO_ACCEPTANCE_RESUME_RUN;
const schema = `test_bs_${runId}`, scratch = `test_bs_rollback_${runId}`;
let phase = 'configuration';
let control: Client | undefined, installation: Client | undefined;
let closeApp: (() => Promise<void>) | undefined;
let evidenceDirectory: string | undefined;
const report: Record<string, unknown> = { version: 1, runId, preparedFor: 'real-postgresql-only',
  designStudioAcceptance: designMode,
  target: { host: '127.0.0.1', port: 55439, database: target.database, role: target.role },
  schemas: [{ name: schema, state: 'planned' }, { name: scratch, state: 'planned' }],
  checks: [] as { name: string; status: string }[], cleanup: 'NOT RUN; retain both recorded schemas and evidence for operator review',
  browserTests: 'NOT RUN', backupRestore: 'NOT RUN; separate approval required' };

async function ordinaryPath(filename: string) {
  let cursor = path.resolve(filename);
  for (;;) {
    const entry = await lstat(cursor);
    if (entry.isSymbolicLink()) throw new AcceptanceGateError('evidence_path_rejected');
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
}
async function boundedReceipt(filename: string) {
  await ordinaryPath(filename);
  const before = await lstat(filename, { bigint: true });
  if (!before.isFile() || before.size > 32768n) throw new AcceptanceGateError('receipt_rejected');
  const file = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = await file.stat({ bigint: true });
    if (!actual.isFile() || actual.ino !== before.ino || actual.dev !== before.dev) throw new AcceptanceGateError('receipt_rejected');
    return JSON.parse((await file.readFile('utf8')).replace(/^\uFEFF/, '')) as unknown;
  } finally { await file.close(); }
}
async function saveReport() {
  if (evidenceDirectory) {
    // Append snapshots before replacing the convenience summary, preserving prior
    // complete schema-name evidence even if a later summary write is interrupted.
    await appendFile(path.join(evidenceDirectory, 'events.jsonl'), JSON.stringify(report) + '\n', { mode: 0o600 });
    await writeFile(path.join(evidenceDirectory, 'results.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  }
}
async function check(name: string, operation: () => Promise<void>) {
  if (!/^[a-z0-9_-]{1,90}$/.test(name)) throw new AcceptanceGateError('unsafe_check_name');
  phase = name;
  try { await operation(); (report.checks as {name: string; status: string}[]).push({ name, status: 'PASS' }); }
  catch { (report.checks as {name: string; status: string}[]).push({ name, status: 'FAIL' }); throw new AcceptanceGateError('acceptance_check_failed'); }
  finally { await saveReport(); }
}
function newConnection(url: string, searchSchema?: string) {
  const client = new Client({ connectionString: url, ssl: false, connectionTimeoutMillis: 5000,
    query_timeout: 15000, statement_timeout: 15000, idle_in_transaction_session_timeout: 15000,
    application_name: 'midnight-ink-disposable-acceptance', options: `-c search_path=${searchSchema ?? 'pg_catalog'}` });
  client.on('error', () => { /* Fixed result categories only; never raw driver text. */ });
  return client;
}
async function createOwnedSchema(name: string, isScratch: boolean, postgresIP: string) {
  phase = isScratch ? 'create_rollback_schema' : 'create_primary_schema';
  assertAcceptanceSchema(name, runId, isScratch);
  await verifyAcceptanceIdentity(control!, postgresIP);
  if ((await control!.query('SELECT oid FROM pg_namespace WHERE nspname=$1', [name])).rows.length) throw new AcceptanceGateError('schema_collision');
  const schemas = report.schemas as { name: string; state: string }[];
  schemas.find(s => s.name === name)!.state = 'creation-submitted';
  await saveReport(); // Durable name evidence BEFORE any CREATE; never auto-DROP on failure.
  await control!.query(`CREATE SCHEMA "${name}" AUTHORIZATION mi_bs_test`);
  const owner = (await control!.query('SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname=$1', [name])).rows[0];
  if (owner?.owner !== target.role) throw new AcceptanceGateError('schema_owner_rejected');
  schemas.find(s => s.name === name)!.state = 'created-retained';
  await saveReport();
}

try {
  if (process.argv.length !== 2 || path.resolve(process.cwd()) !== root || process.env.NODE_ENV !== 'test' ||
      process.env.BODY_STUDIO_ACCEPTANCE_APPROVED !== target.marker ||
      (process.env.DESIGN_STUDIO_ACCEPTANCE_APPROVED !== undefined && !designMode) || process.env.DATABASE_URL !== undefined || process.env.DATABASE_SCHEMA !== undefined ||
      (resumeRunId !== undefined && (!designMode || !/^[a-f0-9]{32}$/.test(resumeRunId))) ||
      ['OPENAI_API_KEY','PGHOST','PGPORT','PGUSER','PGPASSWORD','PGDATABASE','PGSERVICE','PGOPTIONS','PGSSLROOTCERT','DATABASE_SSL_CA_FILE'].some(k => process.env[k] !== undefined)) {
    throw new AcceptanceGateError('isolated_environment_rejected');
  }
  const url = validateAcceptanceTarget(process.env.TEST_DATABASE_URL);
  const evidenceRoot = path.join(target.run, 'evidence');
  const bootstrap = await boundedReceipt(path.join(evidenceRoot, 'operator-bootstrap-receipt.json'));
  const repair = await boundedReceipt(path.join(evidenceRoot, 'operator-network-repair-receipt.json'));
  const receipts = validateAcceptanceReceipts(bootstrap, repair);
  phase = 'readonly_identity';
  control = newConnection(url);
  await control.connect();
  const identity = await verifyAcceptanceIdentity(control, receipts.postgresIP);
  // No application fixture/module capable of mutation has been imported before this gate.
  phase = 'evidence_preparation';
  await ordinaryPath(evidenceRoot);
  evidenceDirectory = path.join(evidenceRoot, `postgres-acceptance-${runId}`);
  await mkdir(evidenceDirectory, { mode: 0o700 });
  report.identity = { ...identity, restrictedRoleVerified: true, independentSqlCheck: true, dockerState: 'operator-attested-receipts-only' };
  report.operatorReceiptHashes = { bootstrap: hash(JSON.stringify(bootstrap)), repair: hash(JSON.stringify(repair)) };
  report.resources = receipts;
  await saveReport();

  phase = 'migration_plan';
  const { applyMigrations, getPostgresMigrations, seedDatabase, verifyDatabaseSchema, closeDatabase, createDatabase } = await import('../../src/lib/db');
  closeApp = closeDatabase;
  const baseline = await getPostgresMigrations();
  if (baseline.length !== 3 || baseline.some((m, i) => m.version !== i + 1)) throw new AcceptanceGateError('baseline_plan_rejected');
  const stagedFilename = path.join(root, 'docs/body-studio/migrations/004_body_studio.sql');
  const stagedSql = await readFile(stagedFilename, 'utf8');
  if ((stagedSql.match(/^BEGIN;\s*$/gm) ?? []).length !== 1 || (stagedSql.match(/^COMMIT;\s*$/gm) ?? []).length !== 1) throw new AcceptanceGateError('staged_transaction_rejected');
  report.migrations = [...baseline.map(m => ({ filename: m.filename, sha256: m.checksum, registration: 'existing-ledger' })),
    { filename: 'docs/body-studio/migrations/004_body_studio.sql', sha256: hash(stagedSql), registration: 'standalone-test-only' }];
  await saveReport();

  let designSql: string | undefined;
  if (!resumeRunId) {
  await createOwnedSchema(schema, false, receipts.postgresIP);
  process.env.DATABASE_URL = url; // Test URL only, in this isolated process after independent identity gate.
  process.env.DATABASE_SCHEMA = schema;
  process.env.PG_POOL_MAX = '5';
  const db = createDatabase(url, { schema });
  installation = newConnection(url, schema);
  await installation.connect();
  await check('baseline_migrations_and_deterministic_seed', async () => {
    await applyMigrations(db);
    await verifyDatabaseSchema(db);
    await seedDatabase(db);
    const first = (await db.query('SELECT COUNT(*)::integer AS n FROM "Lesson"')).rows[0].n;
    await seedDatabase(db);
    if (first < 24 || (await db.query('SELECT COUNT(*)::integer AS n FROM "Lesson"')).rows[0].n !== first) throw new Error();
  });
  await check('standalone_body_studio_installation', async () => {
    const current = (await installation!.query('SELECT current_schema() AS schema,current_user AS owner')).rows[0];
    if (current.schema !== schema || current.owner !== target.role) throw new Error();
    // Complete SQL is sent on one dedicated connection OUTSIDE db.transaction.
    await installation!.query(stagedSql);
    const names = (await db.query("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND tablename LIKE 'BodyStudio%' ORDER BY tablename")).rows.map(r => r.tablename);
    if (names.join(',') !== 'BodyStudioAsset,BodyStudioProject,BodyStudioPrompt,BodyStudioRevision') throw new Error();
    for (const table of names) if (Number((await db.query(`SELECT COUNT(*) AS n FROM "${table}"`)).rows[0].n) !== 0) throw new Error();
  });
  await check('repeat_installation_fails_without_data_changes', async () => {
    let duplicate = false;
    try { await installation!.query(stagedSql); } catch (error) { duplicate = (error as {code?: string}).code === '42P07'; }
    await installation!.query('ROLLBACK');
    if (!duplicate) throw new Error();
    if (Number((await db.query('SELECT COUNT(*) AS n FROM "BodyStudioProject"')).rows[0].n) !== 0) throw new Error();
  });
  await check('schema_catalog_evidence', async () => {
    const columns = (await db.query(`SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns
      WHERE table_schema=current_schema() AND table_name LIKE 'BodyStudio%' ORDER BY table_name,ordinal_position`)).rows;
    const constraints = (await db.query(`SELECT c.relname AS table_name,t.contype AS type,pg_get_constraintdef(t.oid) AS definition,
      ARRAY(SELECT a.attname::text FROM unnest(t.conkey) WITH ORDINALITY k(attnum,position)
        JOIN pg_attribute a ON a.attrelid=t.conrelid AND a.attnum=k.attnum ORDER BY k.position) AS columns,
      rn.nspname AS referenced_schema,rc.relname AS referenced_table,t.confdeltype AS delete_action,
      ARRAY(SELECT a.attname::text FROM unnest(t.confkey) WITH ORDINALITY k(attnum,position)
        JOIN pg_attribute a ON a.attrelid=t.confrelid AND a.attnum=k.attnum ORDER BY k.position) AS referenced_columns
      FROM pg_constraint t JOIN pg_class c ON c.oid=t.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_class rc ON rc.oid=t.confrelid LEFT JOIN pg_namespace rn ON rn.oid=rc.relnamespace
      WHERE n.nspname=current_schema() AND c.relname LIKE 'BodyStudio%' ORDER BY c.relname,t.conname`)).rows;
    const indexes = (await db.query("SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname=current_schema() AND tablename LIKE 'BodyStudio%' ORDER BY indexname")).rows;
    const expected: Record<string, string[]> = {
      BodyStudioProject: ['id:text','profileId:text','title:text','version:integer','document:jsonb','createdAt:timestamp with time zone','updatedAt:timestamp with time zone'],
      BodyStudioAsset: ['id:text','projectId:text','profileId:text','kind:text','mimeType:text','width:integer','height:integer','size:integer','bytes:bytea','createdAt:timestamp with time zone'],
      BodyStudioRevision: ['id:text','projectId:text','profileId:text','version:integer','title:text','document:jsonb','createdAt:timestamp with time zone'],
      BodyStudioPrompt: ['id:text','projectId:text','profileId:text','original:text','optimized:text','spec:jsonb','approved:boolean','optimizationEnabled:boolean','createdAt:timestamp with time zone'],
    };
    for (const [table, expectedColumns] of Object.entries(expected)) {
      const actual = columns.filter(c => c.table_name === table);
      if (actual.map(c => `${c.column_name}:${c.data_type}`).join('|') !== expectedColumns.join('|') || actual.some(c => c.is_nullable !== 'NO')) throw new Error();
      if (!constraints.some(c => c.table_name === table && c.type === 'p') || !constraints.some(c => c.table_name === table && c.type === 'f' && String(c.definition).includes('ON DELETE CASCADE'))) throw new Error();
      const primary = constraints.filter(c => c.table_name === table && c.type === 'p');
      const foreign = constraints.filter(c => c.table_name === table && c.type === 'f');
      if (primary.length !== 1 || JSON.stringify(primary[0].columns) !== '["id"]' || foreign.length !== 1) throw new Error();
      const expectedFk = table === 'BodyStudioProject'
        ? { columns: ['profileId'], table: 'Profile', referenced: ['id'] }
        : { columns: ['projectId','profileId'], table: 'BodyStudioProject', referenced: ['id','profileId'] };
      if (JSON.stringify(foreign[0].columns) !== JSON.stringify(expectedFk.columns) || foreign[0].referenced_schema !== schema ||
          foreign[0].referenced_table !== expectedFk.table || JSON.stringify(foreign[0].referenced_columns) !== JSON.stringify(expectedFk.referenced) ||
          foreign[0].delete_action !== 'c') throw new Error();
    }
    for (const [table, expectedUnique] of Object.entries({ BodyStudioProject: ['id','profileId'], BodyStudioRevision: ['projectId','version'] })) {
      const unique = constraints.filter(c => c.table_name === table && c.type === 'u');
      if (unique.length !== 1 || JSON.stringify(unique[0].columns) !== JSON.stringify(expectedUnique)) throw new Error();
    }
    for (const [table, expectedChecks] of Object.entries({ BodyStudioProject: 3, BodyStudioAsset: 6, BodyStudioRevision: 2, BodyStudioPrompt: 4 })) {
      if (constraints.filter(c => c.table_name === table && c.type === 'c').length !== expectedChecks) throw new Error();
    }
    if (indexes.length !== 11) throw new Error();
    await writeFile(path.join(evidenceDirectory!, 'schema-catalog.json'), JSON.stringify({ columns, constraints, indexes }, null, 2), { mode: 0o600 });
  });

  const { runPostgresAcceptanceCases } = await import('./postgres-acceptance-cases');
  phase = 'real_store_cases';
  await runPostgresAcceptanceCases({ db, schema, check });

  if (designMode) {
    const { prepareDesignAcceptanceSql, runDesignPostgresAcceptanceCases } = await import('./design-postgres-acceptance');
    const original = await readFile(path.join(root, 'docs/design-studio/migrations/006_design_studio.sql'), 'utf8');
    designSql = prepareDesignAcceptanceSql(original);
    (report.migrations as unknown[]).push({ filename: 'docs/design-studio/migrations/006_design_studio.sql', sha256: hash(original),
      derivedSha256: hash(designSql), derivation: 'only final GRANT recipient midnight_ink_app replaced by existing mi_bs_test', registration: 'standalone-test-only' });
    await saveReport();
    await check('standalone_design_studio_006_installation', async () => { await installation!.query(designSql!); });
    await runDesignPostgresAcceptanceCases({ db, schema, check, evidenceDirectory: evidenceDirectory! });
  }
  } else {
    phase = 'resume_prior_evidence';
    const { prepareDesignAcceptanceSql, validateDesignResumeReport } = await import('./design-postgres-acceptance');
    const original = await readFile(path.join(root, 'docs/design-studio/migrations/006_design_studio.sql'), 'utf8');
    designSql = prepareDesignAcceptanceSql(original);
    (report.migrations as unknown[]).push({ filename: 'docs/design-studio/migrations/006_design_studio.sql',sha256:hash(original),derivedSha256:hash(designSql),derivation:'only final GRANT recipient midnight_ink_app replaced by existing mi_bs_test',registration:'standalone-test-only' });
    const priorFile=path.join(evidenceRoot,`postgres-acceptance-${resumeRunId}`,'results.json');
    const priorInput=await boundedReceipt(priorFile);
    const prior=validateDesignResumeReport(priorInput,resumeRunId,report.migrations as {filename:string;sha256:string}[],receipts);
    assertAcceptanceSchema(prior.schemas[0].name,resumeRunId,false);
    assertAcceptanceSchema(prior.schemas[1].name,resumeRunId,true);
    for(const retained of prior.schemas){const r=(await control.query('SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname=$1',[retained.name])).rows[0];if(r?.owner!==target.role)throw new AcceptanceGateError('schema_owner_rejected');}
    report.resume={priorRunId:resumeRunId,priorResultsSha256:hash(JSON.stringify(priorInput)),reusedPassedChecks:33,retainedPriorScratch:prior.schemas[1].name};
    (report.schemas as {name:string;state:string}[])[0]={name:prior.schemas[0].name,state:'created-retained'};
    report.checks=prior.checks.slice(0,33).map(c=>({...c,reusedFromRun:resumeRunId}));
    await saveReport();
  }

  // Primary store cases are finished. Release their pools before allocating
  // scratch connections under the existing restricted role connection limit.
  await closeApp();
  await createOwnedSchema(scratch, true, receipts.postgresIP);
  await check('standalone_migration_failure_rolls_back_ddl', async () => {
    const scratchDb = createDatabase(url, { schema: scratch });
    const scratchClient = newConnection(url, scratch);
    let step='baseline';
    try {
      await applyMigrations(scratchDb);
      step='scratch_connection';
      await scratchClient.connect();
      step='body_injected_failure';
      let failed = false;
      try { await scratchClient.query(stagedSql.replace(/^COMMIT;\s*$/m, 'SELECT 1/0;\nCOMMIT;')); }
      catch (error) { const code=(error as {code?:string}).code;failed=code==='22012';report.rollbackProbe={step,sqlstate:/^[A-Z0-9]{5}$/.test(code??'')?code:'unclassified'}; }
      await scratchClient.query('ROLLBACK');
      step='body_absence';
      const found = (await scratchClient.query("SELECT COUNT(*)::integer AS n FROM pg_tables WHERE schemaname=current_schema() AND tablename LIKE 'BodyStudio%'")).rows[0].n;
      if (!failed || found !== 0) throw new Error();
      if (designSql) {
        step='body_prerequisite_install';
        await scratchClient.query(stagedSql);
        step='design_injected_failure';
        let designFailed = false;
        try { await scratchClient.query(designSql.replace(/^COMMIT;\s*$/m, 'SELECT 1/0;\nCOMMIT;')); }
        catch (error) { const code=(error as {code?:string}).code;designFailed=code==='22012';report.rollbackProbe={step,sqlstate:/^[A-Z0-9]{5}$/.test(code??'')?code:'unclassified'}; }
        await scratchClient.query('ROLLBACK');
        step='design_absence';
        const { designRollbackCatalogTables,assertDesignRollbackCatalog }=await import('./design-postgres-acceptance');
        const remaining=(await scratchClient.query('SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND tablename=ANY($1::text[]) ORDER BY tablename',[designRollbackCatalogTables])).rows.map(row=>String(row.tablename));
        report.rollbackCatalog={checkedTables:designRollbackCatalogTables,remainingTables:remaining};
        if (!designFailed) throw new Error();
        assertDesignRollbackCatalog(remaining);
      }
      report.rollbackProbe={step:'complete',bodyRollbackVerified:true,designRollbackVerified:Boolean(designSql)};
    } catch(error) {
      const code=(error as {code?:string}).code;
      report.rollbackFailure={step,sqlstate:/^[A-Z0-9]{5}$/.test(code??'')?code:'unclassified'};
      throw error;
    } finally { await scratchClient.end().catch(() => {}); await scratchDb.end(); }
  });
  await verifyAcceptanceIdentity(control, receipts.postgresIP);
  report.status = 'PASS';
  await saveReport();
  console.log(JSON.stringify({ status: 'POSTGRES_ACCEPTANCE_PASSED', runId, checks: (report.checks as unknown[]).length,
    schemasRetained: true, browserTestsRun: false, cleanupRun: false }));
} catch (error) {
  report.status = 'FAIL_OR_BLOCKED'; report.phase = phase;
  const safeCodes: Record<string, string> = { ECONNREFUSED: 'connection_refused', ETIMEDOUT: 'connection_timeout',
    EACCES: 'local_access_denied', EPERM: 'local_access_denied', '28P01': 'test_authentication_failed',
    '42501': 'test_authorization_denied', '3D000': 'test_database_missing' };
  report.category = error instanceof AcceptanceGateError ? error.category : safeCodes[(error as {code?: string})?.code ?? ''] ?? 'operation_failed';
  await saveReport().catch(() => {});
  console.log(JSON.stringify({ status: 'POSTGRES_ACCEPTANCE_STOPPED', phase, category: report.category, runId,
    schemasRetained: true, browserTestsRun: false, cleanupRun: false }));
  process.exitCode = 1;
} finally {
  await installation?.query('ROLLBACK').catch(() => {});
  await installation?.end().catch(() => {});
  await control?.end().catch(() => {});
  await closeApp?.().catch(() => {});
}
