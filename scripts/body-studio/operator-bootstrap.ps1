# Operator-only lifecycle. Codex must not execute this script.
[CmdletBinding()]
param([switch]$ApprovedBootstrap)
if (-not $ApprovedBootstrap) { throw 'Use only for the already-approved manifest, with -ApprovedBootstrap.' }
$bsPhase = 'preflight'
try {
$ErrorActionPreference = 'Stop'
$bsContext = 'desktop-linux'
$bsContainer = 'midnight-ink-bs-pg-acceptance-20261121'
$bsNetwork = 'midnight-ink-bs-net-20261121'
$bsMarker = 'b253861e-7b07-4c1f-a503-7c8c3d2168ad'
$bsRun = 'C:\Users\bryan\aibry\projects\.validation\midnight-ink-bs-acceptance-20261121'
$bsImage = 'docker.io/library/postgres@sha256:9d4105e2fcb1308961d4ee01f0ebc14fdd0497b11243982a4a0935fdb1a8f8dc'
function Assert-BsExit { if ($LASTEXITCODE -ne 0) { throw 'Acceptance command failed; stop and inspect safe diagnostics.' } }
$bsEngine = docker --context $bsContext info --format '{{.OSType}}|{{.Architecture}}|{{.ID}}'
Assert-BsExit
$bsEngineParts = $bsEngine.Split('|')
if ($bsEngineParts.Count -ne 3 -or $bsEngineParts[0] -ne 'linux' -or $bsEngineParts[1] -notin @('amd64','x86_64') -or -not $bsEngineParts[2]) { throw 'Unexpected engine identity.' }
$bsEngineId = $bsEngineParts[2]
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

$bsPhase = 'private-storage'
$bsParent = Split-Path -Parent $bsRun
if (-not (Test-Path -LiteralPath $bsParent -PathType Container)) { throw 'Expected validation parent is absent; stop.' }
$bsAncestor = Get-Item -LiteralPath $bsParent
while ($null -ne $bsAncestor) {
  if ($bsAncestor.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Validation path traverses a reparse point.' }
  $bsAncestor = $bsAncestor.Parent
}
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

$bsPhase = 'bootstrap-sql'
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

$bsPhase = 'image-pull'
docker --context $bsContext pull --platform linux/amd64 $bsImage
Assert-BsExit
$bsPhase = 'network-create'
$bsNetworkId = docker --context $bsContext network create --driver bridge --internal --label "com.aibry.acceptance=$bsMarker" $bsNetwork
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
$bsPhase = 'container-create'
$bsContainerId = docker @bsDockerArgs
Assert-BsExit


# No fixture or application launch. Only receipt validation and bounded readiness.
$bsContainerId = ([string]$bsContainerId).Trim()
$bsNetworkId = ([string]$bsNetworkId).Trim()
if ($bsContainerId -notmatch '^[a-f0-9]{64}$' -or $bsNetworkId -notmatch '^[a-f0-9]{64}$') { throw 'Invalid resource receipt.' }
$bsPhase = 'readiness'
$bsReady = $false
for ($bsAttempt = 0; $bsAttempt -lt 15; $bsAttempt++) {
  docker --context $bsContext exec $bsContainerId pg_isready -q -h 127.0.0.1 -p 5432 -U mi_bs_admin -d midnight_ink_body_studio_test 2>$null
  if ($LASTEXITCODE -eq 0) { $bsReady = $true; break }
  Start-Sleep -Seconds 2
}
if (-not $bsReady) { throw 'Bounded readiness failed.' }
$bsPhase = 'isolation-validation'
$bsContainerJson = docker --context $bsContext container inspect --format '{{json .}}' $bsContainerId
Assert-BsExit
$bsCi = $bsContainerJson | ConvertFrom-Json
$bsNetworkJson = docker --context $bsContext network inspect --format '{{json .}}' $bsNetworkId
Assert-BsExit
$bsNi = $bsNetworkJson | ConvertFrom-Json
$bsImageId = docker --context $bsContext image inspect --format '{{.Id}}' $bsImage
Assert-BsExit
# HostConfig.PortBindings records the request only. Passing bootstrap validation
# does not establish NetworkSettings.Ports publication or Windows reachability.
# See TCP-PROXY-REPAIR.md; never recreate PostgreSQL to correct that distinction.
$bsPorts = @($bsCi.HostConfig.PortBindings.PSObject.Properties)
$bsPort = @($bsCi.HostConfig.PortBindings.'5432/tcp')
$bsBinds = @($bsCi.Mounts | Where-Object { $_.Type -eq 'bind' })
$bsTmpfs = @($bsCi.HostConfig.Tmpfs.PSObject.Properties)
$bsExpectedSources = @((Join-Path $bsPrivate 'secrets'),(Join-Path $bsPrivate 'bootstrap.sql'))
if ($bsCi.Id -ne $bsContainerId -or $bsCi.Name -ne ('/' + $bsContainer) -or $bsCi.Image -ne $bsImageId -or
    $bsCi.Config.Image -ne $bsImage -or $bsCi.Config.Labels.'com.aibry.acceptance' -ne $bsMarker -or
    $bsCi.HostConfig.RestartPolicy.Name -ne 'no' -or $bsCi.HostConfig.Privileged -or
    $bsCi.HostConfig.Memory -ne 3221225472 -or $bsCi.HostConfig.NanoCpus -ne 2000000000 -or
    $bsCi.HostConfig.ShmSize -ne 268435456 -or
    $bsPorts.Count -ne 1 -or $bsPort.Count -ne 1 -or $bsPort[0].HostIp -ne '127.0.0.1' -or $bsPort[0].HostPort -ne '55439' -or
    $bsBinds.Count -ne 2 -or @($bsCi.Mounts | Where-Object { $_.Type -eq 'volume' }).Count -ne 0 -or
    $bsTmpfs.Count -ne 1 -or $bsTmpfs[0].Name -ne '/var/lib/postgresql/data' -or $bsTmpfs[0].Value -ne 'rw,nosuid,nodev,size=2147483648' -or
    @($bsCi.NetworkSettings.Networks.PSObject.Properties).Count -ne 1 -or
    $bsCi.NetworkSettings.Networks.$bsNetwork.NetworkID -ne $bsNetworkId -or
    $bsNi.Id -ne $bsNetworkId -or $bsNi.Name -ne $bsNetwork -or $bsNi.Driver -ne 'bridge' -or -not $bsNi.Internal -or
    $bsNi.Labels.'com.aibry.acceptance' -ne $bsMarker -or @($bsNi.Containers.PSObject.Properties).Count -ne 1 -or
    $null -eq $bsNi.Containers.$bsContainerId) { throw 'Resource isolation validation failed.' }
foreach ($bsBind in $bsBinds) {
  $bsMountSource = ([string]$bsBind.Source).Replace('\','/').TrimEnd('/').ToLowerInvariant()
  # Recognize only Docker Desktop's exact Windows-drive representations.
  $bsMountSource = $bsMountSource -replace '^/run/desktop/mnt/host/([a-z])/', '$1:/'
  $bsMountSource = $bsMountSource -replace '^/host_mnt/([a-z])/', '$1:/'
  $bsAllowedSources = @($bsExpectedSources | ForEach-Object { $_.Replace('\','/').TrimEnd('/').ToLowerInvariant() })
  if ($bsBind.RW -or $bsMountSource -notin $bsAllowedSources -or $bsBind.Destination -notin @('/run/secrets','/docker-entrypoint-initdb.d/010-acceptance.sql')) { throw 'Unexpected mount.' }
  if (($bsBind.Destination -eq '/run/secrets') -ne ($bsMountSource -eq $bsAllowedSources[0])) { throw 'Mount pairing mismatch.' }
}
$bsReceipt = [ordered]@{
  version = 1; marker = $bsMarker; engineId = $bsEngineId; containerId = $bsContainerId; networkId = $bsNetworkId
  containerName = $bsContainer; networkName = $bsNetwork; image = $bsImage; imageId = $bsImageId
  endpoint = '127.0.0.1:55439'; database = 'midnight_ink_body_studio_test'; role = 'mi_bs_test'
  operatorValidated = $true; validatedAt = [DateTime]::UtcNow.ToString('o')
}
$bsPhase = 'receipt'
$bsReceipt | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $bsRun 'evidence\operator-bootstrap-receipt.json') -Encoding UTF8
Write-Output 'BOOTSTRAP_RESOURCE_CHECKS_PASSED'
Write-Output 'Report this status. Codex will attempt read-only identity verification next. No migrations or fixture writes have run.'
} catch {
  # Never emit bootstrap SQL, native logs, credentials, or raw environment.
  Write-Output ('BOOTSTRAP_STOPPED phase=' + $bsPhase)
  throw 'Operator bootstrap stopped. No automatic retry or cleanup. Preserve existing resources and report this fixed status; do not paste logs or credentials.'
} finally {
  $bsAdminPassword = $null; $bsTestPassword = $null; $bsBootstrapSql = $null
  $bsAdminCredential = $null; $bsTestCredential = $null
}
