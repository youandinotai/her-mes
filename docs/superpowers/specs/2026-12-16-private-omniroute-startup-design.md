# Private OmniRoute, Tailscale, and restart recovery design

## Intent and why

Make Her-Me usable from Joshua's own devices after a Windows restart without making the adult studio, its models, or its credentials reachable from the LAN or internet. Restore the existing local web studio and compute node, start Ollama and OmniRoute in a controlled order, and give adult traffic a dedicated local-only route. Keep the operator's existing Windows sign-in and lock-screen security intact.

Success means the owner can open authenticated tailnet HTTPS URLs for Her-Me and OmniRoute, adult requests cannot select a hosted provider, and core services recover at the Windows lock screen without a stored Windows password. Desktop applications recover after sign-in. A real reboot and phone test must be verified separately before being claimed.

## Current facts

- Tailscale 1.106.6 is connected as `youandinotai@github`; the workstation is `studio-4070ti`, and the S24 Ultra peer is online. The Tailscale Windows service already starts automatically.
- The supplied tailnet policy allows every source to every destination and permits broad Tailscale SSH. No Tailscale Serve configuration exists.
- OmniRoute 3.8.55 is healthy but listens on `0.0.0.0:20128`. Its `/v1/models` endpoint correctly requires authentication, but MCP scopes are reported as unenforced and Streamable HTTP is offline. The existing `omniroute --mcp` process is local stdio, not the HTTP endpoint.
- OmniRoute's production server uses `HOSTNAME`, defaulting to `0.0.0.0`. No process, user, or machine `HOSTNAME` override currently exists.
- Sixteen active OmniRoute providers are hosted, OAuth, cloud, or proxy connections. None is `ollama-local`; therefore `auto` is unsafe for adult traffic.
- Ollama is healthy on loopback port 11434. `studio-prose:latest` and `robit/ornith-1.5-obliterated:9b` are plausible local vision-capable candidates. Cloud/proxy-looking entries and models whose execution path cannot be verified are excluded.
- Her-Me ports 3101 and 4311 were not listening during reconnaissance, and its scheduled tasks were absent. Earlier `-AtBoot` registration received Access Denied in a non-elevated process.
- Pinokio was not found at the checked standard locations. ComfyUI, Pinokio, and Freebuff were not running. Installing Pinokio is new setup, not recovery of an existing process.

## Goals

- Replace the allow-all tailnet policy with explicit, tested least-privilege grants.
- Keep Her-Me, OmniRoute, Ollama, Python compute, and image backends bound to loopback.
- Publish only Her-Me and the authenticated OmniRoute dashboard/API through Tailscale Serve, never through Funnel.
- Start Ollama, OmniRoute, Her-Me Express, and the Python studio node in dependency order with real health checks and bounded watchdog behavior.
- Make those core services available before Windows sign-in through an elevated boot task; use the existing per-user logon task for desktop applications and as a recovery fallback, without storing a Windows password.
- Configure one named local Ollama connection and one explicit local-only adult combo; never use OmniRoute `auto` or hosted fallback for NSFW traffic.
- Keep MCP stdio local. Enable remote Streamable HTTP only after scoped authentication and scope enforcement are proven.
- Install Pinokio from its official source if approved, and start it only when present. Do not make ComfyUI or Freebuff hidden requirements.
- Preserve repository history and artifacts. Archive rather than delete; never commit credentials, private prompts, adult media, or local spike outputs.

## Non-goals and anti-goals

- No public Funnel, port forwarding, router changes, Windows firewall allow-all rule, or direct exposure of ports 3101, 4311, 20128, 11434, 8080, or 8188.
- No disabling Windows authentication, automatic desktop login, lock screen, UAC, or existing application authentication.
- No broad root Tailscale SSH rule and no remote shell requirement for normal studio use.
- No adult prompt, image, video, negative prompt, or review evidence sent to a hosted model or third-party setup service.
- No assumption that an Ollama-listed model is local merely because it appears in model metadata.
- No silent termination of an unrecognized process, no watchdog loop that fights a manually administered service, and no unbounded restart retry.
- No deletion of branches, commits, files, history, retained outputs, or quarantine records.
- No claim of power-loss recovery without an actual coordinated reboot, and no claim of phone access without a phone-side check.

## Constraints

- Work in the active Her-Me worktree. Commits may be pushed directly to the single remote `main` branch without creating another remote branch.
- Existing Express and Python services remain the product. OmniRoute is an authenticated local gateway, not a reason to route adult traffic through its hosted connections.
- Tailscale policy changes affect the whole tailnet. Preserve unrelated existing policy content if the admin console contains more than the supplied default; do not blindly overwrite a newer policy.
- Tailscale Serve configuration is persistent, but backend availability still depends on the Her-Me startup tasks.
- The current shell is not elevated. Because pre-sign-in availability is required, boot-trigger registration is mandatory for the complete result and must use a visible UAC prompt or be left as an explicit operator step. Until that succeeds, only post-sign-in recovery may be claimed.
- OmniRoute credentials and API keys remain in its local protected configuration or the app's local settings. Never print, reveal, paste into chat, or commit them.
- The user completes password/sign-in steps directly in the browser. Do not inspect cookies, browser storage, saved passwords, or credential files.
- Existing local model files are reused. No large model download is part of this change.

