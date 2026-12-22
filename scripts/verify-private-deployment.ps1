[CmdletBinding()]
param(
  [switch]$RedactionSelfTest,
  [string]$RuntimeEnvPath = (Join-Path $env:LOCALAPPDATA 'HerMeStudio\studio.env'),
  [string]$TailscalePath = 'C:\Program Files\Tailscale\tailscale.exe',
  [string]$TailnetName = 'studio-4070ti.tail58b3ed.ts.net',
  [string]$OmniRouteCommand = (Join-Path $env:APPDATA 'npm\omniroute.cmd')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$secretValues = @()
$checks = @()

function Protect-SecretText {
  param([AllowNull()][string]$Text)
  if ($null -eq $Text) { return '' }
  $protected = $Text
  foreach ($secret in $script:secretValues) {
    if (-not [string]::IsNullOrWhiteSpace([string]$secret)) {
      $protected = $protected.Replace([string]$secret, '<redacted>')
    }
  }
  return ($protected -replace '(?i)(authorization\s*[:=]\s*bearer\s+)[^\s,;]+', '$1<redacted>')
}

function Write-ProtectedJson {
  param([Parameter(Mandatory = $true)]$Value)
  $json = ($Value | ConvertTo-Json -Depth 8).Replace('\u003c', '<').Replace('\u003e', '>')
  Protect-SecretText -Text $json
}

function Add-Check {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][bool]$Passed,
    [AllowNull()]$Evidence = $null
  )
  $script:checks += [ordered]@{ name = $Name; passed = $Passed; evidence = $Evidence }
}

. (Join-Path $PSScriptRoot 'studio-env.ps1')
$secretNames = @('OMNIROUTE_API_KEY', 'CHEAPER_INFERENCE_API_KEY', 'HM_ADMIN_KEY', 'STUDIO_TOKEN')
$runtime = Read-HerMeEnv -Path $RuntimeEnvPath
foreach ($name in $secretNames) {
  if (Test-Path "Env:$name") { $script:secretValues += (Get-Item "Env:$name").Value }
  if ($runtime.ContainsKey($name)) { $script:secretValues += $runtime[$name] }
}
$script:secretValues = @($script:secretValues |
  Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) } |
  Select-Object -Unique)

if ($RedactionSelfTest) {
  if ($script:secretValues.Count -eq 0) {
    Write-Error 'Redaction self-test requires at least one non-empty secret in the process environment or runtime file.'
    exit 2
  }
  $sample = @($script:secretValues | ForEach-Object { "credential=$_" }) -join "`n"
  Write-ProtectedJson -Value ([ordered]@{ redacted = (Protect-SecretText -Text $sample) })
  exit 0
}

. (Join-Path $PSScriptRoot 'private-deployment-policy.ps1')

function Invoke-Http {
  param(
    [Parameter(Mandatory = $true)][string]$Uri,
    [string]$Method = 'GET',
    [AllowNull()]$Headers = $null,
    [AllowNull()][string]$Body = $null,
    [AllowNull()][Net.CookieContainer]$Cookies = $null,
    [int]$TimeoutSeconds = 20
  )

  $request = [Net.HttpWebRequest]::Create($Uri)
  $request.Method = $Method
  $request.Timeout = $TimeoutSeconds * 1000
  $request.AllowAutoRedirect = $false
  if ($Cookies) { $request.CookieContainer = $Cookies }
  if ($Headers) {
    foreach ($key in $Headers.Keys) {
      if ($key -ieq 'Content-Type') { $request.ContentType = $Headers[$key] }
      else { $request.Headers[$key] = $Headers[$key] }
    }
  }
  if ($PSBoundParameters.ContainsKey('Body') -and -not [string]::IsNullOrEmpty($Body)) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Body)
    $request.ContentLength = $bytes.Length
    try {
      $stream = $request.GetRequestStream()
      try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
    } catch [Net.WebException] {
      return [ordered]@{ status = 0; body = ''; headers = $null; error = $_.Exception.Message }
    }
  }
  $response = $null
  try {
    $response = $request.GetResponse()
  } catch [Net.WebException] {
    if (-not $_.Exception.Response) {
      return [ordered]@{ status = 0; body = ''; headers = $null; error = $_.Exception.Message }
    }
    $response = $_.Exception.Response
  }
  try {
    $reader = New-Object IO.StreamReader($response.GetResponseStream())
    try { $responseBody = $reader.ReadToEnd() } finally { $reader.Dispose() }
    return [ordered]@{
      status = [int]$response.StatusCode
      body = $responseBody
      headers = $response.Headers
    }
  } finally {
    $response.Dispose()
  }
}

