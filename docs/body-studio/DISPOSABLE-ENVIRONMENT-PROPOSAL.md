# Disposable PostgreSQL acceptance proposal

2026-11-22 port-validation correction: the original bootstrap validated requested HostConfig.PortBindings, not effective NetworkSettings.Ports or Windows connectivity. Its success status alone does not prove host publication. Follow the separately approved TCP-PROXY-REPAIR.md; do not change/restart PostgreSQL. Proxy-only cleanup must precede any later original full teardown and does not authorize PG teardown during this repair step.

2026-11-22 execution update: the operator has approved this exact manifest. Docker lifecycle operations are now operator-managed in their existing authorized PowerShell session; Codex must not retry Docker access. Follow SPLIT-OPERATOR-WORKFLOW.md and its operator-only bootstrap script. The historical discovery/proposal below remains intact; resources and safeguards are unchanged. No successful bootstrap or database acceptance has yet been reported.

Prepared 2026-11-21. **PROPOSAL ONLY: none of the lifecycle commands below have been executed.** This document is the only repository change in this planning task. Existing implementation, SQL, configuration and worktree changes are preserved.

## Read-only discovery

- Docker CLI 29.7.2 Windows/amd64 is installed. Selected context is desktop-linux; endpoint is npipe:////./pipe/dockerDesktopLinuxEngine. Client inspection works; server version, container inventory and cached-image listing fail with permission denied. Docker engine state/capacity and resource collisions are UNKNOWN.
- com.docker.service reports Stopped. This does not establish Docker Desktop engine state. No service was started or changed.
- wsl.exe exists; status/distribution enumeration returns Wsl/EnumerateDistros/Service/E_ACCESSDENIED. No distribution changed or started.
- Podman and nerdctl were not found on PATH. No runtime install is proposed.
- Port availability is NOT VERIFIED: the terminating-error listener query failed with `Access to a CIM resource was not available to the client.` Recheck with the actual loopback bind probes below immediately before approved creation; a successful probe reserves no port.
- Registry-only `docker manifest inspect postgres:17 --verbose` succeeded without engine access or image pull. Linux/amd64 descriptor: sha256:9d4105e2fcb1308961d4ee01f0ebc14fdd0497b11243982a4a0935fdb1a8f8dc. Its image annotation reports PostgreSQL 17.12. Pin this descriptor rather than a floating tag.
- Existing fixtures require TEST_DATABASE_URL, a database name with underscore-separated test, and CREATE SCHEMA privilege; they apply baseline migrations/seeds and later DROP their generated schema CASCADE. The helper is not safe to invoke before approval. It does not install the optional Body Studio SQL.

**Feasibility:** a dedicated local container is a suitable proposed target, but creation is currently blocked by engine access. Use a permitted existing operator session. Do not change Docker group membership, pipe ACLs, daemon settings, Windows permissions on existing resources, or start the shared engine under this approval. If engine startup is necessary, stop and obtain separate authorization.

## Exact proposed resource manifest

