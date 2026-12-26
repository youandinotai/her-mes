<#
.SYNOPSIS
  Install or remove the Her-Me preview always-up startup for 127.0.0.1:3101.

.DESCRIPTION
  Installs scripts/studio-preview.ps1 (the preview watchdog, Node.js only) in a
  stable per-user folder (%LOCALAPPDATA%\HerMeStudio\bin) and registers
  per-user, passwordless scheduled tasks for it:
  - HerMe-Studio-Preview-Logon: at logon, interactive limited token (no admin).
  - HerMe-Studio-Preview-Boot (with -AtBoot): at startup, S4U, highest token;
    needs an elevated PowerShell.

  When Windows denies task registration completely, this script falls back to a
  hidden launcher in the current user's Startup folder, which runs the same
  installed watchdog at logon without admin rights. -StartupFolder chooses that
  launcher on purpose. -Uninstall removes the preview tasks, launcher, and
  installed copy. -CleanLegacyTasks removes older duplicate boot tasks and
  stale-checkout HerMe-Studio-Boot/HerMe-Studio-Logon tasks; tasks installed
  from this checkout by studio-startup.ps1 are kept.

  No password is requested or stored.
#>
[CmdletBinding()]
param(
  [switch]$Uninstall,
  [switch]$AtBoot,
  [switch]$StartupFolder,
  [switch]$CleanLegacyTasks,
  [switch]$NoStart,
  [string]$RepoRoot = '',
  [ValidateRange(1, 65535)]
  [int]$Port = 3101,
  [ValidateRange(1, 300)]
  [int]$IntervalSeconds = 10,
  [string]$InstallDir = '',
  [string]$StartupFolderPath = ''
)
$ErrorActionPreference = 'Stop'
$LogonTask = 'HerMe-Studio-Preview-Logon'
$BootTask = 'HerMe-Studio-Preview-Boot'
$StartupName = 'HerMe Studio Preview.vbs'
$LegacyDuplicateNames = @('Her-Me Studio Boot', 'Her-Me Studio Boot (startup)')
$LegacyFullStackNames = @('HerMe-Studio-Boot', 'HerMe-Studio-Logon')

# Windows PowerShell 5.1 leaves $PSScriptRoot empty inside param defaults.
$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $RepoRoot) { $RepoRoot = Split-Path -Parent $scriptDir }
$RepoRoot = [IO.Path]::GetFullPath($RepoRoot)
$watchdog = Join-Path $RepoRoot 'scripts\studio-preview.ps1'
if (-not (Test-Path -LiteralPath $watchdog)) { throw "Preview watchdog not found: $watchdog" }

$localAppData = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { [Environment]::GetFolderPath('LocalApplicationData') }
$stateDir = Join-Path $localAppData 'HerMeStudio'
if (-not $InstallDir) { $InstallDir = Join-Path $stateDir 'bin' }
$InstallDir = [IO.Path]::GetFullPath($InstallDir)
$installedWatchdog = Join-Path $InstallDir 'studio-preview.ps1'
$installedEnv = Join-Path $InstallDir 'studio-env.ps1'
$repoPointer = Join-Path (Split-Path -Parent $InstallDir) 'preview-repo.txt'
$startupDir = if ($StartupFolderPath) {
  [IO.Path]::GetFullPath($StartupFolderPath)
} else {
  [Environment]::GetFolderPath('Startup')
}
$startupLauncher = Join-Path $startupDir $StartupName

function Quote-Argument([string]$Value) {
  return '"' + ($Value -replace '"', '\"') + '"'
}

function Install-WatchdogCopy {
  New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $repoPointer) | Out-Null
  Copy-Item -LiteralPath $watchdog -Destination $installedWatchdog -Force
  $sourceEnv = Join-Path $scriptDir 'studio-env.ps1'
  if (Test-Path -LiteralPath $sourceEnv) {
    Copy-Item -LiteralPath $sourceEnv -Destination $installedEnv -Force
  }
  [IO.File]::WriteAllText($repoPointer, $RepoRoot + "`r`n", [Text.Encoding]::ASCII)
  Write-Host "Installed watchdog copy: $installedWatchdog"
}

function Remove-WatchdogCopy {
  foreach ($file in @($installedWatchdog, $installedEnv, $repoPointer)) {
    if (Test-Path -LiteralPath $file) {
      try {
        Remove-Item -LiteralPath $file -Force
        Write-Host "Removed installed file: $file"
      } catch {
        Write-Warning "Could not remove $file : $($_.Exception.Message)"
      }
    }
  }
}

function Remove-StartupLauncher {
  if (Test-Path -LiteralPath $startupLauncher) {
    Remove-Item -LiteralPath $startupLauncher -Force
    Write-Host "Removed Startup launcher: $StartupName"
  }
}

function Install-StartupLauncher {
  New-Item -ItemType Directory -Force -Path $startupDir | Out-Null
  $command = 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ' +
    (Quote-Argument $installedWatchdog) + ' -RepoRoot ' + (Quote-Argument $RepoRoot) +
    ' -Port ' + $Port + ' -IntervalSeconds ' + $IntervalSeconds + ' -Quiet'
  $escaped = $command.Replace('"', '""')
  $content = @(
    "' Her-Me studio preview: keeps http://127.0.0.1:$Port up at logon.",
    'Set shell = CreateObject("WScript.Shell")',
    ('shell.Run "' + $escaped + '", 0, False')
  ) -join "`r`n"
  [IO.File]::WriteAllText($startupLauncher, $content + "`r`n", [Text.Encoding]::ASCII)
  Write-Host "Installed Startup launcher: $StartupName"
}

