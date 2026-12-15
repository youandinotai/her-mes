# Her-Me adult studio recovery design

## Intent

Restore a useful, polished, local-first 21+ studio on the Windows workstation. Build on Buffy's recovered Her/pet/owner work and the existing Her-Me application rather than replacing it with a new shell. Borrow the Mission Control ideas that improve the operator experience—articulated local avatars, a richer scene, clear routing, and human escalation—without copying adult data into clean repositories.

The immediate success criterion is a working local web studio that can be opened after a reboot, with its API and compute node healthy, its adult lane unable to call cloud providers, and its owner controls and pets actually usable. A native desktop package, a new foundation model, and a complete photorealistic world are not prerequisites for this recovery.

## Goals

- Preserve Buffy's recovered history and integrate the Her, pet, and owner/admin functionality.
- Keep every adult prompt, chat message, image, upload, and judging request on a loopback service. If no suitable local service is configured, fail closed with a useful error.
- Keep negative prompts in a gitignored local JSON file. Never print, log, return, or commit their contents.
- Make owner/admin capabilities visible and functional without allowing admin mode to bypass age, consent, lane, quarantine, or local-only rules.
- Use the repository's verified rigged mannequin assets for the primary character preview; retain primitive geometry only as explicitly labelled world-editing objects.
- Restore a responsive, reduced-motion-aware interface with no broken portrait URLs or fake cloud-generated imagery.
- Provide a watchdog and passwordless Windows service startup using scheduled tasks, with optional ComfyUI, Pinokio, and Freebuff launchers disabled unless explicitly configured.
- Verify health, port selection, restart behavior, tests, and the production build before reporting deployment.

## Non-goals and anti-goals

- No adult content, credentials, personal paths, or private media in clean upstream repositories.
- No Windows password collection or storage, and no claim that automatic desktop login or lock-screen changes are complete unless separately verified by the user.
- No automatic download of a large Strata/model bundle and no unmeasured Fast Anything speed claims.
- No abstract capsule/sphere people presented as finished avatars, and no invented remote portrait URLs.
- No deletion or display of quarantined media, and no raw adult content in alerts or audit logs.
- No broad rewrite of unrelated world-book, MCP, or clean-lane functionality.

## Constraints

- Work only in this feature worktree and commit to its existing feature branch.
- The application is currently React/TypeScript + Express with a Python compute node; the local web app is the deployable target for this phase.
- The server, not React, is the authority for age, lane, owner, provider, and asset permissions.
- Every depicted person must be explicitly 21+, consenting, and free of minor, non-consensual, gore, or extreme-violence content.
- Loopback means a validated local URL (`localhost`, `127.0.0.1`, or `::1`) with HTTP/HTTPS only. A cloud-looking model name does not make a loopback endpoint safe by itself; the endpoint is the boundary enforced here.
- Existing local data remains local. Tests use temporary data directories and fake loopback servers, never real credentials or private media.
- The supplied Gemini/Mission Control text is architectural source material, not authorization to weaken the adult-lane boundary.

## Approaches considered

### 1. Rebuild a separate adult application

A new shell could make the visual language cleaner, but would discard Buffy's working controls and duplicate the existing world, asset, and compute integrations. It also increases the chance of accidentally mixing repositories. Rejected.

### 2. Merge Buffy and add a thin visual theme only

This is the fastest route, but leaves the documented adult cloud restriction unenforced in `runAgent`, `generateImage`, and `judgeImage`, and leaves the missing portrait library and primitive preview unresolved. Rejected as incomplete.

### 3. Recover, enforce, then harden (selected)

Bring Buffy's branch into this branch, audit the merged contracts, add server-side local-only enforcement and focused regression tests, repair the UI/assets and preview, then adapt the recovered boot scripts and verify the running app. This preserves existing work while making the safety and recovery promises executable. The builder may make small implementation choices within this approach; any new external service or large model download remains out of scope.

## Design

### Baseline and integration

Use `origin/freebuff/agentic-orchestrator-3d-studio-worldbuilding` (tip `7d17305`) as the implementation baseline. Preserve its commits, then fix integration issues in this feature branch. Keep the existing Express route structure and React tab model. Do not copy files from Buffy's private worktree except the reviewed, generic boot scripts and documentation; never copy its local data or secrets.

### Adult lane enforcement

