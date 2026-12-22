function Read-HerMeEnv {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path,
    [string[]]$NameAllowlist = @()
  )

  $values = @{}
  if (-not [IO.File]::Exists($Path)) { return $values }

  foreach ($line in [IO.File]::ReadAllLines($Path)) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }

    if ($NameAllowlist.Count -gt 0) {
      $allowlistSeparator = $line.IndexOf('=')
      $candidate = if ($allowlistSeparator -ge 0) { $line.Substring(0, $allowlistSeparator).Trim() } else { '' }
      if ($candidate -notin $NameAllowlist) { continue }
    }

    $separator = $line.IndexOf('=')
    if ($separator -lt 1) { throw "Invalid environment entry in $Path." }
    $name = $line.Substring(0, $separator).Trim()
    if ($name -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') {
      throw "Invalid environment variable name in $Path."
    }
    $values[$name] = $line.Substring($separator + 1).Trim()
  }

  return $values
}
