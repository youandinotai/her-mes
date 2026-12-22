function Test-PolicyObject {
  param([AllowNull()]$Value)
  return ($Value -is [Collections.IDictionary] -or $Value -is [Management.Automation.PSCustomObject])
}

function Get-PolicyPropertyNames {
  param([AllowNull()]$Object)
  if ($null -eq $Object) { return @() }
  if ($Object -is [Collections.IDictionary]) { return @($Object.Keys) }
  if ($Object -is [Management.Automation.PSCustomObject]) { return @($Object.PSObject.Properties | ForEach-Object { $_.Name }) }
  return @()
}

function Test-PolicyProperty {
  param([AllowNull()]$Object, [Parameter(Mandatory = $true)][string]$Name)
  if ($Object -is [Collections.IDictionary]) { return $Object.Contains($Name) }
  if ($Object -is [Management.Automation.PSCustomObject]) {
    return (@($Object.PSObject.Properties | ForEach-Object { $_.Name }) -contains $Name)
  }
  return $false
}

function Get-PolicyProperty {
  param([AllowNull()]$Object, [Parameter(Mandatory = $true)][string]$Name)
  if ($Object -is [Collections.IDictionary]) {
    if ($Object.Contains($Name)) { return $Object[$Name] }
    return $null
  }
  if ($Object -is [Management.Automation.PSCustomObject]) {
    $property = $Object.PSObject.Properties[$Name]
    if ($property) { return $property.Value }
  }
  return $null
}

function Test-PolicyStringArray {
  param([AllowNull()]$Value, [string[]]$Expected = @())
  if ($null -eq $Value) { return ($Expected.Count -eq 0) }
  $actual = @($Value)
  if ($actual.Count -ne $Expected.Count) { return $false }
  for ($index = 0; $index -lt $Expected.Count; $index++) {
    if ($actual[$index] -isnot [string] -or $actual[$index] -cne $Expected[$index]) { return $false }
  }
  return $true
}

function New-AdultComboPolicyBody {
  param([Parameter(Mandatory = $true)][array]$Models)
  return [ordered]@{
    name = 'hermes-local-nsfw'
    strategy = 'priority'
    models = @($Models)
    allowedProviders = @('ollama-local')
    allowedModelFamilies = $null
    routes = $null
    config = [ordered]@{
      auto = $null
      candidatePool = @()
      handoffProviders = @('ollama-local')
      reasoningCheckpointProviders = @('ollama-local')
      maxRetries = 0
      maxGlobalAttempts = 1
      maxSetRetries = 0
    }
    universal_handoff = [ordered]@{
      enabled = $false
      providerAllowlist = @('ollama-local')
    }
    universalHandoff = $null
    overrideAllowedProviders = $false
    # This controls whether the combo can execute, not whether it is globally selected.
    isActive = $true
  }
}

