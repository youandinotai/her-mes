# Full Local Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deploy Her-Me with private tailnet access, automatic local service recovery, a dedicated local-only adult model route, two local female narration voices, and production image/MP4 conversion without exposing private traffic or credentials.

**Architecture:** Keep the existing Express and Python applications. Add small focused adapters for lane-specific provider selection, Kokoro-ONNX narration, and DANCE motion jobs; extend the current PowerShell watchdog and pending-artifact flow. Backends remain on literal loopback addresses, with only Her-Me and OmniRoute published through authenticated Tailscale Serve.

**Tech Stack:** Node 26/Express, React/TypeScript/Vite, Python 3.12, PowerShell 5.1, Kokoro-ONNX, existing DANCE/MocapAnything environment, Ollama, OmniRoute 3.8.55, Tailscale 1.106.6.

**Spec:** `docs/superpowers/specs/2026-12-16-private-omniroute-startup-design.md`

## Global Constraints

- Current scope is personal, single-admin, and pre-commercial for the owner's house/phone only. No customers, shipping, payments, commerce, multi-tenancy, or paywalls; all admin features remain visible to the owner.
- Use literal `127.0.0.1`, never `localhost`, T5500, or `192.168.*`, for this node's backend URLs.
- Adult text, images, video, negative prompts, narration, and derived features never leave the local machine; no hosted fallback.
- Never print, commit, or place secrets in command lines, logs, test fixtures, or chat. The real env is `%LOCALAPPDATA%\HerMeStudio\studio.env`.
- Bind private backends to loopback. Publish only Her-Me on tailnet HTTPS 443 and OmniRoute on 8443; never enable Funnel.
- Preserve SFW provider behavior. `hermes-local-nsfw` is adult-only, never a global/auto route.
- Cheaper Inference and every other hosted provider are SFW-only, including models advertised as uncensored. A loopback OmniRoute URL alone never proves local execution or NSFW eligibility.
- The World/Lorebook creator uses guided genre/dynamics/vibe chips, with lane choices ordered NSFW then SFW, while retaining the 21+ gate. Never copy the screenshot's under-18 option, prices, discounts, or traffic claims.
- Interactive NSFW writing uses a benchmarked local text model sized for the available VRAM; larger models may use slower RAM offload. Keep narration on CPU and motion conversion serialized rather than claiming lag-free simultaneous GPU workloads.
- Do not enable remote MCP until authentication, scope enforcement, and wrong-scope rejection are all demonstrated.
- Do not weaken Windows sign-in, lock screen, UAC, or application authentication. GUI applications start only after sign-in.
- Do not terminate or adopt unrecognized processes. Use bounded startup and restart attempts.
- Preserve every repository branch, commit, file, history item, and retained artifact. Archive instead of deleting; push only `HEAD:main`.
- Do not commit private media, generated narration, checkpoints, spike outputs, real env files, or local paths containing private filenames.
- Motion output is Bear-rigged and chunk-separated; do not claim human retargeting, seamless stitching, or visual-quality approval.
- Do not reboot or claim phone-side success without the corresponding observed check.

## Review Focus

- **Hosted adult fallback:** an adult request with missing local configuration must fail rather than use the SFW provider; Task 2 tests `NO_ADULT_PROVIDER` and a cloud-spy endpoint receiving zero calls.
- **Hosted provider behind loopback:** a hosted/SFW-only provider or combo at `127.0.0.1:20128` must remain ineligible for NSFW; Task 5 tests explicit execution/lane metadata and per-world routing.
- **Proxy-derived owner access:** a Serve request with forwarding headers must not become admin; Task 7 verifies age gate, no implicit admin, and explicit owner-key unlock through the HTTPS URL.
- **Partial motion output:** a failed chunk or non-finite pose must not produce a releasable success; Task 4 tests incomplete frame accounting and invalid numeric output.
- **Secret leakage during recovery:** startup/env imports must not echo values or depend on OneDrive; Tasks 1 and 7 test redaction, the two-key allowlist, and boot with the source path absent.
- **Port-owner confusion:** a healthy-looking but unrecognized listener must not be adopted or killed; Task 6 tests bounded refusal and no dependent startup.

