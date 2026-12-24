# Her-Me Editor Preview - Roblox Studio adapter (Windows capture helper).
# Roblox Studio does not let plugins read its viewport, so this helper captures
# the Roblox Studio window on this computer and sends frames to the studio.
# Usage: double-click hermes_editor_preview_roblox.cmd, or run this file with
# PowerShell. Keep the Roblox Studio window visible and not covered.
param(
  [string]$Server = "http://127.0.0.1:3101",
  [string]$Code = "",
  [string]$ProcessName = "RobloxStudioBeta",
  [double]$Interval = 1.0
)

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class HermesPreviewWindow {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@

# Read real screen pixels on monitors with display scaling.
try { [void][HermesPreviewWindow]::SetProcessDPIAware() } catch { }

if (-not $Code) {
  $Code = Read-Host "Pairing code from Her-Me's Studio"
}
$Code = $Code.Trim().ToUpper()
if (-not $Code) {
  Write-Host "No pairing code given."
  exit 1
}
$url = $Server.TrimEnd('/') + "/api/editor-preview/push?code=" + [Uri]::EscapeDataString($Code)
Write-Host "Sending the Roblox Studio window to $Server every $Interval seconds."
Write-Host "Keep Roblox Studio visible and not covered. Press Ctrl+C to stop."
$frames = 0

while ($true) {
  $proc = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } |
    Select-Object -First 1
  if (-not $proc) {
    Write-Host "Roblox Studio is not open yet. Waiting for process $ProcessName..."
    Start-Sleep -Milliseconds 1500
    continue
  }
  $handle = $proc.MainWindowHandle
  if ([HermesPreviewWindow]::IsIconic($handle)) {
    Write-Host "Roblox Studio is minimized. Restore the window to send frames..."
    Start-Sleep -Milliseconds 1200
    continue
  }
  $rect = New-Object HermesPreviewWindow+RECT
  [void][HermesPreviewWindow]::GetClientRect($handle, [ref]$rect)
  $origin = New-Object HermesPreviewWindow+POINT
  [void][HermesPreviewWindow]::ClientToScreen($handle, [ref]$origin)
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  if ($width -lt 64 -or $height -lt 64) {
    Start-Sleep -Milliseconds 800
    continue
  }
  $maxWidth = 1280
  if ($width -gt $maxWidth) {
    $height = [int]($height * $maxWidth / $width)
    $width = $maxWidth
  }
  $bitmap = New-Object System.Drawing.Bitmap $width, $height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($origin.X, $origin.Y, 0, 0, (New-Object System.Drawing.Size $width, $height))
    $stream = New-Object System.IO.MemoryStream
    try {
      $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
      $bytes = $stream.ToArray()
    } finally {
      $stream.Dispose()
    }
    try {
      [void](Invoke-WebRequest -Uri $url -Method Post -ContentType "image/png" -Body $bytes -UseBasicParsing -TimeoutSec 10)
      $frames += 1
      Write-Host ("Frame {0} sent ({1}x{2})." -f $frames, $width, $height)
    } catch {
      $status = $null
      if ($_.Exception.Response) {
        try { $status = [int]$_.Exception.Response.StatusCode } catch { $status = $null }
      }
      if ($status -eq 404 -or $status -eq 410) {
        Write-Host "The pairing code is not active. Start a new preview in Her-Me's Studio."
        exit 1
      }
      Write-Host ("Upload failed: {0}" -f $_.Exception.Message)
    }
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
  Start-Sleep -Milliseconds ([int]($Interval * 1000))
}
