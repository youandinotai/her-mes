<#
.SYNOPSIS
  Register or remove Her-Me's per-user scheduled startup tasks.

.DESCRIPTION
  Uses an interactive token for logon recovery and the current user's S4U token
  for boot recovery, never a stored password. Logon recovery is the default;
  -AtBoot also registers a missed-start recovery task. The boot task does not
  open a browser. No automatic Windows logon or lock-screen setting is changed.
  Run this installer only after studio-boot.ps1 checks pass.
#>
[CmdletBinding()]
param(
  [switch]$Uninstall,
  [switch]$NoLogonTask,
  [switch]$AtBoot,
  [string]$RepoRoot = (Split-Path -Parent $PSScriptRoot),
  [int]$Port = 0,
  [int]$StudioPort = 0,
  [switch]$NoBrowser,
  [switch]$NoSupervise,
  [switch]$NoStudioNode,
  [switch]$WithPinokio,
  [switch]$WithComfy,
  [switch]$WithFreebuff,
  [switch]$Build
)
$ErrorActionPreference = 'Stop'
$LogonTask = 'HerMe-Studio-Logon'
$BootTask = 'HerMe-Studio-Boot'

if ($Uninstall) {
  foreach ($name in @($LogonTask, $BootTask)) {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
      Unregister-ScheduledTask -TaskName $name -Confirm:$false
      Write-Host "Removed scheduled task: $name"
    }
  }
  Write-Host 'Startup tasks removed. Application files and local state were not deleted.'
  exit 0
}

$RepoRoot = [IO.Path]::GetFullPath($RepoRoot)
$boot = Join-Path $RepoRoot 'scripts\studio-boot.ps1'
if (-not (Test-Path $boot)) { throw "Boot script not found: $boot" }

function Quote-Argument([string]$Value) {
  return '"' + ($Value -replace '"', '\"') + '"'
}

$arguments = @(
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-File', (Quote-Argument $boot),
  '-RepoRoot', (Quote-Argument $RepoRoot)
)
if ($Port -gt 0) { $arguments += @('-Port', [string]$Port) }
if ($StudioPort -gt 0) { $arguments += @('-StudioPort', [string]$StudioPort) }
foreach ($entry in @(
  @{ Name = 'NoBrowser'; Value = $NoBrowser },
  @{ Name = 'NoSupervise'; Value = $NoSupervise },
  @{ Name = 'NoStudioNode'; Value = $NoStudioNode },
  @{ Name = 'Build'; Value = $Build }
)) {
  if ($entry.Value) { $arguments += "-$($entry.Name)" }
}
$logonArguments = @($arguments)
foreach ($entry in @(
  @{ Name = 'WithPinokio'; Value = $WithPinokio },
  @{ Name = 'WithComfy'; Value = $WithComfy },
  @{ Name = 'WithFreebuff'; Value = $WithFreebuff }
)) {
  if ($entry.Value) { $logonArguments += "-$($entry.Name)" }
}
$logonAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ($logonArguments -join ' ')
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
$registered = @()

try {
  if (-not $NoLogonTask) {
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    Register-ScheduledTask -TaskName $LogonTask -Action $logonAction -Trigger $trigger `
      -Principal $principal -Settings $settings -Force `
      -Description 'Her-Me local studio: passwordless per-user logon recovery.' | Out-Null
    $registered += $LogonTask
  }
  if ($AtBoot) {
    $bootArguments = $arguments + @('-NoBrowser', '-BootMode')
    $bootAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ($bootArguments -join ' ')
    $bootPrincipal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Highest
    $trigger = New-ScheduledTaskTrigger -AtStartup
    Register-ScheduledTask -TaskName $BootTask -Action $bootAction -Trigger $trigger `
      -Principal $bootPrincipal -Settings $settings -Force `
      -Description 'Her-Me local studio: missed-start recovery with S4U; no desktop logon changes.' | Out-Null
    $registered += $BootTask
  }
  if ($registered.Count -eq 0) { throw 'No task selected. Use the default logon task or -AtBoot.' }
  foreach ($name in $registered) {
    Start-ScheduledTask -TaskName $name
    Write-Host "Registered and started: $name"
  }
  Write-Host "Studio URL: http://127.0.0.1:$(if ($Port -gt 0) { $Port } else { 3101 })"
  Write-Host 'No password was requested or stored. Automatic Windows logon and lock-screen settings were not changed.'
} catch {
  Write-Error "Could not register Her-Me startup tasks: $($_.Exception.Message)"
  Write-Host 'If Windows denies task registration, run this command from an elevated terminal for this user.'
  exit 1
}