## Approaches considered

### 1. Direct LAN or tailnet port exposure

Binding OmniRoute and Her-Me to `0.0.0.0` or the Tailscale IP is simple, but it exposes administrative and model endpoints at the network layer and relies too heavily on every application's authentication being configured correctly. Rejected.

### 2. Tailscale IP binding without Serve

Binding each service to the workstation's Tailscale IP removes LAN exposure, but complicates local-only enforcement, certificates, health checks, and the existing loopback provider contract. Rejected.

### 3. Loopback backends plus Tailscale Serve (selected)

Keep every backend on `127.0.0.1`, then let Tailscale's already-running service terminate tailnet HTTPS and proxy only selected application ports. This preserves the app's local-only boundary, removes OmniRoute's LAN listener, provides normal HTTPS URLs for the phone, and keeps model/compute ports unreachable. Application authentication and scoped API keys remain mandatory; Serve is not treated as an authorization substitute.

## Design

### Tailnet policy

Maintain a reviewed HuJSON policy template in the repository and apply it through the Tailscale admin console only after comparing it with the live policy.

- Define `tag:hermes-server`, owned by `autogroup:admin`, and assign it only to `studio-4070ti` after the policy is saved.
- Grant the explicit owner identity `youandinotai@github` TCP access to that tag only on Serve ports 443 and 8443.
- Add policy tests proving those two ports are accepted and direct ports 20128, 3101, 4311, 11434, 8080, and 8188 are denied.
- Omit the `ssh` section so this policy does not enable Tailscale SSH. Do not carry over the supplied root SSH rule.
- As a deliberate migration call, preserve no general device-to-device connectivity from the old allow-all policy: the only new connectivity is the owner identity to the two Serve ports. Any unrelated rules found in the live policy must be reviewed rather than silently discarded.
- Do not add `autogroup:member`, `*`, subnet, Funnel, or internet destinations.

The resolved MagicDNS suffix is `tail58b3ed.ts.net`, so the intended URLs are:

- `https://studio-4070ti.tail58b3ed.ts.net/` -> `http://127.0.0.1:3101`
- `https://studio-4070ti.tail58b3ed.ts.net:8443/` -> `http://127.0.0.1:20128`

Serve changes are additive and idempotent; do not use `tailscale serve reset`, because unrelated Serve configuration must be preserved if it appears.

### Her-Me authentication through Serve

Tailscale Serve is a reverse proxy, so Her-Me correctly refuses to treat its forwarded loopback request as automatic owner access. Keep that protection. Do not set `HM_ADMIN=1` for remote use.

Phone and desktop sessions must complete the existing 21+ age/lane gate. Owner/admin capabilities on a phone require the existing `HM_ADMIN_KEY` sign-in or owner-unlock flow; an ordinary verified session has no owner privileges. Configure the owner key through a local, access-controlled secret source rather than a command line, repository file, log, or chat message. The owner enters it directly on the device. Local non-proxied use retains its current owner behavior.

### OmniRoute network boundary

Set `HOSTNAME=127.0.0.1` in OmniRoute's user-level `.env` without displaying or rewriting unrelated secret values, and set it explicitly in the startup process environment to guard against shell shadowing. Perform one controlled restart of the verified OmniRoute server process, then prove:

- `127.0.0.1:20128/api/health` remains healthy;
- the listener is no longer `0.0.0.0` or the LAN address;
- `/v1/models` still rejects an unauthenticated request;
- the dashboard still requires its normal login;
- no Funnel configuration exists.

If an unrecognized process owns the port, stop rather than killing it. If loopback health cannot be restored, leave remote access disabled and report the failed closed state.

### Local-only adult routing

Create a dedicated `ollama-local` connection named `hermes-local-ollama` with `providerSpecificData.baseUrl` set to `http://127.0.0.1:11434/v1`. Do not attach hosted credentials to it.

Before adding a model, verify its execution path with a minimal local request and inspect the running-model state. Exclude `:cloud`, proxy, zero-size remote, and unverified entries. Start with a small explicit allowlist:

1. `studio-prose:latest` for vision-capable adult review/writing if its local execution is confirmed;
2. `robit/ornith-1.5-obliterated:9b` as a local-only fallback if its local execution is confirmed;
3. a small text-only director model only for non-image routing, never as the visual judge.

Create `hermes-local-nsfw` with priority strategy and only those verified `provider/model` entries. No `auto`, hosted provider, or cloud fallback belongs in this combo. Configure a dedicated Her-Me OpenAI-compatible adult provider to `http://127.0.0.1:20128/v1` and model `hermes-local-nsfw`, using a newly scoped OmniRoute API key stored only locally. A missing key, unavailable local model, or failed health check must produce a useful fail-closed error rather than rerouting.