| Resource | Proposed value/scope |
| --- | --- |
| Docker context | desktop-linux explicitly on every command; never switch the user's global context |
| Container | midnight-ink-bs-pg-acceptance-20261121 |
| Image | docker.io/library/postgres@sha256:9d4105e2fcb1308961d4ee01f0ebc14fdd0497b11243982a4a0935fdb1a8f8dc, platform linux/amd64 |
| Dedicated network | midnight-ink-bs-net-20261121; new internal bridge; no existing container attached |
| Published database port | 127.0.0.1:55439 -> container 5432/tcp; no wildcard, LAN or IPv6 publication |
| Dedicated database | midnight_ink_body_studio_test |
| Bootstrap admin | mi_bs_admin; newly generated password; container bootstrap only; never supplied to fixtures/application |
| Test role | mi_bs_test; newly generated distinct password; LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS; connection limit 12 |
| Test-role grants | CONNECT, CREATE, TEMPORARY on this database; owns only schemas/objects it creates; not database owner |
| Identity marker | proposed UUID b253861e-7b07-4c1f-a503-7c8c3d2168ad in bootstrap-owned acceptance_guard.identity, readable but not writable by test role |
| PGDATA | /var/lib/postgresql/data, dedicated 2 GiB tmpfs; no named/anonymous production volume or data-directory bind |
| Resource limits | container memory 3 GiB, 2 CPUs, shared memory 256 MiB, max_connections 24; not a hard host-disk quota |
| Restart behavior | no automatic restart, no auto-removal; stopping destroys tmpfs database contents; never restart/reinitialize blindly |
| Label | com.aibry.acceptance=b253861e-7b07-4c1f-a503-7c8c3d2168ad on new container/network |
| New host run directory | C:\Users\bryan\aibry\projects\.validation\midnight-ink-bs-acceptance-20261121; must not already exist |
| Protected subdirectory | private; inherited ACL disabled on this newly created directory; current operator SID + SYSTEM only; DPAPI credentials bound to that Windows user/machine |
| Temporary bootstrap plaintext | private\secrets\admin.password and private\bootstrap.sql; restrictive ACL; mounted read-only; removed with approved cleanup; secrets remain readable to the authorized host/Docker admin |
| Encrypted credentials | private\admin.dpapi.xml and private\test.dpapi.xml; no repository .env file |
| Evidence | evidence subdirectory; safe IDs/hashes/counts/test outcomes, synthetic downloads only; no raw environments, passwords, session traces or client images |
| Browser ports | loopback 3117 isolated app; loopback 3227 generated-key mock issuer; verify both before use |

No production database URL, volume, network, role, app config or credentials will be read or reused. The new network and image cache are additions to the local Docker engine, not changes to existing named resources. Image cache remains after cleanup; no image pruning is proposed. An internal bridge plus loopback publication must be inspected/tested after creation; if Desktop cannot support the planned connectivity, stop rather than broadening exposure.

## Approval-gated creation commands (not executed)

Run only after approving this exact manifest and obtaining normal permitted Docker access. PowerShell command examples assume execution from the Midnight Ink repository. Native-command failures must terminate the procedure; never continue after a failed creation/bootstrap.

### 1. Revalidate the engine and names without mutation

```powershell
$ErrorActionPreference = 'Stop'
$bsContext = 'desktop-linux'
$bsContainer = 'midnight-ink-bs-pg-acceptance-20261121'
$bsNetwork = 'midnight-ink-bs-net-20261121'
$bsMarker = 'b253861e-7b07-4c1f-a503-7c8c3d2168ad'
$bsRun = 'C:\Users\bryan\aibry\projects\.validation\midnight-ink-bs-acceptance-20261121'
$bsImage = 'docker.io/library/postgres@sha256:9d4105e2fcb1308961d4ee01f0ebc14fdd0497b11243982a4a0935fdb1a8f8dc'
function Assert-BsExit { if ($LASTEXITCODE -ne 0) { throw 'Acceptance command failed; stop and inspect safe diagnostics.' } }
docker --context $bsContext info --format '{{.OSType}}|{{.Architecture}}|{{.ID}}'
Assert-BsExit
# Require Linux/amd64 and privately record this exact engine ID.
$bsContainers = docker --context $bsContext container ls -a --format '{{.Names}}'
Assert-BsExit
$bsNetworks = docker --context $bsContext network ls --format '{{.Name}}'
Assert-BsExit
if ($bsContainers -contains $bsContainer -or $bsNetworks -contains $bsNetwork -or (Test-Path -LiteralPath $bsRun)) {
  throw 'Resource collision; do not reuse or overwrite. Obtain approval for revised names.'
}
foreach ($bsPort in 55439,3117,3227) {
  $bsListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,$bsPort)
  try { $bsListener.Start() } finally { $bsListener.Stop() }
}
# Recheck immediately before each later listener start; this probe reserves no port.
```

### 2. Generate only new test credentials and protect their storage

