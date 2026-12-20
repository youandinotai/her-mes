# Hermes / Maus deployment handoff

Updated: 2026-12-19. Repository: `youandinotai/her-mes`.

Earlier implementation baseline published to `main`:
`bc49b97d5708a8e656d864abf9c61068f6e0d3d7`.
The feature branch, worktree, history, and retained artifacts must remain
preserved.

## Rig Studio integration addendum — 2026-12-19

The live Studio now has a browser-local **Rig. Refine. Animate.** workspace, not a
Blender queue or a label-only mock. It imports GLB/self-contained glTF without
uploading, audits real skinning, edits the existing scene avatar, and exports a
self-contained GLB containing only the selected animation. Ordinary imports set
the Reset baseline. An armature-only template accepts a wholly unskinned mesh as
a fitted append while preserving its template baseline; an already-rigged import
replaces the template instead. Empty or invalid imports preserve the current rig
and baseline.

- Human, quadruped, and fantasy templates contain 48, 23, and 57 real bones.
  Tail chains and individual three-joint fingers are editable; auto-bind touches
  only unskinned meshes and preserves existing weights plus authored local/world
  matrices. Partial transfers that cannot fit a fifth influence refuse before
  mutation and disclose unchanged vertices. Edit totals survive Studio remounts
  and mesh appends, and clear for replacement/template baselines and Reset.
  `Add tail bones.` and other supported commands are deterministic local parsing,
  not hosted AI.
- Exactly 256 procedural presets (16 families × 4 tempos × 4 amplitudes) compile
  to real quaternion tracks. The grouped menu reports compatibility; partial
  clips disclose missing anatomy and animate every available bone with a matching
  role, including numbered secondary wings. Embedded clips, pause/play, speed,
  looping, seeking, non-looping replay, skeleton visibility, and selected-clip
  export are wired to the live scene.
- Control room, Night observatory, Forest clearing, and Desert ruins provide real
  environment/light/procedural-dressing changes with per-world grid/orbit storage.
  Reduced motion starts paused and disables auto-orbit; live preference changes
  pause without later auto-resuming, and explicit Play remains allowed.
- Cartoon HER/Hermes pet presentation, active pet state/storage/settings, and
  mascot copy were removed. Textual Studio agent status replaces the mascot.
  Archived pet modules and existing `hm_pet` data remain retained but unused.

Fresh verification: **79/79 frontend tests, 76/76 server tests, 214 Python tests
plus 32 subtests**, TypeScript, and production build passed. Python completed in
254.46 seconds. The build retains only the known main-chunk-over-500-kB advisory.
Live browser checks covered the original
7-joint/34-mesh/114,668-weighted-vertex rig; bounded tail commands and
finger edits to 41 joints; invalid-import preservation; all three templates;
Human mesh append/auto-bind/Idle export/Reset/re-import; quadruped gait, flight,
and multi-bone tail wag; partial Reach disclosure; playback/speed/loop/seek;
natural and exact-end non-looping replay; live reduced-motion changes; repeated
imports/edits/Reset/tab switches/reload; four scenery presets; and responsive
390/768/1440-pixel layouts. Selected-only Wave, Tail wag, and template Idle GLBs
were structurally inspected and re-imported. Current-console inspection had zero
errors/warnings and the final network trace contained only loopback/local-blob
GETs. A multi-mesh shared-inverse-bind/GPU-matrix defect was reproduced RED,
fixed, and verified GREEN. A second browser defect appended an already-rigged
48-bone export to a template and produced 96 bones; a regression failed RED,
the import rule was corrected, and the same workflow now replaces it with 48
bones. Historical old-bundle warnings are not counted as current-console results.

Limits remain explicit: initial auto-weights need artistic refinement; tail bones
do not create tail geometry; the supplied model has no articulated legs or
individual digits until edited; templates are armatures rather than finished
realistic characters; procedural motion is not motion capture; procedural scenery
is not photorealistic. The owner must judge visual quality. Tailscale/phone,
scheduled-task registration, Pinokio GUI, private-deployment checks, and actual
reboot recovery remain unproven as detailed below.

## Animated GLB preview addendum — 2026-12-19