function Test-AdultComboPolicy {
  param(
    [AllowNull()]$Combo,
    [AllowNull()][string]$ActiveCombo,
    [Parameter(Mandatory = $true)][bool]$ActiveSelectionObserved,
    [string[]]$DisallowedProviderTokens = @('cheaperinference')
  )

  $errors = @()
  $localOnly = $true
  $nonAuto = $true
  $hostedFallbackAbsent = $true
  $nonGlobal = $false
  if (-not (Test-PolicyObject $Combo)) {
    return [ordered]@{
      passed = $false
      localOnly = $false
      nonAuto = $false
      nonGlobal = $false
      hostedFallbackAbsent = $false
      errors = @('Complete combo object was not returned.')
      evidence = [ordered]@{ activeSelectionObserved = $ActiveSelectionObserved; activeCombo = $ActiveCombo }
    }
  }

  $comboId = [string](Get-PolicyProperty $Combo 'id')
  $comboName = [string](Get-PolicyProperty $Combo 'name')
  if ($comboName -cne 'hermes-local-nsfw') { $errors += 'Unexpected combo name.' }
  if ((Get-PolicyProperty $Combo 'strategy') -cne 'priority') {
    $errors += 'Combo strategy is not priority.'
    $nonAuto = $false
  }
  if ((Test-PolicyProperty $Combo 'isActive') -and (Get-PolicyProperty $Combo 'isActive') -eq $false) {
    $errors += 'Combo is disabled.'
  }

  $allowedProviders = Get-PolicyProperty $Combo 'allowedProviders'
  if (-not (Test-PolicyStringArray $allowedProviders @('ollama-local'))) {
    $errors += 'allowedProviders is not exactly ollama-local.'
    $localOnly = $false
  }
  $models = @(Get-PolicyProperty $Combo 'models')
  if ($models.Count -eq 0) {
    $errors += 'Combo has no models.'
    $localOnly = $false
  }
  foreach ($entry in $models) {
    $providerId = [string](Get-PolicyProperty $entry 'providerId')
    $modelId = [string](Get-PolicyProperty $entry 'model')
    if ($providerId -cne 'ollama-local' -or -not $modelId.StartsWith('ollama-local/', [StringComparison]::Ordinal)) {
      $errors += 'A combo model is not explicitly local Ollama.'
      $localOnly = $false
    }
  }

  $routes = Get-PolicyProperty $Combo 'routes'
  if ($null -ne $routes) {
    $errors += 'Capability-specific routes remain configured.'
    $localOnly = $false
  }
  if ((Get-PolicyProperty $Combo 'overrideAllowedProviders') -eq $true) {
    $errors += 'allowedProviders override remains enabled.'
    $localOnly = $false
  }

  $config = Get-PolicyProperty $Combo 'config'
  if (-not (Test-PolicyObject $config)) {
    $errors += 'Complete combo config was not returned.'
    $localOnly = $false
    $nonAuto = $false
  } else {
    $supportedConfigKeys = @(
      'auto', 'candidatePool', 'handoffProviders', 'reasoningCheckpointProviders',
      'maxRetries', 'maxGlobalAttempts', 'maxSetRetries'
    )
    $unexpectedConfigKeys = @(Get-PolicyPropertyNames $config | Where-Object { $_ -notin $supportedConfigKeys })
    if ($unexpectedConfigKeys.Count -gt 0) {
      $errors += "Unexpected combo config remains: $($unexpectedConfigKeys -join ',')"
      $localOnly = $false
    }
    if ($null -ne (Get-PolicyProperty $config 'auto')) {
      $errors += 'Automatic routing remains configured.'
      $nonAuto = $false
    }
    if (-not (Test-PolicyStringArray (Get-PolicyProperty $config 'candidatePool') @())) {
      $errors += 'Automatic-routing candidatePool is not empty.'
      $localOnly = $false
    }
    if (-not (Test-PolicyStringArray (Get-PolicyProperty $config 'handoffProviders') @('ollama-local'))) {
      $errors += 'handoffProviders is not exactly ollama-local.'
      $localOnly = $false
    }
    if (-not (Test-PolicyStringArray (Get-PolicyProperty $config 'reasoningCheckpointProviders') @('ollama-local'))) {
      $errors += 'reasoningCheckpointProviders is not exactly ollama-local.'
      $localOnly = $false
    }
    if ((Get-PolicyProperty $config 'maxRetries') -ne 0) { $errors += 'maxRetries is not zero.' }
    if ((Get-PolicyProperty $config 'maxGlobalAttempts') -ne 1) { $errors += 'maxGlobalAttempts is not one.' }
    if ((Get-PolicyProperty $config 'maxSetRetries') -ne 0) { $errors += 'maxSetRetries is not zero.' }
  }

  $handoff = Get-PolicyProperty $Combo 'universal_handoff'
  if (-not (Test-PolicyObject $handoff)) {
    $errors += 'Universal handoff state was not returned.'
    $localOnly = $false
  } else {
    if ((Get-PolicyProperty $handoff 'enabled') -ne $false) {
      $errors += 'Universal handoff is not disabled.'
      $localOnly = $false
    }
    if (-not (Test-PolicyStringArray (Get-PolicyProperty $handoff 'providerAllowlist') @('ollama-local'))) {
      $errors += 'Universal handoff allowlist is not exactly ollama-local.'
      $localOnly = $false
    }
    $unexpectedHandoffKeys = @(Get-PolicyPropertyNames $handoff | Where-Object { $_ -notin @('enabled', 'providerAllowlist') })
    if ($unexpectedHandoffKeys.Count -gt 0) {
      $errors += "Unexpected universal handoff settings remain: $($unexpectedHandoffKeys -join ',')"
      $localOnly = $false
    }
  }
  if ($null -ne (Get-PolicyProperty $Combo 'universalHandoff')) {
    $errors += 'Legacy universal handoff settings remain configured.'
    $localOnly = $false
  }

  $serialized = $Combo | ConvertTo-Json -Depth 20 -Compress
  foreach ($token in @($DisallowedProviderTokens | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique)) {
    if ($serialized -match [regex]::Escape([string]$token)) {
      $errors += 'A disallowed hosted provider reference remains in the complete combo.'
      $hostedFallbackAbsent = $false
      break
    }
  }
  if (-not $localOnly) { $hostedFallbackAbsent = $false }

  if ($ActiveSelectionObserved -and ([string]::IsNullOrEmpty($ActiveCombo) -or ($ActiveCombo -cne $comboName -and $ActiveCombo -cne $comboId))) {
    $nonGlobal = $true
  } else {
    $errors += 'Combo is globally selected or global selection was not observed.'
  }

  return [ordered]@{
    passed = ($errors.Count -eq 0)
    localOnly = $localOnly
    nonAuto = $nonAuto
    nonGlobal = $nonGlobal
    hostedFallbackAbsent = $hostedFallbackAbsent
    errors = @($errors)
    evidence = [ordered]@{
      comboId = $comboId
      strategy = (Get-PolicyProperty $Combo 'strategy')
      modelCount = $models.Count
      allowedProviders = @($allowedProviders)
      routesCleared = ($null -eq $routes)
      autoConfigured = ($null -ne (Get-PolicyProperty $config 'auto'))
      activeSelectionObserved = $ActiveSelectionObserved
      activeCombo = $ActiveCombo
      hostedFallbackAbsent = $hostedFallbackAbsent
    }
  }
}

