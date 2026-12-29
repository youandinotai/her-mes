<#
.SYNOPSIS
  Keep Her-Me's studio preview server up on literal 127.0.0.1:3101.

.DESCRIPTION
  A small watchdog for the preview only. It needs Node.js; it does NOT wait for
  Ollama, OmniRoute, or the Python compute node. Every interval it probes
  /api/health. When the port is free it starts app/server/index.mjs. When the
  server process is gone or hung it restarts it. A listener owned by another
  program is never stopped.

  One instance runs per user and port (mutex). Logs go to
  %LOCALAPPDATA%\HerMeStudio\preview.log (or HM_STUDIO_STATE_DIR). The watchdog
  never logs passwords, provider keys, or private prompt content.

  -Once performs one check (start or restart when needed) and exits: 0 when
  /api/health answers, 1 otherwise. Used for verification and tests.
#>
[CmdletBinding()]
param(
  [string]$RepoRoot = '',
  [ValidateRange(1, 65535)]
  [int]$Port = 3101,
  [ValidateRange(1, 300)]
  [int]$IntervalSeconds = 10,
  [ValidateRange(3, 600)]
  [int]$StartupTimeoutSeconds = 30,
  [switch]$Once,
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$script:Server = $null

# Windows PowerShell 5.1 leaves $PSScriptRoot empty inside param defaults.
$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $RepoRoot) { $RepoRoot = Split-Path -Parent $scriptDir }
$RepoRoot = [IO.Path]::GetFullPath($RepoRoot)
$localAppData = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { [Environment]::GetFolderPath('LocalApplicationData') }
$LogDir = if ($env:HM_STUDIO_STATE_DIR) { $env:HM_STUDIO_STATE_DIR } else { Join-Path $localAppData 'HerMeStudio' }
$LogFile = Join-Path $LogDir 'preview.log'
$StateFile = Join-Path $LogDir 'preview-state.json'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# The installed copy under %LOCALAPPDATA%\HerMeStudio\bin keeps the repo path here.
$repoPointer = Join-Path $LogDir 'preview-repo.txt'
if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot 'app\server\index.mjs')) -and (Test-Path -LiteralPath $repoPointer)) {
  $pointed = ([IO.File]::ReadAllText($repoPointer)).Trim()
  if ($pointed -and (Test-Path -LiteralPath (Join-Path $pointed 'app\server\index.mjs'))) {
    $RepoRoot = [IO.Path]::GetFullPath($pointed)
  }
}

$envLoader = Join-Path $scriptDir 'studio-env.ps1'
if (Test-Path -LiteralPath $envLoader) {
  . $envLoader
  try {
    $runtimeEnv = Read-HerMeEnv -Path (Join-Path $LogDir 'studio.env')
    foreach ($name in $runtimeEnv.Keys) {
      if ($null -eq [Environment]::GetEnvironmentVariable($name)) {
        [Environment]::SetEnvironmentVariable($name, [string]$runtimeEnv[$name])
      }
    }
  } catch {
    # A malformed studio.env must not stop the preview watchdog.
  }
}

try { Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue } catch {}

if ((Test-Path -LiteralPath $LogFile) -and ((Get-Item -LiteralPath $LogFile).Length -gt 2MB)) {
  try { Move-Item -LiteralPath $LogFile -Destination ($LogFile + '.old') -Force } catch {}
}

