# Isolated browser acceptance — operator preparation

The automated harness was prepared 2026-11-22 and later executed twice: browser runs `124619932d9f4c349da67b673f15a2d2` and `79dde680b5864793a0475f1af0bb2f91` stopped in `browser_checks`; schemas and evidence were retained, with no cleanup. Chromium was subsequently installed. A separate manual-preview mode was prepared via direct Garage Admin file bridge changes on 2026-11-26 and **has not been run or statically validated by a remote shell**. Canonical source baseline is main `ab68f7c`, feature `5cbffb3`, with operator-run PostgreSQL acceptance 26/26 PASS in run `603f0f0ad0984a8f92c167f22026c5b5`. Production Body Studio is not deployed. Existing retained schemas and receipts are never modified by either mode.

## Manual browser preview (without Playwright)

Manual preview is an operator-controlled mode of the existing isolated acceptance launcher. It does not execute automated browser tests. The operator must start it from the Windows account that owns the protected test credential, and must keep PowerShell open during use.

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\body-studio\operator-browser-acceptance.ps1 -ApprovedManualPreview
```

The script validates protected DPAPI credentials and both infrastructure receipts, opens a fresh connection to verify the restricted PostgreSQL 17 target, rejects occupied ports, creates a **new** `test_bs_browser_<runId>` schema, applies the three baseline migrations, deterministic seed and standalone staged Body Studio SQL, copies an allowlisted source snapshot into a fresh evidence directory, and starts only its own test app and generated-key mock OIDC on `127.0.0.1:3117` and `127.0.0.1:3227`. The application runs in development mode. This is intentionally not a production/authentication acceptance result.

Only after the terminal reports `MANUAL_PREVIEW_READY`, open **http://localhost:3117/body-studio** in Firefox or Chrome on the same Windows machine. Select the fake **Alice** or **Bob** account at **Mock AIBRY ID**, then create a project, import only synthetic/non-sensitive images, test artwork placement and exports, and check save/reopen. Avoid real personal images because data and exported artifacts are **retained** for debugging until an explicitly approved cleanup. Existing live sessions and production data are never used.

When finished, return to the original PowerShell terminal and press **Enter**. On a clean stop, expect `MANUAL_PREVIEW_CLOSED`; only the owned app/issuer child processes are shut down. The new disposable schema, copied source, images and evidence remain. If startup fails, capture the fixed status JSON, do not retry automatically or force-kill unrelated listeners, and inspect the prior run's process ownership. Ctrl+C and unexpected terminal termination may produce an unclean stop; check ports 3117 and 3227 before future attempts.

Use **one** approval switch at a time: `-ApprovedManualPreview` for manual use, or `-ApprovedBrowserAcceptance` for automated Playwright. Never run `npm run dev` against the live worktree for this purpose, and never modify production PM2, AIBRY ID, .env, Docker, or the retained acceptance schemas to make preview work.

## Isolated compiler fix, 2026-11-26

Manual preview run `8593a61c84b144c8ac46bce09d7a4d05` reported `MANUAL_PREVIEW_READY`, but the login, dashboard, and Body Studio routes all returned HTTP 500. Its retained Next.js log identified Turbopack's `Could not find the Next.js package (next/package.json)` when resolving from the staged source across the test-only `node_modules` junction. The missing `build-manifest.json` was downstream fallout.

The owned test service now explicitly requests **Webpack** for its Next.js development custom server, without modifying production `next.config.ts` or expanding Turbopack's filesystem root. The acceptance runner also checks `/login` through the exact owned loopback app listener before reporting preview readiness or starting automated browser checks. An HTTP 500 now stops startup rather than reporting a misleading `MANUAL_PREVIEW_READY`. This change affects **future** isolated runs, not the currently running process or its immutable copied source. Do not patch the retained source copy or delete its build output.

Validate TypeScript, ESLint, offline guard tests and PowerShell syntax in the repo; then stop only the original owned preview from its operator terminal. Confirm ports 3117 and 3227 are vacant before initiating a **new** approved preview with a unique schema. No claim of runtime fix is made until the new preview actually serves `/login` and `/body-studio`. Keep all previous schemas and evidence, and do not touch PM2 or production.

## Proposed operator command

From the authorized Windows account that can decrypt the existing protected credential, in the repository root:

```powershell
.\scripts\body-studio\operator-browser-acceptance.ps1 -ApprovedBrowserAcceptance
```

This is mutation enabled. Do not invoke it as a static check. The switch acknowledges the already approved disposable environment, fresh schema, synthetic writes and owned browser processes. It does not approve production changes or backup/restore.

Prerequisites: Node 24, installed lockfile dependencies, installed matching Playwright Chromium, existing operator receipts and DPAPI `private/test.dpapi.xml`, accessible disposable PostgreSQL through `127.0.0.1:55439`, and unused ports 3117/3227. The wrapper never installs dependencies/browsers, starts Docker, changes permissions, or loads a repository `.env`. If the context cannot decrypt or reach the target, stop and run only in the authorized operator session. Do not paste credentials.

## Exact resources and retained evidence

Each invocation generates a new 32-hex run ID and exactly one schema `test_bs_browser_<runId>` owned by restricted `mi_bs_test`. Both receipts and independent SQL identity/role/version/marker checks must pass before CREATE. Collision or unexpected schema owner stops the run. The baseline's three migrations and deterministic lesson seed run through the established migration runner. The complete staged `004_body_studio.sql` is sent on a dedicated schema-scoped connection outside any enclosing transaction; its BEGIN/COMMIT remains intact.

New local files live under the approved run directory's `evidence/browser-acceptance-<runId>/`: source copy, independent `.next-body-studio-browser`, data, synthetic-fixture/download directories, manifest, append-only event snapshots, safe results and Playwright output. Only allowlisted source trees/configuration are copied; symlinks and environment/private files are rejected. Installed `node_modules` is linked as dependencies only. No existing production build or data directory is selected. Source, staged configuration, migrations, artifact policy and operator receipts are hashed. Database schema OID/name/owner and operator-attested Docker resource IDs are recorded without Docker access.

The app binds `127.0.0.1:3117` with browser origin `http://localhost:3117`; generated-key mock OIDC binds `127.0.0.1:3227`. Both sockets must be vacant, then the run starts and verifies only its own child PIDs and ownership headers. Existing listeners are rejected. Separate mock Alice/Bob accounts and sessions exist only in the new schema. No real AIBRY ID provider or image provider is contacted. The issuer receives no database/session credentials. Session-expiry testing uses a guarded helper restricted to mock identities in the exact manifest schema.

