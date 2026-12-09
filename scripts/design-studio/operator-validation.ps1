# Existing isolated stage + protected disposable runner. No production writes.
[CmdletBinding()]
param([switch]$ApprovedValidation,[ValidatePattern('^[a-f0-9]{32}$')][string]$ResumePostgresRun,[ValidatePattern('^[a-f0-9]{32}$')][string]$PostgresAcceptanceRun)
$ErrorActionPreference='Stop'
if (-not $ApprovedValidation) { throw 'ApprovedValidation is required for the existing isolated build and disposable synthetic writes.' }
if ($ResumePostgresRun -and $PostgresAcceptanceRun) { throw 'Select one retained PostgreSQL continuation mode.' }
$dsRepo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
Set-Location -LiteralPath $dsRepo
$dsCategory='validation_child_unavailable'
try {
  $dsStart=[Diagnostics.ProcessStartInfo]::new()
  $dsStart.FileName=(Get-Command node -CommandType Application).Source
  $dsStart.Arguments= $(if($ResumePostgresRun -or $PostgresAcceptanceRun){'scripts/design-studio/operator-validation.mjs --verify-build'}else{'scripts/design-studio/operator-validation.mjs --run'})
  $dsStart.WorkingDirectory=$dsRepo
  $dsStart.UseShellExecute=$false
  $dsStart.CreateNoWindow=$true
  $dsStart.EnvironmentVariables.Clear()
  foreach($dsName in 'SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA') {
    $dsValue=[Environment]::GetEnvironmentVariable($dsName,'Process')
    if($null -ne $dsValue){$dsStart.EnvironmentVariables[$dsName]=$dsValue}
  }
  $dsStart.EnvironmentVariables['DESIGN_STUDIO_OPERATOR_VALIDATION']='approved'
  $dsStart.EnvironmentVariables['NEXT_TELEMETRY_DISABLED']='1'
  $dsProcess=[Diagnostics.Process]::Start($dsStart)
  $dsProcess.WaitForExit()
  if($dsProcess.ExitCode -ne 0){exit $dsProcess.ExitCode}
  $dsCategory='disposable_identity_gate'
  $dsIdentity=& (Join-Path $dsRepo 'scripts/body-studio/verify-test-database.ps1')
  $dsIdentityText=$dsIdentity -join "`n"
  Write-Output $dsIdentityText
  if($LASTEXITCODE -ne 0 -or ($dsIdentityText|ConvertFrom-Json).status -ne 'READ_ONLY_DATABASE_IDENTITY_PASSED'){exit 1}
  $dsCategory='disposable_acceptance'
  if($PostgresAcceptanceRun){
    & node scripts/design-studio/operator-validation.mjs --verify-postgres $PostgresAcceptanceRun
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
    $dsPostgresRun=$PostgresAcceptanceRun
  }else{
  $dsAcceptanceArgs=@{ApprovedDesignStudioAcceptance=$true}
  if($ResumePostgresRun){$dsAcceptanceArgs.ResumeDesignStudioRun=$ResumePostgresRun}
  $dsAcceptance=& (Join-Path $dsRepo 'scripts/body-studio/operator-postgres-acceptance.ps1') @dsAcceptanceArgs
  $dsAcceptanceText=$dsAcceptance -join "`n"
  Write-Output $dsAcceptanceText
  $dsResult=$dsAcceptanceText|ConvertFrom-Json
  if($LASTEXITCODE -ne 0 -or $dsResult.status -ne 'POSTGRES_ACCEPTANCE_PASSED'){exit 1}
  $dsPostgresRun=$dsResult.runId
  }
  $dsCategory='isolated_browser_acceptance'
  $dsBrowser=& (Join-Path $dsRepo 'scripts/body-studio/operator-browser-acceptance.ps1') -ApprovedDesignStudioAcceptance
  $dsBrowserText=$dsBrowser -join "`n"
  Write-Output $dsBrowserText
  $dsBrowserResult=$dsBrowserText|ConvertFrom-Json
  if($LASTEXITCODE -ne 0 -or $dsBrowserResult.status -ne 'BROWSER_ACCEPTANCE_PASSED'){exit 1}
  & node scripts/design-studio/operator-validation.mjs --complete $dsPostgresRun $dsBrowserResult.runId
  exit $LASTEXITCODE
} catch {
  [ordered]@{status='OPERATOR_VALIDATION_STOPPED';category=$dsCategory}|ConvertTo-Json -Compress
  exit 1
}
