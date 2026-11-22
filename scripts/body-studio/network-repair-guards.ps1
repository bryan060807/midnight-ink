# Shared operator-only read guards. Dot-sourcing defines functions; it performs no Docker calls.
function Get-BsRepairConstants {
  [pscustomobject]@{
    Context='desktop-linux'; Marker='b253861e-7b07-4c1f-a503-7c8c3d2168ad'
    PgName='midnight-ink-bs-pg-acceptance-20261121'; InternalName='midnight-ink-bs-net-20261121'
    AccessName='midnight-ink-bs-access-20261122'; ProxyName='midnight-ink-bs-proxy-20261122'
    PgImage='docker.io/library/postgres@sha256:9d4105e2fcb1308961d4ee01f0ebc14fdd0497b11243982a4a0935fdb1a8f8dc'
    ProxyTag='docker.io/alpine/socat:1.8.1.3'
    Run='C:\Users\bryan\aibry\projects\.validation\midnight-ink-bs-acceptance-20261121'
  }
}
function Invoke-BsRepairDocker {
  param([string[]]$DockerArguments)
  $bsResult = & docker --context desktop-linux @DockerArguments 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'Docker operator command failed.' }
  return $bsResult
}
function Get-BsRepairJson {
  param([string[]]$DockerArguments)
  $bsJson = Invoke-BsRepairDocker -DockerArguments $DockerArguments
  return (($bsJson -join "`n") | ConvertFrom-Json)
}
function Assert-BsOrdinaryPath {
  param([string]$Path)
  $bsItem = Get-Item -LiteralPath $Path -ErrorAction Stop
  while ($null -ne $bsItem) {
    if ($bsItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected reparse point.' }
    if ($bsItem -is [IO.DirectoryInfo]) { $bsItem=$bsItem.Parent } else { $bsItem=$bsItem.Directory }
  }
}
function Read-BsBootstrapReceipt {
  $bsC=Get-BsRepairConstants
  $bsPath=Join-Path $bsC.Run 'evidence\operator-bootstrap-receipt.json'
  Assert-BsOrdinaryPath -Path $bsPath
  $bsR=Get-Content -Raw -LiteralPath $bsPath | ConvertFrom-Json
  if ($bsR.version -ne 1 -or $bsR.operatorValidated -ne $true -or $bsR.marker -ne $bsC.Marker -or
      $bsR.containerName -ne $bsC.PgName -or $bsR.networkName -ne $bsC.InternalName -or
      $bsR.image -ne $bsC.PgImage -or $bsR.endpoint -ne '127.0.0.1:55439' -or
      $bsR.database -ne 'midnight_ink_body_studio_test' -or $bsR.role -ne 'mi_bs_test' -or
      $bsR.containerId -notmatch '^[a-f0-9]{64}$' -or $bsR.networkId -notmatch '^[a-f0-9]{64}$' -or
      $bsR.imageId -notmatch '^sha256:[a-f0-9]{64}$' -or -not $bsR.engineId) { throw 'Bootstrap receipt rejected.' }
  return $bsR
}
function Assert-BsRepairEngine {
  param($Receipt)
  $bsEngine=(Invoke-BsRepairDocker -DockerArguments @('info','--format','{{.OSType}}|{{.Architecture}}|{{.ID}}')) -join ''
  $bsParts=$bsEngine.Split('|')
  if ($bsParts.Count -ne 3 -or $bsParts[0] -ne 'linux' -or $bsParts[1] -notin @('amd64','x86_64') -or $bsParts[2] -ne $Receipt.engineId) { throw 'Engine mismatch.' }
}
function Get-BsPgFingerprint {
  param($Container)
  $bsState=[ordered]@{Id=$Container.Id;Image=$Container.Image;Config=$Container.Config;HostConfig=$Container.HostConfig
    Mounts=$Container.Mounts;Networks=$Container.NetworkSettings.Networks;Pid=$Container.State.Pid
    StartedAt=$Container.State.StartedAt;RestartCount=$Container.RestartCount}
  $bsSha=[Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($bsSha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($bsState | ConvertTo-Json -Depth 100 -Compress))))).Replace('-','').ToLowerInvariant() }
  finally { $bsSha.Dispose() }
}
function Test-BsOrderedStringArray {
  param($Actual,$Expected)
  # Keep parameters untyped: binding to string[] would coerce invalid elements.
  if ($Actual -isnot [Array] -or $Expected -isnot [Array] -or
      $Actual.Rank -ne 1 -or $Expected.Rank -ne 1 -or
      $Actual.GetLowerBound(0) -ne 0 -or $Expected.GetLowerBound(0) -ne 0 -or
      $Actual.Length -ne $Expected.Length) { return $false }
  for ($bsIndex=0; $bsIndex -lt $Actual.Length; $bsIndex++) {
    if ($Actual[$bsIndex] -isnot [string] -or $Expected[$bsIndex] -isnot [string] -or
        -not [string]::Equals($Actual[$bsIndex],$Expected[$bsIndex],[StringComparison]::Ordinal)) { return $false }
  }
  return $true
}
function Assert-BsOriginalPostgres {
  param($Receipt,[string]$AllowedProxyId='', [string]$ExpectedFingerprint='')
  $bsC=Get-BsRepairConstants
  $bsPg=Get-BsRepairJson -DockerArguments @('container','inspect','--format','{{json .}}',$Receipt.containerId)
  $bsNet=Get-BsRepairJson -DockerArguments @('network','inspect','--format','{{json .}}',$Receipt.networkId)
  $bsImage=Get-BsRepairJson -DockerArguments @('image','inspect','--format','{{json .}}',$bsC.PgImage)
  if ($bsPg.Id -ne $Receipt.containerId -or $bsPg.Name -ne ('/'+$bsC.PgName) -or
      $bsPg.Image -ne $Receipt.imageId -or $bsImage.Id -ne $Receipt.imageId -or $bsPg.Config.Image -ne $bsC.PgImage -or
      $bsPg.Config.Labels.'com.aibry.acceptance' -ne $bsC.Marker -or $bsPg.State.Running -ne $true -or $bsPg.State.Restarting -or
      $bsPg.HostConfig.RestartPolicy.Name -ne 'no' -or $bsPg.HostConfig.AutoRemove -or $bsPg.HostConfig.Privileged -or
      $bsPg.HostConfig.ReadonlyRootfs -or @($bsPg.HostConfig.CapAdd | Where-Object { $null -ne $_ }).Count -gt 0 -or
      $bsPg.HostConfig.Memory -ne 3221225472 -or $bsPg.HostConfig.NanoCpus -ne 2000000000 -or $bsPg.HostConfig.ShmSize -ne 268435456 -or
      $bsPg.HostConfig.NetworkMode -ne $bsC.InternalName -or $bsPg.HostConfig.PublishAllPorts -or
      @($bsPg.NetworkSettings.Networks.PSObject.Properties).Count -ne 1 -or
      $bsPg.NetworkSettings.Networks.($bsC.InternalName).NetworkID -ne $Receipt.networkId -or
      $bsNet.Id -ne $Receipt.networkId -or $bsNet.Name -ne $bsC.InternalName -or $bsNet.Internal -ne $true -or
      $bsNet.Driver -ne 'bridge' -or $bsNet.Labels.'com.aibry.acceptance' -ne $bsC.Marker) { throw 'PostgreSQL configuration mismatch.' }
  $bsRequested=@($bsPg.HostConfig.PortBindings.'5432/tcp')
  if (@($bsPg.HostConfig.PortBindings.PSObject.Properties).Count -ne 1 -or $bsRequested.Count -ne 1 -or
      $bsRequested[0].HostIp -ne '127.0.0.1' -or $bsRequested[0].HostPort -ne '55439') { throw 'PostgreSQL requested binding mismatch.' }
  # Internal-only PostgreSQL may retain a requested binding without effective publication.
  $bsEffective=@($bsPg.NetworkSettings.Ports.PSObject.Properties | Where-Object { $null -ne $_.Value -and @($_.Value).Count -gt 0 })
  if ($bsEffective.Count -ne 0) { throw 'Unexpected effective PostgreSQL publication.' }
  $bsTmpfs=@($bsPg.HostConfig.Tmpfs.PSObject.Properties)
  $bsBinds=@($bsPg.Mounts | Where-Object { $_.Type -eq 'bind' })
  if ($bsTmpfs.Count -ne 1 -or $bsTmpfs[0].Name -ne '/var/lib/postgresql/data' -or
      $bsTmpfs[0].Value -ne 'rw,nosuid,nodev,size=2147483648' -or $bsBinds.Count -ne 2 -or
      @($bsPg.Mounts | Where-Object { $_.Type -eq 'volume' }).Count -ne 0) { throw 'PostgreSQL storage mismatch.' }
  $bsExpected=@{ '/run/secrets'=($bsC.Run+'/private/secrets'); '/docker-entrypoint-initdb.d/010-acceptance.sql'=($bsC.Run+'/private/bootstrap.sql') }
  foreach ($bsBind in $bsBinds) {
    $bsSource=([string]$bsBind.Source).Replace('\','/').TrimEnd('/').ToLowerInvariant()
    $bsSource=$bsSource -replace '^/run/desktop/mnt/host/([a-z])/', '$1:/'
    $bsSource=$bsSource -replace '^/host_mnt/([a-z])/', '$1:/'
    if ($bsBind.RW -or -not $bsExpected.ContainsKey([string]$bsBind.Destination) -or
        $bsSource -ne $bsExpected[[string]$bsBind.Destination].Replace('\','/').ToLowerInvariant()) { throw 'PostgreSQL mount mismatch.' }
  }
  $bsExpectedCmd=@('postgres','-c','max_connections=24','-c','password_encryption=scram-sha-256','-c','log_statement=none','-c','log_min_error_statement=panic')
  # An absent/null image User is an unset default, not permission for an override.
  $bsImageUser=$bsImage.Config.User
  $bsContainerUser=$bsPg.Config.User
  $bsUserMatches=$false
  if ($bsContainerUser -is [string]) {
    if ($null -eq $bsImageUser) {
      $bsUserMatches=[string]::Equals($bsContainerUser,'',[StringComparison]::Ordinal)
    } elseif ($bsImageUser -is [string]) {
      $bsUserMatches=[string]::Equals($bsContainerUser,$bsImageUser,[StringComparison]::Ordinal)
    }
  }
  if (-not (Test-BsOrderedStringArray -Actual $bsPg.Config.Cmd -Expected $bsExpectedCmd) -or
      -not (Test-BsOrderedStringArray -Actual $bsPg.Config.Entrypoint -Expected $bsImage.Config.Entrypoint) -or
      -not $bsUserMatches) { throw 'PostgreSQL process configuration mismatch.' }
  $bsExpectedEnv=@{}
  foreach ($bsEntry in @($bsImage.Config.Env)) { $bsPair=$bsEntry.Split('=',2); $bsExpectedEnv[$bsPair[0]]=$bsPair[1] }
  foreach ($bsEntry in @('PGDATA=/var/lib/postgresql/data','POSTGRES_USER=mi_bs_admin','POSTGRES_DB=midnight_ink_body_studio_test',
    'POSTGRES_PASSWORD_FILE=/run/secrets/admin.password','POSTGRES_HOST_AUTH_METHOD=scram-sha-256','POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256')) {
    $bsPair=$bsEntry.Split('=',2); $bsExpectedEnv[$bsPair[0]]=$bsPair[1]
  }
  $bsActualEnv=@($bsPg.Config.Env)
  if ($bsActualEnv.Count -ne $bsExpectedEnv.Count) { throw 'PostgreSQL environment mismatch.' }
  foreach ($bsEntry in $bsActualEnv) { $bsPair=$bsEntry.Split('=',2); if (-not $bsExpectedEnv.ContainsKey($bsPair[0]) -or $bsExpectedEnv[$bsPair[0]] -cne $bsPair[1]) { throw 'PostgreSQL environment mismatch.' } }
  $bsMembers=@($bsNet.Containers.PSObject.Properties.Name | Sort-Object)
  $bsAllowed=@($Receipt.containerId)
  if ($AllowedProxyId) { $bsAllowed+= $AllowedProxyId }
  if (($bsMembers -join ',') -ne (($bsAllowed | Sort-Object) -join ',')) { throw 'Unexpected internal-network member.' }
  $bsIp=$bsPg.NetworkSettings.Networks.($bsC.InternalName).IPAddress
  $bsParsedIp=$null
  if (-not [Net.IPAddress]::TryParse($bsIp,[ref]$bsParsedIp) -or $bsParsedIp.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork) { throw 'Unexpected PostgreSQL address.' }
  $bsFingerprint=Get-BsPgFingerprint -Container $bsPg
  if ($ExpectedFingerprint -and $bsFingerprint -ne $ExpectedFingerprint) { throw 'PostgreSQL changed during repair.' }
  return [pscustomobject]@{Container=$bsPg; Network=$bsNet; IP=$bsIp; Fingerprint=$bsFingerprint}
}
function Test-BsRepairLoopback {
  $bsTcp=[Net.Sockets.TcpClient]::new()
  try {
    $bsAsync=$bsTcp.BeginConnect('127.0.0.1',55439,$null,$null)
    try { if (-not $bsAsync.AsyncWaitHandle.WaitOne(5000)) { throw 'Loopback TCP timed out.' }; $bsTcp.EndConnect($bsAsync) }
    finally { $bsAsync.AsyncWaitHandle.Close() }
    if (-not $bsTcp.Connected) { throw 'Loopback TCP failed.' }
  } finally { $bsTcp.Dispose() }
}
function Assert-BsProxyConfiguration {
  param($Receipt,$Repair)
  $bsC=Get-BsRepairConstants
  if ($Repair.proxyId -notmatch '^[a-f0-9]{64}$' -or $Repair.accessNetworkId -notmatch '^[a-f0-9]{64}$' -or
      $Repair.proxyImage -notmatch '^docker.io/alpine/socat@sha256:[a-f0-9]{64}$') { throw 'Repair IDs rejected.' }
  $bsProxy=Get-BsRepairJson -DockerArguments @('container','inspect','--format','{{json .}}',$Repair.proxyId)
  $bsAccess=Get-BsRepairJson -DockerArguments @('network','inspect','--format','{{json .}}',$Repair.accessNetworkId)
  $bsImage=Get-BsRepairJson -DockerArguments @('image','inspect','--format','{{json .}}',$Repair.proxyImage)
  $bsNetworks=@($bsProxy.NetworkSettings.Networks.PSObject.Properties)
  $bsCmd=@('TCP4-LISTEN:15432,reuseaddr,fork',('TCP4:'+$Repair.postgresIP+':5432,connect-timeout=5'))
  if ($bsProxy.Id -ne $Repair.proxyId -or $bsProxy.Name -ne ('/'+$bsC.ProxyName) -or $bsProxy.State.Running -ne $true -or $bsProxy.State.Restarting -or
      $bsProxy.Config.Image -ne $Repair.proxyImage -or $bsProxy.Image -ne $Repair.proxyImageId -or $bsImage.Id -ne $Repair.proxyImageId -or
      $bsImage.Os -ne 'linux' -or $bsImage.Architecture -ne 'amd64' -or
      $bsProxy.Config.Labels.'com.aibry.acceptance' -ne $bsC.Marker -or $bsProxy.Config.User -ne '65534:65534' -or
      ($bsProxy.Config.Entrypoint -join ',') -ne '/usr/bin/socat' -or ($bsProxy.Config.Cmd | ConvertTo-Json -Compress) -ne ($bsCmd | ConvertTo-Json -Compress) -or
      ($bsProxy.Config.Env | ConvertTo-Json -Compress) -ne ($bsImage.Config.Env | ConvertTo-Json -Compress) -or
      $bsProxy.HostConfig.RestartPolicy.Name -ne 'no' -or $bsProxy.HostConfig.AutoRemove -or $bsProxy.HostConfig.Privileged -or
      -not $bsProxy.HostConfig.ReadonlyRootfs -or ($bsProxy.HostConfig.CapDrop -join ',') -cne 'ALL' -or @($bsProxy.HostConfig.CapAdd | Where-Object { $null -ne $_ }).Count -gt 0 -or
      ($bsProxy.HostConfig.SecurityOpt -join ',') -notin @('no-new-privileges','no-new-privileges:true') -or
      $bsProxy.HostConfig.Memory -ne 67108864 -or $bsProxy.HostConfig.NanoCpus -ne 250000000 -or $bsProxy.HostConfig.PidsLimit -ne 64 -or
      $bsProxy.HostConfig.LogConfig.Type -ne 'none' -or $bsProxy.HostConfig.PublishAllPorts -or
      @($bsProxy.Mounts | Where-Object { $null -ne $_ }).Count -ne 0 -or @($bsProxy.HostConfig.Devices | Where-Object { $null -ne $_ }).Count -ne 0 -or
      $bsProxy.HostConfig.NetworkMode -notin @($bsC.AccessName,$Repair.accessNetworkId) -or $bsNetworks.Count -ne 2 -or
      $bsProxy.NetworkSettings.Networks.($bsC.AccessName).NetworkID -ne $Repair.accessNetworkId -or
      $bsProxy.NetworkSettings.Networks.($bsC.InternalName).NetworkID -ne $Receipt.networkId -or
      $bsProxy.NetworkSettings.Networks.($bsC.AccessName).GwPriority -ne 1 -or
      $bsProxy.NetworkSettings.Networks.($bsC.InternalName).GwPriority -ne 0 -or
      $bsAccess.Id -ne $Repair.accessNetworkId -or $bsAccess.Name -ne $bsC.AccessName -or $bsAccess.Driver -ne 'bridge' -or $bsAccess.Internal -or
      $bsAccess.Labels.'com.aibry.acceptance' -ne $bsC.Marker -or @($bsAccess.Containers.PSObject.Properties).Count -ne 1 -or
      $null -eq $bsAccess.Containers.($Repair.proxyId)) { throw 'Proxy isolation mismatch.' }
  $bsRequested=@($bsProxy.HostConfig.PortBindings.'15432/tcp')
  $bsEffective=@($bsProxy.NetworkSettings.Ports.'15432/tcp')
  $bsNonempty=@($bsProxy.NetworkSettings.Ports.PSObject.Properties | Where-Object { $null -ne $_.Value -and @($_.Value).Count -gt 0 })
  if (@($bsProxy.HostConfig.PortBindings.PSObject.Properties).Count -ne 1 -or $bsNonempty.Count -ne 1 -or
      $bsNonempty[0].Name -ne '15432/tcp' -or $bsRequested.Count -ne 1 -or $bsEffective.Count -ne 1 -or
      $bsRequested[0].HostIp -ne '127.0.0.1' -or $bsRequested[0].HostPort -ne '55439' -or
      $bsEffective[0].HostIp -ne '127.0.0.1' -or $bsEffective[0].HostPort -ne '55439') { throw 'Effective proxy publication mismatch.' }
}