The app runs in **Next development mode** because existing authentication intentionally forbids HTTP mock OIDC in production mode. This tests actual UI/API/authentication implementation with a mock issuer; it is not production authentication, production build, or production runtime acceptance. The production configuration is unchanged.

All schemas, synthetic images, downloads and evidence remain after success or failure. Only children spawned by this invocation are stopped; no schema DROP, retained-run deletion, Docker operation, network change or cleanup is performed. A timeout stops the owned runner; stdin closure signals its owned services. Inspect retained process evidence after abnormal termination before any new attempt. Cleanup requires separately reviewed exact schema and path scope; do not reuse automatic legacy fixture teardown.

## Checks and privacy

Two deterministic browser scenarios run serially at desktop 1440×900, tablet 834×1112 and mobile 390×844, with no retries. They cover creative workspace operations, immutable photo/artwork bytes, region/layer transforms and masks, undo/redo, persistence/revisions, prompt approval/original mode, unavailable generation, two-owner HTTP and asset/export denial, expired sessions, logout and restoration. Synthetic asymmetric rasters test decoded dimensions, alpha, orientation, composite pixels and mirrored linework. Mathematical calibration is tested; **physical print accuracy remains NOT VERIFIED** without a measured printed page.

HTTP and WebSocket origins are restricted to these two endpoints. Screenshots, traces, video, HTML reports, storage-state capture and raw child logs are disabled. A safe reporter emits only hashed checks, viewport, status and timing. Playwright also has an automatic error-context writer: an explicit run-only preload replaces its content with fixed text before disk writes, including framework teardown failures. Both offline tests and runner preflight check the installed writer contract; changes stop execution. The policy does not alter installed dependencies or the browser process. This protection is specific to the installed Playwright writer and must be re-reviewed on upgrades. Safe test wrappers sanitize errors; no credentials, callback codes, session cookies or raw driver errors are serialized.