function Test-HerMeProviderPolicy {
  param([AllowNull()]$ProviderPayload)
  $errors = @()
  $providers = @(Get-PolicyProperty $ProviderPayload 'providers')
  $localMatches = @($providers | Where-Object { (Get-PolicyProperty $_ 'label') -ceq 'Her-Me Local Adult' })
  $hostedMatches = @($providers | Where-Object { (Get-PolicyProperty $_ 'label') -ceq 'Cheaper Inference SFW' })
  $local = if ($localMatches.Count -eq 1) { $localMatches[0] } else { $null }
  $hosted = if ($hostedMatches.Count -eq 1) { $hostedMatches[0] } else { $null }
  if ($localMatches.Count -ne 1) { $errors += 'Expected exactly one Her-Me Local Adult provider.' }
  if ($hostedMatches.Count -ne 1) { $errors += 'Expected exactly one Cheaper Inference SFW provider.' }

  $localId = [string](Get-PolicyProperty $local 'id')
  $hostedId = [string](Get-PolicyProperty $hosted 'id')
  $hostedExecution = [string](Get-PolicyProperty $hosted 'execution')
  $hostedLanes = @(Get-PolicyProperty $hosted 'allowedLanes')
  $activeAdultId = [string](Get-PolicyProperty $ProviderPayload 'activeAdultProviderId')
  $hostedAdultSelected = ($hostedId -and $activeAdultId -ceq $hostedId) -or ((Get-PolicyProperty $hosted 'activeAdult') -eq $true)

  if ((Get-PolicyProperty $local 'execution') -cne 'local') { $errors += 'Adult provider execution is not local.' }
  if (-not (Test-PolicyStringArray (Get-PolicyProperty $local 'allowedLanes') @('nsfw'))) {
    $errors += 'Adult provider lanes are not exactly nsfw.'
  }
  if ((Get-PolicyProperty $local 'baseUrl') -cne 'http://127.0.0.1:20128/v1') {
    $errors += 'Adult provider does not use the loopback OmniRoute endpoint.'
  }
  if ((Get-PolicyProperty $local 'model') -cne 'hermes-local-nsfw') {
    $errors += 'Adult provider does not select the local-only combo.'
  }
  if (-not $localId -or $activeAdultId -cne $localId -or (Get-PolicyProperty $local 'activeAdult') -ne $true) {
    $errors += 'The local NSFW provider is not the active adult selection.'
  }
  if ($hostedExecution -cne 'hosted') { $errors += 'Hosted provider execution is not hosted.' }
  if (-not (Test-PolicyStringArray (Get-PolicyProperty $hosted 'allowedLanes') @('sfw'))) {
    $errors += 'Hosted provider lanes are not exactly sfw.'
  }
  if ((Get-PolicyProperty $hosted 'baseUrl') -cne 'https://api.cheaperinference.com/v1') {
    $errors += 'Hosted provider endpoint changed.'
  }
  if ($hostedAdultSelected) { $errors += 'Hosted provider is selected for adult routing.' }

  return [ordered]@{
    passed = ($errors.Count -eq 0)
    errors = @($errors)
    localId = $localId
    hostedId = $hostedId
    originalSfw = [string](Get-PolicyProperty $ProviderPayload 'activeProviderId')
    originalAdult = $activeAdultId
    hostedExecution = $hostedExecution
    hostedLanes = $hostedLanes
    hostedAdultSelected = [bool]$hostedAdultSelected
  }
}

