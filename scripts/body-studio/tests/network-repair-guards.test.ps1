# Pure in-memory guard tests. Never runs Docker, networking, credentials, or database operations.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\network-repair-guards.ps1')
function Invoke-BsRepairDocker { throw 'Forbidden external Docker call in in-memory tests.' }
function Get-BsRepairJson {
  param([string[]]$DockerArguments)
  $bsKey=$DockerArguments[0]+'|'+$DockerArguments[-1]
  if (-not $script:bsFixtures.ContainsKey($bsKey)) { throw 'Unexpected fixture lookup.' }
  return $script:bsFixtures[$bsKey]
}
$bsC=Get-BsRepairConstants
$script:bsPgId='a'*64
$script:bsNetId='b'*64
$script:bsProxyId='c'*64
$script:bsAccessId='d'*64
$script:bsPgImage='sha256:'+('e'*64)
$script:bsProxyImageId='sha256:'+('f'*64)
$script:bsProxyImage='docker.io/alpine/socat@sha256:'+('1'*64)
$script:bsReceipt=[pscustomobject]@{containerId=$bsPgId;networkId=$bsNetId;imageId=$bsPgImage;engineId='fixture-engine'}
$script:bsRepair=[pscustomobject]@{proxyId=$bsProxyId;accessNetworkId=$bsAccessId;proxyImage=$bsProxyImage;proxyImageId=$bsProxyImageId;postgresIP='172.25.0.2'}
$script:bsPassed=0
function Convert-BsFixture($Value) { return ($Value | ConvertTo-Json -Depth 40 | ConvertFrom-Json) }
function Reset-BsFixtures {
  $bsImageConfig=@{Env=@('PATH=/usr/bin');Entrypoint=@('docker-entrypoint.sh');User=''}
  $bsPgConfig=@{Image=$bsC.PgImage;Labels=@{'com.aibry.acceptance'=$bsC.Marker};User='';Entrypoint=@('docker-entrypoint.sh')
    Cmd=@('postgres','-c','max_connections=24','-c','password_encryption=scram-sha-256','-c','log_statement=none','-c','log_min_error_statement=panic')
    Env=@('PATH=/usr/bin','PGDATA=/var/lib/postgresql/data','POSTGRES_USER=mi_bs_admin','POSTGRES_DB=midnight_ink_body_studio_test',
      'POSTGRES_PASSWORD_FILE=/run/secrets/admin.password','POSTGRES_HOST_AUTH_METHOD=scram-sha-256','POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256')}
  $bsPgHost=@{RestartPolicy=@{Name='no'};AutoRemove=$false;Privileged=$false;ReadonlyRootfs=$false;CapAdd=$null
    Memory=3221225472;NanoCpus=2000000000;ShmSize=268435456;NetworkMode=$bsC.InternalName;PublishAllPorts=$false
    PortBindings=@{'5432/tcp'=@(@{HostIp='127.0.0.1';HostPort='55439'})};Tmpfs=@{'/var/lib/postgresql/data'='rw,nosuid,nodev,size=2147483648'}}
  $bsPgMounts=@(@{Type='bind';RW=$false;Source=($bsC.Run+'\private\secrets');Destination='/run/secrets'},
    @{Type='bind';RW=$false;Source=($bsC.Run+'\private\bootstrap.sql');Destination='/docker-entrypoint-initdb.d/010-acceptance.sql'})
  $script:bsPg=Convert-BsFixture @{Id=$bsPgId;Name=('/'+$bsC.PgName);Image=$bsPgImage;Config=$bsPgConfig;HostConfig=$bsPgHost;Mounts=$bsPgMounts
    State=@{Running=$true;Restarting=$false;Pid=123;StartedAt='fixture-start'};RestartCount=0
    NetworkSettings=@{Networks=@{($bsC.InternalName)=@{NetworkID=$bsNetId;IPAddress='172.25.0.2'}};Ports=@{'5432/tcp'=$null}}}
  $script:bsInternal=Convert-BsFixture @{Id=$bsNetId;Name=$bsC.InternalName;Internal=$true;Driver='bridge';Labels=@{'com.aibry.acceptance'=$bsC.Marker};Containers=@{($bsPgId)=@{Name=$bsC.PgName}}}
  $bsProxyHost=@{RestartPolicy=@{Name='no'};AutoRemove=$false;Privileged=$false;ReadonlyRootfs=$true;CapDrop=@('ALL');CapAdd=$null
    SecurityOpt=@('no-new-privileges:true');Memory=67108864;NanoCpus=250000000;PidsLimit=64;LogConfig=@{Type='none'};PublishAllPorts=$false
    Devices=$null;NetworkMode=$bsC.AccessName;PortBindings=@{'15432/tcp'=@(@{HostIp='127.0.0.1';HostPort='55439'})}}
  $script:bsProxy=Convert-BsFixture @{Id=$bsProxyId;Name=('/'+$bsC.ProxyName);Image=$bsProxyImageId
    Config=@{Image=$bsProxyImage;Labels=@{'com.aibry.acceptance'=$bsC.Marker};User='65534:65534';Entrypoint=@('/usr/bin/socat');Env=@('PATH=/usr/bin')
      Cmd=@('TCP4-LISTEN:15432,reuseaddr,fork','TCP4:172.25.0.2:5432,connect-timeout=5')}
    State=@{Running=$true;Restarting=$false};HostConfig=$bsProxyHost;Mounts=$null
    NetworkSettings=@{Networks=@{($bsC.AccessName)=@{NetworkID=$bsAccessId;GwPriority=1};($bsC.InternalName)=@{NetworkID=$bsNetId;GwPriority=0}}
      Ports=@{'15432/tcp'=@(@{HostIp='127.0.0.1';HostPort='55439'})}}}
  $script:bsAccess=Convert-BsFixture @{Id=$bsAccessId;Name=$bsC.AccessName;Internal=$false;Driver='bridge';Labels=@{'com.aibry.acceptance'=$bsC.Marker};Containers=@{($bsProxyId)=@{Name=$bsC.ProxyName}}}
  $script:bsFixtures=@{
    ('container|'+$bsPgId)=$bsPg;('network|'+$bsNetId)=$bsInternal
    ('image|'+$bsC.PgImage)=(Convert-BsFixture @{Id=$bsPgImage;Config=$bsImageConfig})
    ('container|'+$bsProxyId)=$bsProxy;('network|'+$bsAccessId)=$bsAccess
    ('image|'+$bsProxyImage)=(Convert-BsFixture @{Id=$bsProxyImageId;Os='linux';Architecture='amd64';Config=@{Env=@('PATH=/usr/bin')}})
  }
}
function Test-BsPass([string]$Name,[scriptblock]$Body) {
  Reset-BsFixtures
  try { $null=& $Body } catch { throw ('In-memory guard test failed: '+$Name) }
  $script:bsPassed++
}
function Test-BsReject([string]$Name,[scriptblock]$Body) {
  Reset-BsFixtures
  $bsRejected=$false
  try { $null=& $Body } catch { $bsRejected=$true }
  if (-not $bsRejected) { throw ('In-memory guard accepted invalid fixture: '+$Name) }
  $script:bsPassed++
}
Test-BsPass 'original null CapAdd and requested-only port' { Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsPass 'original strict string arrays accept different CLR array types' {
  $bsPg.Config.Cmd=[string[]]$bsPg.Config.Cmd
  $bsPg.Config.Entrypoint=[string[]]@('docker-entrypoint.sh')
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original changed command' { $bsPg.Config.Cmd[0]='sh'; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original command case change' { $bsPg.Config.Cmd[0]='Postgres'; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original reordered arguments' {
  $bsSwap=$bsPg.Config.Cmd[2]; $bsPg.Config.Cmd[2]=$bsPg.Config.Cmd[4]; $bsPg.Config.Cmd[4]=$bsSwap
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original missing command element' { $bsPg.Config.Cmd=$bsPg.Config.Cmd[0..7]; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original extra command element' { $bsPg.Config.Cmd+=@('--help'); Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original non-string command element' { $bsPg.Config.Cmd[2]=24; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original null command element' { $bsPg.Config.Cmd[2]=$null; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original scalar command' { $bsPg.Config.Cmd='postgres'; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original changed entrypoint' { $bsPg.Config.Entrypoint=@('other-entrypoint.sh'); Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original entrypoint case change' { $bsPg.Config.Entrypoint=@('Docker-entrypoint.sh'); Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original missing entrypoint element' { $bsPg.Config.Entrypoint=@(); Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original extra entrypoint element' { $bsPg.Config.Entrypoint=@('docker-entrypoint.sh','extra'); Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original non-string entrypoint element' { $bsPg.Config.Entrypoint=@(1); Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original null entrypoint element' { $bsPg.Config.Entrypoint=@($null); Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original scalar entrypoint' { $bsPg.Config.Entrypoint='docker-entrypoint.sh'; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original absent entrypoint' { $bsPg.Config.Entrypoint=$null; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsPass 'original matching multi-element entrypoint' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.Entrypoint=@('/bin/sh','docker-entrypoint.sh')
  $bsPg.Config.Entrypoint=[string[]]@('/bin/sh','docker-entrypoint.sh')
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original reordered entrypoint' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.Entrypoint=@('/bin/sh','docker-entrypoint.sh')
  $bsPg.Config.Entrypoint=@('docker-entrypoint.sh','/bin/sh')
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original matching but non-string entrypoint elements' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.Entrypoint=@(1)
  $bsPg.Config.Entrypoint=@(1)
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original matching but scalar entrypoints' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.Entrypoint='docker-entrypoint.sh'
  $bsPg.Config.Entrypoint='docker-entrypoint.sh'
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original matching but null entrypoints' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.Entrypoint=$null
  $bsPg.Config.Entrypoint=$null
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsPass 'original null image user permits exactly empty container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=$null
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsPass 'original absent image user permits exactly empty container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.PSObject.Properties.Remove('User')
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original null image user rejects explicit container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=$null
  $bsPg.Config.User='postgres'
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original null image user rejects whitespace container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=$null
  $bsPg.Config.User=' '
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original null image user rejects null container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=$null
  $bsPg.Config.User=$null
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original null image user rejects numeric container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=$null
  $bsPg.Config.User=0
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original numeric image user is not an unset default' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=0
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original matching numeric users are invalid' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=0
  $bsPg.Config.User=0
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original boolean image user is invalid' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=$false
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original array image user is invalid' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=@('')
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original object image user is invalid' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User=[pscustomobject]@{User=''}
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original wrong user' { $bsPg.Config.User='postgres'; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original absent user' { $bsPg.Config.User=$null; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'original non-string user' { $bsPg.Config.User=0; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsPass 'original matching case-sensitive user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User='fixture-user'
  $bsPg.Config.User='fixture-user'
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original user case mismatch' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User='fixture-user'
  $bsPg.Config.User='Fixture-user'
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original explicit image user rejects empty container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User='fixture-user'
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original explicit image user rejects changed identity' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User='fixture-user'
  $bsPg.Config.User='another-user'
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original explicit image user rejects null container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User='fixture-user'
  $bsPg.Config.User=$null
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original explicit image user rejects numeric container user' {
  $bsFixtures[('image|'+$bsC.PgImage)].Config.User='0'
  $bsPg.Config.User=0
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsPass 'proxy null optional collections' { Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair }
Test-BsPass 'original internal network permits only the recorded proxy' {
  $bsInternal.Containers | Add-Member -NotePropertyName $bsProxyId -NotePropertyValue ([pscustomobject]@{Name=$bsC.ProxyName})
  Assert-BsOriginalPostgres -Receipt $bsReceipt -AllowedProxyId $bsProxyId
}
Test-BsReject 'original unexpectedly restarted' {
  $bsBefore=(Assert-BsOriginalPostgres -Receipt $bsReceipt).Fingerprint
  $bsPg.State.StartedAt='unexpected-restart'
  Assert-BsOriginalPostgres -Receipt $bsReceipt -ExpectedFingerprint $bsBefore
}
Test-BsReject 'original extra network' {
  $bsPg.NetworkSettings.Networks | Add-Member -NotePropertyName 'unapproved' -NotePropertyValue ([pscustomobject]@{NetworkID='2'*64})
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original effective wildcard publication' {
  $bsPg.NetworkSettings.Ports.'5432/tcp'=@([pscustomobject]@{HostIp='0.0.0.0';HostPort='55439'})
  Assert-BsOriginalPostgres -Receipt $bsReceipt
}
Test-BsReject 'original writable secret mount' { $bsPg.Mounts[0].RW=$true; Assert-BsOriginalPostgres -Receipt $bsReceipt }
Test-BsReject 'proxy requested without effective publication' { $bsProxy.NetworkSettings.Ports.'15432/tcp'=$null; Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair }
Test-BsReject 'proxy wildcard effective publication' { $bsProxy.NetworkSettings.Ports.'15432/tcp'[0].HostIp='0.0.0.0'; Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair }
Test-BsReject 'proxy root user' { $bsProxy.Config.User='0'; Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair }
Test-BsReject 'proxy added capability' { $bsProxy.HostConfig.CapAdd=@('NET_ADMIN'); Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair }
Test-BsReject 'proxy writable filesystem' { $bsProxy.HostConfig.ReadonlyRootfs=$false; Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair }
Test-BsReject 'proxy secret mount' { $bsProxy.Mounts=@([pscustomobject]@{Type='bind';Source='fixture-only'}); Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair }
Test-BsReject 'proxy third network' {
  $bsProxy.NetworkSettings.Networks | Add-Member -NotePropertyName 'unapproved' -NotePropertyValue ([pscustomobject]@{NetworkID='2'*64})
  Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair
}
Test-BsReject 'access network unrelated member' {
  $bsAccess.Containers | Add-Member -NotePropertyName ('3'*64) -NotePropertyValue ([pscustomobject]@{Name='unrelated'})
  Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair
}
Test-BsReject 'proxy payload-logging command' { $bsProxy.Config.Cmd=@('-v'); Assert-BsProxyConfiguration -Receipt $bsReceipt -Repair $bsRepair }
Write-Output ('{"status":"IN_MEMORY_GUARD_TESTS_PASSED","tests":'+$bsPassed+',"dockerExecuted":false,"databaseConnected":false}')
