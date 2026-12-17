# Private OmniRoute, Tailscale, and restart recovery design

## Intent and why

Make Her-Me usable from Joshua's own devices after a Windows restart without making the adult studio, its models, or its credentials reachable from the LAN or internet. Restore the existing local web studio and compute node, start Ollama and OmniRoute in a controlled order, and give adult traffic a dedicated local-only route. Keep the operator's existing Windows sign-in and lock-screen security intact.

Success means the owner can open authenticated tailnet HTTPS URLs for Her-Me and OmniRoute, adult requests cannot select a hosted provider, and core services recover at the Windows lock screen without a stored Windows password. Desktop applications recover after sign-in. A real reboot and phone test must be verified separately before being claimed.

## Current operating scope

This is a personal, single-admin, pre-commercial deployment for Joshua's own house and phone through Tailscale. There are no customers, shipments, funds or payment collection, commerce flows, or paywalls. All administrative capabilities remain visible to the owner. Authentication and the adult gate protect privacy and lane boundaries; they are not monetization or a future paywall. This phase adds no customer, multi-tenant, billing, or payment features.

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

- Replace the allow-all tailnet policy with explicit, tested least-privilege grants while preserving unrelated live rules.
- Keep Her-Me, OmniRoute, Ollama, Python compute, narration, and image backends bound to loopback.
- Publish only Her-Me and the authenticated OmniRoute dashboard/API through Tailscale Serve, never through Funnel.
- Start Ollama, OmniRoute, Her-Me Express, Python compute, and local narration in dependency order with real health checks and bounded watchdog behavior.
- Make core services available before Windows sign-in through an elevated boot task; use the existing per-user logon task for desktop applications and as a recovery fallback, without storing a Windows password.
- Configure one named local Ollama connection and one explicit local-only adult combo; preserve separate SFW providers and never use OmniRoute `auto` or hosted fallback for NSFW traffic.
- Productionize local image/MP4 conversion, including the proven MP4-to-animated-GLB path with explicit rig and chunking limits.
- Provide at least two distinct local female English voices for world/lorebook narration, with no hosted NSFW fallback.
- Add a guided World/Lorebook creator with NSFW-first/SFW-second lane choices, live provider/model selection, and server-enforced local/hosted lane capabilities.
- Configure Cheaper Inference for SFW-only cloud writing and benchmark a VRAM-aware local NSFW writing path.
- Publish a placeholder-only `.env.example` and use one private runtime env file so startup does not depend on OneDrive or chat-supplied secrets.
- Keep MCP stdio local. Enable remote Streamable HTTP only after scoped authentication and scope enforcement are proven.
- Install Pinokio from its official source if approved, and start it only when present. Do not make ComfyUI or Freebuff hidden requirements.
- Preserve repository history and artifacts. Archive rather than delete; never commit credentials, private prompts, adult media, generated narration, or local spike outputs.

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
- Existing local LLM files are reused. No large new LLM download is part of this change; a verified CPU-friendly local TTS model and voice asset are permitted for narration.
- Use literal `127.0.0.1`, never `localhost`, T5500, or `192.168.*`, for this node's backend URLs.
- Preserve all repository history and retained artifacts; archive instead of deleting.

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

### Literal local addressing and runtime environment

Use literal `127.0.0.1` URLs in application defaults, setup scripts, health checks, tests, and examples. Do not use `localhost`, a T5500 address, or a `192.168.*` backend for services hosted on this node. Remote users receive only the Tailscale HTTPS names; binding a private backend to a LAN address is not a substitute for Serve.

Commit a root `.env.example` with placeholders and non-secret defaults. The real runtime file is `%LOCALAPPDATA%\HerMeStudio\studio.env`, outside the repository and loaded by the existing PowerShell startup path into child-process environments. It must not depend on OneDrive being available at boot. GitHub Secrets remain a CI mechanism and are not used for this local Windows runtime; no GitHub token is required.

Import only required values from the owner-supplied local secret file: `OMNIROUTE_API_KEY` and `CHEAPER_INFERENCE_API_KEY`. Do not import unrelated hosted-service keys or the private negative prompt. Generate missing local owner/studio secrets locally, restrict the runtime file to the owner, and never echo values. The original source file remains untouched. Real OmniRoute storage keys and provider credentials stay in their existing protected local stores. Cheaper Inference uses the documented OpenAI-compatible endpoint `https://api.cheaperinference.com/v1` and is SFW-only.

### Local-only adult routing

Create a dedicated `ollama-local` connection named `hermes-local-ollama` with `providerSpecificData.baseUrl` set to `http://127.0.0.1:11434/v1`. Do not attach hosted credentials to it.

Before adding a model, verify its execution path with a minimal local request and inspect the running-model state. Exclude `:cloud`, proxy, zero-size remote, and unverified entries. Start with a small explicit allowlist:

1. `studio-prose:latest` for vision-capable adult review/writing if its local execution is confirmed;
2. `robit/ornith-1.5-obliterated:9b` as a local-only fallback if its local execution is confirmed;
3. a small text-only director model only for non-image routing, never as the visual judge.

