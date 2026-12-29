<#
.SYNOPSIS
  Start Her-Me's local web studio, compute node, and optional integrations.

.DESCRIPTION
  Everything is bound to literal 127.0.0.1. Dependencies are checked in this
  order: Ollama, OmniRoute, Python, Express. An occupied port is never taken
  from its existing owner. Express is probed at /api/health, with the existing
  /api/studio/health AGE_GATE response retained as a compatibility fallback.

  Normal launch leaves the watchdog running. -NoSupervise starts and exits.
  -Once is a smoke test: start, perform one watchdog check (and at most one
  bounded restart), then stop only child processes started by this invocation.
  -DryRun performs no launches, builds, or browser opening and changes no tasks.

  Existing listeners must be loopback-only and have a recognized process owner.
  HM_REUSE_LOOPBACK_EXECUTABLES optionally supplies a semicolon-separated full-
  path allowlist for recognized externally managed listener executables.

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
  [switch]$NoOllama,
  [switch]$NoOmniRoute,
  [switch]$BootMode,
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
  [int]$RestartDelaySeconds = 3,
  [ValidateRange(1, 120)]
  [int]$StartupRetries = 30,
  [ValidateRange(0, 60000)]
  [int]$StartupRetryDelayMilliseconds = 1000,
  [ValidateRange(1, 30)]
  [int]$HealthTimeoutSeconds = 3
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'studio-env.ps1')
$script:Api = $null
$script:ApiOwned = $false
$script:ApiExecutable = $null
$script:StudioNode = $null
$script:StudioNodeOwned = $false
$script:StudioNodeExecutable = $null
$script:ReuseLoopbackExecutables = @()
$script:Ollama = $null
$script:OllamaOwned = $false
$script:OmniRoute = $null
$script:OmniRouteOwned = $false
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
if ($env:HM_REUSE_LOOPBACK_EXECUTABLES) {
  foreach ($path in ($env:HM_REUSE_LOOPBACK_EXECUTABLES -split ';')) {
    if (-not $path.Trim()) { continue }
    if (-not [IO.Path]::IsPathRooted($path.Trim())) {
      throw 'HM_REUSE_LOOPBACK_EXECUTABLES must contain only full executable paths.'
    }
    $script:ReuseLoopbackExecutables += [IO.Path]::GetFullPath($path.Trim())
  }
}

if (-not $PSBoundParameters.ContainsKey('StudioPort')) {
  $StudioPort = [int]$env:STUDIO_PORT
}
if (-not $PSBoundParameters.ContainsKey('Port') -and $Port -eq 0 -and $env:PORT) {
  $Port = [int]$env:PORT
}
if ($Port -lt 0 -or $Port -gt 65535) { throw 'Port must be between 0 and 65535.' }
if ($Port -eq 0) { $Port = 3101 }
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
    ollamaUrl = $OllamaBaseUrl
    ollamaPid = if ($script:Ollama) { $script:Ollama.Id } else { $null }
    omniRouteUrl = $OmniRouteBaseUrl
    omniRoutePid = if ($script:OmniRoute) { $script:OmniRoute.Id } else { $null }
    bootMode = [bool]$BootMode
    supervised = (-not $NoSupervise -and -not $DryRun -and -not $Once)
    dryRun = [bool]$DryRun
    once = [bool]$Once
  }
  [IO.File]::WriteAllText($StateFile, ($state | ConvertTo-Json), $script:Utf8)
}

function Get-LoopbackBaseUrl([string]$Name, [string]$Value) {
  $uri = $null
  $valid = [Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri)
  if (-not $valid -or $uri.Scheme -cne 'http' -or $uri.Host -cne '127.0.0.1' -or
      $uri.UserInfo -or $uri.Query -or $uri.Fragment -or
      ($uri.AbsolutePath -and $uri.AbsolutePath -ne '/')) {
    throw "$Name must be an http URL with literal 127.0.0.1 and no path, query, fragment, or credentials."
  }
  return ('http://127.0.0.1:{0}' -f $uri.Port)
}