function Test-HerMeActivationPolicy {
  param(
    [Parameter(Mandatory = $true)][int]$Status,
    [AllowNull()][string]$Code,
    [AllowNull()][string]$OriginalSfw,
    [AllowNull()][string]$OriginalAdult,
    [AllowNull()][string]$FinalSfw,
    [AllowNull()][string]$FinalAdult,
    [string[]]$RestorationErrors = @()
  )
  $preserved = ($OriginalSfw -ceq $FinalSfw -and $OriginalAdult -ceq $FinalAdult)
  return [ordered]@{
    passed = ($Status -eq 400 -and $Code -ceq 'adult_local_only' -and $preserved -and $RestorationErrors.Count -eq 0)
    status = $Status
    code = $Code
    selectionsPreserved = $preserved
    restorationErrors = @($RestorationErrors)
  }
}

function ConvertFrom-TailscaleStatusResult {
  param([AllowNull()][string]$Raw, [Parameter(Mandatory = $true)][int]$ExitCode)
  if ($ExitCode -ne 0) {
    return [ordered]@{ passed = $false; config = $null; error = "native_exit_$ExitCode" }
  }
  if ([string]::IsNullOrWhiteSpace($Raw)) {
    return [ordered]@{ passed = $false; config = $null; error = 'empty_json' }
  }
  try { $config = $Raw | ConvertFrom-Json } catch {
    return [ordered]@{ passed = $false; config = $null; error = 'invalid_json' }
  }
  if (-not (Test-PolicyObject $config)) {
    return [ordered]@{ passed = $false; config = $null; error = 'json_not_object' }
  }
  return [ordered]@{ passed = $true; config = $config; error = $null }
}