```powershell
New-Item -ItemType Directory -Path $bsRun | Out-Null
$bsPrivate = Join-Path $bsRun 'private'
New-Item -ItemType Directory -Path $bsPrivate | Out-Null
$bsSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$bsAcl = [System.Security.AccessControl.DirectorySecurity]::new()
$bsAcl.SetOwner($bsSid)
$bsAcl.SetAccessRuleProtection($true,$false)
foreach ($bsPrincipal in @($bsSid,[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
  $bsRule = [System.Security.AccessControl.FileSystemAccessRule]::new($bsPrincipal,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $bsAcl.AddAccessRule($bsRule)
}
Set-Acl -LiteralPath $bsPrivate -AclObject $bsAcl
New-Item -ItemType Directory -Path (Join-Path $bsPrivate 'secrets') | Out-Null
New-Item -ItemType Directory -Path (Join-Path $bsRun 'evidence') | Out-Null
function New-BsPassword {
  $bsBytes = New-Object byte[] 32
  $bsRng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $bsRng.GetBytes($bsBytes) } finally { $bsRng.Dispose() }
  return ([BitConverter]::ToString($bsBytes)).Replace('-','').ToLowerInvariant()
}
$bsAdminPassword = New-BsPassword
$bsTestPassword = New-BsPassword
$bsAdminCredential = [pscredential]::new('mi_bs_admin',(ConvertTo-SecureString $bsAdminPassword -AsPlainText -Force))
$bsTestCredential = [pscredential]::new('mi_bs_test',(ConvertTo-SecureString $bsTestPassword -AsPlainText -Force))
$bsAdminCredential | Export-Clixml -LiteralPath (Join-Path $bsPrivate 'admin.dpapi.xml')
$bsTestCredential | Export-Clixml -LiteralPath (Join-Path $bsPrivate 'test.dpapi.xml')
$bsUtf8 = [System.Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText((Join-Path $bsPrivate 'secrets\admin.password'),$bsAdminPassword,$bsUtf8)
```

ACL mutation applies only to the newly created private directory. No existing ACL is changed. Verify restrictive ACL inheritance on each secret file. If Docker Desktop cannot read the mount under this ACL, stop; do not grant broad access. DPAPI XML cannot be passed directly to POSTGRES_PASSWORD_FILE; the image needs the short-lived, ACL-protected plaintext password file. Do not use shell transcripts or print variables containing secrets.

### 3. Prepare bootstrap SQL in the protected directory

This affects only the new container database. The password is generated hex, checked before interpolation, never supplied as a process argument or Docker environment value.

```powershell
if ($bsTestPassword -notmatch '^[a-f0-9]{64}$') { throw 'Invalid generated test password.' }
$bsBootstrapSql = @"
SET log_statement = 'none';
SET log_min_error_statement = 'panic';
CREATE ROLE mi_bs_test LOGIN PASSWORD '$bsTestPassword'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 12;
REVOKE ALL ON DATABASE midnight_ink_body_studio_test FROM PUBLIC;
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE midnight_ink_body_studio_test TO mi_bs_test;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
CREATE SCHEMA acceptance_guard AUTHORIZATION mi_bs_admin;
REVOKE ALL ON SCHEMA acceptance_guard FROM PUBLIC;
CREATE TABLE acceptance_guard.identity(environment_id uuid PRIMARY KEY, purpose text NOT NULL);
INSERT INTO acceptance_guard.identity VALUES ('$bsMarker','midnight-ink-body-studio-disposable-only');
REVOKE ALL ON acceptance_guard.identity FROM PUBLIC;
GRANT USAGE ON SCHEMA acceptance_guard TO mi_bs_test;
GRANT SELECT ON acceptance_guard.identity TO mi_bs_test;
"@
[IO.File]::WriteAllText((Join-Path $bsPrivate 'bootstrap.sql'),$bsBootstrapSql,$bsUtf8)
```