Create `hermes-local-nsfw` with priority strategy and only those verified `provider/model` entries. No `auto`, hosted provider, or cloud fallback belongs in this combo. Configure a dedicated Her-Me OpenAI-compatible adult provider to `http://127.0.0.1:20128/v1` and model `hermes-local-nsfw`, using a newly scoped OmniRoute API key stored only locally. A missing key, unavailable local model, or failed health check must produce a useful fail-closed error rather than rerouting.

This combo is for the NSFW lane only. Preserve the existing SFW active provider and behavior. Replace the single global adult/SFW selection at the server boundary with an explicit adult-provider selection, and expose that selection in Settings without leaking its key. Adult chat, generation, and judging must resolve only the dedicated adult configuration; SFW requests must not be silently moved onto the adult combo.

Use separate local model roles for generation and review where practical. A model flag is a review signal, not proof of user wrongdoing; existing fail-closed review, quarantine, digest-only audit, and human-escalation behavior remain unchanged.

### Guided World/Lorebook creation and provider capabilities

Replace the basic new-world form with a responsive guided flow using grouped selectable chips for genres/world types, dynamics/tropes, and vibes/personality. The lane dropdown is ordered NSFW first and SFW second. This presentation order does not weaken the existing 21+ verification or lane gates, and the screenshot's under-18 option is explicitly excluded. SFW is a complete supported creation path, not a hidden or secondary-quality mode.

The creator offers provider and model choices from actual configured providers and live model queries. Do not copy screenshot prices, discounts, traffic, context, or availability claims. Hosted providers are labeled SFW cloud; verified local providers are labeled local. Model loading, empty, stale, and error states remain visible and do not silently substitute another provider.

Add explicit provider metadata: `execution: 'local' | 'hosted'` and `allowedLanes: Array<'sfw' | 'nsfw'>`. Migrate existing providers to hosted/SFW-only by default; only an explicitly verified local route receives both lanes. NSFW activation and per-world routing require both local execution metadata and NSFW lane permission in addition to the loopback URL check. This prevents a hosted Cheaper Inference/OpenAI/Gemini/Venice model or hosted OmniRoute combo from becoming adult-eligible merely because its gateway URL is `127.0.0.1`.

A world may persist its selected provider ID, model, dynamics, and vibes. When present, chat uses that exact provider/model subject to lane enforcement; a missing or newly invalid adult provider fails closed rather than falling back to SFW/cloud. Worlds without a selection retain the existing active-provider behavior.

Cheaper Inference may supply cloud text models for SFW worldbuilding and lorebooks through `https://api.cheaperinference.com/v1`. Its key is imported only from the private runtime env and never committed or logged. Models labeled uncensored remain SFW-only in Her-Me; the owner has not granted an NSFW cloud exception.

### Local performance and VRAM budget

The measured workstation has an RTX 4070 Ti with 12,282 MiB VRAM and 63.9 GB system RAM. At the latest check only 2,734 MiB VRAM was free, so keeping a 9.6 GB language model, motion pipeline, and 3D renderer resident together is not a safe default.

Use a small verified local text model for interactive NSFW world/lorebook drafting; text creation does not require an image-generation model. Benchmark non-private prompts before selecting the interactive default and record tokens/sec plus memory observations without logging prompt content. Larger local models may run on demand with CPU/RAM offload, with an honest slower-response label. Keep Kokoro narration on CPU, serialize DANCE motion conversion, and avoid parallel large-model/motion workloads. SFW users may choose Cheaper Inference to offload text generation. No lag-free guarantee is made without an observed product benchmark.

### Local female narration

Use Kokoro-ONNX 0.6.1 on CPU inside the existing Python compute service, with model and voice assets stored under `%LOCALAPPDATA%\HerMeStudio\models\tts`. Install the pinned Python package into the compute service's dedicated virtual environment; keep DANCE's separate torch environment unchanged. Download `kokoro-v1.0.onnx` and `voices-v1.0.bin` only from the official Kokoro-ONNX `model-files-v1.1` release, record their sizes and SHA-256 hashes locally, and never fetch them during ordinary boot. The declared Apache-2.0 model and MIT wrapper licenses are commercial-friendly; this is not an independent audit of training-data or voice provenance.

Expose `af_heart` and `af_bella` as the two initial female English voice presets, subject to an actual generation check for each. These are stock synthetic voice labels, not a person, clone, or biometric identification. No voice cloning is added.

Add adult-gated `GET /api/narration/voices` and `POST /api/narration` endpoints. Narration accepts a world ID plus either a stored lore/character/quest entity ID or explicit text, applies the existing lane and content checks, limits input length, and returns an in-memory WAV result for browser playback. Do not write narration text or audio to logs or permanent storage. Add voice selection, generate/stop playback, and clear local-service errors to the existing World Book interface.

Python exposes matching loopback-only `/tts/voices` and `/tts` operations through the existing Studio Node client. Missing packages, model files, an unknown voice, empty text, or engine failure return a closed error with no hosted fallback. OpenAI/Gemini narration may be added later only as an explicitly selected SFW provider; it is not part of the adult path.