---

### Task 1: Private runtime environment and literal loopback defaults

**Files:**
- Create: `.env.example`
- Create: `scripts/studio-env.ps1`
- Create: `scripts/import-local-env.ps1`
- Modify: `app/server/index.mjs`, `app/server/studioNode.mjs`, `studio_node/server.py`, `scripts/studio-boot.ps1`
- Test: `tests/test_startup_scripts.py`, `app/server/env.test.mjs`

**Interfaces:**
- Produces: `Read-HerMeEnv -Path <string>` returning a hashtable without logging values.
- Produces: `Import-HerMeEnv -SourcePath <string> -DestinationPath <string>` importing only `OMNIROUTE_API_KEY`, generating missing `HM_ADMIN_KEY`/`STUDIO_TOKEN`, and setting owner-only ACLs.
- Produces env defaults: `PORT=3101`, `STUDIO_PORT=4311`, `STUDIO_NODE_URL=http://127.0.0.1:4311`, `OMNIROUTE_URL=http://127.0.0.1:20128`, `OLLAMA_URL=http://127.0.0.1:11434`, `HOSTNAME=127.0.0.1`.

- [ ] **Step 1: Write failing env/address tests**
  - Assert `.env.example` contains placeholders only and literal loopback URLs.
  - Assert the importer ignores unrelated cloud keys and negative prompts, generates missing local secrets, emits no values, and preserves the source.
  - Assert application defaults contain no `localhost` backend and no LAN bind unless an explicitly documented unsafe override is used.
- [ ] **Step 2: Run focused tests and confirm failure**
  - Run: `python -m pytest tests/test_startup_scripts.py -q` and `node --test app/server/env.test.mjs`.
  - Expected: missing env helper/example and stale defaults fail.
- [ ] **Step 3: Implement the env helpers and defaults**
  - Parse simple `NAME=VALUE` lines with .NET/PowerShell, reject invalid names, never log values, and make the destination directory/file owner-only.
  - Dot-source the loader from `studio-boot.ps1`; explicit process environment takes precedence over file values.
  - Replace only relevant product defaults/examples, not third-party reference material.
- [ ] **Step 4: Verify focused tests and a source-independent import**
  - Run the Step 2 commands; then import to a temporary destination, rename the temporary source path, and verify the destination still loads without printing secrets.
  - Expected: all pass; no secret appears in captured output.
- [ ] **Step 5: Commit**
  - `git add .env.example scripts/studio-env.ps1 scripts/import-local-env.ps1 scripts/studio-boot.ps1 app/server/index.mjs app/server/studioNode.mjs studio_node/server.py tests/test_startup_scripts.py app/server/env.test.mjs`
  - `git commit -m "feat: add private runtime environment defaults"`

### Task 2: Dedicated adult provider selection

**Files:**
- Modify: `app/server/store.mjs`, `app/server/index.mjs`, `app/server/assets.mjs`
- Modify: `app/src/api.ts`, `app/src/types.ts`, `app/src/components/SettingsPanel.tsx`
- Test: `app/server/providers.test.mjs`, `app/server/localPolicy.test.mjs`

**Interfaces:**
- Produces stored field: `db.activeAdultProviderId: string | null`, migrated without changing `activeProviderId`.
- Produces API: `POST /api/providers/:id/activate` with `{lane?: 'sfw' | 'nsfw'}`; omitted lane preserves existing SFW activation.
- Produces response fields: `activeAdultProviderId` and per-provider `activeAdult`.
- Produces internal selection: adult chat and adult judging use only `activeAdultProviderId`; SFW paths retain current judge/provider selection.
- Produces client: `api.activateProvider(id, lane = 'sfw')`.

- [ ] **Step 1: Write failing lane-selection tests**
  - Configure a cloud-spy SFW provider and a local fake adult provider; prove adult chat calls only the local fake and SFW chat retains its prior route.
  - Prove missing adult selection returns `NO_ADULT_PROVIDER`, cloud adult activation is rejected, deleting the adult provider clears only adult selection, and adult judges cannot fall back to cloud.
