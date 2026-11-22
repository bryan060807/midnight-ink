/** Real-PostgreSQL cases. Imported only AFTER the outer runner's receipt/identity/mutation gate. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Database } from '../../src/lib/database';
import { createDatabase } from '../../src/lib/database';
import { deleteUserData, getWorkspace } from '../../src/lib/db';
import { emptyBodyDocument, type BodyAsset, type BodyDocument, type BodyProject } from '../../src/lib/body-studio';
import { normalizeBodyStudioImage } from '../../src/lib/body-studio-images';
import { approveOptimization, optimizePrompt } from '../../src/lib/body-studio-optimizer';
import {
  createBodyProject, deleteBodyAsset, deleteBodyProject, exportBodyStudio, getBodyProject,
  listBodyProjects, listBodyPrompts, listBodyRevisions, readBodyAsset, restoreBodyRevision,
  saveBodyProject, saveBodyPrompt, uploadBodyAsset,
} from '../../src/lib/body-studio-store';

export type PostgresAcceptanceContext = {
  db: Database;
  schema: string;
  check: (name: string, operation: () => Promise<void>) => Promise<void>;
};

async function expectStatus(operation: () => Promise<unknown>, status: number) {
  let failure: unknown;
  try { await operation(); } catch (error) { failure = error; }
  assert.equal((failure as { status?: number } | undefined)?.status, status, 'Expected bounded application rejection.');
}
async function expectSqlState(operation: () => Promise<unknown>, code: string) {
  let failure: unknown;
  try { await operation(); } catch (error) { failure = error; }
  assert.equal((failure as { code?: string } | undefined)?.code, code, 'Expected PostgreSQL constraint rejection.');
}
function assertOneSuccess(results: PromiseSettledResult<unknown>[], failureStatus: number) {
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1, 'Exactly one concurrent operation must succeed.');
  const failed = results.filter(result => result.status === 'rejected');
  assert.equal(failed.length, 1);
  assert.equal((failed[0] as PromiseRejectedResult).reason?.status, failureStatus);
}

export async function runPostgresAcceptanceCases({ db, schema, check }: PostgresAcceptanceContext): Promise<void> {
  assert.match(schema, /^[a-z][a-z0-9_]{0,62}$/);
  assert.equal(db.schema, schema);
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url.protocol === 'postgresql:' && url.hostname === '127.0.0.1' && url.port === '55439' &&
    url.pathname === '/midnight_ink_body_studio_test' && url.username === 'mi_bs_test' &&
    url.search === '?sslmode=disable' && !url.hash && /^[a-f0-9]{64}$/.test(url.password), 'Acceptance endpoint rejected.');
  assert.ok(process.env.DATABASE_URL === process.env.TEST_DATABASE_URL && process.env.DATABASE_SCHEMA === schema, 'Acceptance process environment rejected.');
  const target = (await db.query('SELECT current_database() AS database,current_schema() AS schema,current_user AS role')).rows[0];
  assert.equal(target.database, 'midnight_ink_body_studio_test');
  assert.equal(target.schema, schema);
  assert.equal(target.role, 'mi_bs_test');

  const ownerA = 'body-acceptance-owner-a', ownerB = 'body-acceptance-owner-b';
  const profile = async (owner: string) => {
    await db.transaction(async tx => {
      await tx.query('INSERT INTO "Profile"(id,name,level,path,"createdAt","updatedAt") VALUES($1,$2,$3,$4,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)', [owner, 'Synthetic acceptance artist', 'beginner', 'foundations']);
      await tx.query('INSERT INTO "UserSettings"("profileId","coachName","goalMinutes","updatedAt") VALUES($1,$2,20,CURRENT_TIMESTAMP)', [owner, 'Rook']);
    });
  };
  const count = async (table: 'BodyStudioProject' | 'BodyStudioAsset' | 'BodyStudioRevision' | 'BodyStudioPrompt', owner: string) =>
    Number((await db.query(`SELECT COUNT(*) AS n FROM "${table}" WHERE "profileId"=$1`, [owner])).rows[0].n);
  const approval = approveOptimization(optimizePrompt({ original: 'Synthetic black botanical acceptance fixture.' }));
  const png = await sharp({ create: { width: 12, height: 8, channels: 4, background: { r: 180, g: 20, b: 80, alpha: .5 } } }).png().toBuffer();
  const file = () => new File([new Uint8Array(png)], 'synthetic-acceptance.png', { type: 'image/png' });
  const normalized = await normalizeBodyStudioImage(new Uint8Array(png), 'image/png');

  await check('deterministic_synthetic_owners', async () => { await profile(ownerA); await profile(ownerB); });
  let projectA!: BodyProject, projectB!: BodyProject, otherA!: BodyProject, saved!: BodyProject;
  let body!: BodyAsset, artwork!: BodyAsset, reference!: BodyAsset, foreignBody!: BodyAsset, otherBody!: BodyAsset;
  let document!: BodyDocument;
  await check('owned_project_and_asset_setup', async () => {
    projectA = await createBodyProject(ownerA, { title: 'Synthetic owner A' });
    projectB = await createBodyProject(ownerB, { title: 'Synthetic owner B' });
    otherA = await createBodyProject(ownerA, { title: 'Synthetic independent project' });
    body = await uploadBodyAsset(ownerA, projectA.id, file(), 'body');
    artwork = await uploadBodyAsset(ownerA, projectA.id, file(), 'artwork');
    reference = await uploadBodyAsset(ownerA, projectA.id, file(), 'reference');
    foreignBody = await uploadBodyAsset(ownerB, projectB.id, file(), 'body');
    otherBody = await uploadBodyAsset(ownerA, otherA.id, file(), 'body');
    document = { ...emptyBodyDocument(), photoAssetId: body.id,
      region: { x: .1, y: .1, width: .6, height: .7 },
      layers: [{ id: randomUUID(), assetId: artwork.id, name: 'Synthetic independent artwork', x: .4, y: .6,
        width: .3, height: .2, rotation: 15, opacity: .7, visible: true, skewX: 5, skewY: -3,
        mask: { x: .1, y: .1, width: .8, height: .8 } }] };
    saved = await saveBodyProject(ownerA, projectA.id, { title: projectA.title, document, expectedVersion: 1 });
  });

  await check('project_persistence_reopen_new_connection', async () => {
    assert.equal(saved.version, 2);
    assert.deepEqual((await getBodyProject(ownerA, projectA.id)).document, document);
    const fresh = createDatabase(process.env.TEST_DATABASE_URL!, { schema });
    try {
      const row = (await fresh.query('SELECT document,version FROM "BodyStudioProject" WHERE id=$1 AND "profileId"=$2', [projectA.id, ownerA])).rows[0];
      assert.deepEqual(row.document, document); assert.equal(Number(row.version), 2);
    } finally { await fresh.end(); }
    assert.equal((await listBodyProjects(ownerA)).length, 2);
  });
  await check('immutable_normalized_image_bytes_and_alpha', async () => {
    const image = await readBodyAsset(ownerA, projectA.id, body.id);
    assert.equal(createHash('sha256').update(image.bytes).digest('hex'), createHash('sha256').update(normalized.bytes).digest('hex'));
    const metadata = await sharp(image.bytes).metadata();
    assert.equal(metadata.width, 12); assert.equal(metadata.height, 8); assert.equal(metadata.hasAlpha, true); assert.equal(metadata.exif, undefined);
    const moved = { ...document, layers: document.layers.map(layer => ({ ...layer, x: .6, width: .2 })) };
    saved = await saveBodyProject(ownerA, projectA.id, { title: saved.title, document: moved, expectedVersion: saved.version });
    assert.deepEqual((await readBodyAsset(ownerA, projectA.id, artwork.id)).bytes, normalized.bytes);
    assert.deepEqual((await readBodyAsset(ownerA, projectA.id, body.id)).bytes, image.bytes);
  });
  await check('oriented_source_metadata_removed_in_database_asset', async () => {
    const source = await sharp(png).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const sourceMetadata = await sharp(source).metadata();
    assert.equal(sourceMetadata.orientation, 6); assert.ok(sourceMetadata.exif);
    const oriented = await uploadBodyAsset(ownerA, projectA.id,
      new File([new Uint8Array(source)], 'synthetic-oriented.jpg', { type: 'image/jpeg' }), 'reference');
    const stored = await readBodyAsset(ownerA, projectA.id, oriented.id);
    const metadata = await sharp(stored.bytes).metadata();
    assert.equal(metadata.width, 8); assert.equal(metadata.height, 12);
    assert.equal(metadata.orientation, undefined); assert.equal(metadata.exif, undefined);
  });
  await check('two_owner_store_access_denial', async () => {
    await expectStatus(() => getBodyProject(ownerB, projectA.id), 404);
    await expectStatus(() => saveBodyProject(ownerB, projectA.id, { title: 'Denied', document, expectedVersion: saved.version }), 404);
    await expectStatus(() => deleteBodyProject(ownerB, projectA.id), 404);
    await expectStatus(() => readBodyAsset(ownerB, projectA.id, body.id), 404);
    await expectStatus(() => deleteBodyAsset(ownerB, projectA.id, body.id), 404);
    await expectStatus(() => uploadBodyAsset(ownerB, projectA.id, file(), 'reference'), 404);
    await expectStatus(() => listBodyRevisions(ownerB, projectA.id), 404);
    await expectStatus(() => listBodyPrompts(ownerB, projectA.id), 404);
    await expectStatus(() => saveBodyPrompt(ownerB, projectA.id, approval), 404);
    assert.equal((await listBodyProjects(ownerB)).length, 1);
  });
  await check('same_project_asset_reference_enforcement', async () => {
    for (const photoAssetId of [foreignBody.id, otherBody.id, artwork.id])
      await expectStatus(() => saveBodyProject(ownerA, projectA.id, { title: saved.title, document: { ...document, photoAssetId }, expectedVersion: saved.version }), 400);
    const invalidReference = approveOptimization(optimizePrompt({ original: 'Synthetic reference', referenceIds: [foreignBody.id] }));
    await expectStatus(() => saveBodyPrompt(ownerA, projectA.id, invalidReference), 400);
    assert.equal((await getBodyProject(ownerA, projectA.id)).version, saved.version);
  });
  await check('revision_conflict_and_recoverable_restore', async () => {
    await expectStatus(() => saveBodyProject(ownerA, projectA.id, { title: saved.title, document, expectedVersion: 1 }), 409);
    const revisions = await listBodyRevisions(ownerA, projectA.id);
    const revision = revisions.find(row => Number(row.version) === 2)!;
    assert.ok(revision);
    await expectStatus(() => restoreBodyRevision(ownerB, projectA.id, String(revision.id), saved.version), 404);
    const unrelatedRevision = (await listBodyRevisions(ownerA, otherA.id))[0];
    await expectStatus(() => restoreBodyRevision(ownerA, projectA.id, String(unrelatedRevision.id), saved.version), 404);
    saved = await restoreBodyRevision(ownerA, projectA.id, String(revision.id), saved.version);
    assert.deepEqual(saved.document, document);
    assert.equal((await listBodyRevisions(ownerA, projectA.id)).length, 4);
  });
  await check('concurrent_same_version_save_conflict', async () => {
    const results = await Promise.allSettled(['First', 'Second'].map(title => saveBodyProject(ownerA, projectA.id, { title, document, expectedVersion: saved.version })));
    assertOneSuccess(results, 409);
    saved = await getBodyProject(ownerA, projectA.id);
  });
  await check('asset_retention_and_unreferenced_delete', async () => {
    await saveBodyPrompt(ownerA, projectA.id, approveOptimization(optimizePrompt({ original: 'Keep supplied synthetic reference.', referenceIds: [reference.id] })));
    await expectStatus(() => deleteBodyAsset(ownerA, projectA.id, body.id), 409);
    await expectStatus(() => deleteBodyAsset(ownerA, projectA.id, reference.id), 409);
    const unused = await uploadBodyAsset(ownerA, projectA.id, file(), 'reference');
    await deleteBodyAsset(ownerA, projectA.id, unused.id);
    await expectStatus(() => readBodyAsset(ownerA, projectA.id, unused.id), 404);
  });

  await check('actual_foreign_keys_unique_and_asset_checks', async () => {
    const insertAsset = (owner: string, bytes: Buffer, size: number, mime = 'image/png', width = 1, height = 1, kind = 'reference') =>
      db.query('INSERT INTO "BodyStudioAsset"(id,"projectId","profileId",kind,"mimeType",width,height,size,bytes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [randomUUID(), projectA.id, owner, kind, mime, width, height, size, bytes]);
    const insertProject = (title: string, version: number, content: unknown) => db.query(
      'INSERT INTO "BodyStudioProject"(id,"profileId",title,version,document) VALUES($1,$2,$3,$4,$5)',
      [randomUUID(), ownerA, title, version, JSON.stringify(content)]);
    await expectSqlState(() => insertProject('', 1, emptyBodyDocument()), '23514');
    await expectSqlState(() => insertProject('x'.repeat(121), 1, emptyBodyDocument()), '23514');
    await expectSqlState(() => insertProject('Bad version', 0, emptyBodyDocument()), '23514');
    await expectSqlState(() => insertProject('Bad document', 1, []), '23514');
    await expectSqlState(() => insertAsset(ownerB, Buffer.from([0]), 1), '23503');
    await expectSqlState(() => insertAsset(ownerA, Buffer.from([0]), 2), '23514');
    await expectSqlState(() => insertAsset(ownerA, Buffer.from([0]), 1, 'image/jpeg'), '23514');
    await expectSqlState(() => insertAsset(ownerA, Buffer.from([0]), 1, 'image/png', 20001, 1000), '23514');
    await expectSqlState(() => insertAsset(ownerA, Buffer.from([0]), 1, 'image/png', 0, 1), '23514');
    await expectSqlState(() => insertAsset(ownerA, Buffer.from([0]), 1, 'image/png', 1, 0), '23514');
    await expectSqlState(() => insertAsset(ownerA, Buffer.from([0]), 1, 'image/png', 1, 1, 'unknown'), '23514');
    await expectSqlState(() => insertAsset(ownerA, Buffer.alloc(0), 0), '23514');
    // Match byte length so this isolates the asset-size cap, not byte/size mismatch.
    await expectSqlState(() => insertAsset(ownerA, Buffer.alloc(24 * 1024 * 1024 + 1), 24 * 1024 * 1024 + 1), '23514');
    const insertPrompt = (original: string, optimized: string, spec: unknown, approved: boolean) => db.query(
      'INSERT INTO "BodyStudioPrompt"(id,"projectId","profileId",original,optimized,spec,approved,"optimizationEnabled") VALUES($1,$2,$3,$4,$5,$6,$7,true)',
      [randomUUID(), projectA.id, ownerA, original, optimized, JSON.stringify(spec), approved]);
    await expectSqlState(() => insertPrompt(approval.original, approval.optimized, approval.spec, false), '23514');
    await expectSqlState(() => insertPrompt(approval.original, approval.optimized, [], true), '23514');
    await expectSqlState(() => insertPrompt('', approval.optimized, approval.spec, true), '23514');
    await expectSqlState(() => insertPrompt(approval.original, '', approval.spec, true), '23514');
    await expectSqlState(() => db.query('INSERT INTO "BodyStudioRevision"(id,"projectId","profileId",version,title,document) VALUES($1,$2,$3,0,$4,$5)',
      [randomUUID(), projectA.id, ownerA, 'Bad revision', JSON.stringify(document)]), '23514');
    await expectSqlState(() => db.query('INSERT INTO "BodyStudioRevision"(id,"projectId","profileId",version,title,document) VALUES($1,$2,$3,100,$4,$5)',
      [randomUUID(), projectA.id, ownerA, 'Bad revision document', JSON.stringify([])]), '23514');
    await expectSqlState(() => db.query('INSERT INTO "BodyStudioRevision"(id,"projectId","profileId",version,title,document) VALUES($1,$2,$3,1,$4,$5)',
      [randomUUID(), projectA.id, ownerA, 'Duplicate', JSON.stringify(document)]), '23505');
    await expectSqlState(() => db.query('INSERT INTO "BodyStudioProject"(id,"profileId",title,document) VALUES($1,$2,$3,$4)',
      [randomUUID(), 'missing-fixture-owner', 'Missing parent', JSON.stringify(emptyBodyDocument())]), '23503');
  });
  await check('revision_insert_failure_rolls_back_project_update', async () => {
    const rollback = await createBodyProject(ownerA, { title: 'Rollback sentinel' });
    // Only this newly created schema/project is targeted; the trigger remains as evidence.
    await db.query(`CREATE FUNCTION "${schema}".acceptance_revision_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW."projectId" = '${rollback.id}' AND NEW.version > 1 THEN RAISE EXCEPTION 'acceptance_injected_failure' USING ERRCODE='45000'; END IF; RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER acceptance_revision_failure BEFORE INSERT ON "${schema}"."BodyStudioRevision" FOR EACH ROW EXECUTE FUNCTION "${schema}".acceptance_revision_failure()`);
    await expectSqlState(() => saveBodyProject(ownerA, rollback.id, { title: 'Must roll back', document: emptyBodyDocument(), expectedVersion: 1 }), '45000');
    const after = await getBodyProject(ownerA, rollback.id);
    assert.equal(after.version, 1); assert.equal(after.title, 'Rollback sentinel');
    assert.equal((await listBodyRevisions(ownerA, rollback.id)).length, 1);
  });

  // Boundary preparation below deliberately inserts synthetic rows directly. The
  // limit decision and final-slot races are exercised through the actual store.
  const seedProjects = async (owner: string, amount: number) => {
    await db.query('INSERT INTO "BodyStudioProject"(id,"profileId",title,document) SELECT $1||g::text,$2,$3,$4::jsonb FROM generate_series(1,$5::integer) g',
      [owner + '-project-', owner, 'Direct synthetic quota fixture', JSON.stringify(emptyBodyDocument()), amount]);
  };
  const seedAssets = async (owner: string, projectId: string, amount: number) => {
    await db.query('INSERT INTO "BodyStudioAsset"(id,"projectId","profileId",kind,"mimeType",width,height,size,bytes) SELECT $1||g::text,$2,$3,$4,$5,12,8,$6,$7 FROM generate_series(1,$8::integer) g',
      [owner + '-asset-', projectId, owner, 'reference', 'image/png', normalized.size, normalized.bytes, amount]);
  };
  await check('project_quota_final_slot_concurrency', async () => {
    const owner = 'body-acceptance-project-quota'; await profile(owner); await seedProjects(owner, 99);
    assertOneSuccess(await Promise.allSettled([createBodyProject(owner, { title: 'Last slot one' }), createBodyProject(owner, { title: 'Last slot two' })]), 413);
    assert.equal(await count('BodyStudioProject', owner), 100);
    await expectStatus(() => createBodyProject(owner, { title: 'Over limit' }), 413);
  });
  await check('asset_count_quota_final_slot_concurrency', async () => {
    const owner = 'body-acceptance-asset-quota'; await profile(owner);
    const project = await createBodyProject(owner, { title: 'Asset count quota' }); await seedAssets(owner, project.id, 299);
    assertOneSuccess(await Promise.allSettled([uploadBodyAsset(owner, project.id, file(), 'reference'), uploadBodyAsset(owner, project.id, file(), 'reference')]), 413);
    assert.equal(await count('BodyStudioAsset', owner), 300);
    await expectStatus(() => uploadBodyAsset(owner, project.id, file(), 'reference'), 413);
  });
  await check('asset_payload_quota_exact_boundary', async () => {
    const owner = 'body-acceptance-byte-quota'; await profile(owner);
    const project = await createBodyProject(owner, { title: 'Byte quota boundary' });
    // Eight 24 MiB values + one remainder total exactly quota minus one normalized
    // fixture. These direct bytea boundary rows satisfy DB size checks but are NOT
    // presented as decodable images or as successful upload evidence.
    const quota = 200 * 1024 * 1024, chunk = 24 * 1024 * 1024;
    await db.query(`INSERT INTO "BodyStudioAsset"(id,"projectId","profileId",kind,"mimeType",width,height,size,bytes)
      SELECT $1||g::text,$2,$3,'reference','image/png',1,1,$4,decode(repeat('00',$4),'hex') FROM generate_series(1,8) g`,
      [owner + '-bulk-', project.id, owner, chunk]);
    const remainder = quota - normalized.size - 8 * chunk;
    await db.query(`INSERT INTO "BodyStudioAsset"(id,"projectId","profileId",kind,"mimeType",width,height,size,bytes)
      VALUES($1,$2,$3,'reference','image/png',1,1,$4,decode(repeat('00',$4),'hex'))`, [owner + '-remainder', project.id, owner, remainder]);
    assertOneSuccess(await Promise.allSettled([uploadBodyAsset(owner, project.id, file(), 'reference'), uploadBodyAsset(owner, project.id, file(), 'reference')]), 413);
    assert.equal(Number((await db.query('SELECT SUM(size) AS size FROM "BodyStudioAsset" WHERE "profileId"=$1', [owner])).rows[0].size), quota);
    await expectStatus(() => uploadBodyAsset(owner, project.id, file(), 'reference'), 413);
  });
  await check('revision_quota_final_slot_concurrency', async () => {
    const owner = 'body-acceptance-revision-quota'; await profile(owner);
    const project = await createBodyProject(owner, { title: 'Revision quota' });
    await db.query('INSERT INTO "BodyStudioRevision"(id,"projectId","profileId",version,title,document) SELECT $1||g::text,$2,$3,g,$4,$5::jsonb FROM generate_series(2,499) g',
      [owner + '-revision-', project.id, owner, project.title, JSON.stringify(emptyBodyDocument())]);
    await db.query('UPDATE "BodyStudioProject" SET version=499 WHERE id=$1 AND "profileId"=$2', [project.id, owner]);
    const input = { title: project.title, document: emptyBodyDocument(), expectedVersion: 499 };
    // Same-version concurrency is a version conflict; the next fresh-version call
    // then proves the independent 500-revision cap.
    assertOneSuccess(await Promise.allSettled([saveBodyProject(owner, project.id, input), saveBodyProject(owner, project.id, input)]), 409);
    assert.equal(await count('BodyStudioRevision', owner), 500);
    await expectStatus(() => saveBodyProject(owner, project.id, { ...input, expectedVersion: 500 }), 413);
  });
  await check('prompt_quota_final_slot_concurrency', async () => {
    const owner = 'body-acceptance-prompt-quota'; await profile(owner);
    const project = await createBodyProject(owner, { title: 'Prompt quota' });
    await db.query(`INSERT INTO "BodyStudioPrompt"(id,"projectId","profileId",original,optimized,spec,approved,"optimizationEnabled")
      SELECT $1||g::text,$2,$3,$4,$5,$6::jsonb,true,true FROM generate_series(1,499) g`,
      [owner + '-prompt-', project.id, owner, approval.original, approval.optimized, JSON.stringify(approval.spec)]);
    assertOneSuccess(await Promise.allSettled([saveBodyPrompt(owner, project.id, approval), saveBodyPrompt(owner, project.id, approval)]), 413);
    assert.equal(await count('BodyStudioPrompt', owner), 500);
    await expectStatus(() => saveBodyPrompt(owner, project.id, approval), 413);
  });
  await check('owner_export_contains_metadata_without_bytes', async () => {
    const exported = await exportBodyStudio(ownerA);
    assert.equal(exported.installed, true);
    assert.ok('assets' in exported && 'revisions' in exported && 'prompts' in exported);
    if (!('assets' in exported && 'prompts' in exported)) throw new Error('Export shape rejected.');
    assert.ok(exported.projects.some(row => row.id === projectA.id));
    assert.ok(!exported.projects.some(row => row.id === projectB.id));
    assert.ok(exported.assets.every(row => !Object.hasOwn(row, 'bytes') && row.projectId !== projectB.id));
    assert.ok(exported.prompts.every(row => row.projectId !== projectB.id));
    const workspace = await getWorkspace(ownerA, db);
    assert.equal(workspace.profile.id, ownerA);
  });
  await check('project_delete_cascades_without_cross_owner_loss', async () => {
    const beforeB = await getBodyProject(ownerB, projectB.id);
    await deleteBodyProject(ownerA, projectA.id);
    for (const table of ['BodyStudioAsset', 'BodyStudioRevision', 'BodyStudioPrompt'] as const)
      assert.equal(Number((await db.query(`SELECT COUNT(*) AS n FROM "${table}" WHERE "projectId"=$1`, [projectA.id])).rows[0].n), 0);
    await expectStatus(() => readBodyAsset(ownerA, projectA.id, body.id), 404);
    assert.deepEqual(await getBodyProject(ownerB, projectB.id), beforeB);
  });
  await check('account_reset_cascades_and_preserves_other_owner', async () => {
    const beforeB = await getBodyProject(ownerB, projectB.id);
    await deleteUserData(ownerA, db);
    for (const table of ['BodyStudioProject', 'BodyStudioAsset', 'BodyStudioRevision', 'BodyStudioPrompt'] as const)
      assert.equal(await count(table, ownerA), 0);
    assert.equal((await getWorkspace(ownerA, db)).profile.name, 'Artist');
    assert.deepEqual(await getBodyProject(ownerB, projectB.id), beforeB);
  });
  await check('profile_foreign_key_delete_cascades', async () => {
    const owner = 'body-acceptance-profile-cascade'; await profile(owner);
    const project = await createBodyProject(owner, { title: 'Profile cascade' });
    await uploadBodyAsset(owner, project.id, file(), 'reference'); await saveBodyPrompt(owner, project.id, approval);
    await db.query('DELETE FROM "Profile" WHERE id=$1', [owner]);
    for (const table of ['BodyStudioProject', 'BodyStudioAsset', 'BodyStudioRevision', 'BodyStudioPrompt'] as const)
      assert.equal(await count(table, owner), 0);
  });
}
