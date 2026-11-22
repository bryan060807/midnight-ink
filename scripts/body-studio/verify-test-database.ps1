# Read-only identity check through DPAPI-protected local configuration. No Docker calls.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$bsPrivate = 'C:\Users\bryan\aibry\projects\.validation\midnight-ink-bs-acceptance-20261121\private'
$bsCategory = 'protected_configuration_unavailable'
try {
  $bsCategory = 'protected_credential_file_unavailable'
  $null = Get-Item -LiteralPath (Join-Path $bsPrivate 'test.dpapi.xml') -ErrorAction Stop
  $bsCategory = 'dpapi_decryption_unavailable'
  $bsCred = Import-Clixml -LiteralPath (Join-Path $bsPrivate 'test.dpapi.xml')
  $bsCategory = 'protected_credential_identity_rejected'
  if ($bsCred -isnot [pscredential] -or $bsCred.UserName -ne 'mi_bs_test') { throw 'Wrong credential identity.' }
  $bsPassword = $bsCred.GetNetworkCredential().Password
  if ($bsPassword -notmatch '^[a-f0-9]{64}$') { throw 'Wrong credential format.' }
  $bsUrl = 'postgresql://mi_bs_test:' + $bsPassword + '@127.0.0.1:55439/midnight_ink_body_studio_test?sslmode=disable'
  $bsChildEnv = @{ TEST_DATABASE_URL=$bsUrl; NODE_ENV='test' }
  foreach ($bsName in 'SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA') {
    $bsValue = [Environment]::GetEnvironmentVariable($bsName,'Process')
    if ($null -ne $bsValue) { $bsChildEnv[$bsName]=$bsValue }
  }
  $bsCategory = 'readonly_child_process_unavailable'
  $bsStart = [System.Diagnostics.ProcessStartInfo]::new()
  $bsStart.FileName = (Get-Command node -CommandType Application).Source
  $bsStart.WorkingDirectory = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
  $bsStart.Arguments = 'scripts/body-studio/verify-test-database.mjs'
  $bsStart.UseShellExecute = $false
  $bsStart.CreateNoWindow = $true
  $bsStart.RedirectStandardOutput = $true
  $bsStart.RedirectStandardError = $true
  $bsStart.EnvironmentVariables.Clear()
  foreach ($bsName in $bsChildEnv.Keys) { $bsStart.EnvironmentVariables[$bsName]=$bsChildEnv[$bsName] }
  $bsChild = [System.Diagnostics.Process]::Start($bsStart)
  # Drain both streams concurrently. Only reconstructed fixed-status JSON is emitted.
  $bsStdout = $bsChild.StandardOutput.ReadToEndAsync()
  $bsStderr = $bsChild.StandardError.ReadToEndAsync()
  if (-not $bsChild.WaitForExit(20000)) {
    # This is only the process object created immediately above, never a PID/name search.
    $bsChild.Kill()
    $bsCategory = 'readonly_child_timeout'
    throw 'Bounded read-only child timed out.'
  }
  $bsCategory = 'readonly_child_output_rejected'
  $bsOutput = $bsStdout.GetAwaiter().GetResult().Trim()
  $null = $bsStderr.GetAwaiter().GetResult()
  if ($bsOutput.Length -gt 2048 -or $bsOutput -match '[\r\n]') { throw 'Unexpected child output.' }
  $bsStatus = $bsOutput | ConvertFrom-Json
  if ($bsStatus.status -eq 'READ_ONLY_DATABASE_IDENTITY_PASSED' -and $bsChild.ExitCode -eq 0 -and
      $bsStatus.postgresMajor -eq 17 -and $bsStatus.credentials -eq 'limited-test-role' -and
      $bsStatus.dockerReceipt -eq 'operator-attested-not-independently-verified' -and
      $bsStatus.migrationsExecuted -eq $false -and $bsStatus.databaseAcceptance -eq 'not-established') {
    Write-Output '{"status":"READ_ONLY_DATABASE_IDENTITY_PASSED","postgresMajor":17,"credentials":"limited-test-role","dockerReceipt":"operator-attested-not-independently-verified","migrationsExecuted":false,"databaseAcceptance":"not-established"}'
  } elseif ($bsStatus.status -eq 'BLOCKED' -and $bsChild.ExitCode -eq 1 -and $bsStatus.category -in @(
      'protected_configuration_unavailable','test_endpoint_rejected','connection_unavailable','database_identity_rejected',
      'connection_refused','connection_timeout','local_access_denied','test_authentication_failed','test_authorization_denied','test_database_missing')) {
    Write-Output ('{"status":"BLOCKED","category":"' + $bsStatus.category + '"}')
  } else { throw 'Unexpected child status.' }
  exit $bsChild.ExitCode
} catch {
  Write-Output ('{"status":"BLOCKED","category":"' + $bsCategory + '"}')
  exit 1
} finally {
  $bsPassword=$null; $bsUrl=$null; $bsCred=$null; $bsChildEnv=$null; $bsStart=$null
  $bsOutput=$null; $bsStatus=$null
}
