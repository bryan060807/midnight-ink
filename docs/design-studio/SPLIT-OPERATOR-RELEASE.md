# Design Studio 2.0 split-operator release

Application implementation is frozen. These are narrow extensions of the existing protected PostgreSQL/browser runners and native v9 release, not replacement deployment machinery. All prior source work, production data, credentials and rollback artifacts remain retained.

## Block 1 — Windows operator validation

Use the original interactive Windows account that owns the existing DPAPI test credential. Do not enable a transcript, export a database URL, rerun bootstrap, restart the disposable container, or change ACLs.

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\design-studio\operator-validation.ps1 -ApprovedValidation
```

The wrapper launches clean-environment static/mocked tests and the build in the existing `output/design-studio-20261205/stage`, whose 65 source files and runtime/dependency/configuration hashes must match. Build output stays in the stage; live `.next` is untouched. It then invokes the existing read-only DPAPI database verifier, the extended PostgreSQL acceptance runner and the extended browser harness. Any failed gate stops the block. No automatic retries, schema deletion, Docker lifecycle, production changes or provider calls occur.

The same restricted `mi_bs_test` target and receipt/SQL identity gates remain. New random test schemas and synthetic evidence are retained. Migration 006 is adapted for tests only by changing the exact final GRANT recipient to that existing test role; original and derived SQL hashes are recorded. The PostgreSQL mode expects 34 checks. The mock-OIDC browser mode expects six checks across the established three viewports. These are disposable/mock acceptance, not real AIBRY ID or physical-print acceptance.

Successful final status is `VALIDATION_PASSED`, with candidate build ID, test counts and both run IDs. Return only fixed-status JSON, not raw logs or protected files. Build/static logs live under a unique `output/design-studio-20261205/operator-validation-<timestamp>/`. `build-validation.json` is written after build success, and `operator-validation.json` is written only after database and browser receipts pass independent checks. If interrupted, stop and reconcile those receipts; do not rerun the block blindly or overwrite evidence.

### Retained-run continuation for the final rollback check

Run `f9246640fd8449ce98b96a2ef4383bb7` established the restricted PostgreSQL 17 identity and passed 33/34 checks, stopping only at `standalone_migration_failure_rolls_back_ddl`. Its build receipt records candidate `a2vQ5c7N_Dsh-Var2ItOc`. The original failed receipt and both schemas remain unchanged.

The runner now closes completed primary-store pools before creating scratch connections and records bounded rollback substep/SQLSTATE metadata. The discarded original error cannot establish the exact cause; no connection-limit increase or failed-check waiver was used. A narrow continuation validates the existing build receipt, the old run's exact failure/check pattern, all five current migration hashes, matching disposable resource receipts and retained schema owners. It reuses the 33 passing results with an explicit prior-receipt hash, creates only a fresh scratch schema, and actually reruns the failed rollback check. It then continues to the browser harness and final receipt:

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\design-studio\operator-validation.ps1 -ApprovedValidation -ResumePostgresRun 'f9246640fd8449ce98b96a2ef4383bb7'
```

This does not rebuild, recreate primary fixtures, edit old results, delete old schemas or modify production. A new failure stops for inspection; do not repeat the continuation blindly.

Continuation `6e8da03414694fcca9ec79c6316cf8a0` recorded the expected injected SQLSTATE `22012` and failed specifically at `design_absence`. Inspection then identified the assertion bug: `LIKE 'Design%'` counted baseline migration 001's existing `DesignProject` table. The assertion now queries the five exact 006 table names plus `DesignProject`, requires all five 006 tables absent, and requires `DesignProject` retained. Regression tests derive the five names from the actual 006 SQL and reject every surviving 006 table or missing baseline table. Both earlier runs remain unchanged. Use the original run ID in the guarded continuation command above so the 33 original passes retain their direct provenance.

### Browser-only continuation after PostgreSQL acceptance

Run `68ce7c709a344981b6dcdf54c0690d20` passed all 34 PostgreSQL checks, retaining the provenance of the original 33 passes and fresh successful Body/Design rollback checks. Its rollback catalog contains only baseline `DesignProject`, as required.

Browser run `9a391f96a84e4817bced32279f53f918` then passed all three security/session scenarios but timed out in the creative scenario at all viewports. No infrastructure errors occurred. The creative spec used exact labels for nested selects, whose label text includes option descendants in the installed Playwright selector implementation. `Conversion`, `Add saved design` and `Saved sheets` selectors now match their label prefixes. Fixed allowlisted stage annotations were added; no timeout was increased and no application source was changed.