POSTGRES_USER creates a superuser, so bootstrap mi_bs_admin remains separate from TEST_DATABASE_URL. The limited role cannot create/drop databases or roles; it needs database CREATE to own the fixture's random schemas. This is schema-lifecycle privilege in an otherwise empty dedicated database, not production privilege. See [official PostgreSQL image documentation](https://raw.githubusercontent.com/docker-library/docs/master/postgres/README.md).

### 4. Create only the approved network/container

```powershell
docker --context $bsContext pull --platform linux/amd64 $bsImage
Assert-BsExit
docker --context $bsContext network create --driver bridge --internal --label "com.aibry.acceptance=$bsMarker" $bsNetwork
Assert-BsExit
$bsDockerArgs = @('--context',$bsContext,'run','--detach',
  '--name',$bsContainer,'--platform','linux/amd64','--restart','no',
  '--label',"com.aibry.acceptance=$bsMarker",'--network',$bsNetwork,
  '--publish','127.0.0.1:55439:5432','--memory','3g','--cpus','2','--shm-size','256m',
  '--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=2147483648',
  '--mount',"type=bind,source=$bsPrivate\secrets,target=/run/secrets,readonly",
  '--mount',"type=bind,source=$bsPrivate\bootstrap.sql,target=/docker-entrypoint-initdb.d/010-acceptance.sql,readonly",
  '--env','PGDATA=/var/lib/postgresql/data',
  '--env','POSTGRES_USER=mi_bs_admin',
  '--env','POSTGRES_DB=midnight_ink_body_studio_test',
  '--env','POSTGRES_PASSWORD_FILE=/run/secrets/admin.password',
  '--env','POSTGRES_HOST_AUTH_METHOD=scram-sha-256',
  '--env','POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256',
  $bsImage,'postgres','-c','max_connections=24',
  '-c','password_encryption=scram-sha-256','-c','log_statement=none',
  '-c','log_min_error_statement=panic')
$bsContainerId = docker @bsDockerArgs
Assert-BsExit
```

PG17's data-directory mount is deliberately covered by tmpfs so no implicit anonymous data volume should exist. Inspect after creation: exact image ID/digest, labels, container ID, engine ID, network membership/internal flag, restart policy, mounts (no volume mounts), and sole published mapping 127.0.0.1:55439. Record a safe receipt in evidence. If any differs, do not run fixtures. Docker documents explicit loopback publishing in [port-publishing documentation](https://docs.docker.com/engine/network/port-publishing/). Loopback still permits authorized local host users; this is not an isolation boundary against the host administrator.

Use bounded `docker --context $bsContext exec $bsContainerId pg_isready -U mi_bs_admin -d midnight_ink_body_studio_test` readiness attempts. Do not inspect raw container logs on bootstrap failure because failed SQL diagnostics could contain sensitive data. Container removal/retry requires inspection and the exact cleanup scope below, not automatic repeated recreation.

### 5. Load a test URL only into the isolated test process

```powershell
$bsCred = Import-Clixml -LiteralPath (Join-Path $bsPrivate 'test.dpapi.xml')
$bsPassword = $bsCred.GetNetworkCredential().Password
$bsUrl = [UriBuilder]::new('postgresql','127.0.0.1',55439,'midnight_ink_body_studio_test')
$bsUrl.UserName = 'mi_bs_test'
$bsUrl.Password = $bsPassword
$bsUrl.Query = 'sslmode=disable'
$bsChildEnv = @{
  TEST_DATABASE_URL = $bsUrl.Uri.AbsoluteUri
  NODE_ENV = 'test'
  ROOK_PROVIDER = 'offline'
  LOCAL_DEMO_ENABLED = 'false'
}
foreach ($bsName in 'SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA') {
  $bsValue = [Environment]::GetEnvironmentVariable($bsName,'Process')
  if ($null -ne $bsValue) { $bsChildEnv[$bsName] = $bsValue }
}
# No DATABASE_URL, DATABASE_SCHEMA, PG*, provider/auth keys or production settings
# are inherited. Never print this mapping or copy repository .env files.
# After the structural/container/SQL identity checks below, this is the exact
# launch pattern for the existing regression suite (not the new browser harness):
$bsStart = [System.Diagnostics.ProcessStartInfo]::new()
$bsStart.FileName = (Get-Command node -CommandType Application).Source
$bsStart.WorkingDirectory = 'C:\Users\bryan\aibry\projects\midnight-ink'
$bsStart.UseShellExecute = $false
$bsStart.CreateNoWindow = $true
$bsStart.EnvironmentVariables.Clear()
foreach ($bsName in $bsChildEnv.Keys) { $bsStart.EnvironmentVariables[$bsName] = $bsChildEnv[$bsName] }
$bsStart.Arguments = 'node_modules/vitest/vitest.mjs run --configLoader native --pool=threads'
# DO NOT call Process.Start until approved setup AND identity validation pass.
# $bsTestProcess = [System.Diagnostics.Process]::Start($bsStart)
# $bsTestProcess.WaitForExit()
# if ($bsTestProcess.ExitCode -ne 0) { throw 'Acceptance regression suite failed.' }
```

