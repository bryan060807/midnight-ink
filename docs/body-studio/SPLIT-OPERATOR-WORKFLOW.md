# Split-operator acceptance handoff

2026-11-22 approved TCP repair addendum: follow TCP-PROXY-REPAIR.md for the separately approved access network/proxy only. Bootstrap was operator-reported successful, but its check covered requested HostConfig.PortBindings, not effective publication or Windows reachability. The first Codex read-only verifier returned connection_refused. Do not rerun bootstrap or change PostgreSQL. After operator repair success, run only the read-only identity gate before any further acceptance work.

2026-11-22. The operator has approved the exact manifest in DISPOSABLE-ENVIRONMENT-PROPOSAL.md and reports Docker works in their interactive PowerShell session. Codex must not retry Docker access, alter permissions, start services or expand that approval. No new resource names or credentials are introduced by this handoff.

## Step 1 — operator bootstrap in the existing authorized session

Use the same Windows account that will retain the DPAPI credentials. No elevation or execution-policy bypass is requested. Do not enable a transcript or paste credentials/logs into chat.

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\body-studio\operator-bootstrap.ps1 -ApprovedBootstrap
```

The script performs the approved proposal's first four steps in order: verify local Linux/amd64 engine and resource-name/port collisions; create only the new protected directory and test credentials; prepare the protected bootstrap SQL; pull the exact approved digest and create the dedicated network/container. It then waits for in-container TCP readiness and validates container/network/image/mount/limit settings and requested loopback bindings before writing a nonsecret receipt. It does not establish effective Windows port publication. It runs no application, schema migrations, acceptance fixtures, cleanup or production operations.

Unchanged target: container midnight-ink-bs-pg-acceptance-20261121; network midnight-ink-bs-net-20261121; database midnight_ink_body_studio_test; roles mi_bs_admin/mi_bs_test; image docker.io/library/postgres@sha256:9d4105e2fcb1308961d4ee01f0ebc14fdd0497b11243982a4a0935fdb1a8f8dc; marker b253861e-7b07-4c1f-a503-7c8c3d2168ad; endpoint 127.0.0.1:55439; run path C:\Users\bryan\aibry\projects\.validation\midnight-ink-bs-acceptance-20261121.

Success prints BOOTSTRAP_RESOURCE_CHECKS_PASSED and writes evidence\operator-bootstrap-receipt.json under the run directory. Report that status to Codex. Do not stop/restart the container: stopping discards its tmpfs database. Keep the same session/account available for later operator steps.

On failure, stop and report the fixed failure status. Do not rerun bootstrap, delete a collision, change ACLs, recreate resources, broaden network binding, or print bootstrap SQL/native logs. Partial resource creation is possible; preserve it for scoped diagnosis. No automatic cleanup/retry is implemented.

## Step 2 — Codex read-only identity gate after the bootstrap report

Only after the operator reports success, Codex will attempt:

```powershell
& .\scripts\body-studio\verify-test-database.ps1
```

This uses the fixed private\test.dpapi.xml path and launches a clean-environment child containing only the test URL and basic runtime variables. The password is never a command argument, global environment change, output value or .env file. The Node verifier performs at most the bounded connection/SELECT/transaction-control operations documented below. It imports no fixture and invokes no Docker/lifecycle command.

It validates the fixed receipt and exact endpoint, then connects with mi_bs_test and opens BEGIN READ ONLY. It requires exact database/current-user/session-user, PostgreSQL major 17/server port 5432, read-only transaction state, admin-owned identity marker/purpose and restricted role flags; it finishes with ROLLBACK. No schemas, tables, image rows, migrations or test records are created. The wrapper bounds its child to 20 seconds and reports fixed categories without raw driver errors or credentials.

Success reports READ_ONLY_DATABASE_IDENTITY_PASSED with databaseAcceptance=not-established. Docker receipt evidence is explicitly operator-attested; Codex does not independently verify the engine.

If Codex cannot read/decrypt the credential or reach loopback, **do not copy the credential to a broadly readable location, change its ACL, export a plaintext URL, or change DPAPI ownership**. The operator instead runs the same verify-test-database.ps1 command in the original account and reports its fixed JSON output. This distinguishes protected-file/decryption/child-process/network/auth/identity failures. Execution-policy failure should be reported without bypassing policy.

## Step 3 — approved database and browser acceptance after identity passes

2026-11-22 preparation update: operator reports all infrastructure and read-only identity gates passed. POSTGRES-ACCEPTANCE-RUNNER.md now provides the reviewable operator-postgres-acceptance.ps1 command for database tests only. The runner repeats receipt/SQL identity checks before any schema mutation. Browser and cleanup are explicitly excluded from this preparation step; do not interpret the broader future sequence below as permission to run them now.

The bootstrap and verifier deliberately do not run the full test suite. A fresh matching receipt and SQL identity pass are required before every mutation-enabled harness launch. If Codex access succeeds, continue the approved guarded fixture/database/browser work locally. If access remains blocked, prepare the same guarded test harness for execution by the operator in the authorized session; do not relax protections.

The acceptance harness must install baseline migrations in recorded random schemas, apply staged 004_body_studio.sql outside any surrounding transaction with its standalone BEGIN/COMMIT intact, and cover catalog constraints, real two-owner persistence/revision recovery, quotas/concurrency, image/reference retention/cascades, account export/reset and failure rollback. Then launch an isolated source copy without .env files on the approved loopback app/mock-issuer ports 3117/3227, using synthetic assets and explicit test-only settings. Do not run npm test/e2e unchanged as a substitute: existing launchers lack the Body Studio installation and guarded target checks.

Real PostgreSQL/browser tests are NOT YET RUN. A successful bootstrap, pg_isready or read-only identity gate is not database acceptance. Browser mock-issuer evidence is not live AIBRY ID acceptance. No physical-print accuracy is claimed without a measured print.

## Cleanup stays operator-managed

The original exact cleanup scope remains in DISPOSABLE-ENVIRONMENT-PROPOSAL.md. Use recorded engine/container/network IDs and validate them from the authorized operator session before any removal. Codex will not issue Docker cleanup calls. Keep the container running during testing; retain evidence and isolated build/download artifacts. No prune, shared resource change, production operation or additional approval is implied.
# Dedicated browser harness preparation

After the operator-verified 26/26 PostgreSQL run `603f0f0ad0984a8f92c167f22026c5b5`, use the separately guarded [browser harness instructions](BROWSER-ACCEPTANCE-HARNESS.md) for the proposed next operator step. Preparation has not executed that step. The wrapper repeats receipt/SQL identity checks, creates a fresh retained browser schema, starts only owned loopback services, and does not invoke legacy automatic schema teardown. Production remains excluded.
