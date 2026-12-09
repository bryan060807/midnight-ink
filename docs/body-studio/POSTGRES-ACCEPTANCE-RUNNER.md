# Guarded real-PostgreSQL acceptance runner

## Design Studio 006 extension — 2026-12-05

The same protected wrapper now accepts exactly one of the original Body Studio switch or the Design Studio switch. To run the original Body cases plus additive 006 real-store acceptance in a **fresh retained schema**, after the read-only identity verifier passes in the original DPAPI-owning Windows session:

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\body-studio\operator-postgres-acceptance.ps1 -ApprovedDesignStudioAcceptance
```

This retains the original receipt, endpoint, restricted-role, schema-journaling, bounded child and no-cleanup protections. It does not start/restart Docker, use production, load private app configuration or send any provider request. The original `-ApprovedPostgresAcceptance` path is unchanged.

The Design extension applies 006 only after baseline and 004 acceptance. Its test-only SQL differs **only** in the final GRANT recipient: `midnight_ink_app` becomes the existing `mi_bs_test`; both original and derived hashes and the exact derivation are recorded. Standalone BEGIN/COMMIT remain intact. No test role or permission is created or broadened.

Additional real PostgreSQL checks cover the five-table catalog and deferred owner revision integrity, normalized immutable original bytes/alpha through a new connection, owner denial, revisions/stale-save/concurrent updates/restoration, canonical flash persistence and selected threshold, direct studio transfer and source provenance, placement transform preservation, standalone generation through a mocked in-process transport, historical price/budget settings ignored, durable duplicate receipts and provider-failure receipts without retries. The scratch schema additionally checks 006 rollback on injected DDL failure while retaining 004.

The mock replaces `fetch` only within this isolated process, uses a fixed fake key, verifies the expected provider destination without opening a socket, suppresses routine provider console metadata to preserve the wrapper's fixed JSON contract, and restores all overrides. This is real storage with a mocked provider, not live-provider or authenticated HTTP acceptance. Evidence includes `design-schema-catalog.json` plus the existing results/events files. Success uses the existing `POSTGRES_ACCEPTANCE_PASSED` status with the larger check count; inspect recorded migration hashes to identify Design mode. This extension has not been executed merely by editing these files.

2026-11-22. **Prepared for operator review; real PostgreSQL cases have NOT been executed in this preparation task.** Operator reports PG_INVARIANTS_PASSED, NETWORK_REPAIR_CHECKS_PASSED and READ_ONLY_DATABASE_IDENTITY_PASSED for the approved target. These reports do not replace this runner's own SQL identity gate.

## Exact operator command

In the original authorized Windows account that owns the existing DPAPI test credential:

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\body-studio\operator-postgres-acceptance.ps1 -ApprovedPostgresAcceptance
```

This command **will create disposable schemas and write synthetic test records** after validation succeeds. It runs no Docker command, browser process, backup/restore, schema cleanup, container cleanup, deployment or production operation. Do not run the Node entrypoint directly or substitute an endpoint. Do not change permissions, export a plaintext URL, enable transcripts or paste raw errors/credentials. Keep PostgreSQL/proxy running; stopping PG destroys its tmpfs contents. Do not edit source or migration files while a run is active.

## Files and execution boundaries

- scripts/body-studio/operator-postgres-acceptance.ps1: explicit mutation-enabled wrapper. Reads only existing private/test.dpapi.xml; does not create/change credentials. Starts one bounded clean-environment Node child and re-emits only allowlisted fixed-status JSON.
- scripts/body-studio/postgres-acceptance-guard.ts: pure receipt/endpoint/schema validators and injectable read-only SQL identity checks.
- scripts/body-studio/run-postgres-acceptance.ts: explicit operator entrypoint. Never imported by unit tests. Validates target before any schema/fixture mutation; installs baseline and standalone staged migration; collects evidence; retains schemas on success/failure.
- scripts/body-studio/postgres-acceptance-cases.ts: real store/SQL tests imported only after identity validation and installation. No auto-running top-level fixtures or cleanup.
- tests/body-studio-acceptance-guard.test.ts: pure in-memory receipt/fake-query tests; no actual pg client, socket, fixture lifecycle or database access.

