# Body Studio isolated acceptance procedure

Prepared 2026-11-21. **Not executed. No approved disposable database was identified.**

## Approval and target prerequisites

An operator must explicitly designate a disposable, nonproduction PostgreSQL database and approve creating an isolated random schema, baseline migrations/seeding, the staged Body Studio DDL, deterministic fixture writes, failure/concurrency tests, and eventual removal of that exact test schema. Existing application or AIBRY ID databases are excluded. A name containing `test` is a guard, not proof of disposability or authorization.

Supply `TEST_DATABASE_URL` through protected local configuration. Do not paste a credential into chat, command arguments, test reports, screenshots, or source. Never substitute production `DATABASE_URL`. The current runner has no `TEST_DATABASE_URL`; the older Linux/Docker evidence in `docs/TESTING.md` does not identify an approved database available in this Windows session.

Use the existing `tests/fixtures/database.ts` lifecycle only after approval. It creates a random `test_<pid>_<hex>` schema and drops that schema during cleanup. If approval excludes cleanup, do not invoke this automatic lifecycle; agree a retained-schema procedure first. Verify database identity and current schema privately, recording only an operator-approved alias and safe schema identifier in evidence.

## Database setup and inspection

1. Create the owned random schema through the approved fixture helper. Apply baseline migrations and deterministic baseline seed there. Save migration checksums and PostgreSQL version as safe metadata.
2. Apply `docs/body-studio/migrations/004_body_studio.sql` only through the isolated fixture database connection/search path. It is standalone transactional SQL. Do not submit it inside another transaction or copy it into the normal migration directory unchanged.
3. Inspect `information_schema.columns` filtered to `current_schema()` for all four `BodyStudio*` tables. Compare column names, order, types, nullability and defaults against the SQL. Inspect `pg_constraint` definitions and `pg_indexes` scoped to the same schema. Verify primary keys, composite owner/project foreign keys, `ON DELETE CASCADE`, unique project/version, checks, and indexes. Confirm zero Body Studio records before fixture insertion.
4. Repeat the staged migration against this isolated schema only: expect existing-relation failure and no changed data. This tests fail-closed repeat behavior; the script is intentionally not idempotent.
5. In a separate approved scratch schema, inject a SQL error before COMMIT and verify all newly created Body Studio objects disappear after rollback. Do not inject failures into the accepted test schema or production.

## Required real PostgreSQL cases

Use generated fixture owner A and B and synthetic raster images, never client photographs. Keep actual SQL results separate from mocked tests.

| Case | Required observations |
| --- | --- |
| Create/save/reopen | Project belongs to server owner A; initial revision exists; independent photo/artwork IDs and transforms survive round trip. |
| Revision recovery | Save two versions; restore older document as a new version; previous history remains; stale expectedVersion gets 409 without write. |
| Private raster | Uploaded bytes decode; orientation and EXIF policy hold; alpha survives; private read matches normalized bytes/hash. |
| Two owners | B cannot read/save/delete A's project, image, prompt or revision; no foreign bytes returned. |
| JSON references | A cannot attach B's assets or an asset from another project; body master must have body kind; no revision is written on failure. |
| Quotas | Exact 100 project/300 asset/200 MiB payload/500 revision/500 approval boundaries; next write fails. Use deterministic fixture setup rather than allocating giant photos repeatedly. |
| Concurrency | Concurrent saves at one version yield one success and one conflict; concurrent final-slot uploads/projects serialize and never exceed quotas; restore/save conflicts fail safely. |
| Asset retention | Revision/prompt reference blocks individual asset deletion; unreferenced asset deletes atomically; unrelated owner's assets remain. |
| Project deletion | Project, bytea images, revisions and prompts disappear; other project/owner counts and content remain unchanged. |
| Account deletion | Existing account reset removes owned Body Studio projects and descendants plus established workspace records; other owner unchanged. |
| Account export | Only A's structured documents/revisions/prompts/asset metadata appear; no bytea image payload or credential included. |
| Transaction failure | Inject failure before revision insert/commit through a test-only Queryable wrapper; document/version/assets remain at previous committed state. Do not modify runtime store behavior for fault injection. |
| Constraints | Direct isolated-fixture inserts with cross-owner parent, duplicate revision, invalid byte length, excessive decoded size, missing parent or invalid MIME fail and leave no orphan. |

## Browser and authentication acceptance

Prepare an isolated application checkout/build and dedicated loopback ports after verifying they are unused. Do not reuse the PM2 runtime, live `.next`, external data directory or production sessions. Point the isolated app only at the approved fixture schema. The normal browser test launcher automatically creates/migrates/seeds/drops schemas and does **not** install the staged Body Studio SQL; its demo configuration is also deliberately rejected by Body Studio. Do not claim it validates Body Studio unchanged.

Use the existing generated-key mock OIDC issuer for deterministic authenticated browser tests, clearly labeled mock identity. Separately test real AIBRY ID only if an approved test client/callback and test accounts are available. Do not alter production registration. Never record cookies, session tokens or raw auth traces. Use synthetic photos so browser downloads/screenshots contain no private photographs.

Run desktop 1440x900, tablet 834x1112 and mobile 390x844. For each, record photo display, rectangle marking, independent layers, move/scale/rotate/opacity/skew/mask, undo/redo, save/reopen, restore, before/after, original/optimized request review, approval, optimization-disabled exact wording, consent denial, and the unavailable-generation response. Verify no generation request on placement-only commands and hash original artwork before/after.

Download and decode: selected-source artwork PNG (source dimensions/alpha), placement composite (photo dimensions, visible layer transforms/masks), mirrored stencil candidate (expected mm-to-pixel width, pixel mirror relationship, edge output, white background). Verify each against synthetic asymmetric fixtures rather than filenames alone. Browser image dimensions do not establish physical print size.

Print the 100 mm calibration rectangle with fit-to-page disabled and measure with a reliable ruler. Record printer/settings/measured length/tolerance. If no printer or measurement is available, physical print accuracy stays NOT VERIFIED. Keep the linework labeled candidate pending artist cleanup/review.

## Backup/restore and handoff

Before approving bytea for production, back up the isolated project using the intended database backup method and restore into a separately approved isolated target. Verify byte hashes, owner relations, project/revision/prompt counts and recoverability; record backup size, duration and restore duration. This requires separate restore-target and mutation approval. Production backup coverage is not established by a successful SQL unit test.

Preserve schema/checksum/test/download evidence without secrets. Obtain cleanup approval for the exact disposable schema/path before destructive removal. Report PASS, FAIL, BLOCKED and NOT VERIFIED independently. A mock issuer, mocked database or alternate build-worker diagnostic must never be relabeled live-provider/production acceptance.