- [ ] **Step 2: Run tests and confirm failure**
  - Run: `node --test app/server/providers.test.mjs app/server/localPolicy.test.mjs`.
  - Expected: adult selection field/route is absent.
- [ ] **Step 3: Implement migration, server selection, and settings controls**
  - Validate adult activation with `assertLocalProvider`; keep provider CRUD owner-only.
  - Add a clearly labeled `Use for adult 21+` control and `Adult local` badge without removing the normal SFW activation control.
- [ ] **Step 4: Run provider tests and frontend build**
  - Run: `node --test app/server/providers.test.mjs app/server/localPolicy.test.mjs` and `npm run build` in `app`.
  - Expected: all pass.
- [ ] **Step 5: Commit**
  - `git add app/server/store.mjs app/server/index.mjs app/server/assets.mjs app/server/providers.test.mjs app/server/localPolicy.test.mjs app/src/api.ts app/src/types.ts app/src/components/SettingsPanel.tsx`
  - `git commit -m "feat: isolate adult provider routing"`

### Task 3: Two local female narration voices

**Files:**
- Create: `studio_node/tts.py`, `studio_node/requirements.txt`, `scripts/install-local-tts.ps1`, `scripts/verify-local-tts.py`
- Modify: `studio_node/server.py`, `app/server/studioNode.mjs`, `app/server/index.mjs`, `scripts/studio-boot.ps1`
- Modify: `app/src/api.ts`, `app/src/types.ts`, `app/src/components/WorldBook.tsx`
- Create: `app/src/components/NarrationButton.tsx`
- Test: `tests/test_tts.py`, `app/server/narration.test.mjs`

**Interfaces:**
- Produces Python: `GET /tts/voices` -> `{voices: [{id, label, language, gender}]}` and `POST /tts` with `{text, voiceId}` -> WAV bytes.
- Produces Node: `listNarrationVoices(lane)` and `synthesizeNarration({text, voiceId, lane}) -> {buffer, mime, voiceId}` in `studioNode.mjs`.
- Produces app API: `GET /api/narration/voices`; `POST /api/narration` accepts `{worldId, entityKind?: 'lore'|'characters'|'quests', entityId?: string, text?: string, voiceId}` and returns `{audioBase64, mime: 'audio/wav', voiceId}`.
- Produces voice IDs: `af_heart` and `af_bella`; maximum narration input is 12,000 characters.
- Pins `kokoro-onnx==0.6.1` and official `model-files-v1.1` assets `kokoro-v1.0.onnx` / `voices-v1.0.bin` from `https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/`.
- Produces UI: `NarrationButton` loads voices, generates an in-memory blob, toggles play/stop, and revokes object URLs.

- [ ] **Step 1: Write failing fake-engine and API tests**
  - Validate WAV output, empty/oversized text, unknown voice, missing model, lane lock, entity ownership, and zero hosted calls for adult text.
  - Assert both voice IDs are advertised and two fake presets produce distinct outputs.
- [ ] **Step 2: Run tests and confirm failure**
  - Run: `python -m pytest tests/test_tts.py -q` and `node --test app/server/narration.test.mjs`.
  - Expected: narration module/endpoints are absent.
- [ ] **Step 3: Implement Kokoro adapter and app/API/UI integration**
  - Keep Kokoro on CPU and load the model lazily; use official release assets under `%LOCALAPPDATA%\HerMeStudio\models\tts`.
  - Reuse `fetchWithLane` and existing world/lane/content guards. Return audio in memory only; do not log text/audio.
- [ ] **Step 4: Install and verify the real local voices**
  - Run the pinned installer, then `python scripts/verify-local-tts.py` with non-private test text.
  - Expected: two valid, non-silent, distinct WAV files in ignored local verification output; no network inference call and no VRAM requirement.
- [ ] **Step 5: Run focused tests and build**
  - Run the Step 2 commands plus `npm run build` in `app`.
  - Expected: all pass.