function Test-TailscaleServePolicy {
  param([AllowNull()]$Config, [Parameter(Mandatory = $true)][string]$TailnetName)
  $errors = @()
  $routes = @()
  if (-not (Test-PolicyObject $Config)) {
    return [ordered]@{ passed = $false; errors = @('Serve status is not a JSON object.'); routes = @() }
  }
  $allowedTopLevel = @('TCP', 'Web', 'Services', 'Foreground', 'AllowFunnel')
  $unexpectedTopLevel = @(Get-PolicyPropertyNames $Config | Where-Object { $_ -notin $allowedTopLevel })
  if ($unexpectedTopLevel.Count -gt 0) { $errors += "Unexpected ServeConfig fields: $($unexpectedTopLevel -join ',')" }

  foreach ($name in @('Services', 'Foreground')) {
    $value = Get-PolicyProperty $Config $name
    if ($null -ne $value) {
      if (-not (Test-PolicyObject $value) -or @(Get-PolicyPropertyNames $value).Count -ne 0) {
        $errors += "$name routes are not empty."
      }
    }
  }

  $tcp = Get-PolicyProperty $Config 'TCP'
  if (-not (Test-PolicyObject $tcp)) {
    $errors += 'Serve TCP mappings are missing.'
  } else {
    $tcpNames = @(Get-PolicyPropertyNames $tcp)
    $missingTcp = @('443', '8443' | Where-Object { $_ -notin $tcpNames })
    $extraTcp = @($tcpNames | Where-Object { $_ -notin @('443', '8443') })
    if ($missingTcp.Count -gt 0) { $errors += "Missing TCP ports: $($missingTcp -join ',')" }
    if ($extraTcp.Count -gt 0) { $errors += "Extra TCP ports: $($extraTcp -join ',')" }
    foreach ($port in @('443', '8443')) {
      $handler = Get-PolicyProperty $tcp $port
      if (-not (Test-PolicyObject $handler)) {
        $errors += "TCP $port has no HTTPS handler object."
        continue
      }
      $handlerNames = @(Get-PolicyPropertyNames $handler)
      $unexpectedHandlers = @($handlerNames | Where-Object { $_ -ne 'HTTPS' })
      if ($unexpectedHandlers.Count -gt 0) { $errors += "TCP $port has extra handlers: $($unexpectedHandlers -join ',')" }
      if ((Get-PolicyProperty $handler 'HTTPS') -ne $true) { $errors += "TCP $port is not HTTPS." }
    }
  }

  $web = Get-PolicyProperty $Config 'Web'
  $expected = [ordered]@{
    "${TailnetName}:443" = 'http://127.0.0.1:3101'
    "${TailnetName}:8443" = 'http://127.0.0.1:20128'
  }
  if (-not (Test-PolicyObject $web)) {
    $errors += 'Serve Web mappings are missing.'
  } else {
    $webNames = @(Get-PolicyPropertyNames $web)
    $expectedNames = @($expected.Keys)
    $missingWeb = @($expectedNames | Where-Object { $_ -notin $webNames })
    $extraWeb = @($webNames | Where-Object { $_ -notin $expectedNames })
    if ($missingWeb.Count -gt 0) { $errors += "Missing Web routes: $($missingWeb -join ',')" }
    if ($extraWeb.Count -gt 0) { $errors += "Extra Web routes: $($extraWeb -join ',')" }
    foreach ($hostPort in $webNames) {
      $webRoute = Get-PolicyProperty $web $hostPort
      $handlers = Get-PolicyProperty $webRoute 'Handlers'
      $routeNames = if (Test-PolicyObject $handlers) { @(Get-PolicyPropertyNames $handlers) } else { @() }
      foreach ($mount in $routeNames) {
        $proxy = Get-PolicyProperty (Get-PolicyProperty $handlers $mount) 'Proxy'
        $routes += [ordered]@{ hostPort = $hostPort; mount = $mount; proxy = $proxy }
      }
    }
    foreach ($hostPort in $expectedNames) {
      $webRoute = Get-PolicyProperty $web $hostPort
      if (-not (Test-PolicyObject $webRoute)) {
        $errors += "Web route $hostPort is not an object."
        continue
      }
      $unexpectedWebKeys = @(Get-PolicyPropertyNames $webRoute | Where-Object { $_ -ne 'Handlers' })
      if ($unexpectedWebKeys.Count -gt 0) { $errors += "Web route $hostPort has extra fields: $($unexpectedWebKeys -join ',')" }
      $handlers = Get-PolicyProperty $webRoute 'Handlers'
      if (-not (Test-PolicyObject $handlers)) {
        $errors += "Web route $hostPort has no handlers."
        continue
      }
      $mounts = @(Get-PolicyPropertyNames $handlers)
      if ($mounts.Count -ne 1 -or $mounts[0] -cne '/') {
        $errors += "Web route $hostPort does not have exactly the root mount."
        continue
      }
      $rootHandler = Get-PolicyProperty $handlers '/'
      if (-not (Test-PolicyObject $rootHandler)) {
        $errors += "Web route $hostPort root handler is not an object."
        continue
      }
      $unexpectedRootKeys = @(Get-PolicyPropertyNames $rootHandler | Where-Object { $_ -ne 'Proxy' })
      if ($unexpectedRootKeys.Count -gt 0) { $errors += "Web route $hostPort has non-proxy handlers: $($unexpectedRootKeys -join ',')" }
      $actualProxy = [string](Get-PolicyProperty $rootHandler 'Proxy')
      if ($actualProxy -cne $expected[$hostPort]) {
        $errors += "Web route $hostPort maps to $actualProxy instead of $($expected[$hostPort])."
      }
    }
  }
  return [ordered]@{ passed = ($errors.Count -eq 0); errors = @($errors); routes = @($routes) }
}

