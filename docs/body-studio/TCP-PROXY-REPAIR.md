# Approved operator TCP proxy repair

2026-11-22. **Prepared, not executed.** Codex has not executed Docker, changed networking, connected to PostgreSQL, run cleanup, or run migration/application fixtures in this task. The original PostgreSQL container, tmpfs data, credentials and internal-only membership must remain unchanged.

## Ordered operator commands

Use the existing authorized PowerShell session. No elevation, execution-policy bypass, service startup or permission changes:

```powershell
Set-Location -LiteralPath 'C:\Users\bryan\aibry\projects\midnight-ink'
& .\scripts\body-studio\operator-network-repair.ps1 -ApprovedNetworkRepair
```

The named repair is already approved. Do not rerun bootstrap. On success report NETWORK_REPAIR_CHECKS_PASSED. On failure report only NETWORK_REPAIR_STOPPED phase=...; preserve receipts/partial resources, do not rerun automatically, and do not paste logs, inspect output or credentials.

After successful connectivity, proceed **only** to the existing read-only gate:

```powershell
& .\scripts\body-studio\verify-test-database.ps1
```

Codex can attempt that verifier after the operator success report. If its redirected child, protected credential or loopback access is blocked, the operator uses the same verifier in the original account. Do not change ACLs, export plaintext credentials, broaden bindings or substitute an endpoint. A fixed identity pass is not database acceptance. No migrations, schemas, browser processes or fixtures belong to this repair step.

## Exact repair resources

| Item | Scope |
| --- | --- |
| Existing PG | midnight-ink-bs-pg-acceptance-20261121, ID/image from bootstrap receipt; exclusively on midnight-ink-bs-net-20261121 |
| New access network | midnight-ink-bs-access-20261122, dedicated non-internal bridge |
| New proxy | midnight-ink-bs-proxy-20261122 |
| Label on both new resources | com.aibry.acceptance=b253861e-7b07-4c1f-a503-7c8c3d2168ad |
| Versioned image source | docker.io/alpine/socat:1.8.1.3; operator resolves one Linux/amd64 descriptor, records it and pulls/creates only docker.io/alpine/socat@sha256:... |
| Networks | Proxy primary access network with gw-priority=1; original internal network with gw-priority=0; PG membership unchanged |
| Mapping | requested AND effective 127.0.0.1:55439 -> proxy 15432/tcp; no other wildcard/LAN/IPv6 publication |
| Forwarding | TCP4-LISTEN:15432,reuseaddr,fork -> validated PG internal IPv4:5432,connect-timeout=5 |
| Hardening | UID:GID 65534:65534, cap-drop ALL, no-new-privileges, read-only root, no mounts/devices/custom credentials; log-driver none and no socat -v/-x |
| Bounds | memory 64 MiB, 0.25 CPU, pids 64, restart=no, no auto-remove |