The owner-supplied `agentic_0005_pack_glb_urdf_model_blonnde.glb` is deployed as
a **local preview override**, not committed or substituted in the source asset
directory. Its private runtime copy is under
`%LOCALAPPDATA%\HerMeStudio\preview\`; `HM_MANNEQUIN_PREVIEW` selects it only for
the adult-gated LOD1 route. The source and runtime copies had matching SHA-256
`ade1331b44cbb6e5b71e81f9851624f9cb8310e09b52ace41960facdfd2e5858`.

The GLB contains one skin and five embedded clips: `decline`, `listen`, `reach`,
`shrug`, and `wave`. The scene now uses a real Three.js `AnimationMixer`, exposes
clip selection and Play/Pause, and honors reduced motion. Browser verification
opened **The Lantern Reach**, listed all five clips, selected `wave`, received
the exact 10,625,804-byte GLB with no console errors, and measured rendered
pixel changes during playback. Pause/resume controls responded; camera orbit
continues while avatar playback is paused, so whole-canvas differences do not
isolate avatar pause.

The agent could not consume screenshot image input and therefore has **not**
judged geometry, materials, deformation, scale, or aesthetic improvement. The
owner must inspect the live Browser canvas. This local preview does not satisfy
the full tailnet/phone/scheduled-task/reboot definition of done below.

## Mission for the next agent

Finish the **owner-observed live deployment and recovery checks**. Do not rewrite
the reviewed studio, broaden its scope, or start another speculative feature
wave. Read the current machine state before acting: earlier observations are not
proof that a service, scheduled task, Tailscale route, phone, or reboot works now.

## Non-negotiable boundaries

- Personal, single-admin, pre-commercial, 21+ studio. No customers, payments,
  shipping, paywalls, multi-tenancy, or commerce work.
- NSFW prompts, images, narration, tests, and judging remain entirely local.
  Hosted providers—including OpenAI, Gemini, Cheaper Inference, Venice, and
  models described as “uncensored”—are SFW-only.
- A literal-loopback gateway URL does not prove local execution. Adult providers
  and adult image settings require explicit local execution and NSFW capability.
- Use literal `127.0.0.1` for this node’s backends. Do not substitute
  `localhost`, a hostname alias, a LAN address, or the T5500 configuration.
- Never print, paste, commit, or upload secret values or private media. The real
  runtime file is `%LOCALAPPDATA%\HerMeStudio\studio.env`; `.env.example` contains
  placeholders only. GitHub Secrets are CI-only and no GitHub token is needed.
- Archive first: never delete repository branches, commits, files, history,
  retained artifacts, recovery records, or owner media.
- Do not kill, adopt, reuse, or reconfigure an unrecognized listener. Do not
  suppress UAC, weaken Windows sign-in/lock-screen policy, or store a Windows
  password.
- Never use `tailscale serve reset`, blindly replace the live tailnet policy, or
  enable Funnel. Forwarded/proxy headers never confer owner access.
- Remote MCP stays disabled unless authentication, scope enforcement, and
  wrong-scope rejection are all demonstrated.
- Do not reopen the owner’s original private videos for a new test. Use newly
  generated synthetic non-private media in ignored scratch instead.

## Published implementation

The published baseline includes:

- Guided World/Lorebook creation with NSFW first and SFW second, grouped genre,
  dynamics/trope, and vibe chips, and live provider/model state.
- Separate SFW and local-adult provider activation, fail-closed adult chat and
  judging, and explicit local/NSFW enforcement for adult image generation.
- Two local CPU Kokoro narration voices: `af_heart` and `af_bella`, with verified
  assets and a 64 MiB narration-response ceiling.
- Serialized MP4-to-motion conversion using the Bear compatibility rig and
  separate 128-frame chunks. This is not human retargeting or seamless stitching.
- Ordered startup health gates, bounded supervision, safe listener reuse,
  boot/logon recovery installers, and a redacted private-deployment verifier.
- Personal-scope, provider, startup, secret-location, and reproducible-test
  documentation.

Existing configured identities, if still present, should be reused rather than
duplicated: Her-Me local adult provider
`cb985601-6fe9-48a2-a426-4c09738b9639` uses model `hermes-local-nsfw`; hosted
SFW provider `b7665a77-f6f6-4d1d-a537-430e0902bacb` uses `gemini-2.5-flash`.
Confirm current configuration instead of assuming these records remain valid.

## Last observed live state — re-check before acting

| Item | Last observation | Required interpretation |
|---|---|---|
| Ollama `127.0.0.1:11434/api/tags` | HTTP 200 | Local service responded; not reboot evidence |
| OmniRoute `127.0.0.1:20128/api/health` | HTTP 200 | Local service responded; remote MCP remains off |
| Compute `127.0.0.1:4311/health` | HTTP 200 | Local service responded |
| Her-Me `127.0.0.1:3101/api/health` | HTTP 200 with `node="her-mes"` | Recognized local preview; not reboot evidence |
| Port 3101 owner | `node.exe server/index.mjs`, started for this preview | Owned local process; left running for owner inspection |
| `HerMe-Studio-Boot` | `NotFound` | Boot recovery is not installed/proven |
| `HerMe-Studio-Logon` | `NotFound` | Logon recovery is not installed/proven |
| Tailscale Serve | `No serve config` | Intended tailnet URLs are not live |
| Pinokio GUI, S24 Ultra, actual reboot | Not observed | No success claim is permitted |

## Recovery sequence

### 1. Preserve configuration and inspect the port collision

The owner-supplied source is
`C:\Users\joshi\OneDrive\Desktop\.env.txt`. Do not display it. If runtime import
is needed, import only the two supported hosted-gateway keys while preserving or
generating local owner/session secrets:

```powershell
.\scripts\import-local-env.ps1 `
  -SourcePath 'C:\Users\joshi\OneDrive\Desktop\.env.txt' `
  -DestinationPath "$env:LOCALAPPDATA\HerMeStudio\studio.env"