Do not launch from the live checkout's environment-loading server: scripts/server.mjs loads project .env files. Use a new isolated source copy containing no .env files and the established diagnostic build settings if needed. Do not change the parent's production environment or global Windows environment. Existing fixture configureTestDatabase temporarily sets DATABASE_URL to its approved test URL and DATABASE_SCHEMA to the random schema; that is permitted only in the isolated child process, never as a fallback.

Before every fixture/app launch validate the URL structurally: protocol postgresql, host exactly 127.0.0.1, port 55439, database exactly midnight_ink_body_studio_test, role exactly mi_bs_test, query only sslmode=disable. Disable TLS only for this loopback disposable server. Then connect with this URL and require:

```sql
SELECT current_database(), current_user, inet_server_port();
SELECT environment_id, purpose FROM acceptance_guard.identity;
SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
FROM pg_roles WHERE rolname=current_user;
```

Require expected database/role, session_user=mi_bs_test, server port 5432, major version 17, exact marker/purpose and all five privilege flags false. Also require a freshly inspected matching container/engine receipt; guard-table identity alone is not sufficient. Emit only fixed pass/fail categories, never the URL or connection error text. Record every created schema identifier in a safe ownership receipt. No lifecycle helper may run before these assertions. The guard launcher and new Body Studio SQL/browser acceptance harness still need to be prepared/reviewed before execution; the regression-launch recipe above is deliberately disabled until then.

## Migration execution and testing sequence

After identity validation and explicit approval:

1. Use createTestDatabase to create its owned random schema and install baseline checksummed migrations/seeding. The role may create/drop only its own fixture objects; database and guard schema remain admin-owned.
2. Apply staged 004_body_studio.sql on one dedicated fixture-schema connection outside any surrounding transaction. Keep its BEGIN/COMMIT intact for this standalone path. Ensure search_path is the exact generated schema before execution. With node pg, submit the complete SQL as one query, or use psql with ON_ERROR_STOP=1 on a dedicated connection. Do not use fixture.db.transaction around it. Never copy it unchanged into migrations/postgresql. Additive production promotion and verifier changes remain separate work.
3. Inspect columns/types/nullability/defaults, PK/unique/check/FK definitions, indexes, owner/project cascades and initial counts. Test intentional repeated-install failure and rollback in separately owned scratch fixture schemas.
4. Real two-owner project create/save/reopen, revisions/restore/conflicts, normalized-image hash/alpha access, cross-project JSON references, direct FK/check violations and unauthorized owner denial.
5. Quota boundaries: 100 projects, 300 assets/200 MiB payload, 500 revisions/approvals; concurrent final-slot and same-version requests. Simulate write failure through test-only query injection; assert transaction rollback and no orphan.
6. Asset retention, unreferenced deletion, project cascades, account reset/deletion, account structured export without bytes or other-owner records. Compare other-owner data before/after.
7. Isolated app at 127.0.0.1:3117, mock OIDC issuer at 127.0.0.1:3227; LOCAL_DEMO_ENABLED=false, ROOK_PROVIDER=offline, APP_ORIGIN=http://localhost:3117, test issuer http://127.0.0.1:3227, mock callback http://localhost:3117/auth/aibry-id/callback, new test-only session secret. No real OAuth registration changes. Browser state and test URL use only approved schema. Existing Playwright launcher needs an acceptance-specific fixture/config because it doesn't install Body Studio SQL and uses different ports. Prepare this harness after approval; do not claim the existing launcher covers it unchanged.
8. Desktop/tablet/mobile synthetic uploads, placement/transforms/masks, undo/redo, reopen/restore, optimizer/approval/disabled-original, comparison, consent denial/unavailable generation, no generation on placement-only changes. Decode downloads and compare dimensions/alpha/compositing/mirror pixels. Physical print remains unverified without measured printer output. Trace capture off to avoid session-token artifacts; screenshots/downloads synthetic only.