The [publisher lists the versioned image](https://hub.docker.com/r/alpine/socat/tags). No digest is invented here: the operator script resolves/records the actual Linux/amd64 descriptor before creating resources. Codex makes no Docker manifest calls. Pinned image cache may be added and is retained; no shared image prune/removal.

The proxy forwards protocol traffic without inspecting it and has no database credentials in its configuration. PG is never attached to the access network. Missing gateway-priority support, incompatible image behavior or read-only runtime failure stops the script; no hardening fallback is automatic.

## Preflight, invariants and receipts

- Validate ordinary evidence paths and fixed bootstrap receipt: marker, engine ID, original IDs/names, pinned PG image, endpoint, database and role.
- Inspect running PG configuration/environment, image ID, resource bounds, mounts/tmpfs, labels, requested binding and absence of effective PG publication. Require exactly its original network, whose sole member is PG before repair. Check final in-container TCP readiness without SQL/credentials.
- Hash PG Config/HostConfig/mounts/network endpoint/PID/StartedAt/RestartCount, then require that same fingerprint after repair. This detects changes during the repair; it does not prove historical state before the receipt.
- Require unused new names, absent repair receipts, and a successful temporary loopback bind on 55439. A probe reserves no port; proxy start must still succeed.
- Resolve and record digest, pull by digest, reject image volumes/ONBUILD, and revalidate original engine/PG before creation.
- Create the access network, create the stopped proxy on it, connect **only the new proxy ID** to the original internal network, then start **only that proxy**.
- Validate exact two-network membership/primary route, hardening, resource bounds, labels and requested/effective mapping. Original internal network must contain exactly PG and proxy; access network only proxy.
- Require a Windows loopback handshake and a bounded proxy-to-PG TCP connection with no SQL/credentials. Revalidate engine/PG/proxy before success.

Under the existing run's evidence directory:

- operator-network-repair-attempt.json records nonsecret digest and resource IDs as obtained. It remains on failure, prevents automatic rerun, and is never silently overwritten on a later invocation.
- operator-network-repair-receipt.json is written only after complete checks. It includes IDs, source tag, digest/image ID, PG fingerprint/IP, isolation/connectivity results, timestamp and proxy-only cleanup scope.

The original bootstrap receipt is unchanged. Receipts are operator-attested evidence; Codex does not independently verify Docker. No password or environment dump is recorded.

## Requested binding versus effective publication

The bootstrap checked HostConfig.PortBindings: **requested** bindings. BOOTSTRAP_RESOURCE_CHECKS_PASSED did not establish effective Docker publication, Windows reachability or authenticated PostgreSQL access. An internal-only network can retain the request while NetworkSettings.Ports has no effective mapping. The subsequent Codex read-only verifier returned connection_refused.

Do not alter PG's requested configuration. Repair preflight requires its effective publication to be empty. The proxy is checked separately using NetworkSettings.Ports AND a Windows TCP handshake. Neither transport evidence nor pg_isready replaces the read-only database identity verifier.

## Explicit proxy-only cleanup (not executed)

When operator-directed cleanup is intended:

```powershell
& .\scripts\body-studio\operator-network-repair-cleanup.ps1 -ApprovedProxyCleanup
```

This requires a complete validated repair receipt and current engine/ID/name/label/image/configuration matches. It checks PG unchanged/internal-only and no unrelated network members, stops/removes only the exact recorded proxy ID, verifies the access network is empty and PG unchanged, then removes only that access network ID.

It never stops/restarts/disconnects/recreates/removes/reconfigures PG or its original internal network. It deletes no credentials, evidence, volumes or image cache and issues no prune. Partial/stopped/drifted resources fail closed: preserve the attempt receipt and obtain bounded operator inspection plus a concrete scoped recovery command. No cleanup has been executed.

This proxy-only cleanup must precede any separately directed original full-environment teardown. Original PG teardown remains outside this repair task; keep its tmpfs database running during connectivity and identity checks.

## Verifier output and static-validation limits

The wrapper now redirects/drains stdout and stderr, waits for child exit within 20 seconds, checks the fixed JSON against the exit code and reconstructs only allowlisted output. Raw stderr and unexpected/extra stdout are never printed. Hidden-console inheritance no longer determines whether the Node result is visible. Codex may still reject redirected process creation; that reports a fixed child-process category rather than weakening controls.

PowerShell parsing and mocked guard tests validate syntax/decision paths only. They do not establish engine flag support, resolved digest, proxy runtime behavior, effective publication, real connectivity or PostgreSQL acceptance. Runtime checks are operator-managed.

Preparation checks executed: Parser.ParseFile reports zero syntax errors for all six scripts in scripts/body-studio (including the pure guard test); node --check scripts/body-studio/verify-test-database.mjs exits 0; git diff --check exits 0. The pure network-repair-guards.test.ps1 run passes 16 in-memory tests with Docker invocation overridden to throw and no network/database/credential access. Cases cover valid configurations, PG restart/network/binding/mount drift, and unsafe proxy privilege/filesystem/network/logging/publication settings. These are mocked guard results, not PostgreSQL or operator repair results. The verifier's redirected-process behavior has been statically reviewed but not exercised against the database in this task.
