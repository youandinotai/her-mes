# Her-Me local startup and recovery

These scripts run **this repository’s** Mission Control stack on literal
`127.0.0.1`. They do not change Windows automatic logon or lock-screen policy,
store a Windows password, or imply a native desktop shell. The deployment is
personal, single-admin, and pre-commercial.

## Current evidence and limits

Ollama, OmniRoute, the Python compute node, and Express were observed healthy on
their literal ports. For the preview server on `127.0.0.1:3101`, the supported
recovery path is the preview watchdog below (`HerMe-Studio-Preview-Logon` is
registered and was observed restarting a killed server). The full-stack
`studio-startup.ps1` tasks are proven only when `verify-startup-recovery.ps1`
passes. Tailscale Serve, Pinokio GUI usability, S24 Ultra access, and actual
reboot/power-loss recovery remain unverified owner steps. Do not infer those
successes from a healthy local service.

## Runtime environment

The launcher reads `%LOCALAPPDATA%\HerMeStudio\studio.env`; `.env.example` is only
a placeholder reference. From the repository root, import the owner’s source
file without printing it:

```powershell
.\scripts\import-local-env.ps1 `
  -SourcePath 'C:\path\to\owner-supplied.env' `
  -DestinationPath "$env:LOCALAPPDATA\HerMeStudio\studio.env"
```

Only `OMNIROUTE_API_KEY` and `CHEAPER_INFERENCE_API_KEY` are imported from the
source. Unrelated source values are ignored. Existing non-empty `HM_ADMIN_KEY`
and `STUDIO_TOKEN` values are preserved; missing values are randomly generated.
The destination directory/file receive an owner-only ACL. The importer writes
the literal deployment defaults shown in `.env.example`.

## Preflight and start

Install dependencies and preview the ordered plan:

```powershell
npm --prefix app ci
.\scripts\studio-boot.ps1 -DryRun -NoBrowser
```

`-DryRun` performs no launches, build, browser opening, or task changes. Start
the supervised stack and build the frontend when needed:

```powershell
.\scripts\studio-boot.ps1 -Build
```

The normal launcher opens `http://127.0.0.1:3101` after health checks and leaves
the watchdog running. Useful controls:

```powershell
# Start without the watchdog or browser.
.\scripts\studio-boot.ps1 -NoSupervise -NoBrowser

# One bounded watchdog check; stop only children started by this invocation.
.\scripts\studio-boot.ps1 -Once -NoBrowser

# Explicit defaults (zero also normalizes to 3101 for Express).
.\scripts\studio-boot.ps1 -Port 3101 -StudioPort 4311
```

The browser still requires the normal 21+ gate. `-NoStudioNode`, `-NoOllama`,
and `-NoOmniRoute` are deliberate exclusions, not the full deployment.

## Ordered gates and listener safety

| Order | Service | Address | Required health response |
|---:|---|---|---|
| 1 | Ollama | `127.0.0.1:11434` | HTTP 200 `/api/tags` with a `models` collection |
| 2 | OmniRoute | `127.0.0.1:20128` | HTTP 200 `/api/health` with `status="ok"` |
| 3 | Python compute node | `127.0.0.1:4311` | HTTP 200 `/health`, `ok=true`, service `hermes-studio-node` |
| 4 | Express | `127.0.0.1:3101` | HTTP 200 `/api/health` with `node`; protected `AGE_GATE` is a compatibility fallback |

An occupied port is never taken from its owner. Existing listeners must be
loopback-only and have a recognized process executable. An external OmniRoute
listener must use the actual `node.exe` executable and the specific
`node_modules/omniroute/bin/omniroute.mjs` entry-point marker (either Windows or
POSIX separators); an unrelated Node listener remains unrecognized. Unrecognized
listeners are left untouched and startup fails.
`HM_REUSE_LOOPBACK_EXECUTABLES` may contain a semicolon-separated list of full
executable paths for externally managed listeners; relative paths are rejected.
Do not add an executable merely to make an unknown listener pass.

The watchdog checks every 15 seconds by default, with bounded retries/restarts.
State and logs are under `%LOCALAPPDATA%\HerMeStudio` (or the explicit
`HM_STUDIO_STATE_DIR`), outside Git. The boot script does not read or write
private prompt content.

## Optional desktop integrations

Optional integrations are off unless explicitly requested and their local paths
are configured:

```powershell
$env:HM_COMFY_ROOT = 'C:\path\to\ComfyUI'
$env:HM_PINOKIO_EXE = 'C:\path\to\Pinokio.exe'
$env:HM_FREEBUFF_EXE = 'C:\path\to\Freebuff.exe'
.\scripts\studio-boot.ps1 -WithComfy -WithPinokio -WithFreebuff
```

Missing optional applications are logged and skipped. These switches do not
prove a GUI is usable or that a local image model exists. Pinokio is logon-only
in scheduled recovery; it is not launched by the boot task.

## Scheduled recovery — owner action required

Run the installer only after the boot checks pass, from the repository root:

```powershell
.\scripts\studio-startup.ps1 -AtBoot -NoBrowser -WithPinokio
```

Approve the visible Windows UAC prompt if requested. Do not suppress UAC.

- `HerMe-Studio-Logon` uses the current user’s **interactive**, limited token at
  logon and may launch selected desktop integrations.
- `HerMe-Studio-Boot` uses the current user’s **S4U**, highest-available token at
  startup for missed-start core recovery. It never opens a browser or launches
  Pinokio/ComfyUI/Freebuff.