- [ ] **Step 6: Commit**
  - `git add studio_node/tts.py studio_node/requirements.txt studio_node/server.py scripts/install-local-tts.ps1 scripts/verify-local-tts.py scripts/studio-boot.ps1 app/server/studioNode.mjs app/server/index.mjs app/server/narration.test.mjs app/src/api.ts app/src/types.ts app/src/components/WorldBook.tsx app/src/components/NarrationButton.tsx tests/test_tts.py`
  - `git commit -m "feat: add local female lore narration"`

### Task 4: Production image and MP4 motion conversion

**Files:**
- Create: `studio_node/mocap.py`, `scripts/verify-motion-product.py`
- Modify: `studio_node/convert.py`, `studio_node/server.py`, `app/server/studioNode.mjs`, `app/server/index.mjs`
- Modify: `app/src/api.ts`, `app/src/types.ts`, `app/src/components/NodePanel.tsx`
- Test: `tests/test_convert.py`, `tests/test_studio_server.py`, `app/server/conversion.test.mjs`

**Interfaces:**
- Extends convert options: `{mode?: 'card' | 'motion', chunkFrames?: 128, device?: 'cuda'|'cpu'}`; default remains `card`.
- Produces `motion_glb` through the existing job runner and pending-artifact store; motion submission returns HTTP 202 with the existing `StudioJob` shape.
- Produces Python adapter: `run_motion_conversion(input_path, output_dir, chunk_frames=128, device='cuda', dino_batch_size=1, progress_callback=None) -> dict`.
- Produces validation: complete decoded-frame accounting, finite arrays, non-empty BVH, and animated mesh/skeleton GLBs before success.
- Corrects request-body error text to match the actual 48 MiB limit.

- [ ] **Step 1: Write failing conversion/job tests**
  - Cover default card compatibility, motion 202 polling, unsupported input, incomplete chunks, non-finite arrays, missing checkpoints, bounded concurrency, private-path redaction, pending outputs, and explicit release.
  - Cover forced-same-time mixed-lane submissions, actual DINO batch behavior, malformed glTF accessors/BIN/skin relationships and unrelated-rig animation, malformed BVH hierarchy/channels/frame-time/row widths, hung descendants including leader-exit escalation, restart before release for done/failed/partial/malformed jobs, early decoded-resource cancellation and streaming bounds, exact manifest/artifact reconciliation, 19/20/32-chunk release, and remote/redirect SFW motion rejection.
- [ ] **Step 2: Run tests and confirm failure**
  - Run: `python -m pytest tests/test_convert.py tests/test_studio_server.py -q` and `node --test app/server/conversion.test.mjs`.
  - Expected: motion mode/job support is absent.
- [ ] **Step 3: Implement the bounded adapter and product wiring**
  - Reuse the existing ignored DANCE checkout/environment; commit a reproducible compatibility patch/setup record and validate runtime capabilities. Do not vendor checkpoints or spike data.
  - Run one motion job at a time with collision-resistant immutable job/lane context, bounded owned-process/descendant lifetime, bounded decoded/artifact/log resources, and released GPU stages.
  - Persist atomic release eligibility across restart; unknown/failed/partial outputs fail closed. Require loopback and reject redirects for motion in both lanes.
  - Reuse existing conversion output/lane/release helpers. Add motion mode and job progress to the current converter UI with the Bear/chunk limitation visible.
- [ ] **Step 4: Run focused tests and build**
  - Run the Step 2 commands and `npm run build` in `app`.
  - Expected: all pass.
- [ ] **Step 5: Verify the real local product path**
  - Run `scripts/verify-motion-product.py` against the shortest already-supplied private clip without printing its path, frames, or outputs.
  - Expected: product job completes, all frames are accounted for, GLB validation passes, artifacts remain pending until explicit release, and no upload occurs.
- [ ] **Step 6: Commit**
  - `git add studio_node/mocap.py studio_node/convert.py studio_node/server.py scripts/verify-motion-product.py app/server/studioNode.mjs app/server/index.mjs app/server/conversion.test.mjs app/src/api.ts app/src/types.ts app/src/components/NodePanel.tsx tests/test_convert.py tests/test_studio_server.py`
  - `git commit -m "feat: productionize local motion conversion"`