```

Only `OMNIROUTE_API_KEY` and `CHEAPER_INFERENCE_API_KEY` are imported. The
OneDrive file is not a boot dependency.

Re-resolve the current port owner; never reuse an old PID blindly:

```powershell
$listeners = Get-NetTCPConnection -LocalPort 3101 -State Listen -ErrorAction SilentlyContinue
$listeners | ForEach-Object {
  Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)" |
    Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine
}
```

If the listener is unrelated, leave it running and obtain the owner’s explicit
decision about that identified process. Do not work around the collision by
silently moving Her-Me to another port: the reviewed defaults and intended
Tailscale mapping use 3101.

### 2. Start and verify the ordered local stack

From the repository root:

```powershell
npm --prefix app ci
.\scripts\studio-boot.ps1 -DryRun -NoBrowser
.\scripts\studio-boot.ps1 -Build
```

The required order is Ollama 11434, OmniRoute 20128, Python compute 4311, then
Express 3101. Every listener must be literal-loopback-only and every health
response must match `docs/STUDIO-BOOT.md`. The launcher must fail closed rather
than taking a port from an existing owner.

For local narration only:

```powershell
.\scripts\install-local-tts.ps1
& "$env:LOCALAPPDATA\HerMeStudio\venvs\tts\Scripts\python.exe" .\scripts\verify-local-tts.py
```

The narration verifier blocks sockets and writes synthetic WAVs only to ignored
`outputs/tts-verification`.

### 3. Register recovery only after boot checks pass

```powershell
.\scripts\studio-startup.ps1 -AtBoot -NoBrowser -WithPinokio
```

The owner must approve any visible UAC prompt. Registration starts selected
tasks immediately but is not itself proof. Inspect both definitions, execute the
registered tasks directly, and observe their actual session/process behavior:

```powershell
Get-ScheduledTask -TaskName HerMe-Studio-Logon,HerMe-Studio-Boot -ErrorAction SilentlyContinue
.\scripts\verify-startup-recovery.ps1
```

Boot recovery is core-only, elevated S4U, with no stored password. Logon recovery
uses the interactive limited token and owns optional GUI launching. Pinokio,
ComfyUI, Freebuff, and browser launching are logon-only choices. Freebuff is
never an adult provider.

### 4. Complete Tailscale with the owner

Owner enablement route:
https://login.tailscale.com/f/serve?node=ntk8RinLF521CNTRL

The owner must sign in directly. Read, archive, and compare the live ACL before
merging `scripts/tailscale-hermes-policy.hujson`; preserve every unrelated rule.
The proposed fragment grants only `youandinotai@github` access to
`tag:hermes-server` on ports 443 and 8443. Assign only that tag to this
workstation.

After Serve is enabled, add only:

- HTTPS 443 → `http://127.0.0.1:3101`
- HTTPS 8443 → `http://127.0.0.1:20128`

