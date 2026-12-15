<#
.SYNOPSIS
  Read-only report of Windows automatic-logon state.

.DESCRIPTION
  This script never changes Windows logon, lock-screen, or password settings.
  It does not ask for, display, or store a password. Service recovery is handled
  separately by studio-startup.ps1 using a per-user S4U scheduled task.
#>
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'

Write-Host 'Her-Me automatic-logon status (read-only)'
Write-Host 'No Windows logon or lock-screen setting will be changed.'
try {
  $winlogon = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -ErrorAction Stop
  $enabled = if ($null -eq $winlogon.AutoAdminLogon) { 'not configured' } else { [string]$winlogon.AutoAdminLogon }
  Write-Host "AutoAdminLogon: $enabled"
  if ([string]$winlogon.AutoAdminLogon -eq '1') {
    Write-Host 'Automatic desktop logon appears enabled. Her-Me did not configure it.'
  } else {
    Write-Host 'Automatic desktop logon is not enabled by the reported value.'
  }
} catch {
  Write-Warning "Could not read the Winlogon policy value: $($_.Exception.Message)"
}

Write-Host 'Scheduled recovery tasks:'
foreach ($name in @('HerMe-Studio-Logon', 'HerMe-Studio-Boot')) {
  $task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  if ($task) { Write-Host "  $name : $($task.State)" } else { Write-Host "  $name : not registered" }
}
Write-Host 'Use studio-startup.ps1 for passwordless service recovery; desktop automatic logon is a separate Windows decision.'