### Task 5: Guided World/Lorebook creator and provider capabilities

**Files:**
- Create: `app/src/components/WorldCreator.tsx`, `app/src/worldCreation.ts`, `app/src/worldCreation.test.ts`, `app/server/worldCreation.test.mjs`
- Modify: `app/server/store.mjs`, `app/server/index.mjs`, `app/server/providers.test.mjs`, `app/server/localPolicy.test.mjs`
- Modify: `app/src/App.tsx`, `app/src/api.ts`, `app/src/types.ts`, `app/src/her.css`, `app/src/styles.css`, `app/src/components/SettingsPanel.tsx`

**Interfaces:**
- Extends `Provider` with `execution: 'local' | 'hosted'` and `allowedLanes: Lane[]`. Existing providers migrate to hosted/SFW-only by default; only explicitly verified local routes receive `execution: 'local'` and both lanes.
- Extends `World` with optional `providerId: string | null`, `model: string`, `dynamics: string[]`, and `vibes: string[]`. Existing worlds retain active-provider fallback; an explicit stale/invalid NSFW selection fails closed.
- Extends world creation with `{providerId?: string | null, model?: string, dynamics?: string[], vibes?: string[]}`. Chat uses an explicit world provider/model subject to the same lane enforcement.
- Produces pure UI helpers for ordered lane options, grouped chip options/toggling, and provider filtering. Live models come from the existing provider test/model endpoint, not screenshot data.

- [ ] **Step 1: Write failing server and UI-helper tests**
  - Prove a hosted provider at `127.0.0.1:20128` is rejected for NSFW, explicit local metadata is required, per-world provider/model selection is honored, stale adult selections fail closed, and invalid activation lane values return HTTP 400.
  - Prove lane options are exactly NSFW then SFW, chips toggle within their groups, hosted providers are excluded from NSFW, SFW retains local and hosted choices, and no under-18 option exists.
- [ ] **Step 2: Run tests and confirm failure**
  - Run: `node --test app/server/providers.test.mjs app/server/localPolicy.test.mjs app/server/worldCreation.test.mjs` and `node --test app/src/worldCreation.test.ts`.
  - Expected: capability metadata, guided creator helpers, and per-world routing are absent.
- [ ] **Step 3: Implement fail-closed provider/world routing**
  - Add migration, API validation, and server enforcement. Never infer local execution from loopback alone; never fall back to hosted/SFW for an invalid adult selection.
- [ ] **Step 4: Implement the responsive guided creator**
  - Add grouped genre/world, dynamics/trope, and vibe/personality chips; NSFW-first/SFW-second lane selection; configured-provider filtering; live model loading/empty/error states; and explicit SFW-cloud/local labels.
  - Preserve the 21+ gate, omit screenshot prices/traffic/discounts and under-18 choices, and replace the directly related outdated paid/pet copy with personal single-admin/no-paywall wording.
- [ ] **Step 5: Run focused suites and production build**
  - Run the Step 2 commands, the complete Node server suite, and `npm run build` in `app`.
  - Expected: all pass.
- [ ] **Step 6: Verify the creator in the browser**
  - Use non-private fixture text to verify chip selection, lane ordering, provider/model states, NSFW hosted rejection, and desktop/mobile layout. Do not send NSFW content to a hosted provider.
  - Expected: visible behavior matches the tests and no screenshot-only claims appear.
- [ ] **Step 7: Commit**
  - `git add app/server/store.mjs app/server/index.mjs app/server/providers.test.mjs app/server/localPolicy.test.mjs app/server/worldCreation.test.mjs app/src/App.tsx app/src/api.ts app/src/types.ts app/src/her.css app/src/styles.css app/src/components/SettingsPanel.tsx app/src/components/WorldCreator.tsx app/src/worldCreation.ts app/src/worldCreation.test.ts`
  - `git commit -m "feat: add guided world and lorebook creator"`

### Task 6: Ordered startup, recovery, and optional desktop launch

