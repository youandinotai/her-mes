# Her-Me local startup and recovery

These scripts recover **this repository's** local adult studio. They do not
launch a separate clean-lane installation, change Windows automatic logon, or
collect a Windows password. The deployable interface is the local browser app;
no native desktop shell is implied.

## Preflight

From the repository root on Windows 11:

```powershell
cd app
npm install
npm run build
cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\studio-boot.ps1 `
  -RepoRoot (Get-Location) -DryRun -NoBrowser -NoStudioNode
```

`-DryRun` selects ports, probes real health routes, reports optional
integrations, and writes a plan/state without launching processes, building, or
opening a browser. It does not register scheduled tasks. Install dependencies
and build from `app/`, not the repository root.

## Start now

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\studio-boot.ps1 `
  -RepoRoot (Get-Location) -Build
```

The supervisor:

- starts Express with `HM_HOST=127.0.0.1` and the Python compute node with
  `STUDIO_HOST=127.0.0.1`;
- selects a free web port beginning at `3000` (or `-Port`) and a compute port
  defaulting to `4310` (or `-StudioPort`);
- probes Express at `/api/studio/health` and Python at `/health`;
- treats only an HTTP 200 studio-health response, or an HTTP 401/403 JSON
  response whose exact `code` is `AGE_GATE`, as a live Express service. The
  latter means the age gate is still closed; it is not an authentication bypass;
- never kills a process merely because its desired port is occupied;
- writes logs and selected URLs/PIDs to `%LOCALAPPDATA%\HerMeStudio` (or the
  explicit `HM_STUDIO_STATE_DIR` directory), outside Git;
- checks services every 15 seconds and applies bounded exponential backoff,
  capped at eight restarts in one hour by default.

Open the reported URL, normally <http://127.0.0.1:3000/>. The browser still
requires the normal 21+ age gate. `-NoBrowser` suppresses opening it;
`-NoSupervise` starts services and exits without the watchdog; `-NoStudioNode`
skips Python when it is not needed.

Useful controls:

```powershell
# One controlled watchdog check/restart, then stop only children started here.
powershell -File .\scripts\studio-boot.ps1 -Once -NoBrowser -NoStudioNode `
  -WatchdogIntervalSeconds 1 -RestartDelaySeconds 0 -MaxRestarts 1

# Use different ports without changing unrelated listeners.
powershell -File .\scripts\studio-boot.ps1 -Port 3100 -StudioPort 4311 -NoBrowser
```

`-Once` is for a bounded smoke test, not a persistent service. Optional
integrations are off unless explicitly requested:

```powershell
$env:HM_COMFY_ROOT = 'C:\path\to\ComfyUI'
$env:HM_PINOKIO_EXE = 'C:\path\to\Pinokio.exe'
$env:HM_FREEBUFF_EXE = 'C:\path\to\Freebuff.exe'
powershell -File .\scripts\studio-boot.ps1 -WithComfy -WithPinokio -WithFreebuff
```

Missing optional applications are logged and skipped. ComfyUI is bound to
loopback when launched. These switches do not install anything or prove that a
local image model exists.

## Passwordless per-user recovery

The script path is relative to the **current directory**, not to the repository.
For example, running `-File .\scripts\studio-startup.ps1` from
`C:\Users\joshi` looks for `C:\Users\joshi\scripts\studio-startup.ps1` and
fails even when the repository copy exists. Use an absolute path from any
directory (the path below is this worktree's actual location):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\STUDIO-4070TI\copilot-worktrees\her-mes\youandinotai-refactored-couscous\scripts\studio-startup.ps1" -RepoRoot "C:\STUDIO-4070TI\copilot-worktrees\her-mes\youandinotai-refactored-couscous" -Port 3101 -StudioPort 4311 -NoBrowser -AtBoot
```

Or explicitly change directory first, then use the relative script path:

```powershell
Set-Location "C:\STUDIO-4070TI\copilot-worktrees\her-mes\youandinotai-refactored-couscous"
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\studio-startup.ps1" -RepoRoot (Get-Location) -Port 3101 -StudioPort 4311 -NoBrowser -AtBoot
```

After the dry-run and a controlled smoke test pass, register the current user's
logon task:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\studio-startup.ps1 `
  -RepoRoot (Get-Location) -NoBrowser
```

To preserve deliberately selected web and compute ports, pass both through:

```powershell
powershell -File .\scripts\studio-startup.ps1 -Port 3101 -StudioPort 4311 -NoBrowser
```

This uses Task Scheduler's per-user **S4U** logon type, `StartWhenAvailable`,
bounded task restart settings, and no embedded credentials. To also register a
missed-start recovery task at boot, add `-AtBoot`; it forces `-NoBrowser` for
that task. Use `-NoLogonTask -AtBoot` only when boot recovery without the logon
task is intentional. Registration can require an elevated terminal, depending
on Windows policy.

Inspect or remove the tasks:

```powershell
Get-ScheduledTask -TaskName HerMe-Studio-Logon,HerMe-Studio-Boot -ErrorAction SilentlyContinue
powershell -File .\scripts\studio-startup.ps1 -Uninstall
```

Removal unregisters only these two tasks; it does not delete application files
or local state. The installer starts registered tasks immediately and reports
their names. It does not change automatic desktop logon or lock-screen policy.

For a read-only report of the current Windows automatic-logon value and Her-Me
task state:

```powershell
powershell -File .\scripts\studio-autologon.ps1
```

That report never asks for, displays, stores, or changes a password. Service
recovery and automatic desktop logon are separate decisions.

## Development launcher

`npm run dev:api` uses `app/scripts/dev-api.mjs`, which sets `PORT=3001` through
Node rather than Unix-only shell assignment. It works in PowerShell, cmd, and
POSIX shells. `npm run dev` remains the Vite frontend launcher.

## Verification limits

The test suite uses temporary directories, fake HTTP services, and temporary
Node children; it never registers tasks. A real cold start and one bounded
watchdog restart can be checked locally with `-Once`. A true power-loss/reboot
recovery claim requires an actual reboot and inspection of the scheduled task,
selected URL, and health routes afterward; a local smoke test alone does not
prove it.
