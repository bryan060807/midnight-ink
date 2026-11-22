# Operator-only TCP repair. Codex must not execute this script or any Docker command.
[CmdletBinding()]
param([switch]$ApprovedNetworkRepair)
if (-not $ApprovedNetworkRepair) { throw 'Use only for the approved two-resource repair, with -ApprovedNetworkRepair.' }
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'network-repair-guards.ps1')
$bsC=Get-BsRepairConstants
$bsPhase='preflight'
$bsRepair=$null
$bsAttemptPath=Join-Path $bsC.Run 'evidence\operator-network-repair-attempt.json'
$bsReceiptPath=Join-Path $bsC.Run 'evidence\operator-network-repair-receipt.json'
try {
  $bsBootstrap=Read-BsBootstrapReceipt
  Assert-BsRepairEngine -Receipt $bsBootstrap
  Assert-BsOrdinaryPath -Path (Join-Path $bsC.Run 'evidence')
  if ((Test-Path -LiteralPath $bsAttemptPath) -or (Test-Path -LiteralPath $bsReceiptPath)) { throw 'Existing repair receipt; no automatic retry.' }
  $bsOriginal=Assert-BsOriginalPostgres -Receipt $bsBootstrap
  $null=Invoke-BsRepairDocker -DockerArguments @('exec',$bsBootstrap.containerId,'pg_isready','-q','-h','127.0.0.1','-p','5432','-U','mi_bs_admin','-d','midnight_ink_body_studio_test')
  $bsNames=@(Invoke-BsRepairDocker -DockerArguments @('container','ls','-a','--format','{{.Names}}'))
  $bsNetworks=@(Invoke-BsRepairDocker -DockerArguments @('network','ls','--format','{{.Name}}'))
  if ($bsNames -contains $bsC.ProxyName -or $bsNetworks -contains $bsC.AccessName) { throw 'New resource name collision.' }
  $bsListener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,55439)
  try { $bsListener.Start() } finally { $bsListener.Stop() }

  # Registry resolution is operator-managed, Linux/amd64 only, versioned tag only.
  $bsPhase='resolve-proxy-image'
  $bsManifests=@(Get-BsRepairJson -DockerArguments @('manifest','inspect','--verbose',$bsC.ProxyTag))
  $bsAmd64=@($bsManifests | Where-Object { $_.Descriptor.platform.os -eq 'linux' -and $_.Descriptor.platform.architecture -eq 'amd64' })
  if ($bsAmd64.Count -ne 1 -or $bsAmd64[0].Descriptor.digest -notmatch '^sha256:[a-f0-9]{64}$') { throw 'Proxy Linux/amd64 digest unresolved.' }
  $bsProxyDigest=[string]$bsAmd64[0].Descriptor.digest
  $bsProxyImage='docker.io/alpine/socat@'+$bsProxyDigest
  $bsRepair=[ordered]@{
    version=1; marker=$bsC.Marker; engineId=$bsBootstrap.engineId
    postgresId=$bsBootstrap.containerId; internalNetworkId=$bsBootstrap.networkId
    postgresFingerprint=$bsOriginal.Fingerprint; postgresIP=$bsOriginal.IP
    accessNetworkName=$bsC.AccessName; proxyName=$bsC.ProxyName
    proxyTag=$bsC.ProxyTag; proxyDigest=$bsProxyDigest; proxyImage=$bsProxyImage
    accessNetworkId=$null; proxyId=$null; proxyImageId=$null; phase='image-resolved'
    cleanupScope='Recorded proxy container and access network only; preserve PostgreSQL and its internal network.'
  }
  # Nonsecret partial receipt is retained even on failure. Never overwrite or auto-clean it.
  $bsRepair | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $bsAttemptPath -Encoding UTF8
  $bsPhase='pull-proxy-image'
  $null=Invoke-BsRepairDocker -DockerArguments @('pull','--platform','linux/amd64',$bsProxyImage)
  $bsImage=Get-BsRepairJson -DockerArguments @('image','inspect','--format','{{json .}}',$bsProxyImage)
  if ($bsImage.Os -ne 'linux' -or $bsImage.Architecture -ne 'amd64' -or $bsImage.Id -notmatch '^sha256:[a-f0-9]{64}$' -or
      @($bsImage.Config.Volumes.PSObject.Properties | Where-Object { $null -ne $_ }).Count -gt 0 -or $bsImage.Config.OnBuild) { throw 'Unexpected proxy image configuration.' }
  $bsRepair.proxyImageId=$bsImage.Id
  # Revalidate the original target immediately before resource creation.
  Assert-BsRepairEngine -Receipt $bsBootstrap
  $null=Assert-BsOriginalPostgres -Receipt $bsBootstrap -ExpectedFingerprint $bsOriginal.Fingerprint
  $bsPhase='create-access-network'
  $bsRepair.accessNetworkId=([string](Invoke-BsRepairDocker -DockerArguments @('network','create','--driver','bridge','--label',('com.aibry.acceptance='+$bsC.Marker),$bsC.AccessName))).Trim()
  if ($bsRepair.accessNetworkId -notmatch '^[a-f0-9]{64}$') { throw 'Access network ID missing.' }
  $bsRepair.phase=$bsPhase
  $bsRepair | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $bsAttemptPath -Encoding UTF8
  $bsAccess=Get-BsRepairJson -DockerArguments @('network','inspect','--format','{{json .}}',$bsRepair.accessNetworkId)
  if ($bsAccess.Name -ne $bsC.AccessName -or $bsAccess.Internal -or $bsAccess.Driver -ne 'bridge' -or
      $bsAccess.Labels.'com.aibry.acceptance' -ne $bsC.Marker -or @($bsAccess.Containers.PSObject.Properties).Count -ne 0) { throw 'New access network rejected.' }
  $bsPhase='create-proxy'
  $bsProxyArgs=@('container','create','--name',$bsC.ProxyName,'--platform','linux/amd64','--restart','no',
    '--label',('com.aibry.acceptance='+$bsC.Marker),'--network',('name='+$bsC.AccessName+',gw-priority=1'),
    '--publish','127.0.0.1:55439:15432','--user','65534:65534','--cap-drop','ALL',
    '--security-opt','no-new-privileges:true','--read-only','--memory','64m','--cpus','0.25',
    '--pids-limit','64','--log-driver','none','--entrypoint','/usr/bin/socat',
    $bsProxyImage,'TCP4-LISTEN:15432,reuseaddr,fork',('TCP4:'+$bsOriginal.IP+':5432,connect-timeout=5'))
  $bsRepair.proxyId=([string](Invoke-BsRepairDocker -DockerArguments $bsProxyArgs)).Trim()
  if ($bsRepair.proxyId -notmatch '^[a-f0-9]{64}$') { throw 'Proxy ID missing.' }
  $bsRepair.phase=$bsPhase
  $bsRepair | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $bsAttemptPath -Encoding UTF8
  $bsPhase='attach-proxy-only'
  # The connection target is exclusively the new proxy ID, never the PostgreSQL ID.
  $null=Invoke-BsRepairDocker -DockerArguments @('network','connect','--gw-priority','0',$bsBootstrap.networkId,$bsRepair.proxyId)
  $bsPhase='start-proxy-only'
  $null=Invoke-BsRepairDocker -DockerArguments @('container','start',$bsRepair.proxyId)
  $bsPhase='validate-repair'
  $null=Assert-BsOriginalPostgres -Receipt $bsBootstrap -AllowedProxyId $bsRepair.proxyId -ExpectedFingerprint $bsOriginal.Fingerprint
  Assert-BsProxyConfiguration -Receipt $bsBootstrap -Repair ([pscustomobject]$bsRepair)
  Test-BsRepairLoopback
  # A local TCP handshake alone proves only the proxy listener. Socat connect must
  # also reach PostgreSQL on the approved internal address (no SQL/credentials).
  $null=Invoke-BsRepairDocker -DockerArguments @('exec',$bsRepair.proxyId,'/usr/bin/socat','-T','5',
    'OPEN:/dev/null',('TCP4:'+$bsOriginal.IP+':5432,connect-timeout=5'))
  Assert-BsRepairEngine -Receipt $bsBootstrap
  $null=Assert-BsOriginalPostgres -Receipt $bsBootstrap -AllowedProxyId $bsRepair.proxyId -ExpectedFingerprint $bsOriginal.Fingerprint
  Assert-BsProxyConfiguration -Receipt $bsBootstrap -Repair ([pscustomobject]$bsRepair)
  $bsRepair.phase='validated'
  $bsRepair.operatorValidated=$true
  $bsRepair.validatedAt=[DateTime]::UtcNow.ToString('o')
  $bsRepair.validation=[ordered]@{postgresUnchanged=$true;postgresInternalOnly=$true;proxyExactlyTwoNetworks=$true
    effectivePublication='127.0.0.1:55439->15432/tcp';windowsLoopbackTcp=$true;internalPostgresTcp=$true
    labelsVerified=$true;nonroot=$true;capabilitiesDropped=$true;noNewPrivileges=$true;readOnlyRoot=$true}
  $bsRepair | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $bsReceiptPath -Encoding UTF8
  Write-Output 'NETWORK_REPAIR_CHECKS_PASSED'
  Write-Output 'Report this status. Next gate is only verify-test-database.ps1; no migrations or fixtures are authorized in this step.'
} catch {
  Write-Output ('NETWORK_REPAIR_STOPPED phase='+$bsPhase)
  throw 'Repair stopped. Do not retry or clean up partial resources automatically. Preserve receipts; do not paste logs or credentials.'
}