function Get-HttpResponse([string]$Uri) {
  $client = $null
  $response = $null
  try {
    Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue
    $client = New-Object System.Net.Http.HttpClient
    $client.Timeout = [TimeSpan]::FromSeconds($HealthTimeoutSeconds)
    $response = $client.GetAsync($Uri).GetAwaiter().GetResult()
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    return @{ Status = [int]$response.StatusCode; Body = $body; Occupied = $true }
  } catch {
    return @{ Status = 0; Body = ''; Occupied = $false }
  } finally {
    if ($response) { $response.Dispose() }
    if ($client) { $client.Dispose() }
  }
}

function Get-HealthResult([string]$Name, [string]$BaseUrl) {
  $path = switch ($Name) {
    'Ollama' { '/api/tags' }
    'OmniRoute' { '/api/health' }
    'Python' { '/health' }
    'Express' { '/api/health' }
    default { throw "Unknown health gate: $Name" }
  }
  $result = Get-HttpResponse ($BaseUrl + $path)
  $ready = $false
  if ($result.Status -eq 200) {
    try {
      $payload = $result.Body | ConvertFrom-Json -ErrorAction Stop
      $ready = switch ($Name) {
        'Ollama' {
          ($payload.PSObject.Properties.Name -ccontains 'models') -and
            ($payload.models -is [System.Collections.IEnumerable]) -and
            ($payload.models -isnot [string])
        }
        'OmniRoute' { $payload.status -ceq 'ok' }
        'Python' { $payload.ok -eq $true -and $payload.service -ceq 'hermes-studio-node' }
        'Express' {
          ($payload.PSObject.Properties.Name -ccontains 'node') -and ($null -ne $payload.node)
        }
      }
    } catch {
      $ready = $false
    }
  } elseif ($Name -eq 'Express' -and ($result.Status -eq 401 -or $result.Status -eq 403)) {
    try {
      $payload = $result.Body | ConvertFrom-Json -ErrorAction Stop
      $ready = ($payload.code -ceq 'AGE_GATE')
    } catch {
      $ready = $false
    }
  }
  $result['Ready'] = [bool]$ready
  return $result
}