function Find-TrueAllowFunnel {
  param([AllowNull()]$Object, [string]$Path = 'root', [int]$Depth = 0)
  $found = @()
  if ($Depth -gt 20) { return @("$Path:depth_exceeded") }
  if (Test-PolicyObject $Object) {
    foreach ($name in @(Get-PolicyPropertyNames $Object)) {
      $value = Get-PolicyProperty $Object ([string]$name)
      $childPath = "$Path.$name"
      if ($name -ieq 'AllowFunnel') {
        if (Test-PolicyObject $value) {
          foreach ($route in @(Get-PolicyPropertyNames $value)) {
            if ((Get-PolicyProperty $value ([string]$route)) -eq $true) { $found += "$childPath.$route" }
          }
        } elseif ($value -eq $true) {
          $found += $childPath
        }
      }
      if ((Test-PolicyObject $value) -or ($value -is [Collections.IEnumerable] -and $value -isnot [string])) {
        $found += @(Find-TrueAllowFunnel -Object $value -Path $childPath -Depth ($Depth + 1))
      }
    }
  } elseif ($Object -is [Collections.IEnumerable] -and $Object -isnot [string]) {
    $index = 0
    foreach ($value in $Object) {
      $found += @(Find-TrueAllowFunnel -Object $value -Path "$Path[$index]" -Depth ($Depth + 1))
      $index++
    }
  }
  return $found
}

function Test-TailscaleFunnelPolicy {
  param([AllowNull()]$Config)
  if (-not (Test-PolicyObject $Config)) {
    return [ordered]@{ passed = $false; enabledRoutes = @('invalid_config'); errors = @('Funnel status is not a JSON object.') }
  }
  $enabledRoutes = @(Find-TrueAllowFunnel -Object $Config)
  $errors = if ($enabledRoutes.Count -gt 0) { @('Funnel is enabled or could not be fully inspected.') } else { @() }
  return [ordered]@{ passed = ($enabledRoutes.Count -eq 0); enabledRoutes = @($enabledRoutes); errors = @($errors) }
}
