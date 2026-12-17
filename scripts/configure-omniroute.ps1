[CmdletBinding()]
param(
  [switch]$DryRun,
  [string[]]$VerifiedLocalModels = @(),
  [string]$RuntimeEnvPath = (Join-Path $env:LOCALAPPDATA 'HerMeStudio\studio.env'),
  [string]$OmniRouteCommand = (Join-Path $env:APPDATA 'npm\omniroute.cmd'),
  [string]$OmniRouteRoot = (Join-Path $env:APPDATA 'omniroute'),
  [string]$ArchiveRoot = (Join-Path $env:LOCALAPPDATA 'HerMeStudio\backups')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$localProviderName = 'hermes-local-ollama'
$hostedProviderName = 'cheaper-inference-sfw'
$comboName = 'hermes-local-nsfw'
$localBaseUrl = 'http://127.0.0.1:11434/v1'
$hostedBaseUrl = 'https://api.cheaperinference.com/v1'

$models = @(
  $VerifiedLocalModels |
    ForEach-Object { $_ -split ',' } |
    ForEach-Object { $_.Trim() } |
    Where-Object { $_ }
)
if ($models.Count -eq 0) {
  throw 'At least one verified local Ollama model is required.'
}
foreach ($model in $models) {
  if ($model -match '://' -or $model -match '^(?:cheaperinference|openai|cloud)/') {
    throw "Only verified local Ollama models may enter the adult route: $model"
  }
}

if ($DryRun) {
  $preview = [ordered]@{
    providers = [ordered]@{
      local = [ordered]@{
        provider = 'ollama-local'
        name = $localProviderName
        credential = [ordered]@{ present = $false }
        providerSpecificData = [ordered]@{ baseUrl = $localBaseUrl }
        execution = 'local'
        allowedLanes = @('sfw', 'nsfw')
      }
      hosted = [ordered]@{
        provider = 'cheaperinference'
        name = $hostedProviderName
        credential = [ordered]@{ present = $true }
        providerSpecificData = [ordered]@{ baseUrl = $hostedBaseUrl }
        execution = 'hosted'
        allowedLanes = @('sfw')
      }
    }
    combo = [ordered]@{
      name = $comboName
      strategy = 'priority'
      adultOnly = $true
      global = $false
      auto = $false
      fallbackProviders = @()
      models = @($models | ForEach-Object {
        [ordered]@{ providerId = 'ollama-local'; model = ('ollama-local/{0}' -f $_) }
      })
    }
    processEnvironment = [ordered]@{ HOSTNAME = '127.0.0.1' }
    remoteMcp = [ordered]@{ enabled = $false; scopeValidation = 'not_passed' }
  }
  $preview | ConvertTo-Json -Depth 8
  exit 0
}

. (Join-Path $PSScriptRoot 'studio-env.ps1')

function Invoke-OmniRouteRaw {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  $executable = $OmniRouteCommand
  $nativeArguments = $Arguments
  if ($OmniRouteCommand.EndsWith('.cmd', [StringComparison]::OrdinalIgnoreCase)) {
    $executable = 'C:\Program Files\nodejs\node.exe'
    $entryPoint = Join-Path (Split-Path -Parent $OmniRouteCommand) 'node_modules\omniroute\bin\omniroute.mjs'
    $nativeArguments = @($entryPoint) + $Arguments
  }
  if ($PSVersionTable.PSVersion.Major -lt 6) {
    $nativeArguments = @($nativeArguments | ForEach-Object {
      if ($_ -match '^\s*[\[{]') { $_.Replace('"', '\"') } else { $_ }
    })
  }

  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $raw = (& $executable @nativeArguments 2>&1 | Out-String)
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  if ($exitCode -ne 0) {
    throw "OmniRoute command failed: $($Arguments[0]) $($Arguments[1])"
  }
  return $raw
}

function Invoke-OmniRouteJson {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  $raw = Invoke-OmniRouteRaw -Arguments $Arguments
  $start = $raw.IndexOf('{')
  $end = $raw.LastIndexOf('}')
  if ($start -lt 0 -or $end -le $start) {
    throw "OmniRoute returned no JSON object for: $($Arguments[0]) $($Arguments[1])"
  }
  return ($raw.Substring($start, $end - $start + 1) | ConvertFrom-Json)
}

function Get-LocalOllamaModels {
  $lines = @(& ollama list 2>&1)
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not enumerate local Ollama models.'
  }
  $verified = @{}
  foreach ($line in $lines) {
    if ($line -match '^(\S+)\s+\S+\s+(\d+(?:\.\d+)?)\s+(B|KB|MB|GB|TB)\s+') {
      $verified[$Matches[1]] = ('{0} {1}' -f $Matches[2], $Matches[3])
    }
  }
  return $verified
}