This combo is for the NSFW lane only. Preserve the existing SFW active provider and behavior. Replace the single global adult/SFW selection at the server boundary with an explicit adult-provider selection, and expose that selection in Settings without leaking its key. Adult chat, generation, and judging must resolve only the dedicated adult configuration; SFW requests must not be silently moved onto the adult combo.

Use separate local model roles for generation and review where practical. A model flag is a review signal, not proof of user wrongdoing; existing fail-closed review, quarantine, digest-only audit, and human-escalation behavior remain unchanged.

### MCP

Keep `omniroute --mcp` stdio for local clients. Do not expose `/api/mcp/stream` merely because the dashboard is reachable.

Remote Streamable HTTP may be enabled only after all of these are demonstrated:

- a dedicated scoped credential is required;
- scope enforcement is enabled and reported active;
- the credential has only the required Her-Me tool/API scopes;
- unauthenticated and wrong-scope requests fail;
- the endpoint remains behind loopback plus authenticated Serve access.

If the installed version cannot prove scope enforcement, leave HTTP MCP disabled/offline and document stdio as the supported local path. Do not weaken this requirement to make a remote demo work.

### Startup and watchdog

Extend the existing scripts rather than introducing a second service manager.

- `studio-startup.ps1` gains explicit OmniRoute/Ollama integration options and passes them to `studio-boot.ps1`. The installed recovery task enables both by default.
- `studio-boot.ps1` checks Ollama `/api/tags`, OmniRoute `/api/health`, Express `/api/health`, and Python `/health`. It starts a missing dependency only when its executable and ownership can be identified, waits with bounded timeouts, then starts dependents.
- OmniRoute starts with process `HOSTNAME=127.0.0.1`; existing healthy processes are reused only after their loopback binding and health are acceptable.
- Logs and state remain under `%LOCALAPPDATA%\HerMeStudio` with no prompts, keys, model response content, or command-line secrets.
- Register an elevated boot task for core servers with S4U, `StartWhenAvailable`, bounded restart settings, and no stored password so the URLs work at the lock screen. Registration requires a visible UAC approval. Also register the per-user logon task for recovery and desktop integrations.
- Keep core server boot recovery separate from desktop application launch. Pinokio and other GUI applications start only at interactive sign-in, not in the pre-logon session.
- Do not change Windows automatic logon or lock-screen policy.
- Pinokio is installed only from its official release/source after approval, then launched through the existing optional integration after sign-in. ComfyUI and Freebuff remain detect-and-run options, not new mandatory downloads. Clean-lane Freebuff is never used as an adult provider.

### Pinokio and optional applications

Install Pinokio using the current official Windows release, verify the publisher/source and installed executable path, and record only non-secret version/path status. A UAC or installer sign-in prompt remains with the user. If installation cannot be completed safely, Her-Me/OmniRoute recovery still succeeds and Pinokio is reported as unavailable rather than blocking the core studio.

ComfyUI is neither installed nor exposed by this phase. Existing installations may be started only when explicitly selected and bound to loopback. No image backend is published through Serve.

## Validation and delivery

- Add focused regression tests for startup ordering, loopback binding, health validation, bounded retries, missing optional applications, and refusal to adopt an unrecognized port owner.
- Add static/policy tests for the Tailscale template: only the intended identity/tag and ports are allowed, denied direct ports are tested, and no wildcard grant, Funnel, or SSH root rule exists.
- Test OmniRoute provider/combo construction with dry runs and local fakes before changing live configuration. Verify the live combo contains no hosted route.
- Run the existing startup/provider suites, full relevant Python/Node tests when touched, and the production build if application code changes.
- Execute the scheduled task directly, simulate stopped children, and verify cold-start health and watchdog recovery without a reboot.
- Verify Serve URLs locally through their tailnet HTTPS names, including age-gate behavior, no implicit owner access, and explicit owner-key unlock. Then ask the owner to check the S24 Ultra. A phone-side success must be observed, not inferred.
- Offer a coordinated reboot only after the other checks pass. Until then, report exactly that restart/power-loss recovery is configured and task-tested but not reboot-proven.
- Update `docs/STUDIO-BOOT.md`, `docs/SETUP-PROVIDER-AUTH.md`, and the relevant README section with exact non-secret URLs, commands, limitations, and recovery steps.
- Commit the approved design and implementation, push to the single remote `main`, and preserve all existing history and artifacts.

## Builder decisions left open

The builder may choose exact helper function names, PowerShell process-start details, test fixture structure, the local owner-key secret mechanism, and whether provider/combo setup is performed through the supported CLI or authenticated local API. The builder may reduce the initial model allowlist if local execution cannot be proven. The builder may not add hosted fallback, make the adult combo global, grant implicit phone owner access, expose additional ports, disable authentication, weaken scope checks, install ComfyUI, perform a reboot, or delete/archive-away existing work without a new explicit decision.
