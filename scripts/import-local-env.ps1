[CmdletBinding()]
param(
  [string]$SourcePath,
  [string]$DestinationPath
)

. (Join-Path $PSScriptRoot 'studio-env.ps1')

function Set-HerMeDestinationFileAcl {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path,
    [Parameter(Mandatory = $true)]
    [Security.AccessControl.FileSecurity]$Acl
  )

  (New-Object IO.FileInfo($Path)).SetAccessControl($Acl)
}

function Import-HerMeEnv {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)]
    [string]$SourcePath,
    [Parameter(Mandatory = $true)]
    [string]$DestinationPath
  )

  $sourceFullPath = [IO.Path]::GetFullPath($SourcePath)
  $destinationFullPath = [IO.Path]::GetFullPath($DestinationPath)
  if ($sourceFullPath -eq $destinationFullPath) {
    throw 'Source and destination paths must be different.'
  }
  if (-not [IO.File]::Exists($sourceFullPath)) {
    throw "Source environment file was not found: $sourceFullPath"
  }

  $source = Read-HerMeEnv -Path $sourceFullPath -NameAllowlist @('OMNIROUTE_API_KEY', 'CHEAPER_INFERENCE_API_KEY')
  $existing = if ([IO.File]::Exists($destinationFullPath)) {
    Read-HerMeEnv -Path $destinationFullPath
  } else {
    @{}
  }

  $imported = [ordered]@{
    PORT = '3101'
    STUDIO_PORT = '4311'
    STUDIO_NODE_URL = 'http://127.0.0.1:4311'
    OMNIROUTE_URL = 'http://127.0.0.1:20128'
    OLLAMA_URL = 'http://127.0.0.1:11434'
    HOSTNAME = '127.0.0.1'
  }

  foreach ($name in @('OMNIROUTE_API_KEY', 'CHEAPER_INFERENCE_API_KEY')) {
    if ($source.ContainsKey($name)) {
      $imported[$name] = $source[$name]
    } elseif ($existing.ContainsKey($name)) {
      $imported[$name] = $existing[$name]
    }
  }

  foreach ($name in @('HM_ADMIN_KEY', 'STUDIO_TOKEN')) {
    if ($existing.ContainsKey($name) -and -not [string]::IsNullOrWhiteSpace([string]$existing[$name])) {
      $imported[$name] = $existing[$name]
      continue
    }

    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
      $random.GetBytes($bytes)
    } finally {
      $random.Dispose()
    }
    $imported[$name] = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
  }

  $directoryPath = [IO.Path]::GetDirectoryName($destinationFullPath)
  $null = [IO.Directory]::CreateDirectory($directoryPath)
  $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User

  $directoryAcl = New-Object Security.AccessControl.DirectorySecurity
  $directoryAcl.SetAccessRuleProtection($true, $false)
  $directoryAcl.SetOwner($owner)
  $directoryRule = New-Object Security.AccessControl.FileSystemAccessRule(
    $owner,
    [Security.AccessControl.FileSystemRights]::FullControl,
    [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit',
    [Security.AccessControl.PropagationFlags]::None,
    [Security.AccessControl.AccessControlType]::Allow
  )
  $directoryAcl.AddAccessRule($directoryRule)
  (New-Object IO.DirectoryInfo($directoryPath)).SetAccessControl($directoryAcl)

  $fileAcl = New-Object Security.AccessControl.FileSecurity
  $fileAcl.SetAccessRuleProtection($true, $false)
  $fileAcl.SetOwner($owner)
  $fileRule = New-Object Security.AccessControl.FileSystemAccessRule(
    $owner,
    [Security.AccessControl.FileSystemRights]::FullControl,
    [Security.AccessControl.AccessControlType]::Allow
  )
  $fileAcl.AddAccessRule($fileRule)
  if (-not [IO.File]::Exists($destinationFullPath)) {
    $stream = [IO.File]::Create($destinationFullPath)
    $stream.Dispose()
  }
  Set-HerMeDestinationFileAcl -Path $destinationFullPath -Acl $fileAcl

  $lines = @($imported.Keys | ForEach-Object { '{0}={1}' -f $_, $imported[$_] })
  $utf8 = New-Object Text.UTF8Encoding($false)
  [IO.File]::WriteAllLines($destinationFullPath, [string[]]$lines, $utf8)
}

if ($MyInvocation.InvocationName -ne '.') {
  Import-HerMeEnv @PSBoundParameters
}
