# Body Studio foundation acceptance — 2026-11-21

2026-11-22 Step 3 preparation: operator reports PG_INVARIANTS_PASSED, NETWORK_REPAIR_CHECKS_PASSED and READ_ONLY_DATABASE_IDENTITY_PASSED on the approved disposable PG17 target. A guarded real-PostgreSQL runner/operator wrapper is prepared; see POSTGRES-ACCEPTANCE-RUNNER.md. It independently validates receipts and SQL identity before schema writes, records hashes/schemas/results and retains schemas without cleanup. No database connection, migration, fixture, browser or cleanup was run by Codex during this preparation. Operator-reported infrastructure/identity gates do not establish real integration acceptance; that remains NOT VERIFIED pending runner execution.

2026-11-22 TCP repair preparation: operator reported bootstrap success; the Codex read-only verifier returned BLOCKED/connection_refused. Requested bootstrap port bindings were not effective-publication evidence. The operator has separately approved exactly the access network/proxy described in TCP-PROXY-REPAIR.md. Scripts are prepared for operator execution; no Docker commands, repair, cleanup, verifier run or fixture/migration operation occurred in this preparation task. PostgreSQL identity and integration acceptance remain NOT VERIFIED.

2026-11-22 checkpoint: the disposable manifest is approved, but Docker lifecycle work is operator-managed because Codex engine access remains unavailable. No Docker retry or database connection was performed during split-workflow preparation. SPLIT-OPERATOR-WORKFLOW.md supplies the ordered operator bootstrap and subsequent bounded read-only identity gate. Await operator bootstrap success before running that gate. Real PostgreSQL/browser acceptance remains NOT VERIFIED; earlier checks below are dated evidence.

Current readiness: **HOLD pending actual PostgreSQL runner results.** The operator has now approved and reported the disposable infrastructure/identity gates. The runner is prepared but has not executed; browser/physical-print and backup/restore acceptance remain separate.

The sections below preserve the historical 2026-11-21 closeout. Its unavailable-target observations and file counts are historical and are superseded where the dated updates above say otherwise. Source checks and an isolated build passed at that checkpoint; no production operations occurred.

## 1. Verified repository status

- Branch main; HEAD 92908f4e686bddf44eb17c00b00d13aec0dc26d2; origin https://github.com/bryan060807/midnight-ink.git.
- Starting status had 17 Git short-status entries: four modified tracked files and thirteen untracked file/directory entries. Directory entries expand to more files; this was not a clean checkout. Existing work was preserved.
- This acceptance task changes only this report and adds ACCEPTANCE-PROCEDURE.md plus scripts/diagnose-build-processes.mjs. It does not rewrite application code, the staged SQL or the optimizer.
- Final status: 18 short-status entries, expanding to 21 changed/untracked files. No commit made. diff --check exits 0; Git prints informational LF-to-CRLF warnings.
- Canonical Garage projects/active/project-midnight-ink.md still records accepted d7c8b8d deployment from November 19. This is distinct from current source HEAD and is not a current runtime assertion. No production health probe was used: the existing health route also flushes photo-deletion work.

## 2. Migration audit (source inspection only)

| Area | Finding |
| --- | --- |
| Parent ownership | Project Profile FK plus unique (id,profileId); assets/revisions/prompts have composite project/owner FKs. Children cannot declare an owner different from their parent. |
| Deletion | Project/Profile cascades cover private bytea assets, revisions and prompts. Account reset explicitly deletes optional BodyStudioProject rows because it retains Profile. Atomic behavior is plausible from SQL but NOT VERIFIED in PostgreSQL. |
| Revisions | Unique (projectId,version); saves/restore insert a new snapshot and update current document in one transaction. No FK/digest ties prompt approval to a revision yet. |
| Reference integrity | Document and prompt asset IDs are JSON references, not DB FKs. Store checks same-owner/same-project references and retains assets used by saved revisions or approved prompts. Direct out-of-band SQL can bypass those application invariants. |
| Asset checks | PNG MIME/kind, positive dimensions, 20 MP, 24 MiB normalized size, byte-length equality; actual raster decoding/signature checks remain application-side. |
| Indexes | Owner project listing, asset owner totals/project reads, revision uniqueness/listing and prompt listing are covered. No speculative index changes justified without real plans. |
| Quotas/concurrency | Profile owner lock precedes project lock and quota queries. Store serializes 100 projects, 300 assets/200 MiB image payload per owner, 500 revisions/approvals per project. Expected-version saves reject stale updates. Limits are application-enforced; no DB quota triggers/global tenant budget/decode concurrency governor. Real race behavior NOT VERIFIED. |
| Readiness | bodyStudioReady checks only four to_regclass results. It does not verify schema/relation kind, columns/types, constraints or checksum. Malformed preexisting relations can pass this shallow check. Installation acceptance must inspect actual catalogs; production promotion needs stronger schema verification. |
| Idempotency | Staged script intentionally fails on existing relations. Do not add blanket IF NOT EXISTS to hide partial/incompatible installations. Explicit repeat-failure testing remains pending. |
| Rollback | Standalone BEGIN/COMMIT should make initial DDL atomic; test failure before COMMIT. After committed user data exists, preserve/backup tables rather than automatically dropping them. No rollback SQL executed. |

