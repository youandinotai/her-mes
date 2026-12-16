<#
.SYNOPSIS
  Start Her-Me's local web studio, compute node, and optional integrations.

.DESCRIPTION
  Everything is bound to loopback. An occupied port is never taken from its
  existing owner. Express is probed at /api/studio/health; its unauthenticated
  401 AGE_GATE response is a healthy, still-closed age gate, not a bypass.

  Normal launch leaves the watchdog running. -NoSupervise starts and exits.
  -Once is a smoke test: start, perform one watchdog check (and at most one
  bounded restart), then stop only child processes started by this invocation.
  -DryRun performs no launches, builds, or browser opening and changes no tasks.

  State and logs live under %LOCALAPPDATA%\HerMeStudio. No passwords or private
  prompt content are read or written by this script.
#>
[CmdletBinding()]
param(
  [int]$Port = 0,
  [string]$RepoRoot = (Split-Path -Parent $PSScriptRoot),
  [switch]$NoBrowser,
  [switch]$NoSupervise,
  [switch]$NoStudioNode,
  [switch]$WithPinokio,
  [switch]$WithComfy,
  [switch]$WithFreebuff,
  [switch]$Build,
  [switch]$Quiet,
  [switch]$DryRun,
  [switch]$Once,
  [int]$StudioPort = 0,
  [int]$WatchdogIntervalSeconds = 15,
  [int]$MaxRestarts = 8,
  [int]$RestartDelaySeconds = 3
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'studio-env.ps1')
$script:Api = $null
$script:ApiOwned = $false
$script:StudioNode = $null
$script:StudioNodeOwned = $false
$script:ExternalChildren = @()
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)

$RepoRoot = [IO.Path]::GetFullPath($RepoRoot)
$localAppData = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { [Environment]::GetFolderPath('LocalApplicationData') }
$LogDir = if ($env:HM_STUDIO_STATE_DIR) {
  $env:HM_STUDIO_STATE_DIR
} else {
  Join-Path $localAppData 'HerMeStudio'
}
$LogFile = Join-Path $LogDir 'boot.log'
$StateFile = Join-Path $LogDir 'state.json'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$runtimeEnv = Read-HerMeEnv -Path (Join-Path $LogDir 'studio.env')
foreach ($name in $runtimeEnv.Keys) {
  if ($null -eq [Environment]::GetEnvironmentVariable($name)) {
    [Environment]::SetEnvironmentVariable($name, [string]$runtimeEnv[$name])
  }
}
$defaults = [ordered]@{
  PORT = '3101'
  STUDIO_PORT = '4311'
  STUDIO_NODE_URL = 'http://127.0.0.1:4311'
  OMNIROUTE_URL = 'http://127.0.0.1:20128'
  OLLAMA_URL = 'http://127.0.0.1:11434'
  HM_TTS_MODEL_DIR = (Join-Path $localAppData 'HerMeStudio\models\tts')
  HOSTNAME = '127.0.0.1'
}
foreach ($name in $defaults.Keys) {
  if ($null -eq [Environment]::GetEnvironmentVariable($name)) {
    [Environment]::SetEnvironmentVariable($name, $defaults[$name])
  }
}

if (-not $PSBoundParameters.ContainsKey('StudioPort')) {
  $StudioPort = [int]$env:STUDIO_PORT
}
if (-not $PSBoundParameters.ContainsKey('Port') -and $Port -eq 0 -and $env:PORT) {
  $Port = [int]$env:PORT
}
if ($Port -lt 0 -or $Port -gt 65535) { throw 'Port must be between 0 and 65535.' }
if ($StudioPort -lt 1 -or $StudioPort -gt 65535) { throw 'StudioPort must be a valid TCP port.' }
if ($WatchdogIntervalSeconds -lt 1) { throw 'WatchdogIntervalSeconds must be at least 1.' }
if ($MaxRestarts -lt 0) { throw 'MaxRestarts cannot be negative.' }
if ($RestartDelaySeconds -lt 0) { throw 'RestartDelaySeconds cannot be negative.' }

function Write-Log([string]$Message) {
  $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  [IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, $script:Utf8)
  if (-not $Quiet) { Write-Host $line }
}

function Save-State {
  $state = [ordered]@{
    timestamp = (Get-Date).ToUniversalTime().ToString('o')
    url = "http://127.0.0.1:$Port"
    port = $Port
    apiPid = if ($script:Api) { $script:Api.Id } else { $null }
    studioNodeUrl = "http://127.0.0.1:$StudioPort"
    studioNodePort = $StudioPort
    studioNodePid = if ($script:StudioNode) { $script:StudioNode.Id } else { $null }
    supervised = (-not $NoSupervise -and -not $DryRun -and -not $Once)
    dryRun = [bool]$DryRun
    once = [bool]$Once
  }
  [IO.File]::WriteAllText($StateFile, ($state | ConvertTo-Json), $script:Utf8)
}

