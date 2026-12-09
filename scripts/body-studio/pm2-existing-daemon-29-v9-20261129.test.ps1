$ErrorActionPreference='Stop'
# Offline tests extract the actual production functions, with no production entrypoint execution.
$tokens=$null;$errors=$null
$source=Join-Path $PSScriptRoot 'pm2-rpc-owner-only-v9-20261129.ps1'
$ast=[Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'PARSE_FAILED'}
foreach($name in @('Assert-BoundOwner','Invoke-BoundRpc','Read-Target','Assert-AppState','Confirm-StopCompletion')){
 $definition=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true))
 if($definition.Count -ne 1){throw 'FUNCTION_NOT_UNIQUE'}
 . ([scriptblock]::Create($definition[0].Extent.Text))
}
Add-Type -AssemblyName System.Web.Extensions
Add-Type -TypeDefinition @'
public static class BodyStudioRpcOwnerV9 {
 public static uint Owner=12052;
 public static bool Api=true;
 public static int Writes=0;
 public static string Response;
 public static bool NormalizeOnStop=false;
 public static int StopWrites=0;
 public static bool GetNamedPipeServerProcessId(object handle,out uint pid){pid=Owner;return Api;}
 public static string Exchange(object handle,string request,string correlation){Writes++;if(request.Contains("stopProcessId")){StopWrites++;if(NormalizeOnStop)Response=Response.Replace("waiting restart","stopped");}return Response;}
}
'@
$serializer=New-Object Web.Script.Serialization.JavaScriptSerializer
$serializer.MaxJsonLength=4194304
$h='FIXTURE_ONLY';$result=@{};$requestNumber=0
$owner=@{Sid='FIXTURE_OWNER'}
$p=@(@{CreationDate=[datetime]'2026-11-14T17:42:32Z';CommandLine='FIXTURE_DAEMON';ExecutablePath='FIXTURE_NODE'})
$script:daemon=$p[0].Clone()
$script:appProcess=@{ParentProcessId=12052;CreationDate=[datetime]'2026-11-15T00:00:00Z'}
$script:ownerSid='FIXTURE_OWNER'
$script:listeners=@(@{LocalPort=3031;LocalAddress='192.168.1.82';OwningProcess=9876})
$script:oldProcess=@()
function Get-CimInstance {param($ClassName,$Filter,$ErrorAction) if($Filter -ceq 'ProcessId=12052'){return $script:daemon}elseif($Filter -ceq 'ProcessId=5555'){return $script:oldProcess}else{return $script:appProcess}}
function Invoke-CimMethod {param($InputObject,$MethodName,$ErrorAction) return @{ReturnValue=0;Sid=$script:ownerSid}}
function Get-NetTCPConnection {param($State,$ErrorAction) return $script:listeners}
function Target {
 @{name='midnight-ink';pm_id=29;pid=9876;pm2_env=@{status='online';exec_mode='fork_mode';watch=$false;pm_cwd='C:\Users\bryan\aibry\projects\midnight-ink';pm_exec_path='C:\Users\bryan\aibry\projects\midnight-ink\scripts\server.mjs'}}
}
function Set-Reply($Rows) { [BodyStudioRpcOwnerV9]::Response=ConvertTo-Json -InputObject @{args=@(,$Rows);error=$null} -Depth 8 -Compress }
$script:passed=0
function Check([string]$Name,[scriptblock]$Run,[string]$Expected='') {
 $caught=$null
 try{& $Run}catch{$caught=$_.Exception.Message}
 if($Expected){if($caught -cne $Expected){throw "TEST_FAILED: $Name"}}
 elseif($null -ne $caught){throw "TEST_FAILED: $Name"}
 $script:passed++;Write-Output "PASS $Name"
}
Set-Reply @((Target))
Check 'correct owner and app inventory' {$null=Read-Target}
Check 'correct process owner and listener' {$null=Assert-AppState (Target)}
$writes=[BodyStudioRpcOwnerV9]::Writes
[BodyStudioRpcOwnerV9]::Owner=7732
Check 'wrong pipe owner prevents write' {$null=Invoke-BoundRpc 'getMonitorData' @{}} 'PIPE_PID_OWNER_MISMATCH'
if([BodyStudioRpcOwnerV9]::Writes -ne $writes){throw 'UNSAFE_WRITE'}
[BodyStudioRpcOwnerV9]::Owner=12052
[BodyStudioRpcOwnerV9]::Api=$false
Check 'native API failure prevents write' {$null=Invoke-BoundRpc 'getMonitorData' @{}} 'PIPE_PID_API_ERROR'
[BodyStudioRpcOwnerV9]::Api=$true
$script:daemon.CreationDate=[datetime]'2026-11-16T00:00:00Z'
Check 'changed daemon creation prevents write' {$null=Invoke-BoundRpc 'getMonitorData' @{}} 'DAEMON_PROCESS_IDENTITY_CHANGED'
$script:daemon=$p[0].Clone()
$script:ownerSid='WRONG_OWNER'
Check 'changed daemon SID prevents write' {$null=Invoke-BoundRpc 'getMonitorData' @{}} 'DAEMON_PROCESS_IDENTITY_CHANGED'
$script:ownerSid='FIXTURE_OWNER'
if([BodyStudioRpcOwnerV9]::Writes -ne $writes){throw 'UNSAFE_WRITE'}
foreach($kind in @('id','cwd','script','watch','mode','duplicate')) {
 $target=Target
 switch($kind){
  'id'{$target.pm_id=30}
  'cwd'{$target.pm2_env.pm_cwd='C:\wrong'}
  'script'{$target.pm2_env.pm_exec_path='C:\wrong.mjs'}
  'watch'{$target.pm2_env.watch=$true}
  'mode'{$target.pm2_env.exec_mode='cluster_mode'}
 }
 if($kind -eq 'duplicate'){Set-Reply @($target,$target)}else{Set-Reply @($target)}
 Check "target rejects $kind" {$null=Read-Target} 'PM2_TARGET_DRIFT'
}
$script:listeners[0].OwningProcess=9999
Check 'wrong listener pid' {$null=Assert-AppState (Target)} 'PM2_PRESTOP_LISTENER_DRIFT'
$script:listeners[0].OwningProcess=9876
$script:appProcess.ParentProcessId=7732
Check 'wrong application parent' {$null=Assert-AppState (Target)} 'PM2_APP_PROCESS_DRIFT'
$script:appProcess.ParentProcessId=12052
$stopped=Target;$stopped.pid=0;$stopped.pm2_env.status='stopped'
Check 'stopped app with occupied port' {$null=Assert-AppState $stopped} 'PM2_PRESTART_LISTENER_DRIFT'
$script:listeners=@()
Check 'stopped app with vacant port' {$null=Assert-AppState $stopped}
$unexpected=Target;$unexpected.pm2_env.status='launching'
Check 'unexpected app state' {$null=Assert-AppState $unexpected} 'PM2_APP_STATE_DRIFT'
$Action='stop29';$RecoveryQuiesce=$true;$ExpectedExitedPid=5555
$waiting=Target;$waiting.pid=0;$waiting.pm2_env.status='waiting restart'
Check 'recovery waiting restart requires absent old process and vacant port' {$null=Assert-AppState $waiting}
$script:oldProcess=@(@{ProcessId=5555})
Check 'recovery rejects present old process' {$null=Assert-AppState $waiting} 'PM2_OLD_PROCESS_STILL_PRESENT'
$script:oldProcess=@();$script:listeners=@(@{LocalPort=3031;OwningProcess=9999})
Check 'recovery rejects occupied port' {$null=Assert-AppState $waiting} 'PM2_PRESTART_LISTENER_DRIFT'
$script:listeners=@();$RecoveryQuiesce=$false
Check 'ordinary mode rejects waiting restart' {$null=Assert-AppState $waiting} 'PM2_APP_STATE_DRIFT'
[BodyStudioRpcOwnerV9]::NormalizeOnStop=$true
Set-Reply @($waiting)
Check 'acknowledged stop normalizes delayed exit on the same verified pipe' {Confirm-StopCompletion 5555}
if([BodyStudioRpcOwnerV9]::StopWrites -ne 1){throw 'NORMALIZATION_NOT_SCOPED'}
Set-Reply @($waiting);$script:listeners=@(@{LocalPort=3031;OwningProcess=9999})
Check 'delayed exit with occupied port never normalizes' {Confirm-StopCompletion 5555} 'PM2_PRESTART_LISTENER_DRIFT'
if([BodyStudioRpcOwnerV9]::StopWrites -ne 1){throw 'UNSAFE_NORMALIZATION'}
$script:listeners=@();$bad=Target;$bad.pid=0;$bad.pm2_env.status='errored';Set-Reply @($bad)
Check 'unexpected post-stop state never normalizes' {Confirm-StopCompletion 5555} 'PM2_STOP_COMPLETION_DRIFT'
if([BodyStudioRpcOwnerV9]::StopWrites -ne 1){throw 'UNSAFE_NORMALIZATION'}
Write-Output "NATIVE_RPC_OFFLINE_TESTS_PASSED=$script:passed"