function Assert-RecognizedOmniRouteListener {
  $listeners = @(Get-NetTCPConnection -LocalPort 20128 -State Listen -ErrorAction SilentlyContinue)
  foreach ($listener in $listeners) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" -ErrorAction Stop
    $expectedRoot = Join-Path $env:APPDATA 'npm\node_modules\omniroute'
    $recognized = (
      $process.ExecutablePath -eq 'C:\Program Files\nodejs\node.exe' -and
      $process.CommandLine -match [regex]::Escape($expectedRoot) -and
      $process.CommandLine -match 'server'
    )
    if (-not $recognized) {
      throw 'Port 20128 has an unrecognized listener; refusing to restart or adopt it.'
    }
  }
}

function Set-OwnerOnlyAcl {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [switch]$Directory
  )

  $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
  if ($Directory) {
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $rule = New-Object Security.AccessControl.FileSystemAccessRule(
      $owner,
      [Security.AccessControl.FileSystemRights]::FullControl,
      [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit',
      [Security.AccessControl.PropagationFlags]::None,
      [Security.AccessControl.AccessControlType]::Allow
    )
  } else {
    $acl = New-Object Security.AccessControl.FileSecurity
    $rule = New-Object Security.AccessControl.FileSystemAccessRule(
      $owner,
      [Security.AccessControl.FileSystemRights]::FullControl,
      [Security.AccessControl.AccessControlType]::Allow
    )
  }
  $acl.SetAccessRuleProtection($true, $false)
  $acl.SetOwner($owner)
  $acl.AddAccessRule($rule)
  $item = if ($Directory) { New-Object IO.DirectoryInfo($Path) } else { New-Object IO.FileInfo($Path) }
  $item.SetAccessControl($acl)
}

function Set-OmniRouteHostname {
  param([Parameter(Mandatory = $true)][string]$Path)

  $lines = if ([IO.File]::Exists($Path)) { @([IO.File]::ReadAllLines($Path)) } else { @() }
  $updated = @($lines | Where-Object { $_ -notmatch '^HOSTNAME=' })
  $updated += 'HOSTNAME=127.0.0.1'
  [IO.File]::WriteAllLines($Path, [string[]]$updated, (New-Object Text.UTF8Encoding($false)))
  $env:HOSTNAME = '127.0.0.1'
}

function Get-ProviderConnections {
  $result = Invoke-OmniRouteJson -Arguments @('providers', 'list', '--json')
  if ($result.PSObject.Properties.Name -contains 'providers') { return @($result.providers) }
  return @($result)
}

function Get-Combos {
  $result = Invoke-OmniRouteJson -Arguments @('combo', 'list', '--json')
  if ($result.PSObject.Properties.Name -contains 'combos') { return @($result.combos) }
  return @($result)
}

if (-not [IO.File]::Exists($RuntimeEnvPath)) {
  throw "Runtime environment is missing: $RuntimeEnvPath"
}
if (-not [IO.File]::Exists($OmniRouteCommand)) {
  throw "OmniRoute command is missing: $OmniRouteCommand"
}
$runtime = Read-HerMeEnv -Path $RuntimeEnvPath
foreach ($name in @('OMNIROUTE_API_KEY', 'CHEAPER_INFERENCE_API_KEY')) {
  if (-not $runtime.ContainsKey($name) -or [string]::IsNullOrWhiteSpace([string]$runtime[$name])) {
    throw "Runtime environment is missing required key: $name"
  }
  Set-Item -Path "Env:$name" -Value $runtime[$name]
}
$env:OMNIROUTE_BASE_URL = 'http://127.0.0.1:20128'

$localModels = Get-LocalOllamaModels
foreach ($model in $models) {
  if (-not $localModels.ContainsKey($model)) {
    throw "Model is not a positive-size local Ollama model: $model"
  }
}
Assert-RecognizedOmniRouteListener