**Files:**
- Modify: `scripts/studio-boot.ps1`, `scripts/studio-startup.ps1`, `tests/test_startup_scripts.py`
- Create: `scripts/verify-startup-recovery.ps1`

**Interfaces:**
- Consumes Task 1 env loader and Task 3 compute environment.
- Produces ordered health gates: Ollama `http://127.0.0.1:11434/api/tags`, OmniRoute `http://127.0.0.1:20128/api/health`, Python `http://127.0.0.1:4311/health`, Express `http://127.0.0.1:3101/api/health`.
- Produces startup options for OmniRoute/Ollama enabled by default and optional Pinokio/Comfy/Freebuff after interactive sign-in.
- Produces verification output containing only non-secret status, ports, task names, and bounded retry results.

- [ ] **Step 1: Write failing startup tests**
  - Use fake services/processes to prove dependency order, env loading, loopback enforcement, missing optional apps, bounded retries, and refusal to adopt/kill an unknown listener.
- [ ] **Step 2: Run tests and confirm failure**
  - Run: `python -m pytest tests/test_startup_scripts.py -q`.
  - Expected: OmniRoute/Ollama gates and recovery verification are absent.
- [ ] **Step 3: Implement startup integration**
  - Start only recognized missing executables, explicitly set OmniRoute `HOSTNAME=127.0.0.1`, load the private env before children, and retain bounded watchdog behavior.
  - Register core boot recovery with S4U/no stored password through visible elevation; register GUI recovery only at logon.
- [ ] **Step 4: Verify scripts and direct task execution**
  - Run the focused suite and `scripts/verify-startup-recovery.ps1`; execute registered tasks directly and simulate stopped owned children.
  - Expected: cold-start and watchdog health pass without a reboot; unknown processes remain untouched.
- [ ] **Step 5: Commit**
  - `git add scripts/studio-boot.ps1 scripts/studio-startup.ps1 scripts/verify-startup-recovery.ps1 tests/test_startup_scripts.py`
  - `git commit -m "feat: recover complete local studio stack"`

### Task 7: Live OmniRoute, Tailscale, and Pinokio deployment

**Files:**
- Create: `scripts/configure-omniroute.ps1`, `scripts/tailscale-hermes-policy.hujson`, `scripts/verify-private-deployment.ps1`
- Modify: `scripts/import-local-env.ps1`, `scripts/studio-env.ps1`, `.env.example`, `tests/test_startup_scripts.py`
- Test: `tests/test_private_deployment.py`

**Interfaces:**
- Consumes only the owner-supplied `OMNIROUTE_API_KEY` and `CHEAPER_INFERENCE_API_KEY` from the private runtime env; all other Desktop env values remain unimported.
- Produces OmniRoute provider `hermes-local-ollama` with base URL `http://127.0.0.1:11434/v1` and adult-only combo `hermes-local-nsfw` using priority strategy and verified local models only.
- Produces an SFW-only Cheaper Inference provider using `https://api.cheaperinference.com/v1`; it must never enter the adult combo or satisfy adult activation.
- Produces Serve routes: HTTPS 443 -> `http://127.0.0.1:3101`, HTTPS 8443 -> `http://127.0.0.1:20128`.
- Produces non-secret verification JSON/status for listeners, health, model execution, route composition, authentication, optional app versions, and measured text-generation performance.

- [ ] **Step 1: Write failing configuration/policy tests**
  - Validate dry-run provider/combo payloads, no hosted adult route, no wildcard grant/Funnel/root SSH, allowed 443/8443, denied direct backend ports, and redacted verification output.
  - Prove the env importer allowlists exactly `OMNIROUTE_API_KEY` and `CHEAPER_INFERENCE_API_KEY`, preserves existing local secrets, never prints values, and ignores every other source variable.
- [ ] **Step 2: Run tests and confirm failure**
  - Run: `python -m pytest tests/test_private_deployment.py -q`.
  - Expected: deployment helpers/policy are absent.
