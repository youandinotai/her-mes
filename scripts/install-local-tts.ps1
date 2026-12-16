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

function Install-OfficialAsset([string]$Name) {
  $url = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/$Name"
  $target = Join-Path $ModelDir $Name
  if ((Test-Path $target) -and (Get-Item $target).Length -ge 1000000) {
    Write-Host "Using existing official asset: $Name"
    return
  }
  $partial = "$target.partial"
  Write-Host "Downloading official asset: $Name"
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & $curl.Source --fail --location --silent --show-error --retry 4 --retry-delay 2 --output $partial $url
    if ($LASTEXITCODE -ne 0) { throw "Download failed for $Name" }
  } else {
    Invoke-WebRequest -Uri $url -OutFile $partial -MaximumRedirection 10
  }
  if (-not (Test-Path $partial) -or (Get-Item $partial).Length -lt 1000000) {
    throw "Downloaded asset is unexpectedly small: $Name"
  }
  Move-Item -Force $partial $target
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