$archivePath = Join-Path $ArchiveRoot ('task7-omniroute-{0}' -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
$null = [IO.Directory]::CreateDirectory($archivePath)
Set-OwnerOnlyAcl -Path $archivePath -Directory
$null = Invoke-OmniRouteRaw -Arguments @(
  'backup', 'create', '--name', ('hermes-task7-{0}' -f (Get-Date -Format 'yyyyMMdd-HHmmss')), '--retention', '5'
)
$omniRouteEnvPath = Join-Path $OmniRouteRoot '.env'
if ([IO.File]::Exists($omniRouteEnvPath)) {
  $envArchive = Join-Path $archivePath 'omniroute.env.before'
  [IO.File]::Copy($omniRouteEnvPath, $envArchive)
  Set-OwnerOnlyAcl -Path $envArchive
}
Set-OmniRouteHostname -Path $omniRouteEnvPath

$null = Invoke-OmniRouteRaw -Arguments @('mcp', 'disable')
$mcpStatus = Invoke-OmniRouteJson -Arguments @('--output', 'json', 'mcp', 'status')
if ($mcpStatus.enabled -ne $false -or $mcpStatus.online -ne $false) {
  throw 'Remote MCP must remain disabled until authentication and scope validation pass.'
}

$providers = Get-ProviderConnections
$local = @($providers | Where-Object { $_.name -eq $localProviderName }) | Select-Object -First 1
if (-not $local) {
  $null = Invoke-OmniRouteRaw -Arguments @(
    'providers', 'add', 'ollama-local', '--name', $localProviderName,
    '--allow-no-credential', '--provider-specific-data', (@{ baseUrl = $localBaseUrl } | ConvertTo-Json -Compress),
    '--json'
  )
} else {
  $body = @{ name = $localProviderName; providerSpecificData = @{ baseUrl = $localBaseUrl } } | ConvertTo-Json -Compress
  $null = Invoke-OmniRouteRaw -Arguments @(
    'api', 'providers', 'patch-api-providers-id-', '--id', [string]$local.id, '--body', $body
  )
}

$providers = Get-ProviderConnections
$local = @($providers | Where-Object { $_.name -eq $localProviderName }) | Select-Object -First 1
if (-not $local) {
  throw 'Local provider setup did not persist.'
}
$null = Invoke-OmniRouteRaw -Arguments @(
  'api', 'providers', 'post-api-providers-id-sync-models', '--id', [string]$local.id
)

$hosted = @($providers | Where-Object { $_.name -eq $hostedProviderName }) | Select-Object -First 1
if (-not $hosted) {
  $null = Invoke-OmniRouteRaw -Arguments @(
    'providers', 'add', 'cheaperinference', '--name', $hostedProviderName,
    '--credential-env', 'CHEAPER_INFERENCE_API_KEY', '--provider-specific-data',
    (@{ baseUrl = $hostedBaseUrl } | ConvertTo-Json -Compress), '--json'
  )
} else {
  $null = Invoke-OmniRouteRaw -Arguments @(
    'providers', 'edit', [string]$hosted.id, '--name', $hostedProviderName,
    '--credential-env', 'CHEAPER_INFERENCE_API_KEY', '--active', '--json'
  )
  $body = @{ name = $hostedProviderName; providerSpecificData = @{ baseUrl = $hostedBaseUrl } } | ConvertTo-Json -Compress
  $null = Invoke-OmniRouteRaw -Arguments @(
    'api', 'providers', 'patch-api-providers-id-', '--id', [string]$hosted.id, '--body', $body
  )
}

$providers = Get-ProviderConnections
$local = @($providers | Where-Object { $_.name -eq $localProviderName }) | Select-Object -First 1
$hosted = @($providers | Where-Object { $_.name -eq $hostedProviderName }) | Select-Object -First 1
if (-not $local -or -not $hosted) {
  throw 'Provider setup did not persist.'
}
$comboModels = @($models | ForEach-Object {
  @{ providerId = 'ollama-local'; model = ('ollama-local/{0}' -f $_) }
})
$modelsJson = ConvertTo-Json -InputObject $comboModels -Compress
$combos = Get-Combos
$combo = @($combos | Where-Object { $_.name -eq $comboName }) | Select-Object -First 1
if (-not $combo) {
  $null = Invoke-OmniRouteRaw -Arguments @(
    'combo', 'create', $comboName, '--strategy', 'priority', '--models', $modelsJson
  )
} else {
  $body = @{ name = $comboName; strategy = 'priority'; models = $comboModels } | ConvertTo-Json -Compress -Depth 6
  $null = Invoke-OmniRouteRaw -Arguments @(
    'api', 'combos', 'patch-api-combos-id-', '--id', [string]$combo.id, '--body', $body
  )
}

$null = Invoke-OmniRouteRaw -Arguments @('restart')
$deadline = (Get-Date).AddSeconds(90)
$loopback = $false
do {
  Start-Sleep -Seconds 2
  $addresses = @(Get-NetTCPConnection -LocalPort 20128 -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty LocalAddress -Unique)
  if ($addresses.Count -gt 0 -and @($addresses | Where-Object { $_ -ne '127.0.0.1' }).Count -eq 0) {
    $loopback = $true
    break
  }
} while ((Get-Date) -lt $deadline)
if (-not $loopback) {
  throw 'OmniRoute did not return as a loopback-only listener.'
}
$mcpStatus = Invoke-OmniRouteJson -Arguments @('--output', 'json', 'mcp', 'status')
if ($mcpStatus.enabled -ne $false -or $mcpStatus.online -ne $false) {
  throw 'Remote MCP did not remain disabled after OmniRoute restarted.'
}

[ordered]@{
  status = 'configured'
  hostname = '127.0.0.1'
  localProvider = $localProviderName
  localBaseUrl = $localBaseUrl
  hostedProvider = $hostedProviderName
  hostedLane = 'sfw'
  combo = $comboName
  strategy = 'priority'
  models = $models
  hostedFallback = $false
  global = $false
  remoteMcp = 'disabled; scope validation not passed'
  archive = $archivePath
  restarted = $true
} | ConvertTo-Json -Depth 6