function Remove-TaskIfPresent([string]$Name) {
  try {
    $task = Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
    if ($task) {
      Unregister-ScheduledTask -TaskName $Name -Confirm:$false
      Write-Host "Removed scheduled task: $Name"
      return $true
    }
  } catch {
    Write-Warning "Could not remove scheduled task $Name : $($_.Exception.Message)"
    return $false
  }
  return $true
}

function Get-TaskScriptPath([string]$Name) {
  try {
    $task = Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
    if (-not $task) { return @{ Exists = $false; Script = $null } }
    $argsText = (@($task.Actions) | ForEach-Object { [string]$_.Arguments }) -join ' '
    $match = [regex]::Match($argsText, '-File\s+(?:"([^"]+)"|''([^'']+)''|(\S+))')
    if (-not $match.Success) { return @{ Exists = $true; Script = $null } }
    $script = if ($match.Groups[1].Success) { $match.Groups[1].Value } elseif ($match.Groups[2].Success) { $match.Groups[2].Value } else { $match.Groups[3].Value }
    return @{ Exists = $true; Script = $script }
  } catch {
    return @{ Exists = $null; Script = $null }
  }
}

function Clear-LegacyTasks {
  foreach ($name in $LegacyDuplicateNames) { [void](Remove-TaskIfPresent $name) }
  $currentBoot = [IO.Path]::GetFullPath((Join-Path $RepoRoot 'scripts\studio-boot.ps1'))
  foreach ($name in $LegacyFullStackNames) {
    $info = Get-TaskScriptPath $name
    if ($info.Exists -eq $false) { continue }
    if ($info.Exists -ne $true -or -not $info.Script) {
      Write-Host "Kept scheduled task ${name}: could not confirm it is stale"
      continue
    }
    $stale = $true
    try {
      $stale = -not (Test-Path -LiteralPath $info.Script) -or ([IO.Path]::GetFullPath($info.Script) -ine $currentBoot)
    } catch {
      $stale = $true
    }
    if ($stale) { [void](Remove-TaskIfPresent $name) }
    else { Write-Host "Kept scheduled task ${name}: it uses this checkout" }
  }
}

if ($Uninstall) {
  $ok = $true
  foreach ($name in @($LogonTask, $BootTask)) {
    if (-not (Remove-TaskIfPresent $name)) { $ok = $false }
  }
  try { Remove-StartupLauncher } catch {
    Write-Warning "Could not remove the Startup launcher: $($_.Exception.Message)"
    $ok = $false
  }
  Remove-WatchdogCopy
  if ($ok) {
    Write-Host 'Preview startup removed. Application files and local state were not deleted.'
  } else {
    Write-Host 'Preview startup was only partly removed. Run this script from an elevated PowerShell to finish.'
    exit 1
  }
  return
}

if ($CleanLegacyTasks) { Clear-LegacyTasks }

Install-WatchdogCopy

if ($StartupFolder) {
  Install-StartupLauncher
  Write-Host "Preview URL: http://127.0.0.1:$Port"
  return
}

$user = "$env:USERDOMAIN\$env:USERNAME"
$arguments = @(
  '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass',
  '-File', (Quote-Argument $installedWatchdog),
  '-RepoRoot', (Quote-Argument $RepoRoot),
  '-Port', [string]$Port,
  '-IntervalSeconds', [string]$IntervalSeconds,
  '-Quiet'
) -join ' '

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$logonRegistered = $false
$bootRegistered = $false
$taskError = $null
try {
  $logonAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
  $logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $user
  $logonPrincipal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $LogonTask -Action $logonAction -Trigger $logonTrigger `
    -Principal $logonPrincipal -Settings $settings -Force `
    -Description "Her-Me studio preview always-up watchdog: starts http://127.0.0.1:$Port at logon." | Out-Null
  $logonRegistered = $true
  if ($AtBoot) {
    try {
      $bootAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
      $bootTrigger = New-ScheduledTaskTrigger -AtStartup
      $bootPrincipal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Highest
      Register-ScheduledTask -TaskName $BootTask -Action $bootAction -Trigger $bootTrigger `
        -Principal $bootPrincipal -Settings $settings -Force `
        -Description "Her-Me studio preview always-up watchdog: starts http://127.0.0.1:$Port at boot." | Out-Null
      $bootRegistered = $true
    } catch {
      Write-Warning "At-boot task was not registered: $($_.Exception.Message)"
    }
  }
} catch {
  $taskError = $_.Exception.Message
}

if ($logonRegistered) {
  Remove-StartupLauncher
  if (-not $NoStart) {
    try { Start-ScheduledTask -TaskName $LogonTask }
    catch { Write-Warning "Could not start ${LogonTask} now: $($_.Exception.Message)" }
  }
  Write-Host "Registered scheduled task: $LogonTask"
  if ($bootRegistered) { Write-Host "Registered scheduled task: $BootTask" }
  Write-Host "Preview URL: http://127.0.0.1:$Port"
  Write-Host 'No password was requested or stored.'
  return
}

Write-Warning "Scheduled task registration was denied or failed: $taskError"
Write-Host 'Falling back to the Startup folder launcher (no admin rights needed, runs at logon).'
Install-StartupLauncher
Write-Host 'For the at-boot task, run this script again from an elevated PowerShell with -AtBoot.'
Write-Host "Preview URL: http://127.0.0.1:$Port"
return