The existing tests/fixtures/database.ts helper is deliberately NOT invoked: it automatically drops schemas on errors/cleanup. The new runner reuses the actual baseline migration/seed/store functions while keeping explicit schema ownership/evidence and no automatic schema deletion.

## Gates before schema creation

1. Wrapper requires -ApprovedPostgresAcceptance and the existing mi_bs_test DPAPI credential. It rejects reparse-point credential paths, unexpected credential identity/format, and decryption/child-process failures. No admin credential is used.
2. Child receives only the fixed test URL, NODE_ENV=test, approved marker, and necessary Windows runtime variables. No inherited DATABASE_URL, DATABASE_SCHEMA, PG connection/options/TLS settings, provider keys or app auth configuration; no .env files are loaded.
3. Validate exact canonical postgresql:// endpoint at 127.0.0.1:55439, database midnight_ink_body_studio_test, role mi_bs_test and sslmode=disable only. Never fall back to production DATABASE_URL. The eventual DATABASE_URL is set only to that verified URL inside this isolated child after the independent SQL gate; DATABASE_SCHEMA is its new schema only.
4. Read the fixed bootstrap and complete network-repair receipts with file/path/type/size checks. Cross-check marker, original and new resource IDs/names, pinned PG image, versioned/pinned proxy image, engine agreement, effective-loopback publication and all recorded hardening/connectivity flags. Receipt hashes are normalized parsed-content SHA256 values, not raw-file-byte hashes. Docker configuration remains operator-attested; no fresh Docker access is implied.
5. Independently connect with bounded timeouts and BEGIN READ ONLY. Verify exact current_database/current_user/session_user, server port 5432, server address matching the repair receipt, PostgreSQL major 17, read-only transaction state, single exact identity marker/purpose, restricted role flags, LOGIN/connection limit12 and no role memberships. Verify database and guard schema/table owned by mi_bs_admin; test may read the guard but may neither modify it nor create inside its schema. End with ROLLBACK. Re-run this gate before each schema creation and at completion.
6. Generate a new 32-hex run ID. Permit only test_bs_<runId> and test_bs_rollback_<runId>. Check name absence, journal it to disk BEFORE CREATE, create owned by mi_bs_test, and verify ownership. No existing schema is reused or reset.

Unexpected target/configuration/role/receipt/schema state stops the run. No automatic retry or cleanup. Codex must not execute this mutation-enabled wrapper merely to discover whether access works; preparation uses pure tests only. If Codex target/credential access remains blocked, this operator command is the supported execution path.

## Migration installation

Existing baseline migration plan must contain exactly versions 1,2,3. SHA256 for every baseline SQL file and docs/body-studio/migrations/004_body_studio.sql is recorded before schema writes. Baseline applyMigrations uses its normal transaction/advisory lock/ledger; verifyDatabaseSchema validates it; seedDatabase is called twice to check deterministic lesson counts.

The staged Body Studio SQL is applied as a complete query on a dedicated connection whose search_path is the exact new schema. Its standalone BEGIN/COMMIT remains intact and is **not** nested inside db.transaction. It is not copied/promoted into migrations/postgresql or added to the baseline ledger. Repeat installation must fail as expected, then ROLLBACK leaves the installed state intact.

Catalog evidence includes ordered columns/types/nullability/defaults, actual constraint definitions, ordered local/referenced FK columns, referenced schemas/tables/delete actions, and indexes. Automated assertions validate column shape, PKs, exact project/owner composite FK graph and cascades, project/revision unique keys, CHECK counts and expected index count. Direct-invalid SQL cases separately exercise constraint enforcement; recorded definitions remain available for operator review.

## Real-database test coverage (prepared, not passed)

The case module contains 21 named groups in addition to installation/catalog/rollback checks:

- Deterministic synthetic profiles/settings; owned project/assets setup; saves and reopening through a fresh connection.
- Normalized raster byte/hash equality, alpha, JPEG orientation correction and EXIF removal; placement changes preserve original bytes.
- Two-owner store access denial across project/image/revision/prompt operations; cross-owner/cross-project asset and revision rejection.
- Stale-save conflict, recoverable revision restoration and same-version concurrent save behavior.
- Referenced asset retention, unreferenced deletion, actual FK/unique/CHECK violations for project/assets/revisions/prompts.
- Own-schema/own-project trigger fault injection proving update+revision rollback; the narrowly targeted trigger remains as evidence.
- Exact 100-project, 300-asset, 200MiB-payload, 500-revision and 500-approval boundaries, with final-slot concurrency and next-write rejection.
- Owner-scoped structured export without image bytes or other-owner data, project cascades, account reset cascades and Profile FK cascades preserving another owner.

Quota setup uses direct synthetic SQL rows; these are boundary preparation, not successful-upload evidence. Byte quota setup uses bounded zero-filled bytea values totaling about 200MiB logical payload; they satisfy byte-length constraints but are deliberately NOT claimed to be decodable images. Real image upload/read tests use separate tiny synthetic rasters. Server TOAST compression can reduce physical storage; this test does not measure real photographic backup capacity.

A separate owned rollback schema installs only baseline migrations, then runs the staged migration with an injected error before COMMIT. The test requires no Body Studio tables persist after ROLLBACK. The schema and baseline remain; no DROP SCHEMA is issued.

These cases exercise real PostgreSQL plus actual application store functions with explicit synthetic owners. They do NOT establish HTTP/session authentication, browser responsiveness/downloads/printing, real AIBRY ID login, or backup/restore acceptance. Browser processes and separate restore targets are excluded from this preparation/execution command.

## Evidence, outputs and retention

New evidence directory: existing approved run/evidence/postgres-acceptance-<runId>.

- results.json records exact schema names/states, safe check names/PASS/FAIL, current phase/fixed error category, PostgreSQL version, restricted-role checks, operator receipt hashes/resource IDs, baseline/staged migration hashes and cleanup policy. It is updated before schema creation and after each check.
- events.jsonl appends the same safe snapshots before each summary replacement, preserving earlier complete schema-name records if a later summary write is interrupted. It is not a power-loss durability guarantee.
- schema-catalog.json records only newly installed synthetic schema metadata/constraints/indexes. No credentials, environment dump, client photograph, raw driver message or private response is stored.

Pass output: POSTGRES_ACCEPTANCE_PASSED with runId/check count and schemasRetained=true, browserTestsRun=false, cleanupRun=false. Failure: POSTGRES_ACCEPTANCE_STOPPED with a fixed phase/category when available. A missing/blocked child may return a wrapper category without runId; inspect only safe receipt/evidence status, never paste raw stderr. The wrapper bounds execution to ten minutes, terminates only its own child on timeout and performs no cleanup. On timeout/failure preserve both planned/created schema IDs; do not rerun automatically.

schemasRetained=true is a retention policy for any schemas created; consult per-schema state to distinguish planned, creation-submitted and created-retained. A failure before SQL identity passes creates no schema or evidence directory. Ambiguous CREATE acknowledgements remain recorded as creation-submitted for operator inspection. Schema retention/evidence is not a power-loss durability or backup claim.

No schema/container/network/credential cleanup is performed. Future cleanup must independently revalidate the target and exact recorded schema ownership/IDs and receive operator direction; never enumerate/drop unrelated schemas or use database-wide cleanup. Backup/restore to another target needs separate approval.

## Static validation versus actual acceptance

Pure guard tests and syntax/type/lint checks can run from Codex without target access. They provide no real PostgreSQL acceptance result. The wrapper and real cases are not executed during preparation. Actual results must be recorded from a completed operator run before database acceptance can be claimed.

Preparation checks executed: 61 pure acceptance-guard tests passed; combined focused regression run passed 212 tests across 11 files, exit 0. Repository TypeScript check passed (noEmit/incremental=false). ESLint on the four new TypeScript files passed. The operator wrapper parsed with zero PowerShell syntax errors. git diff --check passed with only informational existing LF-to-CRLF warnings. None of these checks executed the mutation-enabled runner or connected to PostgreSQL. Real PostgreSQL, HTTP/session, browser and backup/restore acceptance remain NOT VERIFIED.