No Body Studio PostgreSQL integration/browser harness has yet been executed or accepted. Existing pure/mocked test command can be reused; running the full npm test/e2e suites without the above target guards is prohibited by this proposal. New acceptance-only harness files are needed to execute all the described cases without altering application implementation. An isolated backup/restore target is not included; request separately before restore testing.

## Exact cleanup scope (also approval-gated)

Cleanup removes only this run's labeled container/network and the listed new credential files. Never use docker system prune, container prune, volume prune, global shutdown, or name-prefix bulk deletion. Never issue DROP DATABASE against a configurable URL.

1. Stop only isolated app/issuer PIDs recorded by this run, verifying PID command identity to avoid terminating a reused PID. Do not use taskkill/node-wide termination. Close browser test contexts and test DB pools.
2. Fixture cleanup may DROP only the schema names recorded by this run and owned by mi_bs_test, after identity assertions pass. Prefer deleting the entire dedicated container to erase residual test schemas; it cannot reach any external PostgreSQL database. Do not enumerate unrelated schemas for cleanup.
3. Verify the engine ID, exact container ID/name, image, label and mounts against the creation receipt. Abort on any mismatch. Verify the dedicated network has no unrelated members. Then execute only:

```powershell
# $bsContainerId and $bsNetworkId MUST come from this run's verified receipt,
# not a fresh name-only lookup. Revalidate the label/engine before mutation.
docker --context desktop-linux stop --time 15 $bsContainerId
Assert-BsExit
docker --context desktop-linux rm $bsContainerId
Assert-BsExit
docker --context desktop-linux network rm $bsNetworkId
Assert-BsExit
```

Stopping loses tmpfs PGDATA: all new test databases/roles/guard records/schemas/images/prompts/revisions are erased, with no production volume involved. Container removal discards its writable layer/logs. Network removal targets only its recorded ID. Do not retry against a different ID if a command fails.

4. After mounts are released, resolve private to the exact proposed absolute run path and verify it and parent paths are ordinary directories, not symlinks/junctions. Verify file paths remain underneath it. Delete only these exact files with PowerShell Remove-Item -LiteralPath (no recursive deletion): secrets\admin.password, bootstrap.sql, admin.dpapi.xml, test.dpapi.xml. Then remove the empty secrets and private directories without -Recurse. Do not delete an existing/reused directory or unknown files. Retain evidence and isolated source/build/download artifacts for review; additional deletion needs exact-path approval.
5. Clear test-only process variables/in-memory credential references and close the isolated process. Do not modify global environment, existing credential stores, Docker contexts or daemon settings. Retain image cache; no shared image deletion.

## Requested approval and prerequisites

Approve creation of only the named network/container, pinned image pull, new local run/private files with restrictive ACLs and generated credentials, marker/dedicated database/test role, random recorded fixture schemas and synthetic records, isolated app/mock issuer processes, and scoped cleanup above. No database/credential/container creation has occurred. Engine access must first be provided through an already permitted operator session; starting/stopping shared infrastructure or changing permissions is excluded. If that is not possible, this local option remains BLOCKED and a separately approved external disposable host is required; Fedora production PostgreSQL is not an alternative under this request.
