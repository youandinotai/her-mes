<#
.SYNOPSIS
  Read-only verification of Her-Me's ordered local startup gates and tasks.

.DESCRIPTION
  Probes literal 127.0.0.1 health endpoints with bounded retries, then reports
  scheduled-task names and states. It does not start, stop, register, or change
  anything, and it never prints environment values, credentials, or file paths.
#>
[CmdletBinding()]
param(
  [ValidateRange(1, 65535)]
  [int]$OllamaPort = 11434,
  [ValidateRange(1, 65535)]
  [int]$OmniRoutePort = 20128,
  [ValidateRange(1, 65535)]
  [int]$StudioPort = 4311,
  [ValidateRange(1, 65535)]
  [int]$Port = 3101,
  [ValidateRange(1, 120)]
  [int]$Retries = 3,
  [ValidateRange(0, 60000)]
  [int]$RetryDelayMilliseconds = 500,
  [ValidateRange(1, 30)]
  [int]$HealthTimeoutSeconds = 3
)

$ErrorActionPreference = 'Stop'

function Get-HttpResponse([string]$Uri) {
  $client = $null
  $response = $null
  try {
    Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue
    $client = New-Object System.Net.Http.HttpClient
    $client.Timeout = [TimeSpan]::FromSeconds($HealthTimeoutSeconds)
    $response = $client.GetAsync($Uri).GetAwaiter().GetResult()
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    return @{ Status = [int]$response.StatusCode; Body = $body }
  } catch {
    return @{ Status = 0; Body = '' }
  } finally {
    if ($response) { $response.Dispose() }
    if ($client) { $client.Dispose() }
  }
}

function Get-HealthResult([string]$Name, [int]$ServicePort) {
  $path = switch ($Name) {
    'Ollama' { '/api/tags' }
    'OmniRoute' { '/api/health' }
    'Python' { '/health' }
    'Express' { '/api/health' }
  }
  $result = Get-HttpResponse "http://127.0.0.1:$ServicePort$path"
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
    } catch { $ready = $false }
  } elseif ($Name -eq 'Express' -and ($result.Status -eq 401 -or $result.Status -eq 403)) {
    try {
      $payload = $result.Body | ConvertFrom-Json -ErrorAction Stop
      $ready = ($payload.code -ceq 'AGE_GATE')
    } catch { $ready = $false }
  }

  if ($Name -eq 'Express' -and -not $ready -and ($result.Status -eq 404 -or $result.Status -eq 405)) {
    $result = Get-HttpResponse "http://127.0.0.1:$ServicePort/api/studio/health"
    if ($result.Status -eq 200) {
      try {
        $payload = $result.Body | ConvertFrom-Json -ErrorAction Stop
        $ready = ($payload.PSObject.Properties.Name -ccontains 'node') -and ($null -ne $payload.node)
      } catch { $ready = $false }
    } elseif ($result.Status -eq 401 -or $result.Status -eq 403) {
      try {
        $payload = $result.Body | ConvertFrom-Json -ErrorAction Stop
        $ready = ($payload.code -ceq 'AGE_GATE')
      } catch { $ready = $false }
    }
  }
  return [bool]$ready
}

$gates = @(
  @{ Name = 'Ollama'; Port = $OllamaPort },
  @{ Name = 'OmniRoute'; Port = $OmniRoutePort },
  @{ Name = 'Python'; Port = $StudioPort },
  @{ Name = 'Express'; Port = $Port }
)

foreach ($gate in $gates) {
  $healthy = $false
  $attempt = 0
  for ($attempt = 1; $attempt -le $Retries; $attempt++) {
    $healthy = Get-HealthResult $gate.Name $gate.Port
    if ($healthy) { break }
    if ($attempt -lt $Retries) { Start-Sleep -Milliseconds $RetryDelayMilliseconds }
  }
  $status = if ($healthy) { 'healthy' } else { 'failed' }
  $usedAttempts = [Math]::Min($attempt, $Retries)
  Write-Output "service=$($gate.Name) status=$status port=$($gate.Port) attempts=$usedAttempts"
  if (-not $healthy) { exit 1 }
}

$tasksHealthy = $true
$healthyTaskStates = @('Ready', 'Running', 'Queued')
foreach ($name in @('HerMe-Studio-Logon', 'HerMe-Studio-Boot')) {
  $state = 'NotFound'
  try {
    $task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if ($task) { $state = [string]$task.State } else { $tasksHealthy = $false }
  } catch {
    $state = 'Unknown'
    $tasksHealthy = $false
  }
  Write-Output "task=$name state=$state"
  if ($healthyTaskStates -notcontains $state) { $tasksHealthy = $false }
}

if (-not $tasksHealthy) { exit 1 }
exit 0
