# Operator-executable, approval-gated real PostgreSQL tests. No Docker/browser/cleanup calls.
[CmdletBinding()]
param([switch]$ApprovedPostgresAcceptance,[switch]$ApprovedDesignStudioAcceptance,[ValidatePattern('^[a-f0-9]{32}$')][string]$ResumeDesignStudioRun)
if ([bool]$ApprovedPostgresAcceptance -eq [bool]$ApprovedDesignStudioAcceptance) { throw 'Select exactly one approved Body Studio or Design Studio disposable acceptance mode.' }
$ErrorActionPreference='Stop'
if ($ResumeDesignStudioRun -and -not $ApprovedDesignStudioAcceptance) { throw 'Resume requires the Design Studio approval mode.' }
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
    NODE_ENV='test'; BODY_STUDIO_ACCEPTANCE_APPROVED='b253861e-7b07-4c1f-a503-7c8c3d2168ad'
  }
  if ($ApprovedDesignStudioAcceptance) { $bsChildEnv['DESIGN_STUDIO_ACCEPTANCE_APPROVED']='b253861e-7b07-4c1f-a503-7c8c3d2168ad' }
  if ($ResumeDesignStudioRun) { $bsChildEnv['DESIGN_STUDIO_ACCEPTANCE_RESUME_RUN']=$ResumeDesignStudioRun }
  foreach ($bsName in 'SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA') {
    $bsValue=[Environment]::GetEnvironmentVariable($bsName,'Process')
    if ($null -ne $bsValue) { $bsChildEnv[$bsName]=$bsValue }
  }
  $bsCategory='acceptance_child_process_unavailable'
  $bsStart=[Diagnostics.ProcessStartInfo]::new()
  $bsStart.FileName=(Get-Command node -CommandType Application).Source
  $bsStart.WorkingDirectory=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
  $bsStart.Arguments='--import tsx scripts/body-studio/run-postgres-acceptance.ts'
  $bsStart.UseShellExecute=$false
  $bsStart.CreateNoWindow=$true
  $bsStart.RedirectStandardOutput=$true
  $bsStart.RedirectStandardError=$true
  $bsStart.EnvironmentVariables.Clear()
  foreach ($bsName in $bsChildEnv.Keys) { $bsStart.EnvironmentVariables[$bsName]=$bsChildEnv[$bsName] }
  $bsChild=[Diagnostics.Process]::Start($bsStart)
  $bsOutTask=$bsChild.StandardOutput.ReadToEndAsync()
  $bsErrTask=$bsChild.StandardError.ReadToEndAsync()
  if (-not $bsChild.WaitForExit(600000)) {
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
      $bsResult.browserTestsRun -ne $false -or $bsResult.cleanupRun -ne $false) { throw 'Unexpected acceptance result.' }
  if ($bsChild.ExitCode -eq 0 -and $bsResult.status -ceq 'POSTGRES_ACCEPTANCE_PASSED' -and
      ($bsResult.checks -is [int] -or $bsResult.checks -is [long]) -and $bsResult.checks -gt 0 -and $bsResult.checks -lt 100) {
    [ordered]@{status='POSTGRES_ACCEPTANCE_PASSED';runId=$bsResult.runId;checks=$bsResult.checks
      schemasRetained=$true;browserTestsRun=$false;cleanupRun=$false} | ConvertTo-Json -Compress
  } elseif ($bsChild.ExitCode -eq 1 -and $bsResult.status -ceq 'POSTGRES_ACCEPTANCE_STOPPED' -and
      $bsResult.phase -cmatch '^[a-z0-9_-]{1,90}$' -and $bsResult.category -in @(
        'isolated_environment_rejected','receipt_rejected','evidence_path_rejected','test_endpoint_rejected',
        'bootstrap_receipt_rejected','repair_receipt_rejected','repair_validation_rejected','schema_identity_rejected',
        'database_identity_rejected','test_role_rejected','test_privileges_rejected','schema_collision','schema_owner_rejected',
        'baseline_plan_rejected','staged_transaction_rejected','unsafe_check_name','acceptance_check_failed','operation_failed',
        'connection_refused','connection_timeout','local_access_denied','test_authentication_failed','test_authorization_denied','test_database_missing')) {
    [ordered]@{status='POSTGRES_ACCEPTANCE_STOPPED';phase=$bsResult.phase;category=$bsResult.category;runId=$bsResult.runId
      schemasRetained=$true;browserTestsRun=$false;cleanupRun=$false} | ConvertTo-Json -Compress
  } else { throw 'Unexpected acceptance child status.' }
  exit $bsChild.ExitCode
} catch {
  [ordered]@{status='POSTGRES_ACCEPTANCE_STOPPED';category=$bsCategory;cleanupRun=$false} | ConvertTo-Json -Compress
  exit 1
} finally {
  $bsPassword=$null;$bsCred=$null;$bsChildEnv=$null;$bsStart=$null;$bsOutput=$null;$bsResult=$null
}