**Promotion blocker:** the staged SQL contains BEGIN and COMMIT. Existing applyMigrations already wraps DDL, advisory lock and checksummed ledger insertion in one transaction. Copying the staged file unchanged into migrations/postgresql would allow its COMMIT to end the wrapper transaction before the ledger insert. Remove/handle the standalone transaction wrapper during a separately reviewed promotion. Do not apply both paths to the same schema. Existing migration mapping also needs explicit Body Studio columns/types for document/spec JSONB, bytes bytea and booleans. These tables currently sit outside the ledger and POSTGRES_TABLE_COLUMNS.

No staged SQL changed or ran in this task.

## 3. Database discovery and evidence

**BLOCKED: no explicitly approved disposable PostgreSQL target identified.** TEST_DATABASE_URL_present=False in the current runner; only the boolean was inspected. No production URL fallback or credential inspection was used. Historical Linux/Docker test results in docs/TESTING.md do not establish a currently available Windows test database.

The fixture helper checks a test-name component, then creates/migrates/seeds random schemas and later drops them CASCADE. That guard is not operator approval. No fixture lifecycle or database-dependent suite was invoked.

Real create/save/reopen/restore, byte retrieval, two-owner denial, unauthorized image access, quota boundaries/concurrency, project/account cascade deletion, export, orphan prevention, transaction-failure rollback and backup/restore are all **NOT VERIFIED**. The existing 151 passing tests include mocked store/API evidence, not these PostgreSQL acceptance results.

The exact approval prerequisites and deterministic test procedure are in [ACCEPTANCE-PROCEDURE.md](ACCEPTANCE-PROCEDURE.md). It covers catalog verification, repeat/rollback tests, two owners, all quota boundaries, races, account export/reset, backup restoration and cleanup authorization.

## 4. Browser and authenticated application acceptance

**BLOCKED:** no approved isolated database/schema or authenticated test application is available. No production app, PM2 service, public image URL, live client photo or production session was used. No browser screenshots, downloaded-image assertions, print job or physical measurement was produced.

| Acceptance group | Current evidence |
| --- | --- |
| Desktop/tablet/mobile layout and touch | NOT VERIFIED; planned viewports 1440x900, 834x1112, 390x844 |
| Upload/display/region/layers/move/scale/rotate/opacity/skew/mask | Source + relevant unit fixtures only; browser NOT VERIFIED |
| Undo/redo/save/reopen/restore/comparison | Mocked guards/domain tests only; real persistence/browser NOT VERIFIED |
| Optimizer review/approval/disabled exact-original flow | Deterministic tests pass; browser workflow NOT VERIFIED |
| Placement-only preservation/no generation | Domain test preserves photo/asset IDs and unrelated layer; browser network/hash assertions pending |
| Transparent artwork/composite/mirrored stencil downloads | Sharp alpha/dimension fixtures and printPixels calculation pass; actual browser downloads, compositing and mirror pixels NOT VERIFIED |
| Print calibration | 100mm ruler implementation exists; printer/settings/ruler measurement unavailable; physical sizing NOT VERIFIED |
| AIBRY ID/privacy | Existing session/Host/Origin guards reused; mocked auth-only/demo rejection/owner/no-store checks pass. Real AIBRY ID, two-account sessions and runtime byte denial NOT VERIFIED |

The existing demo Playwright configuration is rejected by Body Studio as intended. The authenticated test configuration uses a generated-key mock issuer and would be fixture evidence only. Neither launcher installs the optional Body Studio SQL today; both automatically mutate disposable schemas, so neither was invoked without target approval.