function Get-HttpResponse([string]$Uri) {
  $client = $null
  try {
    Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue
    $client = New-Object System.Net.Http.HttpClient
    $client.Timeout = [TimeSpan]::FromSeconds(4)
    $response = $client.GetAsync($Uri).GetAwaiter().GetResult()
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    return @{ Status = [int]$response.StatusCode; Body = $body }
  } catch {
    return @{ Status = 0; Body = '' }
  } finally {
    if ($client) { $client.Dispose() }
  }
}

function Test-ApiHealth {
  $result = Get-HttpResponse "http://127.0.0.1:$Port/api/studio/health"
  if ($result.Status -eq 200 -and $result.Body -match '"node"') { return $true }
  # The real route is intentionally adultOnly. A signed-in browser can use it;
  # the supervisor only recognizes the exact fail-closed gate response.
  if ($result.Status -eq 401 -or $result.Status -eq 403) {
    try {
      $payload = $result.Body | ConvertFrom-Json -ErrorAction Stop
      return ($payload.code -ceq 'AGE_GATE')
    } catch {
      return $false
    }
  }
  return $false
}

function Test-StudioNode {
  $result = Get-HttpResponse "http://127.0.0.1:$StudioPort/health"
  if ($result.Status -ne 200) { return $false }
  try {
    $payload = $result.Body | ConvertFrom-Json -ErrorAction Stop
    return ($payload.ok -eq $true -and $payload.service -ceq 'hermes-studio-node')
  } catch {
    return $false
  }
}

function Test-PortInUse([int]$Candidate) {
  try {
    $listeners = Get-NetTCPConnection -State Listen -LocalPort $Candidate -ErrorAction Stop
    return ($null -ne $listeners -and @($listeners).Count -gt 0)
  } catch {
    $raw = (& netstat -ano -p tcp 2>$null | Out-String)
    return ($raw -match "(?m)^\s*TCP\s+\S+:$Candidate\s+\S+\s+LISTENING\b")
  }
}

function Find-FreePort {
  $candidate = if ($Port -gt 0) { $Port } else { 3101 }
  for ($i = 0; $i -lt 100; $i++) {
    $script:Port = $candidate
    if (Test-ApiHealth) {
      Write-Log "reusing healthy Her-Me at http://127.0.0.1:$candidate"
      return $candidate
    }
    if (Test-PortInUse $candidate) {
      Write-Log "port $candidate is occupied by another process; leaving it untouched"
      $candidate++
      continue
    }
    return $candidate
  }
  throw 'No free API port found in the next 100 candidates.'
}

function Wait-Api {
  for ($i = 0; $i -lt 40; $i++) {
    if ($script:Api -and $script:Api.HasExited) { return $false }
    if (Test-ApiHealth) { return $true }
    Start-Sleep -Milliseconds 700
  }
  return $false
}

function Wait-StudioNode {
  for ($i = 0; $i -lt 40; $i++) {
    if ($script:StudioNode -and $script:StudioNode.HasExited) { return $false }
    if (Test-StudioNode) { return $true }
    Start-Sleep -Milliseconds 700
  }
  return $false
}