function Get-ApiHealth {
  $result = Get-HealthResult 'Express' "http://127.0.0.1:$Port"
  if (-not $result.Ready -and ($result.Status -eq 404 -or $result.Status -eq 405)) {
    $compatibility = Get-HttpResponse "http://127.0.0.1:$Port/api/studio/health"
    $ready = $false
    if ($compatibility.Status -eq 200) {
      try {
        $payload = $compatibility.Body | ConvertFrom-Json -ErrorAction Stop
        $ready = ($payload.PSObject.Properties.Name -ccontains 'node') -and ($null -ne $payload.node)
      } catch { $ready = $false }
    } elseif ($compatibility.Status -eq 401 -or $compatibility.Status -eq 403) {
      try {
        $payload = $compatibility.Body | ConvertFrom-Json -ErrorAction Stop
        $ready = ($payload.code -ceq 'AGE_GATE')
      } catch { $ready = $false }
    }
    $compatibility['Ready'] = [bool]$ready
    return $compatibility
  }
  return $result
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

function Test-PortInUse([int]$Candidate) {
  return @(Get-PortListeners -Candidate $Candidate).Count -gt 0
}

function Get-ProcessIdentity([int]$ProcessId) {
  try {
    return Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop |
      Select-Object -First 1
  } catch {
    return $null
  }
}

function Test-OwnedProcessTree([int]$ProcessId, $OwnedProcess) {
  if ($null -eq $OwnedProcess -or $null -eq $OwnedProcess.Id) { return $false }
  $rootId = [int]$OwnedProcess.Id
  if ($ProcessId -eq $rootId) { return $true }
  $currentId = $ProcessId
  $seen = @{}
  for ($depth = 0; $depth -lt 32; $depth++) {
    if ($seen.ContainsKey($currentId)) { return $false }
    $seen[$currentId] = $true
    $identity = Get-ProcessIdentity -ProcessId $currentId
    if ($null -eq $identity) { return $false }
    $parentId = [int]$identity.ParentProcessId
    if ($parentId -eq $rootId) { return $true }
    if ($parentId -le 0) { return $false }
    $currentId = $parentId
  }
  return $false
}

function Assert-ServiceListener {
  param(
    [string]$Name,
    [int]$Port,
    $OwnedProcess,
    [string]$ExpectedExecutable,
    [string[]]$CommandLineMarkers = @(),
    [string]$NodeExecutable,
    [string[]]$NodeCommandLineMarkers = @()
  )
  $listeners = @(Get-PortListeners -Candidate $Port)
  if ($listeners.Count -eq 0) {
    throw "$Name health responded but its port $Port listener could not be inspected; leaving its owner untouched."
  }
  foreach ($listener in $listeners) {
    if ([string]$listener.LocalAddress -cne '127.0.0.1') {
      throw "$Name port $Port is not loopback-only; every listener must use literal 127.0.0.1. Leaving its owner untouched."
    }
  }
  foreach ($listener in $listeners) {
    $processId = [int]$listener.OwningProcess
    if (Test-OwnedProcessTree -ProcessId $processId -OwnedProcess $OwnedProcess) { continue }
    $identity = Get-ProcessIdentity -ProcessId $processId
    if ($null -eq $identity -or -not $identity.ExecutablePath) {
      throw "$Name port $Port has an unrecognized process owner; leaving it untouched."
    }
    try {
      $actualExecutable = [IO.Path]::GetFullPath([string]$identity.ExecutablePath)
    } catch {
      throw "$Name port $Port has an unrecognized process owner; leaving it untouched."
    }
    if ($script:ReuseLoopbackExecutables.Count -gt 0) {
      if ($script:ReuseLoopbackExecutables -contains $actualExecutable) { continue }
      throw "$Name port $Port has an unrecognized process owner; leaving it untouched."
    }
    $markers = $CommandLineMarkers
    $nodePath = if ($NodeExecutable) { [IO.Path]::GetFullPath($NodeExecutable) } else { $null }
    if ($nodePath -and $actualExecutable -eq $nodePath) {
      $markers = $NodeCommandLineMarkers
      if ($markers.Count -eq 0) {
        throw "$Name port $Port has an unrecognized process owner; leaving it untouched."
      }
    } else {
      if (-not $ExpectedExecutable) {
        throw "$Name port $Port has an unrecognized process owner; leaving it untouched."
      }
      $expectedPath = [IO.Path]::GetFullPath($ExpectedExecutable)
      if ($actualExecutable -ne $expectedPath) {
        throw "$Name port $Port has an unrecognized process owner; leaving it untouched."
      }
    }
    if ($markers.Count -gt 0) {
      $commandLine = [string]$identity.CommandLine
      $recognized = $false
      foreach ($marker in $markers) {
        if ($commandLine.IndexOf($marker, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
          $recognized = $true
          break
        }
      }
      if (-not $recognized) {
        throw "$Name port $Port has an unrecognized process owner; leaving it untouched."
      }
    }
  }
}

function Get-StudioNodeExecutable {
  if ($script:StudioNodeExecutable) { return $script:StudioNodeExecutable }
  $ttsPython = Join-Path $localAppData 'HerMeStudio\venvs\tts\Scripts\python.exe'
  $python = if (Test-Path $ttsPython) {
    Get-Command $ttsPython -ErrorAction SilentlyContinue
  } elseif ($env:PYTHON) {
    Get-Command $env:PYTHON -ErrorAction SilentlyContinue
  } else {
    Get-Command python -ErrorAction SilentlyContinue
  }
  if (-not $python) { throw 'Python was not found. Install Python or use -NoStudioNode.' }
  $script:StudioNodeExecutable = $python.Source
  return $script:StudioNodeExecutable
}

function Get-ApiExecutable {
  if ($script:ApiExecutable) { return $script:ApiExecutable }
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js was not found on PATH.' }
  $script:ApiExecutable = $node.Source
  return $script:ApiExecutable
}

function Assert-OllamaListener {
  Assert-ServiceListener -Name 'Ollama' -Port ([uri]$OllamaBaseUrl).Port -OwnedProcess $script:Ollama -ExpectedExecutable $OllamaExecutable
}
function Assert-OmniRouteListener {
  $node = if ($script:ReuseLoopbackExecutables.Count -eq 0) { Get-ApiExecutable } else { $null }
  Assert-ServiceListener -Name 'OmniRoute' -Port ([uri]$OmniRouteBaseUrl).Port -OwnedProcess $script:OmniRoute `
    -ExpectedExecutable $OmniRouteExecutable -NodeExecutable $node `
    -NodeCommandLineMarkers @('node_modules/omniroute/bin/omniroute.mjs', 'node_modules\omniroute\bin\omniroute.mjs')
}
function Assert-StudioNodeListener {
  $expected = if ($script:ReuseLoopbackExecutables.Count -eq 0) { Get-StudioNodeExecutable } else { $null }
  Assert-ServiceListener -Name 'Studio Node' -Port $StudioPort -OwnedProcess $script:StudioNode -ExpectedExecutable $expected -CommandLineMarkers @('studio_node/server.py', 'studio_node\server.py')
}
function Assert-ApiListener {
  $expected = if ($script:ReuseLoopbackExecutables.Count -eq 0) { Get-ApiExecutable } else { $null }
  Assert-ServiceListener -Name 'Express' -Port $Port -OwnedProcess $script:Api -ExpectedExecutable $expected -CommandLineMarkers @('server/index.mjs', 'server\index.mjs')
}
function Test-ApiHealth {
  $health = Get-ApiHealth
  if ($health.Ready) { Assert-ApiListener }
  return $health.Ready
}
function Test-StudioNode {
  $health = Get-HealthResult 'Python' "http://127.0.0.1:$StudioPort"
  if ($health.Ready) { Assert-StudioNodeListener }
  return $health.Ready
}
function Test-Ollama {
  $health = Get-HealthResult 'Ollama' $OllamaBaseUrl
  if ($health.Ready) { Assert-OllamaListener }
  return $health.Ready
}
function Test-OmniRoute {
  $health = Get-HealthResult 'OmniRoute' $OmniRouteBaseUrl
  if ($health.Ready) { Assert-OmniRouteListener }
  return $health.Ready
}

function Find-FreePort {
  $candidate = if ($Port -gt 0) { $Port } else { 3101 }
  $script:Port = $candidate
  $health = Get-ApiHealth
  if ($health.Ready) {
    Assert-ApiListener
    Write-Log "reusing healthy Her-Me at http://127.0.0.1:$candidate"
    return $candidate
  }
  if ($health.Occupied -or (Test-PortInUse $candidate)) {
    throw "Express port $candidate is occupied by an unhealthy or unrelated service; leaving its owner untouched."
  }
  return $candidate
}

function Wait-Api {
  for ($i = 1; $i -le $StartupRetries; $i++) {
    if ($script:Api -and $script:Api.HasExited) { return $false }
    if (Test-ApiHealth) { return $true }
    if ($i -lt $StartupRetries) { Start-Sleep -Milliseconds $StartupRetryDelayMilliseconds }
  }
  return $false
}

function Wait-StudioNode {
  for ($i = 1; $i -le $StartupRetries; $i++) {
    if ($script:StudioNode -and $script:StudioNode.HasExited) { return $false }
    if (Test-StudioNode) { return $true }
    if ($i -lt $StartupRetries) { Start-Sleep -Milliseconds $StartupRetryDelayMilliseconds }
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
  if (Test-PortInUse $Port) {
    throw "Express port $Port is occupied by an unhealthy or unrelated service; leaving its owner untouched."
  }
  $app = Join-Path $RepoRoot 'app'
  if (-not (Test-Path (Join-Path $app 'node_modules'))) {
    throw 'app/node_modules is missing. Run npm install in app first.'
  }
  $node = Get-ApiExecutable
  $env:PORT = [string]$Port
  $env:NODE_ENV = 'production'
  $env:HM_HOST = '127.0.0.1'
  $env:STUDIO_NODE_URL = "http://127.0.0.1:$StudioPort"
  $entry = [IO.Path]::GetFullPath((Join-Path $RepoRoot 'app\server\index.mjs'))
  $script:Api = Start-Process -FilePath $node `
    -ArgumentList ('"' + $entry + '"') -WorkingDirectory $app `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir 'api.out.log') `
    -RedirectStandardError (Join-Path $LogDir 'api.err.log')
  $script:ApiOwned = $true
  Write-Log "api started pid=$($script:Api.Id) port=$Port"
  if (-not (Wait-Api)) { throw "Express did not become healthy within $StartupRetries bounded attempts." }
  Write-Log "api healthy at /api/health on port $Port"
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
  $python = Get-StudioNodeExecutable
  $env:STUDIO_HOST = '127.0.0.1'
  $env:STUDIO_PORT = [string]$StudioPort
  $script:StudioNode = Start-Process -FilePath $python `
    -ArgumentList @('studio_node/server.py') -WorkingDirectory $RepoRoot `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir 'studio-node.out.log') `
    -RedirectStandardError (Join-Path $LogDir 'studio-node.err.log')
  $script:StudioNodeOwned = $true
  Write-Log "studio node started pid=$($script:StudioNode.Id) port=$StudioPort"
  if (-not (Wait-StudioNode)) { throw "Python studio node did not become healthy within $StartupRetries bounded attempts." }
  Write-Log "studio node healthy at /health on port $StudioPort"
}

function Resolve-IntegrationExecutable([string]$Name, [string]$Path, [string[]]$RecognizedNames) {
  if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "$Name executable is missing; refusing to substitute an unrecognized program."
  }
  $item = Get-Item -LiteralPath $Path -ErrorAction Stop
  if ($RecognizedNames -notcontains $item.Name) {
    throw "$Name executable is not a recognized integration-owned launcher ($($RecognizedNames -join ', '))."
  }
  return $item.FullName
}

function Ensure-Integration {
  param(
    [string]$Name,
    [string]$BaseUrl,
    [switch]$Disabled,
    [string]$Executable,
    [string[]]$RecognizedNames,
    [ref]$Process,
    [ref]$Owned,
    [hashtable]$ChildEnvironment = @{},
    [string]$NodeExecutable,
    [string[]]$NodeCommandLineMarkers = @()
  )
  if ($Disabled) {
    Write-Log "$Name skipped: disabled by command line"
    return
  }

  $port = ([Uri]$BaseUrl).Port
  $launchAttempted = $false
  for ($attempt = 1; $attempt -le $StartupRetries; $attempt++) {
    $health = Get-HealthResult $Name $BaseUrl
    Write-Log "$Name health attempt $attempt/$StartupRetries status=$($health.Status)"
    if ($health.Ready) {
      Assert-ServiceListener -Name $Name -Port $port -OwnedProcess $Process.Value -ExpectedExecutable $Executable `
        -NodeExecutable $NodeExecutable -NodeCommandLineMarkers $NodeCommandLineMarkers
      if (-not $Process.Value -or $Process.Value.HasExited) {
        $Process.Value = $null
        $Owned.Value = $false
        Write-Log "reusing healthy $Name on 127.0.0.1:$port without adopting its owner"
      } else {
        Write-Log "$Name healthy on 127.0.0.1:$port"
      }
      return
    }
    if ($health.Occupied -or (Test-PortInUse $port)) {
      throw "$Name port $port is occupied by an unhealthy or unrelated service; leaving its owner untouched."
    }

    if (-not $launchAttempted) {
      if ($Process.Value -and -not $Process.Value.HasExited) {
        $launchAttempted = $true
      } else {
        $exe = Resolve-IntegrationExecutable $Name $Executable $RecognizedNames
        $Process.Value = $null
        $Owned.Value = $false
        if ($DryRun) {
          Write-Log "DRY would start recognized $Name launcher on 127.0.0.1:$port"
          return
        }
        $previousEnvironment = @{}
        foreach ($key in $ChildEnvironment.Keys) {
          $previousEnvironment[$key] = [Environment]::GetEnvironmentVariable($key)
          [Environment]::SetEnvironmentVariable($key, [string]$ChildEnvironment[$key])
        }
        try {
          $Process.Value = Start-Process -FilePath $exe -ArgumentList @('serve') `
            -WorkingDirectory (Split-Path -Parent $exe) -WindowStyle Hidden -PassThru `
            -RedirectStandardOutput (Join-Path $LogDir "$($Name.ToLower()).out.log") `
            -RedirectStandardError (Join-Path $LogDir "$($Name.ToLower()).err.log")
        } finally {
          foreach ($key in $previousEnvironment.Keys) {
            [Environment]::SetEnvironmentVariable($key, $previousEnvironment[$key])
          }
        }
        $Owned.Value = $true
        $launchAttempted = $true
        Write-Log "$Name started owned pid=$($Process.Value.Id) port=$port"
      }
    }
    if ($attempt -lt $StartupRetries) { Start-Sleep -Milliseconds $StartupRetryDelayMilliseconds }
  }
  throw "$Name did not become healthy within $StartupRetries bounded attempts."
}