Once the prior terminal command has returned, continue only browser acceptance using the verified build and PostgreSQL receipt:

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\design-studio\operator-validation.ps1 -ApprovedValidation -PostgresAcceptanceRun '68ce7c709a344981b6dcdf54c0690d20'
```

The wrapper verifies build and database receipts, repeats only the read-only identity gate, then runs the six browser checks in a fresh retained browser schema. It does not rebuild or rerun the 34 database checks. Final combined validation is recorded only if the new browser evidence passes.

## Block 2 — Fedora migration and Windows cutover

Actual Block 1 completion: `operator-validation.json` is `VALIDATION_PASSED` at `2026-12-05T22:08:09.121Z`, candidate `a2vQ5c7N_Dsh-Var2ItOc`, 60 mocked + 2 runtime + 34 PostgreSQL + 6 browser checks, 102 recorded passes/0 failures. Browser run `0bfec4af95ac427b9446cf57b2d85854` passed all six checks at safe stage `complete`, with zero infrastructure errors. This is mock-OIDC/disposable acceptance. The production runtime identity/TLS gate passed during agent inspection; the subsequent Fedora subprocess launch returned `FEDORA_OPERATOR_COMMAND_FAILED`, so no backup or migration was submitted by that attempt. Continue in the interactive operator context below without rerunning Block 1.

Run only after the integration owner has inspected Block 1's actual receipts. The existing Tailscale operator path was reachable in this session: `aibry-fedora-direct` with `HostName=100.93.40.10`. This is the same access mechanism used by the successful 005 activation. The legacy LAN `fedora-garage` alias is not used as the only reachability test.

The migration adapter performs all backup/DDL work inside the Fedora operator context, using the existing rootless `taskmaster-db`, administrative database connection and `SET ROLE midnight_ink_migrator`. Windows remains the application/release host. It checks runtime database identity/TLS/no-CREATE, remote database/role/baseline state, current validation/SQL hashes, and absent 006 tables before backup or migration. It creates a protected timestamped custom-format dump and verifies full archive readability/checksum before applying the exact reviewed standalone SQL once. An attempt receipt prevents blind resubmission. Post-catalog checks require 5 tables, 39 columns, 11 indexes, 27 explicit p/f/u/c constraints, the deferred owner/revision FK and data-only application privileges. Existing budget records and all prior data remain.

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
$ErrorActionPreference = 'Stop'
foreach ($dsMode in '--inspect', '--migrate', '--verify') {
    & node --import tsx scripts/design-studio/operator-migrate-006.mjs $dsMode
    if ($LASTEXITCODE -ne 0) { throw "Stopped at migration step $dsMode; preserve receipts and report the fixed status." }
}
foreach ($dsMode in '--prepare', '--preflight', '--deploy', '--rollback-preflight') {
    & node --import tsx scripts/design-studio/operator-release.mjs $dsMode
    if ($LASTEXITCODE -ne 0) { throw "Stopped at release step $dsMode; preserve receipts and report the fixed status." }
}
```

Do not run dated manifests or app-ID-30 helpers. The adapter imports the unchanged v9 same-handle native RPC and existing `switchBuild` state machine. It pins candidate/receipts/tools, verifies the prior live build and previous runtime rollback bytes, checks fresh PostgreSQL readiness and exact PM2/listener ownership, and requires quiescence and prior-process exit before cutover. Original `.next`, server and environment-helper bytes are preserved. An uncertain RPC result stops for evidence reconciliation; there is no blind mutation retry.

The final `--rollback-preflight` is read-only. It does not roll back a successful deployment. On a failure, inspect `output/design-studio-20261205/release/deployment.json` and fixed status; do not repeat `--deploy`. Existing v9 recovery behavior applies. A later authorized `--rollback` restores the prior application/runtime while retaining additive database tables and new data.

## Independent verification and retained receipts

After cutover, the integration owner independently checks public/local build identity, static bytes, `/login`, `/design`, `/body-studio`, unauthenticated private API denial, current listener ownership, database readiness and provider configuration without image requests. Real signed-in AIBRY ID behavior and measured printer calibration must be reported separately from mock-OIDC/disposable tests.

Receipts are `output/design-studio-20261205/{source-manifest.json,build-validation.json,operator-validation.json,migration-006-inspection.json,migration-006-attempt.json,migration-006.json}` and the `release/` manifest/deployment/rollback artifacts. The protected database dump lives on Fedora under `/home/aibry/.local/share/aibry/postgres-checkpoints/midnight-ink-006-<timestamp>/`. Archive readability is not a restore-drill claim.

No canonical Garage memory update is applied automatically, and Otis is not invoked.