function Write-Log([string]$Message) {
  $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  try {
    [IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
  if (-not $Quiet) { Write-Host $line }
}

function Get-Health {
  $client = $null
  $response = $null
  try {
    $client = New-Object System.Net.Http.HttpClient
    $client.Timeout = [TimeSpan]::FromSeconds(3)
    $response = $client.GetAsync("http://127.0.0.1:$Port/api/health").GetAwaiter().GetResult()
    $status = [int]$response.StatusCode
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $ready = $false
    if ($status -eq 200) {
      try {
        $payload = $body | ConvertFrom-Json -ErrorAction Stop
        $ready = ($payload.PSObject.Properties.Name -ccontains 'node') -and ($null -ne $payload.node)
      } catch { $ready = $false }
    }
    return @{ Ready = [bool]$ready; Status = $status }
  } catch {
    return @{ Ready = $false; Status = 0 }
  } finally {
    if ($response) { $response.Dispose() }
    if ($client) { $client.Dispose() }
  }
}

function Get-PortListeners([int]$Candidate) {
  try {
    return @(Get-NetTCPConnection -State Listen -LocalPort $Candidate -ErrorAction Stop)
  } catch {
    $listeners = @()
    foreach ($line in ((& netstat -ano -p tcp 2>$null | Out-String) -split "`r?`n")) {
      $match = [regex]::Match($line, "^\s*TCP\s+(\S+):$Candidate\s+\S+\s+LISTENING\s+(\d+)\s*$")
      if ($match.Success) {
        $listeners += [pscustomobject]@{
          LocalAddress = $match.Groups[1].Value.Trim('[', ']')
          OwningProcess = [int]$match.Groups[2].Value
        }
      }
    }
    return $listeners
  }
}

function Get-ListenerPid {
  $listeners = @(Get-PortListeners -Candidate $Port)
  if ($listeners.Count -eq 0) { return $null }
  return [int]$listeners[0].OwningProcess
}

function Get-ProcessIdentity([int]$ProcessId) {
  try {
    return Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop | Select-Object -First 1
  } catch {
    return $null
  }
}

function Test-OwnServerProcess([int]$ProcessId) {
  $identity = Get-ProcessIdentity -ProcessId $ProcessId
  if ($null -eq $identity) { return $false }
  if ([string]$identity.Name -ine 'node.exe') { return $false }
  $entry = [IO.Path]::GetFullPath((Join-Path $RepoRoot 'app\server\index.mjs'))
  $pattern = '(?i)(?:^|[\s"])' + [regex]::Escape($entry) + '(?:$|[\s"])'
  return ([string]$identity.CommandLine -match $pattern)
}

function Save-State([string]$Status) {
  try {
    $apiPid = Get-ListenerPid
    $state = [ordered]@{
      timestamp = (Get-Date).ToUniversalTime().ToString('o')
      url = "http://127.0.0.1:$Port"
      port = $Port
      status = $Status
      apiPid = $apiPid
      watchdogPid = $PID
    }
    [IO.File]::WriteAllText($StateFile, ($state | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
}

function Get-NodeExecutable {
  $node = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $node) { $node = Get-Command node -ErrorAction SilentlyContinue }
  if ($node) { return $node.Source }
  $fallback = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (Test-Path -LiteralPath $fallback) { return $fallback }
  return $null
}

function Clear-StaleListener {
  $listeners = @(Get-PortListeners -Candidate $Port)
  if ($listeners.Count -eq 0) { return $true }
  foreach ($listener in $listeners) {
    if ([string]$listener.LocalAddress -cne '127.0.0.1') {
      Write-Log "port $Port is bound to $($listener.LocalAddress), not loopback; leaving it untouched"
      return $false
    }
  }
  foreach ($listener in $listeners) {
    $listenerPid = [int]$listener.OwningProcess
    if (Test-OwnServerProcess -ProcessId $listenerPid) {
      Write-Log "server pid=$listenerPid is not healthy; stopping it for a restart"
      try { Stop-Process -Id $listenerPid -Force -ErrorAction Stop }
      catch { Write-Log "could not stop pid=$listenerPid : $($_.Exception.Message)" }
      if ($script:Server -and $script:Server.Id -eq $listenerPid) { $script:Server = $null }
    } else {
      Write-Log "port $Port is held by another program (pid=$listenerPid); leaving it untouched"
      return $false
    }
  }
  for ($i = 0; $i -lt 20; $i++) {
    if (@(Get-PortListeners -Candidate $Port).Count -eq 0) { return $true }
    Start-Sleep -Milliseconds 250
  }
  return (@(Get-PortListeners -Candidate $Port).Count -eq 0)
}

function Start-PreviewServer {
  $appDir = Join-Path $RepoRoot 'app'
  $entry = Join-Path $appDir 'server\index.mjs'
  if (-not (Test-Path -LiteralPath $entry)) { Write-Log "cannot start: $entry is missing"; return $false }
  if (-not (Test-Path -LiteralPath (Join-Path $appDir 'node_modules'))) {
    Write-Log 'cannot start: app/node_modules is missing (run npm --prefix app ci)'
    return $false
  }
  $distIndex = Join-Path $appDir 'dist\index.html'
  if (-not (Test-Path -LiteralPath $distIndex)) {
    Write-Log 'app/dist/index.html is missing; running npm run build once'
    $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npm) { $npm = Get-Command npm -ErrorAction SilentlyContinue }
    if ($npm) {
      Push-Location $appDir
      try {
        & $npm.Source run build *> (Join-Path $LogDir 'preview-build.log')
        Write-Log "npm run build exit=$LASTEXITCODE"
      } catch {
        Write-Log "npm run build failed: $($_.Exception.Message)"
      } finally { Pop-Location }
    } else {
      Write-Log 'npm was not found on PATH; cannot build the app'
    }
  }
  $node = Get-NodeExecutable
  if (-not $node) { Write-Log 'node.exe was not found; cannot start the server'; return $false }
  $env:PORT = [string]$Port
  $env:HM_HOST = '127.0.0.1'
  $env:NODE_ENV = 'production'
  $script:Server = Start-Process -FilePath $node -ArgumentList ('"' + $entry + '"') `
    -WorkingDirectory $appDir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir 'preview-api.out.log') `
    -RedirectStandardError (Join-Path $LogDir 'preview-api.err.log')
  Write-Log "server starting pid=$($script:Server.Id) url=http://127.0.0.1:$Port"
  $deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 400
    if ($script:Server.HasExited) {
      Write-Log "server exited during startup (code $($script:Server.ExitCode)); see preview-api.err.log"
      $script:Server = $null
      return $false
    }
    if ((Get-Health).Ready) {
      Write-Log "server healthy pid=$($script:Server.Id) url=http://127.0.0.1:$Port"
      return $true
    }
  }
  Write-Log "server did not answer /api/health within $StartupTimeoutSeconds seconds"
  return $false
}

function Invoke-PreviewCheck {
  if ((Get-Health).Ready) { return 'ok' }
  if (-not (Clear-StaleListener)) { return 'blocked' }
  if (Start-PreviewServer) { return 'restarted' }
  return 'failed'
}

function New-WatchdogMutex {
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  foreach ($prefix in @('Global\', 'Local\')) {
    try { return New-Object System.Threading.Mutex($false, ($prefix + 'HerMeStudioPreview-' + $sid + '-' + $Port)) }
    catch {}
  }
  throw 'Could not create the preview watchdog mutex.'
}

if ($Once) {
  $result = Invoke-PreviewCheck
  Write-Log "once check result=$result"
  Save-State $result
  if ($result -eq 'ok' -or $result -eq 'restarted') { exit 0 }
  exit 1
}

$mutex = New-WatchdogMutex
$acquired = $false
try {
  $acquired = $mutex.WaitOne(0)
} catch [System.Threading.AbandonedMutexException] {
  $acquired = $true
}
if (-not $acquired) {
  Write-Log 'another preview watchdog is already running; exiting'
  if ($mutex) { $mutex.Dispose() }
  exit 0
}

$exitCode = 0
try {
  Write-Log "preview watchdog start root=$RepoRoot port=$Port interval=${IntervalSeconds}s"
  $failures = 0
  $lastResult = ''
  while ($true) {
    try {
      $result = Invoke-PreviewCheck
    } catch {
      $result = 'failed'
      Write-Log "watchdog check error: $($_.Exception.Message)"
    }
    if ($result -ne $lastResult) {
      if ($result -eq 'ok' -and $lastResult -ne '' -and $lastResult -ne 'restarted') {
        Write-Log 'server is healthy again'
      }
      if ($result -eq 'blocked') { Write-Log "port $Port is held by another program; waiting for it to clear" }
      if ($result -eq 'failed') { Write-Log 'server is down; will retry' }
      Save-State $result
      $lastResult = $result
    }
    if ($result -eq 'ok' -or $result -eq 'restarted') {
      $failures = 0
      Start-Sleep -Seconds $IntervalSeconds
      continue
    }
    $failures++
    $backoff = [Math]::Min(60, $IntervalSeconds * $failures)
    Start-Sleep -Seconds $backoff
  }
} catch {
  Write-Log "preview watchdog stopped: $($_.Exception.Message)"
  $exitCode = 1
} finally {
  try { $mutex.ReleaseMutex() } catch {}
  if ($mutex) { $mutex.Dispose() }
}
exit $exitCode