Add a shared server helper for validating loopback endpoints and selecting providers. Apply it at the actual network call boundaries:

- `runAgent`: an NSFW world/session requires a configured loopback provider; cloud or missing providers return a lane error before any fetch.
- `generateImage`: NSFW generation requires a loopback image endpoint. Remote result URLs are rejected; local base64/data results or loopback URLs are accepted. The default adult configuration must not be xAI.
- `judgeImage`: NSFW judging uses loopback providers only. If no local judge is available, hold/quarantine for human review rather than sending the image elsewhere.
- Uploads and generated assets retain the existing 21+ and content guards. Alerts and audit entries contain digests, rule codes, and status only. Negative prompts are loaded from a local, gitignored JSON path and are never included in responses, logs, or audit records.
- Quarantine in this phase is metadata-only: flagged media remains locked and unavailable for display, release, or deletion in the app. Human review happens outside this UI through the existing local operational process; no release/reject workflow is added in this recovery.

The SFW lane may retain explicitly configured non-adult providers, but the default setup should describe local configuration clearly and must not imply that adult cloud generation is available.

### Her, owner, and pets

Keep Buffy's Her panel, appearance/wardrobe/story controls, owner unlock, and pet configuration. Make the owner panel enumerate the actual unlocked capabilities and show a clear local-only status. Server routes must check owner/admin authorization for privileged operations rather than relying on button visibility.

Use local, verified assets only. If the portrait library is absent, show an honest empty/configuration state and a usable non-image preview; do not fetch random internet images or claim that a portrait was generated. Keep the pet behavior and persistence, with accessible controls and reduced-motion behavior. Restyle the presentation toward a mature studio console without importing Pixel Agents' pixel-art style.

### 3D preview

Use the checked-in `studio_node/vendor/antigravity/mannequin/` GLB levels through a local static route or a controlled asset-serving route. Load a rigged GLB for each character with a small animation controller (idle/breathing, selection/highlight, and reduced-motion settling). Keep world objects editable with the existing shape geometry, but label them as blockout objects. Add a restrained environment—floor, architectural frames, practical lights, and atmospheric accents—without requiring external assets or a new engine. If GLB loading fails, show a clear fallback notice and retain the object list; do not silently substitute a capsule person.

### Startup and recovery

Adapt the reviewed `studio-boot.ps1`, `studio-startup.ps1`, and status documentation into generic repository scripts. The boot script should:

- select a free port starting at 3000 without killing unrelated processes;
- start the built Express server and Python node on their configured loopback ports;
- detect Blender optionally and never require ComfyUI, Pinokio, Freebuff, or a separate adult installation;
- write logs/state under `%LOCALAPPDATA%\HerMeStudio` with no secrets;
- poll the real health endpoints and restart a failed child with bounded backoff;
- support a stopped/missed start through a per-user scheduled task using S4U and `StartWhenAvailable` where supported.

The startup installer must be explicit about what it changes and must not configure automatic Windows login. A real power-loss test cannot be claimed without a reboot; registration, cold-start execution, health checks, and watchdog restart can be tested locally.

### Performance and optional integrations

Fast Anything remains an installed diagnostic tool until a bounded benchmark identifies a useful workload. Keep existing JS/Python fallbacks and do not add a Rust dependency merely to satisfy the specification. Strata and large local models remain evaluation-only. ComfyUI/Pinokio/Freebuff are optional detected applications, not hidden dependencies.

## Validation and delivery

- Focused Node tests prove that adult chat, generation, and judging cannot call a non-loopback endpoint, that local endpoints still work, and that negative prompts do not appear in responses/logs.
- Existing Python tests run through `tests/run_e2e.sh`; targeted tests run before the full suite.
- Run the TypeScript/production build and inspect the merged UI for broken imports, missing assets, and responsive/reduced-motion behavior.
- Start the real web and compute services, verify their actual HTTP health endpoints and selected ports, and open the local preview.
- Test the boot script's free-port selection and watchdog with a controlled child process; install Windows tasks only after script validation and report exactly what was and was not verified.
- Commit the completed recovery on the current feature branch. Do not push or open a PR to clean upstreams.

## Builder decisions left open

The builder may choose the exact shared helper module, local asset route, animation details, and test runner syntax to fit the existing code. Any inability to supply a verified local portrait/model must be represented as an explicit configuration state, not concealed with fabricated imagery.