## 5. Production build investigation

Environment: Windows win32 x64, Node v24.11.1, installed Next.js 16.4.5. Commands ran in the ordinary managed runner, not privileged/owner escalation. Some shell launches fail before execution with CreateProcessAsUserW failed: 5; successful launches allowed the following diagnostics. No ACL/security/runner policy changed.

New reusable command: node scripts/diagnose-build-processes.mjs. Results: ordinary synchronous Node child with ignored stdio exits 0; async child with piped stdio fails EPERM; fork with IPC fails EPERM; worker thread exits 0. Initial ignore/IPC/thread probes gave identical results in source and prior isolated staging directory. Final piped probe was run in source. Overall diagnostic exit 0 means probes completed, not that every child-process mode passed.

Fresh stage: C:/Users/bryan/aibry/projects/.validation/midnight-ink-foundation-acceptance-20261121. Copied src/public/package manifests/tsconfig/next-env/Next and PostCSS config; installed node_modules shared via junction. No private environment files copied, no install performed, and live checkout .next was untouched. Stage retained, no cleanup run.

| Build attempt | Exact command/settings | Result |
| --- | --- | --- |
| Unchanged repository config | node node_modules/next/dist/bin/next build --webpack | Exit 1, Error: spawn EPERM, errno -4048, during optimized build |
| Stage-only diagnostic worker config | experimental {webpackBuildWorker:false,workerThreads:true,cpus:1}; same command | Exit 1, spawn EPERM |
| Sanitized subprocess tracing in same stage | node --require ./trace-process-spawns.cjs node_modules/next/dist/bin/next build --webpack | Exit 1; stack identifies Next runTypeScriptCli -> getTypeScriptConfigurationCli -> loadJsConfig, with piped child stdio |
| Stage-only compiler API plus worker settings | add useTypeScriptCli:false; same traced command | **Exit 0.** Compiled in 22.0s; TypeScript finished in 8.7s; collected/generated pages with one worker; optimized/traced output; route manifest includes /api/body-studio/[[...path]] |

**Conclusion:** reproducible process/pipe/IPC restriction, independent of the tested staging location, blocks the unchanged worker path. The specific enforcing Windows/runner policy is unknown. The alternate supported main-process/compiler-API/thread path produces a production build from current application sources without skipping type checks. This is **alternate build-configuration acceptance**, not a passing unchanged/default build, production runtime acceptance, or approval to alter release configuration. Repository next.config.ts and release scripts remain unchanged. No application compile error surfaced on the passing path.

The stage-only trace reports fixed category, method, error code and call-stack frames, not command arguments/environment values. It is not installed in the application.

## 6. Executed source checks

- PASS, exit 0: node node_modules/vitest/vitest.mjs run tests/body-studio.test.ts tests/body-studio-api.test.ts tests/body-studio-images.test.ts tests/body-studio-store.test.ts tests/cartridge.test.ts tests/coach.test.ts tests/design.test.ts tests/auth-config.test.ts tests/workspace-refresh.test.ts tests/academy.test.ts --configLoader native --pool=threads — **151 passed, 10 files, 5.66s**. No database/provider network calls.
- PASS, exit 0: node node_modules/typescript/bin/tsc --noEmit --incremental false.
- PASS, exit 0: node node_modules/eslint/bin/eslint.js . (before addition of final piped probe); diagnostic script syntax/lint separately passed after the final probe was added.
- PASS, exit 0: node --check scripts/diagnose-build-processes.mjs and node node_modules/eslint/bin/eslint.js scripts/diagnose-build-processes.mjs.
- PASS, exit 0: git -c safe.directory=C:/Users/bryan/aibry/projects/midnight-ink diff --check.
- BLOCKED/not run: full database-dependent test/e2e suites because their schema mutations lack an approved target. No mocked result promoted to PostgreSQL acceptance.

## 7. Security and storage recommendation

Source review confirms authenticated-only routes, server-derived owner predicates, private/no-store/nosniff asset delivery, signature/decode limits, metadata stripping, optimistic saves, retained-reference deletion protection and atomic bytea/project deletion design. No cross-owner/public-image/logging bypass found in inspected paths; this is not runtime proof.