function Start-Ollama {
  Ensure-Integration -Name 'Ollama' -BaseUrl $OllamaBaseUrl -Disabled:$NoOllama `
    -Executable $OllamaExecutable -RecognizedNames @('ollama.exe') `
    -Process ([ref]$script:Ollama) -Owned ([ref]$script:OllamaOwned)
}

function Start-OmniRoute {
  $node = if ($script:ReuseLoopbackExecutables.Count -eq 0) { Get-ApiExecutable } else { $null }
  Ensure-Integration -Name 'OmniRoute' -BaseUrl $OmniRouteBaseUrl -Disabled:$NoOmniRoute `
    -Executable $OmniRouteExecutable -RecognizedNames @('omniroute.cmd', 'omniroute.exe') `
    -Process ([ref]$script:OmniRoute) -Owned ([ref]$script:OmniRouteOwned) `
    -NodeExecutable $node `
    -NodeCommandLineMarkers @('node_modules/omniroute/bin/omniroute.mjs', 'node_modules\omniroute\bin\omniroute.mjs') `
    -ChildEnvironment @{
      HOSTNAME = '127.0.0.1'
      HOST = '127.0.0.1'
      OLLAMA_URL = $OllamaBaseUrl
      OMNIROUTE_URL = $OmniRouteBaseUrl
    }
}

function Start-ExternalApps {
  if ($BootMode) {
    if ($WithPinokio -or $WithComfy -or $WithFreebuff) {
      Write-Log 'optional GUI applications suppressed in boot mode'
    }
    return
  }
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
  if ($NoBrowser -or $BootMode) { return }
  if ($DryRun) { Write-Log "DRY would open http://127.0.0.1:$Port"; return }
  Start-Process "http://127.0.0.1:$Port" | Out-Null
}

function Stop-OwnedProcess($Process, [string]$Label) {
  if (-not $Process) { return }
  try {
    if ($Process.HasExited) { return }
    $message = if ($Label -eq 'optional') { 'once cleanup stops owned optional' } else { "cleanup stops owned $Label" }
    Write-Log "$message pid=$($Process.Id)"
    $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($Process.Id)" -ErrorAction SilentlyContinue)
    foreach ($child in $children) {
      $childProcess = Get-Process -Id $child.ProcessId -ErrorAction SilentlyContinue
      if ($childProcess) { Stop-OwnedProcess $childProcess "$Label child" }
    }
    Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
  } catch {
    Write-Log "owned $Label cleanup was bounded by a process-state change"
  }
}

function Stop-OwnedChildren {
  if ($script:ApiOwned) { Stop-OwnedProcess $script:Api 'api' }
  if ($script:StudioNodeOwned) { Stop-OwnedProcess $script:StudioNode 'studio node' }
  if ($script:OmniRouteOwned) { Stop-OwnedProcess $script:OmniRoute 'OmniRoute' }
  if ($script:OllamaOwned) { Stop-OwnedProcess $script:Ollama 'Ollama' }
  foreach ($child in @($script:ExternalChildren)) { Stop-OwnedProcess $child 'optional' }
  $script:Api = $null
  $script:ApiOwned = $false
  $script:StudioNode = $null
  $script:StudioNodeOwned = $false
  $script:Ollama = $null
  $script:OllamaOwned = $false
  $script:OmniRoute = $null
  $script:OmniRouteOwned = $false
  $script:ExternalChildren = @()
}

$mutexName = 'Global\HerMeStudioBoot-' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$mutex = New-Object System.Threading.Mutex($false, $mutexName)
$script:ExitCode = 0
$script:MutexAcquired = $false
try {
  if (-not $mutex.WaitOne(0)) {
    Write-Log 'another boot is already running across sessions; core supervision skipped'
    if (-not $BootMode) {
      Start-ExternalApps
      Open-Studio
    }
    $script:ExitCode = 0
  } else {
    $script:MutexAcquired = $true
    Write-Log "boot begin root=$RepoRoot dry=$DryRun once=$Once"
    $OllamaBaseUrl = Get-LoopbackBaseUrl 'OLLAMA_URL' $env:OLLAMA_URL
    $OmniRouteBaseUrl = Get-LoopbackBaseUrl 'OMNIROUTE_URL' $env:OMNIROUTE_URL
    $env:OLLAMA_URL = $OllamaBaseUrl
    $env:OMNIROUTE_URL = $OmniRouteBaseUrl
    $OllamaExecutable = if ($env:HM_OLLAMA_EXE) {
      $env:HM_OLLAMA_EXE
    } else {
      Join-Path $localAppData 'Programs\Ollama\ollama.exe'
    }
    $OmniRouteExecutable = if ($env:HM_OMNIROUTE_EXE) {
      $env:HM_OMNIROUTE_EXE
    } else {
      Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'npm\omniroute.cmd'
    }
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

    Start-Ollama
    Start-OmniRoute
    Start-StudioNode
    $Port = Find-FreePort
    if ($DryRun) {
      Start-ExternalApps
      Save-State
      Write-Log "dry plan ready: http://127.0.0.1:$Port"
      Open-Studio
    } else {
      Start-Api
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
          $ollamaUp = ($NoOllama -or (Test-Ollama))
          $omniRouteUp = if ($ollamaUp) { $NoOmniRoute -or (Test-OmniRoute) } else { $true }
          $nodeUp = if ($omniRouteUp) { $NoStudioNode -or (Test-StudioNode) } else { $true }
          $apiGone = ($script:Api -and $script:Api.HasExited)
          $apiUp = if ($nodeUp) { -not $apiGone -and (Test-ApiHealth) } else { $true }
          if ($ollamaUp -and $omniRouteUp -and $nodeUp -and $apiUp) {
            $unhealthy = 0
            if ($Once) { Write-Log 'once watchdog check passed'; break }
            continue
          }
          $unhealthy++
          if ($unhealthy -lt 2 -and -not $apiGone -and -not $Once) { continue }
          $reason = if (-not $ollamaUp) { 'Ollama unreachable' }
            elseif (-not $omniRouteUp) { 'OmniRoute unreachable' }
            elseif (-not $nodeUp) { 'studio node unreachable' }
            elseif ($apiGone) { 'api exited' } else { 'api unreachable' }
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
          if (-not $ollamaUp) {
            if ($script:OllamaOwned -and $script:Ollama -and -not $script:Ollama.HasExited) {
              Stop-OwnedProcess $script:Ollama 'hung Ollama'
            }
            Start-Ollama
            if (-not (Test-Ollama)) { throw 'Ollama failed its post-restart health check.' }
            Write-Log 'Ollama healthy again after watchdog restart'
          }
          if (-not $omniRouteUp) {
            if ($script:OmniRouteOwned -and $script:OmniRoute -and -not $script:OmniRoute.HasExited) {
              Stop-OwnedProcess $script:OmniRoute 'hung OmniRoute'
            }
            Start-OmniRoute
            if (-not (Test-OmniRoute)) { throw 'OmniRoute failed its post-restart health check.' }
            Write-Log 'OmniRoute healthy again after watchdog restart'
          }
          if (-not $nodeUp -and -not $NoStudioNode) {
            if ($script:StudioNodeOwned -and $script:StudioNode -and -not $script:StudioNode.HasExited) {
              Stop-OwnedProcess $script:StudioNode 'hung studio node'
            }
            Start-StudioNode
            if (-not (Test-StudioNode)) { throw 'Studio node failed its post-restart health check.' }
            Write-Log 'studio node healthy again after watchdog restart'
          }
          if (-not $apiUp) {
            if ($apiGone) { Write-Log 'api exited; restarting owned child' }
            elseif ($script:ApiOwned -and $script:Api -and -not $script:Api.HasExited) {
              Stop-OwnedProcess $script:Api 'hung api'
            }
            Start-Api
            Write-Log 'api healthy again after watchdog restart'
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
    if ($Once -or $script:ExitCode -ne 0) { Stop-OwnedChildren }
    Save-State
    try { $mutex.ReleaseMutex() } catch {}
  }
  if ($mutex) { $mutex.Dispose() }
}
exit $script:ExitCode