- [ ] **Step 3: Implement idempotent supported CLI/API setup**
  - Archive current configuration locally before changes, compare live Tailscale policy before applying, and preserve unrelated rules.
  - Never use `tailscale serve reset`; add/update only the two intended routes.
- [ ] **Step 4: Benchmark local writing and configure OmniRoute**
  - Measure free VRAM before loading; run short non-private local requests and inspect running-model state, latency, and tokens/sec. Exclude any model that executes through cloud/proxy and do not benchmark concurrently with motion conversion.
  - Select a small local interactive NSFW writer, label larger RAM-offloaded models as slower, and keep narration on CPU. Do not claim lag-free simultaneous rendering without a successful observed test.
  - Set loopback binding, perform a controlled recognized-process restart, create the local provider/adult combo and SFW-only Cheaper Inference provider, and verify authenticated `/v1/models` plus fail-closed adult routing.
- [ ] **Step 5: Configure private access and install Pinokio**
  - Apply the reviewed tailnet policy through the authenticated admin route, assign only `tag:hermes-server` to this workstation, configure the two Serve routes, and leave Funnel disabled.
  - Install `pinokiocomputer.pinokio` 8.4.1 through WinGet, preserving UAC/installer prompts; record only version/path status and configure logon-only launch.
- [ ] **Step 6: Verify live security boundaries**
  - Run `scripts/verify-private-deployment.ps1`; prove LAN/direct backend exposure is closed, tailnet HTTPS requires age/auth, forwarding does not grant admin, explicit owner unlock works, and remote MCP remains disabled unless all scope tests pass.
  - Ask the owner to observe the S24 Ultra check; do not infer it. Do not reboot without explicit timing approval.
- [ ] **Step 7: Commit**
  - `git add scripts/configure-omniroute.ps1 scripts/tailscale-hermes-policy.hujson scripts/verify-private-deployment.ps1 scripts/import-local-env.ps1 scripts/studio-env.ps1 .env.example tests/test_startup_scripts.py tests/test_private_deployment.py`
  - `git commit -m "feat: deploy private omniroute access"`

### Task 8: Operator documentation and final verification

**Files:**
- Modify: `README.md`, `docs/STUDIO-BOOT.md`, `docs/SETUP-PROVIDER-AUTH.md`, `.env.example`
- Modify: `docs/superpowers/specs/2026-12-16-private-omniroute-startup-design.md`

**Interfaces:**
- Documents exact real env path `%LOCALAPPDATA%\HerMeStudio\studio.env`, placeholder example URL, ports, local URLs, tailnet URLs, startup tasks, narration voices, converter limits, guided creator/provider behavior, measured local performance, and recovery commands.
- States GitHub Secrets are for CI, not this local runtime; no GitHub token is needed.

- [ ] **Step 1: Update operator documentation**
  - Include only verified behavior and clearly separate task-tested recovery from reboot-proven recovery and local HTTPS checks from phone-observed checks.
- [ ] **Step 2: Run the complete relevant verification**
  - Run: `python -m pytest tests -q`, `node --test app/server/*.test.mjs`, `node --test app/src/worldCreation.test.ts`, and `npm run build` in `app`.
  - Run the real TTS, motion, startup, private-deployment, and browser creator/narration verifiers; confirm no secret/private media appears in Git status or logs.
  - Expected: every applicable check passes; any user-only phone/reboot step is explicitly unclaimed.
- [ ] **Step 3: Commit and publish to the single remote main**
  - `git add README.md docs/STUDIO-BOOT.md docs/SETUP-PROVIDER-AUTH.md .env.example docs/superpowers/specs/2026-12-16-private-omniroute-startup-design.md docs/superpowers/plans/2026-12-16-full-local-deployment.md`
  - `git commit -m "docs: publish verified local deployment guide"`
  - `git push origin HEAD:main`
  - Verify local HEAD equals `origin/main`, the worktree is clean, and no branch/file/history was deleted.
- [ ] **Step 4: Deliver the example URL and exact verification boundary**
  - Provide `https://github.com/youandinotai/her-mes/blob/main/.env.example`, the real local env path, tailnet URLs, verified results, and only the remaining owner-observed checks.