- Both use `StartWhenAvailable`, bounded task restart settings, and no stored
  password. Registration starts the selected tasks immediately.
- Registration alone is not proof. The owner must inspect both definitions,
  execute the registered tasks directly, and observe their actual session and
  process behavior.

Inspect, verify, or remove only these tasks:

```powershell
Get-ScheduledTask -TaskName HerMe-Studio-Logon,HerMe-Studio-Boot -ErrorAction SilentlyContinue
.\scripts\verify-startup-recovery.ps1
.\scripts\studio-startup.ps1 -Uninstall
```

The read-only verifier accepts only `Ready`, `Running`, or `Queued` task states;
`Disabled`, `Unknown`, and `NotFound` fail. Uninstall keeps application files and
local state. `scripts/studio-autologon.ps1` is a separate read-only report and
does not change automatic logon.

## Preview always-up watchdog

The full launcher above waits for Ollama, OmniRoute, and the Python compute node
before Express starts, so one missing dependency leaves `http://127.0.0.1:3101`
down. `scripts/studio-preview.ps1` is a smaller watchdog for the preview only.
It needs Node.js, probes `/api/health` every 10 seconds, starts
`app/server/index.mjs` when the port is free (building `app/dist` once when it
is missing), restarts a dead or hung Her-Me server, and never stops a listener
owned by another program. One instance runs per user; logs and state are
`%LOCALAPPDATA%\HerMeStudio\preview.log` and `preview-state.json`.

```powershell
.\scripts\studio-preview.ps1 -Once
.\scripts\studio-preview-startup.ps1 -AtBoot -CleanLegacyTasks   # elevated
.\scripts\studio-preview-startup.ps1 -StartupFolder             # no admin
.\scripts\studio-preview-startup.ps1 -Uninstall
```

- `HerMe-Studio-Preview-Logon` runs at logon with the interactive, limited token.
- `HerMe-Studio-Preview-Boot` runs at startup with the S4U, highest-available
  token when `-AtBoot` is given.
- The installer copies the watchdog and `studio-env.ps1` to
  `%LOCALAPPDATA%\HerMeStudio\bin\` and writes the repo path to
  `preview-repo.txt`, so the task does not depend on the checkout folder
  staying in place. Re-run the installer after you change the watchdog script.
- The logon task registers without admin rights on this machine. The at-boot
  task needs an elevated PowerShell. When Windows denies task registration
  completely, the installer writes `HerMe Studio Preview.vbs` to the current
  user's Startup folder instead; it runs the installed watchdog hidden at logon
  without admin rights.
- `-CleanLegacyTasks` removes the duplicate `Her-Me Studio Boot` and
  `Her-Me Studio Boot (startup)` tasks, plus `HerMe-Studio-Boot` and
  `HerMe-Studio-Logon` tasks only when they point at a different or missing
  checkout; full-stack tasks installed from this checkout are kept. Removing
  tasks registered by another checkout needs an elevated PowerShell.
  `verify-startup-recovery.ps1` still checks the full-stack task names; when
  only the preview tasks are installed, use
  `scripts/studio-preview.ps1 -Once` and `/api/health` for the preview.
- If the preview tab shows a connection error while the server restarts, reload
  the tab after the watchdog brings the server back.

## Tailscale Serve — owner action required

The intended URLs are:

- `https://studio-4070ti.tail58b3ed.ts.net/` → `http://127.0.0.1:3101`
- `https://studio-4070ti.tail58b3ed.ts.net:8443/` → `http://127.0.0.1:20128`

They are not currently Serve-verified. The owner must sign in to the Tailscale
admin console directly, read/archive the live policy, and merge
`scripts/tailscale-hermes-policy.hujson` while preserving unrelated rules. The
fragment grants only `youandinotai@github` access to `tag:hermes-server` on
443/8443; assign only that tag to this workstation. Do not blindly replace a
newer tailnet policy.

After the owner enables Serve for the tailnet, add only the two mappings:

```powershell
tailscale serve --https=443 http://127.0.0.1:3101
tailscale serve --https=8443 http://127.0.0.1:20128
tailscale serve status
tailscale funnel status
```

Do **not** use `tailscale serve reset`; unrelated Serve configuration must be
preserved. Do not enable Funnel. Forwarded requests never receive implicit owner
access: complete the age gate and use the owner-key unlock for owner features.
The owner must then run the full private verifier and perform the phone check;
local loopback success is not phone evidence.

## Verification and troubleshooting

```powershell
# Read-only service and scheduled-task checks.
.\scripts\verify-startup-recovery.ps1

# Redaction-only check; no provider activation.
.\scripts\verify-private-deployment.ps1 -RedactionSelfTest
```

The redaction self-test loads the protected runtime file without changing live
configuration and also considers process-environment secrets. At least one
nonempty allowlisted secret must be available; file-only and process-only
configurations are both valid. It reports pass/fail status without printing
secret values and does not activate providers or change Tailscale.

Without `-RedactionSelfTest`, the private verifier activates/restores providers
and performs live Tailscale/authentication checks. Run it only when those live
mutations are authorized. It redacts configured secrets, but never paste its
runtime environment into logs or chat.

For startup failures, inspect `%LOCALAPPDATA%\HerMeStudio\boot.log` and
`state.json`, confirm each health gate in order, and verify listener ownership.
Do not kill or adopt an unknown process. A local `-Once` smoke test, direct task
execution, and an actual reboot are different evidence levels; only the last
proves reboot/power-loss recovery.