### Local image and MP4 conversion

Extend the existing `/api/convert`, Python converter, pending-artifact store, and explicit release flow rather than adding a parallel converter. Preserve text/image/GLB conversion and first-frame video cards. Add an explicit `motion` mode for MP4-like inputs that submits a bounded asynchronous `motion_glb` job instead of holding the HTTP request open.

Run the proven DANCE/MocapAnything code as a separate local subprocess using its existing ignored checkout, checkpoints, and Python environment. The repository contains only a small adapter plus a reproducible compatibility patch/setup mechanism and supported-revision record; successful execution must not depend on undocumented edits in the ignored checkout. Validate runtime capabilities and actual preprocessing batch behavior. Private footage, frames, features, checkpoints, and outputs remain outside Git. Use one job at a time, 128-frame chunks, a configurable small preprocessing batch, sequential stage loading, and CUDA cleanup between stages. CPU mode is a fail-safe option, not a claimed fast path. Never terminate another workload to free VRAM.

Validate decoded-frame coverage, finite pose/rotation arrays, strictly parsed BVH hierarchy/channels/frame-time/exact motion rows, and complete animated mesh/skeleton glTF structure—including animation accessors, buffers, geometry, scene-reachable skin/joint relationships, and animation channels targeting the exported rig—before making outputs available for release. Reconcile stored artifacts with the manifest and support explicit release of every valid job through the configured maximum chunk count. Return job progress without source paths, prompts, frames, or private filenames in logs. Failed or partial jobs remain pending/unreleased and report a useful local error.

Generate collision-resistant job identities and execute the exact submitted job/lane/workspace context. Cancel decoding at the first over-limit frame; bound decoded-frame/pixel/byte and aggregate job/storage resources, subprocess execution/shutdown, descendant cleanup, artifact/download streaming, and captured output. Avoid whole-file materialization for large BVH/GLB/accessor/artifact data. Persist release eligibility atomically so completed pending outputs survive restart, while unknown, malformed, failed, or partial outputs fail closed without preventing service startup. Motion submission in both lanes requires a literal-loopback node and rejects redirects; SFW footage must never leave the node either.

The initial product contract is explicit: outputs use the public Bear compatibility rig and separate chunk animations. It does not claim Her-Me human-avatar retargeting, seamless stitching, or visual-quality approval. Existing explicit artifact release and lane metadata remain mandatory; no result uploads automatically.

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
- Run the existing startup/provider/conversion suites, full relevant Python/Node tests when touched, and the production build if application code changes.
- Prove SFW provider behavior is unchanged while adult chat and judging require the dedicated local provider; missing adult configuration and hosted endpoints fail closed. Add a hosted-through-loopback regression test and per-world provider/model routing tests.
- Verify the guided creator's NSFW-first/SFW-second lane order, grouped chip selection, 21+ gate, live model loading/empty/error states, hosted-provider NSFW rejection, and responsive layout with non-private fixtures.
- Benchmark local text generation with non-private prompts, record memory/latency/tokens-per-second observations, and select an interactive model that fits the measured budget. Do not claim lag-free simultaneous 3D/motion/model execution without evidence.
- Generate narration locally with two distinct female voice IDs, validate WAV structure and non-silent distinct output, and prove adult text is never sent to a hosted endpoint. Treat speaker identity as a voice preset label, not a biometric or cloning claim.
- Exercise image conversion and a small synthetic MP4 motion job through the product API; validate complete frame accounting, animated GLB structure, bounded execution, pending artifacts, and explicit release without uploading private media.
- Verify the runtime env is owner-only, contains no committed values, loads without OneDrive, and that relevant code/examples contain no `localhost`, T5500, or LAN backend URL.
- Execute the scheduled task directly, simulate stopped children, and verify cold-start health and watchdog recovery without a reboot.
- Verify Serve URLs locally through their tailnet HTTPS names, including age-gate behavior, no implicit owner access, and explicit owner-key unlock. Then ask the owner to check the S24 Ultra. A phone-side success must be observed, not inferred.
- Offer a coordinated reboot only after the other checks pass. Until then, report exactly that restart/power-loss recovery is configured and task-tested but not reboot-proven.
- Update `docs/STUDIO-BOOT.md`, `docs/SETUP-PROVIDER-AUTH.md`, and the relevant README section with exact non-secret URLs, commands, limitations, and recovery steps.
- Commit the approved design and implementation, push to the single remote `main`, and preserve all existing history and artifacts.

## Builder decisions left open

The builder may choose exact helper function names, PowerShell process-start details, test fixture structure, the local owner-key secret mechanism, and whether provider/combo setup is performed through the supported CLI or authenticated local API. The builder may reduce the initial model allowlist if local execution cannot be proven. The builder may not add hosted fallback, make the adult combo global, grant implicit phone owner access, expose additional ports, disable authentication, weaken scope checks, install ComfyUI, perform a reboot, or delete/archive-away existing work without a new explicit decision.