function Get-OmniRouteComboSelection {
  $executable = $OmniRouteCommand
  $nativeArguments = @('combo', 'list', '--json')
  if ($OmniRouteCommand.EndsWith('.cmd', [StringComparison]::OrdinalIgnoreCase)) {
    $executable = 'C:\Program Files\nodejs\node.exe'
    $entryPoint = Join-Path (Split-Path -Parent $OmniRouteCommand) 'node_modules\omniroute\bin\omniroute.mjs'
    $nativeArguments = @($entryPoint) + $nativeArguments
  }
  $runtimeValues = Get-Variable -Name 'runtime' -ValueOnly -ErrorAction SilentlyContinue
  if ($null -eq $runtimeValues) { $runtimeValues = @{} }
  $apiKey = if ($runtimeValues.ContainsKey('OMNIROUTE_API_KEY')) { [string]$runtimeValues['OMNIROUTE_API_KEY'] } else { $null }
  $baseUrl = if ($runtimeValues.ContainsKey('OMNIROUTE_BASE_URL')) {
    [string]$runtimeValues['OMNIROUTE_BASE_URL']
  } elseif ($runtimeValues.ContainsKey('OMNIROUTE_URL')) {
    [string]$runtimeValues['OMNIROUTE_URL']
  } else {
    'http://127.0.0.1:20128'
  }
  $previousEnvironment = @{}
  foreach ($name in @('OMNIROUTE_API_KEY', 'OMNIROUTE_BASE_URL')) {
    $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
  }
  $previousErrorActionPreference = $ErrorActionPreference
  try {
    [Environment]::SetEnvironmentVariable('OMNIROUTE_API_KEY', $apiKey, 'Process')
    [Environment]::SetEnvironmentVariable('OMNIROUTE_BASE_URL', $baseUrl, 'Process')
    $ErrorActionPreference = 'Continue'
    $raw = (& $executable @nativeArguments 2>&1 | Out-String)
    $exitCode = $LASTEXITCODE
  } finally {
    foreach ($name in $previousEnvironment.Keys) {
      [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
    }
    $ErrorActionPreference = $previousErrorActionPreference
  }
  if ($exitCode -ne 0) {
    return [ordered]@{ observed = $false; active = $null; error = "native_exit_$exitCode" }
  }
  try {
    $start = $raw.IndexOf('{')
    $end = $raw.LastIndexOf('}')
    if ($start -lt 0 -or $end -le $start) { throw 'missing_json' }
    $payload = $raw.Substring($start, $end - $start + 1) | ConvertFrom-Json
    if ($payload.PSObject.Properties.Name -contains 'error' -and $payload.error -eq $true) { throw 'combo_selection_error' }
    if ($payload.PSObject.Properties.Name -notcontains 'active') { throw 'missing_active' }
    $active = $payload.active
    if ($null -eq $active) {
      $activeToken = $null
    } elseif ($active -is [string]) {
      $activeToken = $active
    } elseif ($active -is [Management.Automation.PSCustomObject]) {
      if ($active.PSObject.Properties.Name -contains 'id' -and -not [string]::IsNullOrWhiteSpace([string]$active.id)) {
        $activeToken = [string]$active.id
      } elseif ($active.PSObject.Properties.Name -contains 'name' -and -not [string]::IsNullOrWhiteSpace([string]$active.name)) {
        $activeToken = [string]$active.name
      } else {
        throw 'unrecognized_active'
      }
    } else {
      throw 'unrecognized_active'
    }
    return [ordered]@{ observed = $true; active = $activeToken; error = $null }
  } catch {
    return [ordered]@{ observed = $false; active = $null; error = 'invalid_combo_selection_json' }
  }
}

function Get-TailscaleJsonStatus {
  param([Parameter(Mandatory = $true)][ValidateSet('serve', 'funnel')][string]$Operation)
  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $raw = (& $TailscalePath $Operation status --json 2>&1 | Out-String)
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  $parsed = ConvertFrom-TailscaleStatusResult -Raw $raw -ExitCode $exitCode
  return [ordered]@{
    passed = $parsed.passed
    config = $parsed.config
    error = $parsed.error
    exitCode = $exitCode
  }
}

function Test-HostedAdultActivation {
  param(
    [Parameter(Mandatory = $true)]$InitialPayload,
    [Parameter(Mandatory = $true)][string]$HostedId,
    [Parameter(Mandatory = $true)][Net.CookieContainer]$Cookies
  )
  $originalSfw = [string]$InitialPayload.activeProviderId
  $originalAdult = [string]$InitialPayload.activeAdultProviderId
  $providerIds = @($InitialPayload.providers | ForEach-Object { [string]$_.id })
  $restorable = (
    -not [string]::IsNullOrWhiteSpace($originalSfw) -and
    -not [string]::IsNullOrWhiteSpace($originalAdult) -and
    $providerIds -ccontains $originalSfw -and
    $providerIds -ccontains $originalAdult
  )
  if (-not $restorable) {
    $refused = Test-HerMeActivationPolicy -Status 0 -Code 'selection_not_restorable' `
      -OriginalSfw $originalSfw -OriginalAdult $originalAdult -FinalSfw $originalSfw -FinalAdult $originalAdult `
      -RestorationErrors @('selection_not_restorable')
    $refused['probeError'] = 'selection_not_restorable'
    return $refused
  }

  $status = 0
  $code = $null
  $probeError = $null
  $restorationErrors = @()
  $finalSfw = $null
  $finalAdult = $null
  try {
    $activation = Invoke-Http -Uri "http://127.0.0.1:3101/api/providers/$([uri]::EscapeDataString($HostedId))/activate" `
      -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"lane":"nsfw"}' -Cookies $Cookies
    $status = [int]$activation.status
    if ($activation.body) {
      try { $code = [string](($activation.body | ConvertFrom-Json).code) } catch { $code = $null }
    }
  } catch {
    $probeError = 'hosted_adult_activation_probe_error'
  } finally {
    $current = $null
    try {
      $currentResponse = Invoke-Http -Uri 'http://127.0.0.1:3101/api/providers' -Cookies $Cookies
      if ($currentResponse.status -eq 200) { $current = $currentResponse.body | ConvertFrom-Json }
      else { $restorationErrors += 'current_selection_unavailable' }
    } catch {
      $restorationErrors += 'current_selection_unavailable'
    }

    $restoreSfw = ($null -eq $current -or [string]$current.activeProviderId -cne $originalSfw)
    $restoreAdult = ($null -eq $current -or [string]$current.activeAdultProviderId -cne $originalAdult)
    if ($restoreSfw) {
      try {
        $restored = Invoke-Http -Uri "http://127.0.0.1:3101/api/providers/$([uri]::EscapeDataString($originalSfw))/activate" `
          -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"lane":"sfw"}' -Cookies $Cookies
        if ($restored.status -ne 200) { $restorationErrors += 'sfw_selection_restore_failed' }
      } catch { $restorationErrors += 'sfw_selection_restore_failed' }
    }
    if ($restoreAdult) {
      try {
        $restored = Invoke-Http -Uri "http://127.0.0.1:3101/api/providers/$([uri]::EscapeDataString($originalAdult))/activate" `
          -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"lane":"nsfw"}' -Cookies $Cookies
        if ($restored.status -ne 200) { $restorationErrors += 'adult_selection_restore_failed' }
      } catch { $restorationErrors += 'adult_selection_restore_failed' }
    }

    try {
      $finalResponse = Invoke-Http -Uri 'http://127.0.0.1:3101/api/providers' -Cookies $Cookies
      if ($finalResponse.status -eq 200) {
        $final = $finalResponse.body | ConvertFrom-Json
        $finalSfw = [string]$final.activeProviderId
        $finalAdult = [string]$final.activeAdultProviderId
      } else {
        $restorationErrors += 'final_selection_unavailable'
      }
    } catch {
      $restorationErrors += 'final_selection_unavailable'
    }
  }

  $result = Test-HerMeActivationPolicy -Status $status -Code $code `
    -OriginalSfw $originalSfw -OriginalAdult $originalAdult -FinalSfw $finalSfw -FinalAdult $finalAdult `
    -RestorationErrors @($restorationErrors | Select-Object -Unique)
  $result['probeError'] = $probeError
  return $result
}

try {
  if (-not [IO.File]::Exists($RuntimeEnvPath)) { throw "Runtime environment is missing: $RuntimeEnvPath" }
  foreach ($name in @('OMNIROUTE_API_KEY', 'CHEAPER_INFERENCE_API_KEY')) {
    Add-Check -Name "runtime_$name" -Passed ($runtime.ContainsKey($name) -and -not [string]::IsNullOrWhiteSpace([string]$runtime[$name])) -Evidence 'present'
  }

  $unauthenticated = Invoke-Http -Uri 'http://127.0.0.1:20128/v1/models'
  Add-Check -Name 'omniroute_models_require_authentication' -Passed ($unauthenticated.status -in @(401, 403)) -Evidence @{ status = $unauthenticated.status }
  $authenticated = Invoke-Http -Uri 'http://127.0.0.1:20128/v1/models' -Headers @{ Authorization = "Bearer $($runtime['OMNIROUTE_API_KEY'])" }
  $modelCount = $null
  if ($authenticated.status -eq 200) {
    $modelPayload = $authenticated.body | ConvertFrom-Json
    $modelCount = @($modelPayload.data).Count
  }
  Add-Check -Name 'omniroute_authenticated_models' -Passed ($authenticated.status -eq 200 -and $modelCount -gt 0) -Evidence @{ status = $authenticated.status; modelCount = $modelCount }

  $exposure = @()
  foreach ($port in @(20128, 3101, 4311, 11434, 8080, 8188)) {
    foreach ($listener in @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
      if ($listener.LocalAddress -notin @('127.0.0.1', '::1')) {
        $exposure += [ordered]@{ port = $port; address = $listener.LocalAddress }
      }
    }
  }
  Add-Check -Name 'direct_backends_loopback_only' -Passed ($exposure.Count -eq 0) -Evidence $exposure

  $omniRouteHeaders = @{ Authorization = "Bearer $($runtime['OMNIROUTE_API_KEY'])" }
  $providerResponse = Invoke-Http -Uri 'http://127.0.0.1:20128/api/providers' -Headers $omniRouteHeaders
  $providerPayload = if ($providerResponse.status -eq 200) { $providerResponse.body | ConvertFrom-Json } else { $null }
  $providers = if ($providerPayload -and $providerPayload.PSObject.Properties.Name -contains 'connections') { @($providerPayload.connections) } else { @() }
  $local = @($providers | Where-Object { ($_.PSObject.Properties.Name -contains 'name') -and $_.name -eq 'hermes-local-ollama' }) | Select-Object -First 1
  $hosted = @($providers | Where-Object { ($_.PSObject.Properties.Name -contains 'name') -and $_.name -eq 'cheaper-inference-sfw' }) | Select-Object -First 1
  $localBase = if ($local -and $local.PSObject.Properties.Name -contains 'providerSpecificData') { $local.providerSpecificData.baseUrl } else { $null }
  $hostedBase = if ($hosted -and $hosted.PSObject.Properties.Name -contains 'providerSpecificData') { $hosted.providerSpecificData.baseUrl } else { $null }
  Add-Check -Name 'local_provider_exact_loopback' -Passed ($providerResponse.status -eq 200 -and $localBase -eq 'http://127.0.0.1:11434/v1') -Evidence @{ status = $providerResponse.status; configured = [bool]$local; baseUrl = $localBase }
  Add-Check -Name 'hosted_provider_sfw_endpoint' -Passed ($providerResponse.status -eq 200 -and $hostedBase -eq 'https://api.cheaperinference.com/v1') -Evidence @{ status = $providerResponse.status; configured = [bool]$hosted; baseUrl = $hostedBase }

  $disallowedProviderTokens = @('cheaperinference', 'api.cheaperinference.com') + @(
    $providers |
      Where-Object { $null -eq $local -or (Get-PolicyProperty $_ 'id') -ne $local.id } |
      ForEach-Object {
        Get-PolicyProperty $_ 'id'
        Get-PolicyProperty $_ 'name'
        $providerData = Get-PolicyProperty $_ 'providerSpecificData'
        if (Test-PolicyObject $providerData) { Get-PolicyProperty $providerData 'baseUrl' }
      }
  )
  $comboResponse = Invoke-Http -Uri 'http://127.0.0.1:20128/api/combos' -Headers $omniRouteHeaders
  $comboPayload = if ($comboResponse.status -eq 200) { $comboResponse.body | ConvertFrom-Json } else { $null }
  $combos = if ($comboPayload -and $comboPayload.PSObject.Properties.Name -contains 'combos') { @($comboPayload.combos) } else { @() }
  $comboSummary = @($combos | Where-Object { ($_.PSObject.Properties.Name -contains 'name') -and $_.name -eq 'hermes-local-nsfw' }) | Select-Object -First 1
  $completeComboResponse = if ($comboSummary) {
    Invoke-Http -Uri "http://127.0.0.1:20128/api/combos/$([uri]::EscapeDataString([string]$comboSummary.id))" -Headers $omniRouteHeaders
  } else { $null }
  $combo = if ($completeComboResponse -and $completeComboResponse.status -eq 200) { $completeComboResponse.body | ConvertFrom-Json } else { $null }
  $selection = Get-OmniRouteComboSelection
  $adultPolicy = Test-AdultComboPolicy -Combo $combo -ActiveCombo ([string]$selection.active) `
    -ActiveSelectionObserved ([bool]$selection.observed) -DisallowedProviderTokens $disallowedProviderTokens
  Add-Check -Name 'adult_combo_local_priority_only' -Passed $adultPolicy.passed -Evidence @{
    listStatus = $comboResponse.status
    getStatus = $(if ($completeComboResponse) { $completeComboResponse.status } else { $null })
    configured = [bool]$combo
    selectionObserved = $selection.observed
    activeCombo = $selection.active
    localOnly = $adultPolicy.localOnly
    nonAuto = $adultPolicy.nonAuto
    nonGlobal = $adultPolicy.nonGlobal
    hostedFallbackAbsent = $adultPolicy.hostedFallbackAbsent
    errors = $adultPolicy.errors
  }

  $herMeCookies = New-Object Net.CookieContainer
  $herMeSession = Invoke-Http -Uri 'http://127.0.0.1:3101/api/session' -Method 'POST' `
    -Headers @{ 'Content-Type' = 'application/json' } -Body '{"dob":"1990-01-01","lane":"nsfw"}' -Cookies $herMeCookies
  $herMeOwnerBody = @{ key = [string]$runtime['HM_ADMIN_KEY'] } | ConvertTo-Json -Compress
  $herMeUnlock = Invoke-Http -Uri 'http://127.0.0.1:3101/api/admin/unlock' -Method 'POST' `
    -Headers @{ 'Content-Type' = 'application/json' } -Body $herMeOwnerBody -Cookies $herMeCookies
  $herMeProviderResponse = Invoke-Http -Uri 'http://127.0.0.1:3101/api/providers' -Cookies $herMeCookies
  $herMePayload = if ($herMeProviderResponse.status -eq 200) { $herMeProviderResponse.body | ConvertFrom-Json } else { $null }
  $herMePolicy = Test-HerMeProviderPolicy -ProviderPayload $herMePayload
  $herMeStatePassed = ($herMeSession.status -eq 200 -and $herMeUnlock.status -eq 200 -and $herMeProviderResponse.status -eq 200 -and $herMePolicy.passed)
  Add-Check -Name 'hermes_provider_lanes_and_locality' -Passed $herMeStatePassed -Evidence @{
    sessionStatus = $herMeSession.status
    ownerUnlockStatus = $herMeUnlock.status
    providerStatus = $herMeProviderResponse.status
    localProviderId = $herMePolicy.localId
    hostedProviderId = $herMePolicy.hostedId
    hostedExecution = $herMePolicy.hostedExecution
    hostedLanes = $herMePolicy.hostedLanes
    hostedAdultSelected = $herMePolicy.hostedAdultSelected
    errors = $herMePolicy.errors
  }
  $activationPolicy = if ($herMeStatePassed) {
    Test-HostedAdultActivation -InitialPayload $herMePayload -HostedId ([string]$herMePolicy.hostedId) -Cookies $herMeCookies
  } else { $null }
  Add-Check -Name 'hosted_adult_activation_fail_closed' -Passed ($null -ne $activationPolicy -and $activationPolicy.passed) -Evidence $activationPolicy

  $comboExecution = $null
  if ($adultPolicy.passed) {
    $executionBody = @{
      model = 'hermes-local-nsfw'
      messages = @(@{ role = 'user'; content = 'Write one neutral sentence about a garden.' })
      max_tokens = 8
      stream = $false
    } | ConvertTo-Json -Depth 6 -Compress
    $comboExecution = Invoke-Http -Uri 'http://127.0.0.1:20128/v1/chat/completions' -Method 'POST' -Headers ($omniRouteHeaders + @{ 'Content-Type' = 'application/json' }) -Body $executionBody -TimeoutSeconds 180
  }
  $executionPayload = if ($comboExecution -and $comboExecution.status -eq 200) { $comboExecution.body | ConvertFrom-Json } else { $null }
  $responseModel = if ($executionPayload -and $executionPayload.PSObject.Properties.Name -contains 'model') { [string]$executionPayload.model } else { $null }
  $runningModels = if ($responseModel) { (& ollama ps 2>&1 | Out-String) } else { '' }
  $localRunnerObserved = [bool]($responseModel -and $runningModels -match [regex]::Escape($responseModel))
  $completionTokens = if ($executionPayload -and $executionPayload.PSObject.Properties.Name -contains 'usage') { $executionPayload.usage.completion_tokens } else { $null }
  Add-Check -Name 'adult_combo_real_local_execution' -Passed ($comboExecution -and $comboExecution.status -eq 200 -and $localRunnerObserved) -Evidence @{ status = $(if ($comboExecution) { $comboExecution.status } else { $null }); responseModel = $responseModel; localRunnerObserved = $localRunnerObserved; completionTokens = $completionTokens }

  $mcp = Invoke-Http -Uri 'http://127.0.0.1:20128/api/mcp/stream'
  $mcpStatusResponse = Invoke-Http -Uri 'http://127.0.0.1:20128/api/mcp/status' -Headers $omniRouteHeaders
  $mcpStatus = if ($mcpStatusResponse.status -eq 200) { $mcpStatusResponse.body | ConvertFrom-Json } else { $null }
  $mcpEnabled = if ($mcpStatus -and $mcpStatus.PSObject.Properties.Name -contains 'enabled') { [bool]$mcpStatus.enabled } else { $true }
  $mcpOnline = if ($mcpStatus -and $mcpStatus.PSObject.Properties.Name -contains 'online') { [bool]$mcpStatus.online } else { $true }
  $mcpHttpOnline = if ($mcpStatus -and $mcpStatus.PSObject.Properties.Name -contains 'httpTransport') { [bool]$mcpStatus.httpTransport.online } else { $true }
  Add-Check -Name 'remote_mcp_disabled_without_scope_validation' -Passed ($mcpStatusResponse.status -eq 200 -and -not $mcpEnabled -and -not $mcpOnline -and -not $mcpHttpOnline) -Evidence @{ status = $mcpStatusResponse.status; streamStatus = $mcp.status; enabled = $mcpEnabled; online = $mcpOnline; httpOnline = $mcpHttpOnline; scopeValidation = 'not_passed; remote MCP disabled' }

  $serveStatus = Get-TailscaleJsonStatus -Operation 'serve'
  $servePolicy = if ($serveStatus.passed) { Test-TailscaleServePolicy -Config $serveStatus.config -TailnetName $TailnetName } else { $null }
  Add-Check -Name 'tailscale_serve_exact_routes' -Passed ($serveStatus.passed -and $servePolicy.passed) -Evidence @{
    nativeExitCode = $serveStatus.exitCode
    jsonError = $serveStatus.error
    routes = $(if ($servePolicy) { $servePolicy.routes } else { @() })
    errors = $(if ($servePolicy) { $servePolicy.errors } else { @('Native Serve JSON status was unavailable.') })
  }
  $funnelStatus = Get-TailscaleJsonStatus -Operation 'funnel'
  $funnelPolicy = if ($funnelStatus.passed) { Test-TailscaleFunnelPolicy -Config $funnelStatus.config } else { $null }
  Add-Check -Name 'funnel_disabled' -Passed ($funnelStatus.passed -and $funnelPolicy.passed) -Evidence @{
    nativeExitCode = $funnelStatus.exitCode
    jsonError = $funnelStatus.error
    enabledRoutes = $(if ($funnelPolicy) { $funnelPolicy.enabledRoutes } else { @() })
    errors = $(if ($funnelPolicy) { $funnelPolicy.errors } else { @('Native Funnel JSON status was unavailable.') })
  }

  $tailModelsUnauthenticated = Invoke-Http -Uri "https://${TailnetName}:8443/v1/models"
  Add-Check -Name 'tailscale_8443_requires_authentication' -Passed ($tailModelsUnauthenticated.status -in @(401, 403)) -Evidence @{ status = $tailModelsUnauthenticated.status }
  $tailModelsAuthenticated = Invoke-Http -Uri "https://${TailnetName}:8443/v1/models" -Headers $omniRouteHeaders
  $tailModelCount = $null
  if ($tailModelsAuthenticated.status -eq 200) {
    $tailModelPayload = $tailModelsAuthenticated.body | ConvertFrom-Json
    $tailModelCount = @($tailModelPayload.data).Count
  }
  Add-Check -Name 'tailscale_8443_authenticated_models' -Passed ($tailModelsAuthenticated.status -eq 200 -and $tailModelCount -gt 0) -Evidence @{ status = $tailModelsAuthenticated.status; modelCount = $tailModelCount }

  $forwardedSession = Invoke-Http -Uri 'http://127.0.0.1:3101/api/session' -Method 'POST' -Headers @{ 'Content-Type' = 'application/json'; 'X-Forwarded-For' = '100.64.0.1' } -Body '{"dob":"1990-01-01","lane":"sfw"}'
  $forwardedPayload = if ($forwardedSession.status -eq 200) { $forwardedSession.body | ConvertFrom-Json } else { $null }
  Add-Check -Name 'forwarding_never_grants_admin' -Passed ($forwardedSession.status -eq 200 -and $forwardedPayload -and -not $forwardedPayload.admin) -Evidence @{ status = $forwardedSession.status; admin = if ($forwardedPayload) { $forwardedPayload.admin } else { $null } }

  $localCookies = New-Object Net.CookieContainer
  $localAgeRefusal = Invoke-Http -Uri 'http://127.0.0.1:3101/api/admin/unlock' -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"key":"wrong-scope-probe"}' -Cookies $localCookies
  Add-Check -Name 'local_age_gate' -Passed ($localAgeRefusal.status -eq 401) -Evidence @{ status = $localAgeRefusal.status }
  $localSession = Invoke-Http -Uri 'http://127.0.0.1:3101/api/session' -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"dob":"1990-01-01","lane":"sfw"}' -Cookies $localCookies
  $localPayload = if ($localSession.status -eq 200) { $localSession.body | ConvertFrom-Json } else { $null }
  Add-Check -Name 'local_loopback_owner_context' -Passed ($localSession.status -eq 200 -and $localPayload -and $localPayload.admin) -Evidence @{ status = $localSession.status; admin = if ($localPayload) { $localPayload.admin } else { $null }; expected = 'loopback owner; forwarding separately refused admin' }
  $localWrongUnlock = Invoke-Http -Uri 'http://127.0.0.1:3101/api/admin/unlock' -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"key":"definitely-wrong-owner-key"}' -Cookies $localCookies
  Add-Check -Name 'local_wrong_owner_key_refused' -Passed ($localWrongUnlock.status -eq 403) -Evidence @{ status = $localWrongUnlock.status }
  $localOwnerBody = @{ key = [string]$runtime['HM_ADMIN_KEY'] } | ConvertTo-Json -Compress
  $localOwnerUnlock = Invoke-Http -Uri 'http://127.0.0.1:3101/api/admin/unlock' -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body $localOwnerBody -Cookies $localCookies
  $localOwnerPayload = if ($localOwnerUnlock.status -eq 200) { $localOwnerUnlock.body | ConvertFrom-Json } else { $null }
  Add-Check -Name 'local_explicit_owner_key_unlock' -Passed ($localOwnerUnlock.status -eq 200 -and $localOwnerPayload -and $localOwnerPayload.admin) -Evidence @{ status = $localOwnerUnlock.status; admin = if ($localOwnerPayload) { $localOwnerPayload.admin } else { $null } }

  $tailCookies = New-Object Net.CookieContainer
  $ageRefusal = Invoke-Http -Uri "https://$TailnetName/api/admin/unlock" -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"key":"wrong-scope-probe"}' -Cookies $tailCookies
  Add-Check -Name 'tailnet_age_gate' -Passed ($ageRefusal.status -eq 401) -Evidence @{ status = $ageRefusal.status }
  $tailSession = Invoke-Http -Uri "https://$TailnetName/api/session" -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"dob":"1990-01-01","lane":"sfw"}' -Cookies $tailCookies
  $tailPayload = if ($tailSession.status -eq 200) { $tailSession.body | ConvertFrom-Json } else { $null }
  Add-Check -Name 'tailnet_no_implicit_owner' -Passed ($tailSession.status -eq 200 -and $tailPayload -and -not $tailPayload.admin) -Evidence @{ status = $tailSession.status; admin = if ($tailPayload) { $tailPayload.admin } else { $null } }
  $wrongUnlock = Invoke-Http -Uri "https://$TailnetName/api/admin/unlock" -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body '{"key":"definitely-wrong-owner-key"}' -Cookies $tailCookies
  Add-Check -Name 'wrong_owner_key_refused' -Passed ($wrongUnlock.status -eq 403) -Evidence @{ status = $wrongUnlock.status }
  $ownerBody = @{ key = [string]$runtime['HM_ADMIN_KEY'] } | ConvertTo-Json -Compress
  $ownerUnlock = Invoke-Http -Uri "https://$TailnetName/api/admin/unlock" -Method 'POST' -Headers @{ 'Content-Type' = 'application/json' } -Body $ownerBody -Cookies $tailCookies
  $ownerPayload = if ($ownerUnlock.status -eq 200) { $ownerUnlock.body | ConvertFrom-Json } else { $null }
  Add-Check -Name 'explicit_owner_key_unlock' -Passed ($ownerUnlock.status -eq 200 -and $ownerPayload -and $ownerPayload.admin) -Evidence @{ status = $ownerUnlock.status; admin = if ($ownerPayload) { $ownerPayload.admin } else { $null } }

  $failed = @($checks | Where-Object { -not $_.passed })
  Write-ProtectedJson -Value ([ordered]@{
    status = if ($failed.Count -eq 0) { 'pass' } else { 'fail' }
    checks = $checks
    phoneObserved = $false
    rebootObserved = $false
  })
  if ($failed.Count -gt 0) { exit 1 }
} catch {
  Write-ProtectedJson -Value ([ordered]@{ status = 'error'; error = $_.Exception.Message; checks = $checks; phoneObserved = $false; rebootObserved = $false })
  exit 1
}