function Start-Api {
  if ($DryRun) {
    Write-Log "DRY would start Express on http://127.0.0.1:$Port"
    return
  }
  $script:Api = $null
  $script:ApiOwned = $false
  if (Test-ApiHealth) {
    Write-Log "reusing healthy Her-Me at http://127.0.0.1:$Port"
    return
  }
  $app = Join-Path $RepoRoot 'app'
  if (-not (Test-Path (Join-Path $app 'node_modules'))) {
    throw 'app/node_modules is missing. Run npm install in app first.'
  }
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js was not found on PATH.' }
  $env:PORT = [string]$Port
  $env:NODE_ENV = 'production'
  $env:HM_HOST = '127.0.0.1'
  $env:STUDIO_NODE_URL = "http://127.0.0.1:$StudioPort"
  $script:Api = Start-Process -FilePath $node.Source `
    -ArgumentList @('server/index.mjs') -WorkingDirectory $app `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir 'api.out.log') `
    -RedirectStandardError (Join-Path $LogDir 'api.err.log')
  $script:ApiOwned = $true
  Write-Log "api started pid=$($script:Api.Id) port=$Port"
  if (-not (Wait-Api)) { throw 'Express did not become healthy within 28 seconds.' }
  Write-Log "api healthy at /api/studio/health on port $Port"
}

function Start-StudioNode {
  if ($NoStudioNode) {
    Write-Log 'studio node skipped: disabled by -NoStudioNode'
    return
  }
  if (Test-StudioNode) {
    $script:StudioNode = $null
    $script:StudioNodeOwned = $false
    Write-Log "reusing healthy studio node at http://127.0.0.1:$StudioPort"
    return
  }
  if (Test-PortInUse $StudioPort) {
    throw "Studio node port $StudioPort is occupied by an unhealthy or unrelated service; leaving its owner untouched."
  }
  if ($DryRun) {
    Write-Log "DRY would start Python studio node on http://127.0.0.1:$StudioPort"
    return
  }
  $ttsPython = Join-Path $localAppData 'HerMeStudio\venvs\tts\Scripts\python.exe'
  $python = if (Test-Path $ttsPython) {
    Get-Command $ttsPython -ErrorAction SilentlyContinue
  } elseif ($env:PYTHON) {
    Get-Command $env:PYTHON -ErrorAction SilentlyContinue
  } else {
    Get-Command python -ErrorAction SilentlyContinue
  }
  if (-not $python) { throw 'Python was not found. Install Python or use -NoStudioNode.' }
  $env:STUDIO_HOST = '127.0.0.1'
  $env:STUDIO_PORT = [string]$StudioPort
  $script:StudioNode = Start-Process -FilePath $python.Source `
    -ArgumentList @('studio_node/server.py') -WorkingDirectory $RepoRoot `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir 'studio-node.out.log') `
    -RedirectStandardError (Join-Path $LogDir 'studio-node.err.log')
  $script:StudioNodeOwned = $true
  Write-Log "studio node started pid=$($script:StudioNode.Id) port=$StudioPort"
  if (-not (Wait-StudioNode)) { throw 'Python studio node did not become healthy within 28 seconds.' }
  Write-Log "studio node healthy at /health on port $StudioPort"
}

function Start-ExternalApps {
  $comfyRoot = if ($env:HM_COMFY_ROOT) { $env:HM_COMFY_ROOT } else { 'C:\ComfyUI' }
  $comfyMain = Join-Path $comfyRoot 'main.py'
  if ($WithComfy) {
    if (-not (Test-Path $comfyMain)) {
      Write-Log 'comfy skipped: not found (optional integration)'
    } elseif (Test-PortInUse 8188) {
      Write-Log 'comfy skipped: port 8188 is already occupied; leaving its owner untouched'
    } elseif ($DryRun) {
      Write-Log "DRY would start ComfyUI from $comfyRoot"
    } else {
      $python = Get-Command python -ErrorAction SilentlyContinue
      if ($python) {
        $child = Start-Process -FilePath $python.Source -ArgumentList @('main.py', '--listen', '127.0.0.1', '--port', '8188') -WorkingDirectory $comfyRoot -WindowStyle Hidden -PassThru
        $script:ExternalChildren = @($script:ExternalChildren) + @($child)
        Write-Log 'comfy started on 127.0.0.1:8188'
      } else { Write-Log 'comfy skipped: Python is not on PATH' }
    }
  }

  $pinokio = if ($env:HM_PINOKIO_EXE) { $env:HM_PINOKIO_EXE } else { Join-Path $env:LOCALAPPDATA 'Programs\Pinokio\Pinokio.exe' }
  if ($WithPinokio) {
    if (-not (Test-Path $pinokio)) { Write-Log 'pinokio skipped: not found (optional integration)' }
    elseif ($DryRun) { Write-Log 'DRY would start Pinokio' }
    else {
      $child = Start-Process -FilePath $pinokio -PassThru
      $script:ExternalChildren = @($script:ExternalChildren) + @($child)
      Write-Log 'pinokio started'
    }
  }

  $freebuff = if ($env:HM_FREEBUFF_EXE) { $env:HM_FREEBUFF_EXE } else { Join-Path $env:LOCALAPPDATA 'Programs\Freebuff\Freebuff.exe' }
  if ($WithFreebuff) {
    if (-not (Test-Path $freebuff)) { Write-Log 'freebuff skipped: not found (optional integration)' }
    elseif ($DryRun) { Write-Log 'DRY would start Freebuff' }
    else {
      $child = Start-Process -FilePath $freebuff -PassThru
      $script:ExternalChildren = @($script:ExternalChildren) + @($child)
      Write-Log 'freebuff started'
    }
  }
}

function Open-Studio {
  if ($NoBrowser) { return }
  if ($DryRun) { Write-Log "DRY would open http://127.0.0.1:$Port"; return }
  Start-Process "http://127.0.0.1:$Port" | Out-Null
}

