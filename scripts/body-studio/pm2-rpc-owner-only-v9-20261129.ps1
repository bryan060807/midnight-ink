param([ValidateSet('owner','read','stop29','restart29')][string]$Action='owner',[switch]$ApprovedPm229Operation,[switch]$RecoveryQuiesce,[int]$ExpectedExitedPid=0)
$ErrorActionPreference = 'Stop'
# Read-only proof of the EXACT existing PM2 named-pipe server process.
# Default owner mode is read-only. Scoped RPC uses this exact verified native handle; never reconnects.
$stage='INIT'
$result = [ordered]@{status='OWNER_BLOCKED';daemonPidVerified=$false;rpcContacted=$false}
try {
 if (-not ('BodyStudioRpcOwnerV9' -as [type])) {
 Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.IO;
using System.Text;
using System.Diagnostics;
using Microsoft.Win32.SafeHandles;
public static class BodyStudioRpcOwnerV9 {
    private static FileStream rpcStream;
    public static void CloseStream() { if (rpcStream != null) { rpcStream.Dispose(); rpcStream = null; } }
    public static string Stage = "RPC_STREAM_OPEN";
    // One fixed AMP/axon request on the already identified pipe handle. No reconnect.
    public static string Exchange(SafeFileHandle handle, string requestJson, string correlation) {
        Stage = "RPC_STREAM_OPEN";
        {
            // Bind the asynchronous Windows handle once for the whole RPC session.
            var stream = rpcStream ?? (rpcStream = new FileStream(new SafeFileHandle(handle.DangerousGetHandle(), false), FileAccess.ReadWrite, 4096, true));
            var clock = Stopwatch.StartNew();
            byte[] body = Encoding.UTF8.GetBytes("j:" + requestJson);
            byte[] id = Encoding.UTF8.GetBytes(correlation);
            using (var request = new MemoryStream()) {
                request.WriteByte(0x12);
                foreach (byte[] part in new byte[][] { body, id }) {
                    int n = part.Length;
                    byte[] size = { (byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n };
                    request.Write(size, 0, 4); request.Write(part, 0, n);
                }
                byte[] bytes = request.ToArray();
                Stage = "RPC_WRITE";
                var write = stream.BeginWrite(bytes, 0, bytes.Length, null, null);
                if (!write.AsyncWaitHandle.WaitOne(30000)) throw new IOException("TIMEOUT");
                stream.EndWrite(write);
            }
            Stage = "RPC_FRAME_HEADER";
            byte[] meta = ReadExact(stream, 1, clock);
            if (meta[0] != 0x12) throw new IOException("FRAME");
            string[] parts = new string[2]; int total = 0;
            for (int i = 0; i < 2; i++) {
                Stage = "RPC_PART_LENGTH";
                byte[] size = ReadExact(stream, 4, clock);
                uint n = ((uint)size[0] << 24) | ((uint)size[1] << 16) | ((uint)size[2] << 8) | size[3];
                if (n > 4194304 || n < 2 || total + n > 4194304) throw new IOException("LIMIT");
                total += (int)n;
                Stage = "RPC_PART_BODY";
                parts[i] = new UTF8Encoding(false, true).GetString(ReadExact(stream, (int)n, clock));
            }
            Stage = "RPC_CORRELATION";
            if (parts[1] != correlation || !parts[0].StartsWith("j:")) throw new IOException("REPLY");
            return parts[0].Substring(2);
        }
    }
    private static byte[] ReadExact(FileStream stream, int count, Stopwatch clock) {
        byte[] bytes = new byte[count]; int offset = 0;
        while (offset < count) {
            int remaining = 30000 - (int)clock.ElapsedMilliseconds;
            if (remaining <= 0) throw new IOException("TIMEOUT");
            var read = stream.BeginRead(bytes, offset, count - offset, null, null);
            if (!read.AsyncWaitHandle.WaitOne(remaining)) throw new IOException("TIMEOUT");
            int n = stream.EndRead(read);
            if (n == 0) throw new IOException("EOF");
            offset += n;
        }
        return bytes;
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool WaitNamedPipeW(string name, uint timeout);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern SafeFileHandle CreateFileW(string name, uint access, uint share,
        IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool GetNamedPipeServerProcessId(SafeFileHandle pipe, out uint pid);
}
'@
 }
 if($Action -in @('stop29','restart29') -and -not $ApprovedPm229Operation){throw 'RPC_MODE_REJECTED'}
 if($RecoveryQuiesce -and ($Action -ne 'stop29' -or $ExpectedExitedPid -le 0)){throw 'RPC_MODE_REJECTED'}
 $stage='PROCESS_QUERY'
 $p=@(Get-CimInstance Win32_Process -Filter "ProcessId=12052" -ErrorAction Stop)
 $stage='PROCESS_PIN'
 if($p.Count -ne 1 -or -not $p[0].CreationDate -or
    $p[0].CreationDate.ToUniversalTime().ToString('o') -cne '2026-11-14T17:42:32.5525900Z' -or
    $p[0].CommandLine -notmatch '(?i)[\\/]pm2[\\/]lib[\\/]Daemon\.js(?:"|\s|$)' -or
    $p[0].ExecutablePath -notmatch '(?i)[\\/]node\.exe$') { throw 'DAEMON_IDENTITY' }
 $stage='OWNER_SID'
 $owner=Invoke-CimMethod -InputObject $p[0] -MethodName GetOwnerSid -ErrorAction Stop
 if($owner.ReturnValue -ne 0 -or -not $owner.Sid) { throw 'OWNER_IDENTITY' }
 $sha=[Security.Cryptography.SHA256]::Create()
 try { $sidHash=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($owner.Sid.ToLowerInvariant())))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
 if($sidHash -cne '61a085099f1228bb6cd1076c12c56248ff3a7b110b22897869af2ce37e58be5f') { throw 'SID_CHANGED' }
 $stage='PIPE_WAIT'
 $pipe='\\.\pipe\rpc.sock'
 if(-not [BodyStudioRpcOwnerV9]::WaitNamedPipeW($pipe,1000)) {
  $result.nativeError=[Runtime.InteropServices.Marshal]::GetLastWin32Error()
  throw 'PIPE_UNAVAILABLE'
 }
 $stage='PIPE_OPEN'
 $h=[BodyStudioRpcOwnerV9]::CreateFileW($pipe,3221225472,0,[IntPtr]::Zero,3,1074790400,[IntPtr]::Zero)
 try {
  if($h.IsInvalid){
   $result.nativeError=[Runtime.InteropServices.Marshal]::GetLastWin32Error()
   throw 'PIPE_OPEN'
  }
  $result.rpcContacted=$true
  $stage='PIPE_PID'
  [uint32]$serverPid=0
  if(-not [BodyStudioRpcOwnerV9]::GetNamedPipeServerProcessId($h,[ref]$serverPid)) {
   $result.nativeError=[Runtime.InteropServices.Marshal]::GetLastWin32Error()
   throw 'PIPE_PID_API_ERROR'
  }
  if($serverPid -ne 12052){$result.observedPid=[long]$serverPid;throw 'PIPE_PID_OWNER_MISMATCH'}
  $stage='POST_PIPE_PROCESS_PIN'
  $p2=@(Get-CimInstance Win32_Process -Filter "ProcessId=12052" -ErrorAction Stop)
  if($p2.Count -ne 1 -or
    $p2[0].CreationDate.ToUniversalTime().ToString('o') -cne $p[0].CreationDate.ToUniversalTime().ToString('o') -or
    $p2[0].CommandLine -cne $p[0].CommandLine -or
    $p2[0].ExecutablePath -cne $p[0].ExecutablePath){throw 'DAEMON_CHANGED'}
  if($Action -ne 'owner') {
   Add-Type -AssemblyName System.Web.Extensions
   $serializer=New-Object System.Web.Script.Serialization.JavaScriptSerializer
   $serializer.MaxJsonLength=4194304; $serializer.RecursionLimit=100
   $requestNumber=0
   function Assert-BoundOwner {
    [uint32]$boundServerPid=0
    if(-not [BodyStudioRpcOwnerV9]::GetNamedPipeServerProcessId($h,[ref]$boundServerPid)) {
     $result.nativeError=[Runtime.InteropServices.Marshal]::GetLastWin32Error();throw 'PIPE_PID_API_ERROR'
    }
    if($boundServerPid -ne 12052){$result.observedPid=[long]$boundServerPid;throw 'PIPE_PID_OWNER_MISMATCH'}
    $current=@(Get-CimInstance Win32_Process -Filter 'ProcessId=12052' -ErrorAction Stop)
    if($current.Count -ne 1 -or $current[0].CreationDate -ne $p[0].CreationDate -or
       $current[0].CommandLine -cne $p[0].CommandLine -or $current[0].ExecutablePath -cne $p[0].ExecutablePath){throw 'DAEMON_PROCESS_IDENTITY_CHANGED'}
    $currentOwner=Invoke-CimMethod -InputObject $current[0] -MethodName GetOwnerSid -ErrorAction Stop
    if($currentOwner.ReturnValue -ne 0 -or $currentOwner.Sid -cne $owner.Sid){throw 'DAEMON_PROCESS_IDENTITY_CHANGED'}
   }
   function Invoke-BoundRpc([string]$Method,$Argument) {
    Assert-BoundOwner
    $script:requestNumber++
    $correlation='s:midnight-ink-v9:'+ $script:requestNumber
    $json=ConvertTo-Json -InputObject @{type='call';method=$Method;args=@($Argument)} -Depth 5 -Compress
    $reply=$serializer.DeserializeObject([BodyStudioRpcOwnerV9]::Exchange($h,$json,$correlation))
    if($reply -isnot [Collections.IDictionary] -or $null -ne $reply['error'] -or $reply['args'] -isnot [array]){throw 'RPC_REPLY_INVALID'}
    Assert-BoundOwner
    return ,$reply
   }
   function Read-Target {
    $reply=Invoke-BoundRpc 'getMonitorData' @{}
    $argsValue=$reply['args']
    if($argsValue.Length -ne 1 -or $argsValue[0] -isnot [array]){throw 'RPC_REPLY_INVALID'}
    $matching=@($argsValue[0] | Where-Object {$_ -is [Collections.IDictionary] -and ($_['pm_id'] -eq 29 -or $_['name'] -ceq 'midnight-ink')})
    if($matching.Count -ne 1){throw 'PM2_TARGET_DRIFT'}
    $target=$matching[0];$envValue=$target['pm2_env'];$repo='C:\Users\bryan\aibry\projects\midnight-ink'
    if($target['pm_id'] -isnot [int] -or $target['pm_id'] -ne 29 -or $target['name'] -cne 'midnight-ink' -or
       $envValue -isnot [Collections.IDictionary] -or $envValue['exec_mode'] -cne 'fork_mode' -or
       $envValue['watch'] -isnot [bool] -or $envValue['watch'] -ne $false -or
       $envValue['pm_cwd'] -isnot [string] -or $envValue['pm_exec_path'] -isnot [string] -or
       -not [string]::Equals($envValue['pm_cwd'].Replace('/','\'),$repo,[StringComparison]::OrdinalIgnoreCase) -or
       -not [string]::Equals($envValue['pm_exec_path'].Replace('/','\'),"$repo\scripts\server.mjs",[StringComparison]::OrdinalIgnoreCase)){throw 'PM2_TARGET_DRIFT'}
    return ,$target
   }
   function Assert-AppState($Target) {
    $envValue=$Target['pm2_env']
    $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq 3031)
    if($envValue['status'] -ceq 'online' -and $Target['pid'] -is [int] -and $Target['pid'] -gt 0) {
     $appProcess=@(Get-CimInstance Win32_Process -Filter ('ProcessId='+$Target['pid']) -ErrorAction Stop)
     if($appProcess.Count -ne 1 -or $appProcess[0].ParentProcessId -ne 12052 -or -not $appProcess[0].CreationDate -or
        $appProcess[0].CreationDate -le $p[0].CreationDate){throw 'PM2_APP_PROCESS_DRIFT'}
     $appOwner=Invoke-CimMethod -InputObject $appProcess[0] -MethodName GetOwnerSid -ErrorAction Stop
     if($appOwner.ReturnValue -ne 0 -or $appOwner.Sid -cne $owner.Sid){throw 'PM2_APP_OWNER_DRIFT'}
     if($listeners.Count -ne 1 -or $listeners[0].LocalAddress -cne '192.168.1.82' -or $listeners[0].OwningProcess -ne $Target['pid']){throw 'PM2_PRESTOP_LISTENER_DRIFT'}
     return $appProcess[0].CreationDate.ToUniversalTime().ToString('o')
    } elseif($envValue['status'] -ceq 'waiting restart' -and $Target['pid'] -eq 0 -and $RecoveryQuiesce -and $Action -ceq 'stop29') {
     # Installed PM2 handleExit assigns WAITING_RESTART even for intentional stops.
     # Recovery may clear its timer only after proving no app process or listener.
     if($listeners.Count -ne 0){throw 'PM2_PRESTART_LISTENER_DRIFT'}
     $oldProcess=@(Get-CimInstance Win32_Process -Filter ('ProcessId='+$ExpectedExitedPid) -ErrorAction Stop)
     if($oldProcess.Count -ne 0){throw 'PM2_OLD_PROCESS_STILL_PRESENT'}
     return 'waiting-restart-quiescent'
    } elseif($envValue['status'] -ceq 'stopped' -and $Target['pid'] -eq 0) {
     if($listeners.Count -ne 0){throw 'PM2_PRESTART_LISTENER_DRIFT'}
     return 'stopped'
    } else {throw 'PM2_APP_STATE_DRIFT'}
   }
   function Confirm-StopCompletion([int]$OldPid) {
    $deadline=[datetime]::UtcNow.AddSeconds(40)
    do {
     Assert-BoundOwner
     $remaining=@(Get-CimInstance Win32_Process -Filter ('ProcessId='+$OldPid) -ErrorAction Stop)
     if($remaining.Count -eq 0){break}
     if([datetime]::UtcNow -ge $deadline){throw 'PM2_STOP_PROCESS_EXIT_TIMEOUT'}
     Start-Sleep -Milliseconds 1000
    } while($true)
    $after=Read-Target
    if($after['pm2_env']['status'] -ceq 'waiting restart' -and $after['pid'] -eq 0) {
     # This follows an acknowledged stop, never an uncertain RPC. The installed
     # handleExit labels intentional delayed stops WAITING_RESTART. Clear only
     # this app's timer after the old process exited and its port is vacant.
     $RecoveryQuiesce=$true;$ExpectedExitedPid=$OldPid
     $null=Assert-AppState $after
     $null=Invoke-BoundRpc 'stopProcessId' 29
     $after=Read-Target
    }
    if($after['pm2_env']['status'] -cne 'stopped' -or $after['pid'] -ne 0){throw 'PM2_STOP_COMPLETION_DRIFT'}
    $null=Assert-AppState $after
   }
   $stage='RPC_READ_TARGET'
   $target=Read-Target
   if($Action -eq 'read') {
    # Read mode permits stopped state with a residual listener so waitQuiet can diagnose it.
    if($target['pm2_env']['status'] -ceq 'online') { $null=Assert-AppState $target }
    elseif($target['pm2_env']['status'] -cne 'stopped' -or $target['pid'] -ne 0){throw 'PM2_APP_STATE_DRIFT'}
    $fresh=Read-Target
    if($fresh['pid'] -ne $target['pid'] -or $fresh['pm2_env']['status'] -cne $target['pm2_env']['status']){throw 'PM2_APP_PROCESS_DRIFT'}
   } else {
    $pin=Assert-AppState $target
    $fresh=Read-Target
    if($fresh['pid'] -ne $target['pid'] -or $fresh['pm2_env']['status'] -cne $target['pm2_env']['status'] -or
       (Assert-AppState $fresh) -cne $pin){throw 'PM2_APP_PROCESS_DRIFT'}
    $stage='RPC_MUTATION'
    if($Action -eq 'stop29') {
     if($target['pm2_env']['status'] -cne 'online' -and -not ($RecoveryQuiesce -and $target['pm2_env']['status'] -ceq 'waiting restart' -and $target['pid'] -eq 0)){throw 'PM2_PRESTOP_IDENTITY_DRIFT'}
     $null=Invoke-BoundRpc 'stopProcessId' 29
     if(-not $RecoveryQuiesce){Confirm-StopCompletion $target['pid']}
     if($RecoveryQuiesce){
      $afterRecovery=Read-Target
      if($afterRecovery['pm2_env']['status'] -cne 'stopped' -or $afterRecovery['pid'] -ne 0){throw 'PM2_RECOVERY_STATE_DRIFT'}
      $null=Assert-AppState $afterRecovery
     }
    } else {
     if($target['pm2_env']['status'] -cne 'stopped' -or $target['pid'] -ne 0){throw 'PM2_PRESTART_IDENTITY_DRIFT'}
     $null=Invoke-BoundRpc 'restartProcessId' @{id=29}
    }
   }
   $result.rpcConnectionOwnerVerified=$true
   if($Action -eq 'read') {
    $result.logPaths=@{stdout=$target['pm2_env']['pm_out_log_path'];stderr=$target['pm2_env']['pm_err_log_path']}
    $result.app=@{name='midnight-ink';pm_id=29;pid=$target['pid'];pm2_env=@{status=$target['pm2_env']['status'];pm_cwd=$target['pm2_env']['pm_cwd'];pm_exec_path=$target['pm2_env']['pm_exec_path'];watch=$false;exec_mode='fork_mode'}}
   }
  }
  $result.status='PIPE_OWNER_PROVEN';$result.daemonPidVerified=$true;$result.pipeServerPid=12052
 } finally {[BodyStudioRpcOwnerV9]::CloseStream();if($null -ne $h){$h.Dispose()}}
} catch {
 $result.status='OWNER_BLOCKED'; $result.failureStage=$stage
 if($null -ne $target -and $target -is [Collections.IDictionary]) {
  $safeStatus=$target['pm2_env']['status']
  $result.observedApp=@{pm_id=$target['pm_id'];pid=$target['pid'];status=$(if($safeStatus -cin @('online','stopped','stopping','launching','errored','waiting restart')){$safeStatus}else{'UNEXPECTED'})}
 }
 $result.exceptionType=$_.Exception.GetType().Name
 if($stage -like 'RPC_*'){$result.rpcStage=[BodyStudioRpcOwnerV9]::Stage}
 $result.failure=if($stage -eq 'PROCESS_QUERY'){'DAEMON_PROCESS_IDENTITY_UNAVAILABLE'}
 elseif($_.Exception.Message -in @('PIPE_PID_API_ERROR','PIPE_PID_OWNER_MISMATCH')){$_.Exception.Message}
 elseif($stage -in @('PROCESS_PIN','OWNER_SID','POST_PIPE_PROCESS_PIN')){'DAEMON_PROCESS_IDENTITY_CHANGED'}
 elseif($stage -in @('PIPE_WAIT','PIPE_OPEN')){'PIPE_CONNECTION_FAILURE'}elseif($_.Exception.Message -match '^(PM2_[A-Z_]+|RPC_MODE_REJECTED|RPC_REPLY_INVALID|DAEMON_PROCESS_IDENTITY_CHANGED)$'){$_.Exception.Message}else{'OWNER_PROOF_UNAVAILABLE'}
 $exception=$_.Exception
 while($null -ne $exception){
  if($exception.Message -cin @('TIMEOUT','FRAME','LIMIT','REPLY','EOF')){$result.failure=$exception.Message;break}
  $exception=$exception.InnerException
 }
}
$result | ConvertTo-Json -Depth 5 -Compress
if(-not $result.daemonPidVerified){exit 1}
