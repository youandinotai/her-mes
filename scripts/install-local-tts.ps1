<#
.SYNOPSIS
  Install the pinned Kokoro CPU runtime and official narration model assets.

.DESCRIPTION
  Creates an isolated virtual environment under %LOCALAPPDATA%\HerMeStudio and
  downloads only the official kokoro-onnx model-files-v1.1 release assets.
  No inference service is started and no narration text is read or written.
#>
[CmdletBinding()]
param(
  [string]$Python = '',
  [string]$VenvDir = '',
  [string]$ModelDir = ''
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$localAppData = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { [Environment]::GetFolderPath('LocalApplicationData') }
if (-not $VenvDir) { $VenvDir = Join-Path $localAppData 'HerMeStudio\venvs\tts' }
if (-not $ModelDir) { $ModelDir = Join-Path $localAppData 'HerMeStudio\models\tts' }
$pythonExe = Join-Path $VenvDir 'Scripts\python.exe'

$sourcePython = if ($Python) {
  Get-Command $Python -ErrorAction Stop
} else {
  Get-Command python -ErrorAction Stop
}
& $sourcePython.Source -c "import sys; assert (3, 10) <= sys.version_info[:2] < (3, 14), 'kokoro-onnx 0.6.1 requires Python 3.10 through 3.13'"
if ($LASTEXITCODE -ne 0) { throw 'The selected Python version is not supported by kokoro-onnx 0.6.1.' }

New-Item -ItemType Directory -Force -Path $VenvDir, $ModelDir | Out-Null
if (-not (Test-Path $pythonExe)) {
  & $sourcePython.Source -m venv $VenvDir
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the local narration virtual environment.' }
}
& $pythonExe -m pip install --disable-pip-version-check --requirement (Join-Path $RepoRoot 'studio_node\requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Pinned local narration package installation failed.' }

$OfficialAssetHashes = @{
  'kokoro-v1.0.onnx' = 'beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a'
  'voices-v1.0.bin' = 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d'
}

function Save-MismatchedAsset {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$Name
  )
  $archiveDir = Join-Path $ModelDir 'mismatched-assets'
  New-Item -ItemType Directory -Force -Path $archiveDir | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fffffff'
  $archive = Join-Path $archiveDir "$Name.$stamp.mismatch"
  Move-Item -LiteralPath $Path -Destination $archive
  return $archive
}

function Assert-OfficialAssetHash {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$Name,
    [Parameter(Mandatory)][string]$ExpectedHash
  )
  $actualHash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
  if ($actualHash -ne $ExpectedHash) {
    $archive = Save-MismatchedAsset -Path $Path -Name $Name
    throw "Asset '$Name' failed pinned SHA-256 verification. Expected $ExpectedHash, got $actualHash. Preserved at '$archive'. Replace it with the official asset and rerun the installer."
  }
}

function Install-OfficialAsset([string]$Name) {
  if (-not $OfficialAssetHashes.ContainsKey($Name)) {
    throw "No pinned SHA-256 hash is configured for asset '$Name'."
  }
  $expectedHash = [string]$OfficialAssetHashes[$Name]
  $url = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/$Name"
  $target = Join-Path $ModelDir $Name
  if (Test-Path -LiteralPath $target -PathType Leaf) {
    Assert-OfficialAssetHash -Path $target -Name $Name -ExpectedHash $expectedHash
    Write-Host "Using hash-verified official asset: $Name"
    return
  }
  $partial = "$target.partial"
  Write-Host "Downloading official asset: $Name"
  try {
    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curl) {
      & $curl.Source --fail --location --silent --show-error --retry 4 --retry-delay 2 --output $partial $url
      if ($LASTEXITCODE -ne 0) { throw "Download failed for $Name" }
    } else {
      Invoke-WebRequest -Uri $url -OutFile $partial -MaximumRedirection 10
    }
  } catch {
    if (Test-Path -LiteralPath $partial -PathType Leaf) {
      $archive = Save-MismatchedAsset -Path $partial -Name $Name
      Write-Warning "Preserved incomplete download at '$archive'."
    }
    throw
  }
  if (-not (Test-Path -LiteralPath $partial -PathType Leaf)) {
    throw "Download did not produce an asset: $Name"
  }
  Assert-OfficialAssetHash -Path $partial -Name $Name -ExpectedHash $expectedHash
  Move-Item -LiteralPath $partial -Destination $target
}

Install-OfficialAsset 'kokoro-v1.0.onnx'
Install-OfficialAsset 'voices-v1.0.bin'

Write-Host "Local narration Python: $pythonExe"
Write-Host "Local narration models: $ModelDir"
foreach ($name in @('kokoro-v1.0.onnx', 'voices-v1.0.bin')) {
  $item = Get-Item (Join-Path $ModelDir $name)
  $hash = Get-FileHash -Algorithm SHA256 $item.FullName
  Write-Host "$name bytes=$($item.Length) sha256=$($hash.Hash.ToLowerInvariant())"
}
Write-Host 'Next: run scripts/verify-local-tts.py with the virtual-environment Python.'