The dedicated spec uses `.acceptance.ts`, deliberately outside ordinary Playwright `.spec` discovery. The dedicated configuration contains no webServer/globalSetup/globalTeardown and cannot attach to an existing service. Never invoke the spec/config directly as a substitute for the guarded wrapper.

## Static validation commands

```powershell
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/eslint/bin/eslint.js .
node node_modules/vitest/vitest.mjs run tests/body-studio-browser-guard.test.ts tests/body-studio-browser-offline.test.ts --configLoader native --pool=threads
node --check scripts/body-studio/browser-artifact-policy.mjs
git diff --check
```

PowerShell syntax validation uses `System.Management.Automation.Language.Parser.ParseFile` only, never dot-sourcing the wrapper. Native Vitest config loading avoids the restricted Windows child-process bundling path. Static success is not browser acceptance. No physical printer, live provider, production authentication, backup/restore, or browser behavior is claimed by preparation.

Preparation results (2026-11-22): TypeScript exit 0; repository-wide ESLint exit 0; 85 offline tests in two files PASS; PowerShell parser PASS; artifact preload `node --check` exit 0; `git diff --check` exit 0. Initial default Vitest bundling was blocked by `spawn EPERM`; the explicit native loader/thread configuration passed. Some shell launches were blocked by `CreateProcessAsUserW failed: 5`; subsequent individual permitted launches completed. No security or permission settings changed. No runtime acceptance command was executed.

## Design Studio 2.0 acceptance mode — 2026-12-05

The existing operator wrapper now also accepts exactly one opt-in Design Studio mode:

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\body-studio\operator-browser-acceptance.ps1 -ApprovedDesignStudioAcceptance
```

Run this in the same authorized Windows account that owns the protected disposable credential. It repeats the unchanged receipt/SQL identity gates, requires vacant3117/3227 listeners, retains a new test_bs_browser_<runId> schema, and starts/stops only its own loopback mock issuer/app/browser children. No production, Docker, credential, cleanup or paid-provider operation is included. Do not combine it with either legacy switch.

In this mode the harness installs baseline001–003 and standalone004, then reviewed006 using prepareDesignAcceptanceSql. The sole test SQL adaptation replaces the final GRANT recipient midnight_ink_app with existing restricted mi_bs_test; original and derived digests are recorded. It does not create/change roles. The exact SQL still uses its own BEGIN/COMMIT. The real production SQL is unchanged.

The same dedicated Playwright configuration selects design-studio.acceptance.ts for this explicit mode. Two synthetic scenarios run at desktop/tablet/mobile (six results total): local upload with immutable original and alpha; save/reload/private library; threshold/edge stencil and300DPI PNG dimensions; flash save/reopen; direct Body Studio transfer and updated artwork preserving placement transforms; two-owner asset/design/sheet denial, same-origin mutations and expired sessions. There are no external image generation calls. Existing artifact redaction, fixed-error reporting, no retries/screenshots/video/trace, network allowlist and schema/evidence retention remain unchanged.

Success is BROWSER_ACCEPTANCE_PASSED with runId, phase, schemasRetained=true and cleanupRun=false. Inspect results.json under the corresponding retained browser-acceptance-<runId> directory: mode must be design-browser-acceptance, migrationHashes must include006, and browserSummary must contain all six passed checks with zero infrastructure errors. This is mock-OIDC development-mode acceptance; real AIBRY ID, production build/runtime and measured physical printing remain separate.

Preparation validation: TypeScript and focused ESLint returned no diagnostics; existing86 browser offline/guard tests passed; PowerShell parser returned no errors. The mutation-enabled Design browser wrapper has not been executed by this preparation.
