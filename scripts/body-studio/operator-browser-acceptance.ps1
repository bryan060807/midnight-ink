# Operator-only browser acceptance. Starts owned test services and retains its fresh schema; no Docker or cleanup.
[CmdletBinding()]
param([switch]$ApprovedBrowserAcceptance,[switch]$ApprovedManualPreview,[switch]$ApprovedDesignStudioAcceptance)
if (([int]$ApprovedBrowserAcceptance.IsPresent + [int]$ApprovedManualPreview.IsPresent + [int]$ApprovedDesignStudioAcceptance.IsPresent) -ne 1) {
  throw 'Choose exactly one of -ApprovedBrowserAcceptance, -ApprovedManualPreview and -ApprovedDesignStudioAcceptance.'
}
$ErrorActionPreference='Stop'
$bsChild=$null
$bsPrivate='C:\Users\bryan\aibry\projects\.validation\midnight-ink-bs-acceptance-20261121\private'
$bsCategory='protected_credential_file_unavailable'
try {
  $bsCredentialPath=Join-Path $bsPrivate 'test.dpapi.xml'
  $bsItem=Get-Item -LiteralPath $bsCredentialPath -ErrorAction Stop
  while ($null -ne $bsItem) {
    if ($bsItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected credential path.' }
    if ($bsItem -is [IO.DirectoryInfo]) { $bsItem=$bsItem.Parent } else { $bsItem=$bsItem.Directory }
  }
  $bsCategory='dpapi_decryption_unavailable'
  $bsCred=Import-Clixml -LiteralPath $bsCredentialPath
  $bsCategory='protected_credential_identity_rejected'
  if ($bsCred -isnot [pscredential] -or $bsCred.UserName -cne 'mi_bs_test') { throw 'Unexpected test credential.' }
  $bsPassword=$bsCred.GetNetworkCredential().Password
  if ($bsPassword -cnotmatch '^[a-f0-9]{64}$') { throw 'Unexpected test credential format.' }
  $bsChildEnv=@{
    TEST_DATABASE_URL=('postgresql://mi_bs_test:'+$bsPassword+'@127.0.0.1:55439/midnight_ink_body_studio_test?sslmode=disable')
    NODE_ENV='test'; BODY_STUDIO_BROWSER_APPROVED='b253861e-7b07-4c1f-a503-7c8c3d2168ad'
  }
  if ($ApprovedManualPreview) { $bsChildEnv.BODY_STUDIO_MANUAL_PREVIEW='true' }
  if ($ApprovedDesignStudioAcceptance) { $bsChildEnv.DESIGN_STUDIO_BROWSER_ACCEPTANCE='true' }
  foreach ($bsName in 'SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA') {
    $bsValue=[Environment]::GetEnvironmentVariable($bsName,'Process')
    if ($null -ne $bsValue) { $bsChildEnv[$bsName]=$bsValue }
  }
  $bsCategory='acceptance_child_process_unavailable'
  $bsStart=[Diagnostics.ProcessStartInfo]::new()
  $bsStart.FileName=(Get-Command node -CommandType Application).Source
  $bsStart.WorkingDirectory=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
  $bsStart.Arguments='--import tsx scripts/body-studio/run-browser-acceptance.ts'
  $bsStart.UseShellExecute=$false
  $bsStart.CreateNoWindow=$true
  $bsStart.RedirectStandardInput=$ApprovedManualPreview.IsPresent
  $bsStart.RedirectStandardOutput=$true
  $bsStart.RedirectStandardError=$true
  $bsStart.EnvironmentVariables.Clear()
  foreach ($bsName in $bsChildEnv.Keys) { $bsStart.EnvironmentVariables[$bsName]=$bsChildEnv[$bsName] }
  $bsChild=[Diagnostics.Process]::Start($bsStart)
  if ($ApprovedManualPreview) {
    $bsCategory='manual_preview_start_failed'
    $bsErrTask=$bsChild.StandardError.ReadToEndAsync()
    $bsReadyTask=$bsChild.StandardOutput.ReadLineAsync()
    if (-not $bsReadyTask.Wait(240000)) { throw 'Manual preview readiness timeout.' }
    $bsLine=$bsReadyTask.GetAwaiter().GetResult()
    if ($null -eq $bsLine -or $bsLine.Length -gt 1024 -or $bsLine -match '[\r\n]') { throw 'Invalid preview readiness message.' }
    $bsReady=$bsLine | ConvertFrom-Json
    if ($bsReady.status -ceq 'MANUAL_PREVIEW_STOPPED' -and $bsReady.runId -cmatch '^[a-f0-9]{32}$' -and
        $bsReady.phase -cmatch '^[a-z0-9_]{1,90}$' -and $bsReady.schemasRetained -eq $true -and
        $bsReady.cleanupRun -eq $false) {
      [ordered]@{status='MANUAL_PREVIEW_STOPPED';runId=$bsReady.runId;phase=$bsReady.phase;schemasRetained=$true;cleanupRun=$false} | ConvertTo-Json -Compress
      exit 1
    }
    if ($bsReady.status -cne 'MANUAL_PREVIEW_READY' -or $bsReady.runId -cnotmatch '^[a-f0-9]{32}$' -or
        $bsReady.origin -cne 'http://localhost:3117' -or $bsReady.schemasRetained -ne $true -or
        $bsReady.cleanupRun -ne $false) { throw 'Unverified manual preview readiness.' }
    Write-Host 'Local Body Studio preview is ready.'
    Write-Host 'Open: http://localhost:3117/body-studio'
    Write-Host 'Log in with Mock AIBRY ID: Alice or Bob (TEST ONLY).'
    Write-Host ('Run ID: ' + $bsReady.runId)
    Write-Host 'This terminal controls the isolated test app. Keep it open while browsing.'
    try {
      $null=Read-Host 'Press ENTER when finished to stop this preview'
    } finally {
      try { $bsChild.StandardInput.WriteLine('STOP'); $bsChild.StandardInput.Flush(); $bsChild.StandardInput.Close() } catch { }
      if (-not $bsChild.WaitForExit(15000)) {
        $bsChild.Kill()
        $bsChild.WaitForExit()
      }
    }
    $bsCategory='manual_preview_shutdown_failed'
    $bsFinal=$bsChild.StandardOutput.ReadToEnd().Trim()
    $null=$bsErrTask.GetAwaiter().GetResult()
    if ($bsFinal.Length -gt 1024 -or $bsFinal -match '[\r\n]') { throw 'Invalid preview shutdown message.' }
    $bsClosed=$bsFinal | ConvertFrom-Json
    if ($bsChild.ExitCode -ne 0 -or $bsClosed.status -cne 'MANUAL_PREVIEW_CLOSED' -or
        $bsClosed.runId -cne $bsReady.runId -or $bsClosed.schemasRetained -ne $true -or
        $bsClosed.cleanupRun -ne $false) { throw 'Preview did not close cleanly.' }
    [ordered]@{status='MANUAL_PREVIEW_CLOSED';runId=$bsReady.runId;schemasRetained=$true;cleanupRun=$false} | ConvertTo-Json -Compress
    exit 0
  }
  $bsOutTask=$bsChild.StandardOutput.ReadToEndAsync()
  $bsErrTask=$bsChild.StandardError.ReadToEndAsync()
  if (-not $bsChild.WaitForExit(1200000)) {
    $bsChild.Kill()
    $bsCategory='acceptance_child_timeout'
    throw 'Bounded acceptance runner timeout; preserve evidence and schemas.'
  }
  $bsCategory='acceptance_child_output_rejected'
  $bsOutput=$bsOutTask.GetAwaiter().GetResult().Trim()
  $null=$bsErrTask.GetAwaiter().GetResult()
  if ($bsOutput.Length -gt 4096 -or $bsOutput -match '[\r\n]') { throw 'Unexpected acceptance child output.' }
  $bsResult=$bsOutput | ConvertFrom-Json
  if ($bsResult.runId -cnotmatch '^[a-f0-9]{32}$' -or $bsResult.schemasRetained -ne $true -or
      $bsResult.cleanupRun -ne $false -or $bsResult.phase -cnotmatch '^[a-z0-9_]{1,90}$' -or
      $bsResult.status -cnotin @('BROWSER_ACCEPTANCE_PASSED','BROWSER_ACCEPTANCE_STOPPED')) { throw 'Unexpected browser result.' }
  if (($bsChild.ExitCode -eq 0 -and $bsResult.status -cne 'BROWSER_ACCEPTANCE_PASSED') -or
      ($bsChild.ExitCode -ne 0 -and $bsResult.status -cne 'BROWSER_ACCEPTANCE_STOPPED')) { throw 'Unexpected browser exit status.' }
  [ordered]@{status=$bsResult.status;runId=$bsResult.runId;phase=$bsResult.phase;schemasRetained=$true;cleanupRun=$false} | ConvertTo-Json -Compress
  exit $bsChild.ExitCode
} catch {
  [ordered]@{status= $(if ($ApprovedManualPreview) { 'MANUAL_PREVIEW_STOPPED' } else { 'BROWSER_ACCEPTANCE_STOPPED' });category=$bsCategory;cleanupRun=$false} | ConvertTo-Json -Compress
  exit 1
} finally {
  if ($ApprovedManualPreview -and $null -ne $bsChild) {
    try {
      if (-not $bsChild.HasExited) {
        $bsChild.StandardInput.Close()
        if (-not $bsChild.WaitForExit(15000)) {
          $bsChild.Kill()
          $bsChild.WaitForExit()
        }
      }
    } catch { }
  }
  $bsPassword=$null;$bsCred=$null;$bsChildEnv=$null;$bsStart=$null;$bsOutput=$null;$bsResult=$null
}