Retain bounded bytea for foundation testing. It avoids metadata/filesystem transaction ambiguity and revisions reference immutable assets rather than duplicate image bytes. No evidence justifies an architectural rewrite. Review DB capacity, restore/backup duration and WAL/retention before production: 200 MiB is payload only, excluding TOAST/indexes, metadata/history, WAL and backup copies; 100 saturated owners mean about 19.53 GiB image payload before overhead. No global storage budget exists.

PostgreSQL large-value handling uses TOAST ([official documentation](https://www.postgresql.org/docs/18/storage-toast.html)); consistent pg_dump snapshots are supported ([official documentation](https://www.postgresql.org/docs/16/app-pgdump.html)). Neither fact verifies AIBRY backup coverage. Require approved isolated dump/restore with byte-hash and owner/history verification before accepting recoverability. Backups and exported files remain outside project-delete guarantees.

## 8. Optimizer compatibility and remaining AI requirements

Preserved deterministic implementation: exact original text; regex fact extraction; limited contradictions; reference priority/preservation instructions; visible prompt/specification; original/disabled optimization; explicit approval; narrow placement commands. It does not infer visual identity, lettering fidelity, tattoo locations, anatomy, semantic equivalence or output quality. Those require bounded model inference and artist review later.

Before enabling any live provider: bind a server-persisted immutable approval to saved project revision/document digest, selected layer and reference content hashes; invalidate/review approval after design changes or restore; reconcile artist edits to optimized text with the structured spec; have generation consume that server approval instead of an arbitrary client envelope; bind late results to the approved state; implement generation jobs, editing/versioning, consent enforcement, capability detection, preservation/evaluation evidence and uncertainty handling. Current approvals have no revision FK/version/hash, and edited prompt text can diverge from unchanged spec. Current generation always returns unavailable, so these are activation prerequisites, not verified live capabilities. No live paid provider added or called.

## 9. Approvals and readiness recommendation

**HOLD foundation acceptance.** Safe source review and alternate isolated build passed. Do not proceed to live AI or production activation yet.

Required next approval: explicitly designate the disposable nonproduction PostgreSQL target via protected local configuration and authorize random-schema creation, baseline/staged migrations, deterministic writes/fault/concurrency tests and exact cleanup scope. Do not send credentials in chat. Then complete PostgreSQL acceptance and an isolated authenticated browser environment with synthetic assets. Separately approve a restore target for backup acceptance. Real AIBRY ID testing needs approved test accounts/client/callback; mock issuer evidence must remain labeled mock.

No production approval is requested for this task. Production migration, release configuration, deployment, restart, push/merge and infrastructure changes remain outside scope. A permitted default build context can be used later, or the diagnostic worker settings can undergo separate release review; do not weaken controls to force the unchanged build.

## 10. Changed files

Acceptance-task changes: docs/body-studio/VALIDATION.md; new docs/body-studio/ACCEPTANCE-PROCEDURE.md; new scripts/diagnose-build-processes.mjs.

Complete preserved worktree file list (21):

- docs/body-studio/ACCEPTANCE-PROCEDURE.md
- docs/body-studio/IMPLEMENTATION.md
- docs/body-studio/VALIDATION.md
- docs/body-studio/migrations/004_body_studio.sql
- scripts/diagnose-build-processes.mjs
- src/app/[[...section]]/page.tsx
- src/app/api/[...path]/route.ts
- src/app/api/body-studio/[[...path]]/route.ts
- src/components/body-studio.css
- src/components/body-studio.tsx
- src/components/studio-app.tsx
- src/lib/body-studio-images.ts
- src/lib/body-studio-optimizer.ts
- src/lib/body-studio-provider.ts
- src/lib/body-studio-store.ts
- src/lib/body-studio.ts
- src/lib/db.ts
- tests/body-studio-api.test.ts
- tests/body-studio-images.test.ts
- tests/body-studio-store.test.ts
- tests/body-studio.test.ts
# Browser acceptance harness preparation — 2026-11-22

Prepared a dedicated guarded operator launcher, isolated application source/build, mock OIDC, fresh retained schema lifecycle, three viewport browser scenarios and byte-level synthetic export assertions. See [operator instructions](BROWSER-ACCEPTANCE-HARNESS.md). This preparation does not run servers, browser tests, migrations, fixtures, schema creation or cleanup. Existing operator PostgreSQL result remains 26/26 PASS, run `603f0f0ad0984a8f92c167f22026c5b5`; browser acceptance remains NOT VERIFIED. Production Body Studio remains NOT deployed. Static checks are recorded in the implementation handoff; existing historical evidence below is preserved.
