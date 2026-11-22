# Explicit operator cleanup of only a fully validated proxy repair. Never run by Codex.
[CmdletBinding()]
param([switch]$ApprovedProxyCleanup)
if (-not $ApprovedProxyCleanup) { throw 'Explicit -ApprovedProxyCleanup is required. This removes the proxy and access network only.' }
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'network-repair-guards.ps1')
$bsC=Get-BsRepairConstants
$bsPhase='cleanup-preflight'
try {
  $bsBootstrap=Read-BsBootstrapReceipt
  $bsPath=Join-Path $bsC.Run 'evidence\operator-network-repair-receipt.json'
  Assert-BsOrdinaryPath -Path $bsPath
  $bsRepair=Get-Content -Raw -LiteralPath $bsPath | ConvertFrom-Json
  if ($bsRepair.version -ne 1 -or $bsRepair.marker -ne $bsC.Marker -or $bsRepair.operatorValidated -ne $true -or $bsRepair.phase -ne 'validated' -or
      $bsRepair.engineId -ne $bsBootstrap.engineId -or $bsRepair.postgresId -ne $bsBootstrap.containerId -or
      $bsRepair.internalNetworkId -ne $bsBootstrap.networkId -or $bsRepair.accessNetworkName -ne $bsC.AccessName -or $bsRepair.proxyName -ne $bsC.ProxyName -or
      $bsRepair.proxyTag -ne $bsC.ProxyTag -or $bsRepair.proxyDigest -notmatch '^sha256:[a-f0-9]{64}$' -or
      $bsRepair.proxyImage -ne ('docker.io/alpine/socat@'+$bsRepair.proxyDigest) -or $bsRepair.postgresFingerprint -notmatch '^[a-f0-9]{64}$') { throw 'Repair receipt rejected.' }
  Assert-BsRepairEngine -Receipt $bsBootstrap
  $null=Assert-BsOriginalPostgres -Receipt $bsBootstrap -AllowedProxyId $bsRepair.proxyId -ExpectedFingerprint $bsRepair.postgresFingerprint
  Assert-BsProxyConfiguration -Receipt $bsBootstrap -Repair $bsRepair
  $bsPhase='stop-exact-proxy'
  $null=Invoke-BsRepairDocker -DockerArguments @('container','stop','--time','10',$bsRepair.proxyId)
  $bsPhase='remove-exact-proxy'
  $null=Invoke-BsRepairDocker -DockerArguments @('container','rm',$bsRepair.proxyId)
  $bsPhase='validate-empty-access-network'
  $bsAccess=Get-BsRepairJson -DockerArguments @('network','inspect','--format','{{json .}}',$bsRepair.accessNetworkId)
  if ($bsAccess.Id -ne $bsRepair.accessNetworkId -or $bsAccess.Name -ne $bsC.AccessName -or
      $bsAccess.Labels.'com.aibry.acceptance' -ne $bsC.Marker -or $bsAccess.Internal -or $bsAccess.Driver -ne 'bridge' -or
      @($bsAccess.Containers.PSObject.Properties).Count -ne 0) { throw 'Access network no longer matches.' }
  $null=Assert-BsOriginalPostgres -Receipt $bsBootstrap -ExpectedFingerprint $bsRepair.postgresFingerprint
  $bsPhase='remove-exact-access-network'
  $null=Invoke-BsRepairDocker -DockerArguments @('network','rm',$bsRepair.accessNetworkId)
  Write-Output 'PROXY_ONLY_CLEANUP_PASSED'
} catch {
  Write-Output ('PROXY_CLEANUP_STOPPED phase='+$bsPhase)
  throw 'Cleanup stopped. No retry, name-based substitution, PostgreSQL operation, or prune is permitted.'
}