If `tailscale` is not on PATH, use
`& 'C:\Program Files\Tailscale\tailscale.exe' ...`. Confirm Serve status and
confirm Funnel remains disabled. Intended owner-only URLs:

- `https://studio-4070ti.tail58b3ed.ts.net/`
- `https://studio-4070ti.tail58b3ed.ts.net:8443/`

Do not call them live until the owner’s phone actually reaches them through the
tailnet and completes the normal 21+/owner authentication flow.

### 5. Run final live verification and owner observation

After the owner authorizes the verifier’s provider activation/restoration and
Tailscale checks:

```powershell
.\scripts\verify-private-deployment.ps1
```

Never paste its runtime environment into logs or chat. Then observe Pinokio’s
real GUI/session if enabled, test the owner’s S24 Ultra, and perform an actual
reboot. A local `-Once` smoke test, direct registered-task execution, phone
access, and reboot are separate evidence levels.

## Verification baseline

Fresh verification of the implementation baseline produced:

- Python: 213 passed, 1 deselected, 32 subtests passed.
- Node server: 73 passed, 1 skipped.
- Frontend behavior: 11 passed.
- Production build: passed, 54 modules; existing large-chunk warning remains.

The unexcluded Python and Node runs each had exactly one failure caused by the
existing unrecognized 3101 listener. These exclusions must not hide a product
failure. Once the collision is legitimately resolved, rerun the complete suites
without those exclusions.

The full Python suite uses the ignored pinned scratch target documented in
`README.md`: `mcp==2.3.0` and `pywin32==311`, with global `python -m pytest` and
the required `PYTHONPATH` entries. Do not add MCP to Kokoro’s runtime requirements
or use a launcher that changes process identity.

## Accepted/deferred items

- `Start-OmniRoute` resolves Node before honoring `-NoOmniRoute`; a Node-absent
  `-NoOmniRoute -DryRun` can fail. Future correction: resolve Node lazily after
  the disabled guard and add a no-Node regression. This is Minor and does not
  justify weakening listener checks.
- Browser-level narration request sharing across multiple buttons/lane switches
  remains unverified; helper behavior is tested.
- The existing large frontend chunk warning remains accepted technical debt.
- Lag-free simultaneous large-model, motion, and 3D residency is not claimed.
  Keep Kokoro on CPU and motion serialized. The selected writer’s 4096-context
  benchmark was 2.480 seconds / 157.34 tokens/s / 2.6 GB / 100% GPU; its default
  large-context run was 17.976 seconds / 38.96 tokens/s.
- Voice cloning, biometric identification, broader training-data provenance,
  commerce, and optional ComfyUI/Freebuff deployment are outside this handoff.

## Evidence map

- `README.md` — operator setup, runtime env, tests, and current access limits.
- `docs/STUDIO-BOOT.md` — ordered startup, recovery, Tailscale, and troubleshooting.
- `docs/SETUP-PROVIDER-AUTH.md` — provider/model and lane configuration.
- `docs/superpowers/specs/2026-12-16-private-omniroute-startup-design.md` — design.
- `docs/superpowers/plans/2026-12-16-full-local-deployment.md` — implementation plan.
- `.superpowers/sdd/2026-12-16-full-local-deployment/progress.md` — authoritative
  recovery ledger and controller rulings; preserve it.
- `.superpowers/sdd/2026-12-16-full-local-deployment/final-fix-report.md` — final
  fix evidence and historical pre-publication status.
- `.superpowers/sdd/2026-12-16-full-local-deployment/final-review-findings.md` —
  original whole-branch findings.

## Definition of done

Report “100% deployed” only when all of these are freshly observed:

1. Her-Me health passes on literal `127.0.0.1:3101` with a recognized listener.
2. All four ordered services are healthy and loopback-only.
3. Both scheduled tasks exist in valid states and direct execution is observed.
4. Tailscale policy/tag/Serve are merged safely, Funnel is off, and the full
   private verifier passes including the previous Tailscale/8443 failures.
5. Owner authentication and wrong-key/header protections still fail closed.
6. Pinokio GUI behavior is observed if enabled.
7. The owner’s phone accesses the intended private URLs successfully.
8. An actual reboot demonstrates recovery without storing a password or weakening
   Windows security.

Until then, report **code published; live deployment blocked/pending**, with the
exact failed or unobserved step. Never substitute a successful build or loopback
health check for owner-observed tailnet or reboot evidence.