function Stop-OwnedChildren {
  if ($script:ApiOwned -and $script:Api -and -not $script:Api.HasExited) {
    Write-Log "once cleanup stops owned api pid=$($script:Api.Id)"
    Stop-Process -Id $script:Api.Id -Force -ErrorAction SilentlyContinue
  }
  if ($script:StudioNodeOwned -and $script:StudioNode -and -not $script:StudioNode.HasExited) {
    Write-Log "once cleanup stops owned studio node pid=$($script:StudioNode.Id)"
    Stop-Process -Id $script:StudioNode.Id -Force -ErrorAction SilentlyContinue
  }
  foreach ($child in @($script:ExternalChildren)) {
    if ($child -and -not $child.HasExited) {
      Write-Log "once cleanup stops owned optional pid=$($child.Id)"
      Stop-Process -Id $child.Id -Force -ErrorAction SilentlyContinue
    }
  }
  $script:Api = $null
  $script:ApiOwned = $false
  $script:StudioNode = $null
  $script:StudioNodeOwned = $false
  $script:ExternalChildren = @()
}

$mutex = New-Object System.Threading.Mutex($false, 'Local\HerMeStudioBoot')
$script:ExitCode = 0
$script:MutexAcquired = $false
try {
  if (-not $mutex.WaitOne(0)) {
    Write-Log 'another boot is already running in this session; exiting'
    $script:ExitCode = 0
  } else {
    $script:MutexAcquired = $true
    Write-Log "boot begin root=$RepoRoot dry=$DryRun once=$Once"
    $Port = Find-FreePort
    if ($Build) {
      if ($DryRun) { Write-Log 'DRY would run npm run build in app' }
      else {
        Push-Location (Join-Path $RepoRoot 'app')
        try {
          & npm run build
          if ($LASTEXITCODE -ne 0) { throw "npm run build failed with exit code $LASTEXITCODE" }
        } finally { Pop-Location }
      }
    }

    if ($DryRun) {
      Start-StudioNode
      Start-ExternalApps
      Save-State
      Write-Log "dry plan ready: http://127.0.0.1:$Port"
      Open-Studio
    } else {
      Start-Api
      Start-StudioNode
      Start-ExternalApps
      Save-State
      Open-Studio
      if ($NoSupervise) {
        Write-Log 'supervision disabled; services left running'
      } else {
        $restartTimes = @()
        $unhealthy = 0
        while ($true) {
          Start-Sleep -Seconds $WatchdogIntervalSeconds
          $apiGone = ($script:Api -and $script:Api.HasExited)
          $apiUp = (-not $apiGone -and (Test-ApiHealth))
          $nodeUp = ($NoStudioNode -or (Test-StudioNode))
          if ($apiUp -and $nodeUp) {
            $unhealthy = 0
            if ($Once) { Write-Log 'once watchdog check passed'; break }
            continue
          }
          $unhealthy++
          if ($unhealthy -lt 2 -and -not $apiGone -and -not $Once) { continue }
          $reason = if ($apiGone) { 'api exited' } elseif (-not $apiUp) { 'api unreachable' } else { 'studio node unreachable' }
          Write-Log "watchdog restart requested: $reason"
          $restartTimes = @($restartTimes | Where-Object { $_ -gt (Get-Date).AddHours(-1) })
          if ($restartTimes.Count -ge $MaxRestarts) {
            Write-Log "watchdog stopped after MaxRestarts=$MaxRestarts in one hour"
            $script:ExitCode = 1
            break
          }
          $delay = [Math]::Min(30, $RestartDelaySeconds * [Math]::Pow(2, [Math]::Min($restartTimes.Count, 4)))
          if ($delay -gt 0) { Start-Sleep -Seconds $delay }
          $restartTimes += Get-Date
          if (-not $apiUp) {
            if ($apiGone) { Write-Log 'api exited; restarting owned child' }
            elseif ($script:Api -and -not $script:Api.HasExited) {
              Write-Log "stopping hung owned api pid=$($script:Api.Id)"
              Stop-Process -Id $script:Api.Id -Force -ErrorAction SilentlyContinue
            }
            Start-Api
            Write-Log 'api healthy again after watchdog restart'
          }
          if (-not $nodeUp -and -not $NoStudioNode) {
            if ($script:StudioNodeOwned -and $script:StudioNode -and -not $script:StudioNode.HasExited) {
              Stop-Process -Id $script:StudioNode.Id -Force -ErrorAction SilentlyContinue
            }
            Start-StudioNode
            if (-not (Test-StudioNode)) { throw 'Studio node failed its post-restart health check.' }
            Write-Log 'studio node healthy again after watchdog restart'
          }
          Save-State
          if ($Once) { Write-Log 'once watchdog restart complete'; break }
        }
      }
    }
  }
} catch {
  Write-Log "boot failed: $($_.Exception.Message)"
  $script:ExitCode = 1
} finally {
  if ($script:MutexAcquired) {
    if ($Once) { Stop-OwnedChildren }
    Save-State
    try { $mutex.ReleaseMutex() } catch {}
  }
  if ($mutex) { $mutex.Dispose() }
}
exit $script:ExitCode
