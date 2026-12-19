# Character Sheet integration design

**Status:** proposed; awaiting owner approval before product implementation
**Date:** 2026-12-19
**Working direction:** direct integration of the owner's tested ComfyUI workflow through a sanitized API template

## Intent

Add Character Sheet generation to an existing Her-Me character. The feature uses the owner's tested **Character Sheet - 2026-12-19 13.10** ComfyUI workflow to produce one consistent sheet containing a close-up plus front-three-quarter and back-three-quarter full-body views.

The owner has already run the workflow successfully. Her-Me should preserve that working graph rather than substituting a different image backend or a shape/placeholder generator. The owner delegated the implementation choice with "use how ever you wish"; this document records the recommended direct-integration design for approval.

## Goals

- Generate a sheet for an existing character from **one character photo and zero to five item-reference images**. The tested graph has six `LoadImage` nodes total: `pic0` is the character and `pic1`–`pic5` are item references.
- Preserve the tested optional prompt writer, keep-outfit switch, three-view layout, model files, sampler settings, and fully dressed output behavior.
- Run both SFW and NSFW Character Sheet generation locally. Hosted providers remain available to suitable SFW text features, never as a Character Sheet generation fallback.
- Reuse Her-Me's 21+ gate, prompt guards, lane isolation, input/output image judging, quarantine, audit, and clear-only asset viewing.
- Execute through the existing Studio Node `JobRunner`, so a Character Sheet cannot overlap another Studio Node job such as motion conversion.
- Keep generated output pending and unusable until image review clears it and it is attached to the bound character.
- Recover durable job/output state after a restart without silently repeating GPU work.
- Leave the owner's existing Comfy Desktop instance and tested workflow untouched.

## Non-goals and anti-goals

- No MP4 generation, video-to-motion conversion, avatar retargeting, or changes to the existing motion converter.
- No arbitrary workflow editor, custom-node installer, model downloader, or general-purpose ComfyUI administration UI.
- No hosted image generation or hosted prompt-writer fallback for either lane.
- No automatic explicit-nudity variant. The tested workflow's fully dressed preservation rules remain intact.
- No customer roles, payments, commerce, multi-tenancy, shipping, or paywalls.
- No fake progress percentages, lag-free promise, or unmeasured concurrent-3D performance claim.
- No cancellation that clears or interrupts unrelated ComfyUI work.
- No deletion of the source workflow, private references, generated artifacts, repository history, or retained recovery records.
- No claim that Her-Me can prevent separately launched Desktop ComfyUI, Pinokio, Ollama, Blender, or other processes from using the GPU.

## Constraints and verified facts

### Source workflow

The source is the local UI-format workflow:

`C:\Users\joshi\AppData\Local\Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI\user\default\workflows\Character Sheet - 2026-12-19 13.10.json`

Read-only inspection found 38 nodes and 47 links. The repository must not copy its private image filenames or user-specific prompt. Only a sanitized, parameterized API graph is committed.

The required nodes are built into the installed ComfyUI (`nodes` or `comfy_extras`), including `TextGenerateV2`, `MiniMaxH3ImageConditioning`, `ComfySwitchNode`, `CLIPLoader`, `UNETLoader`, `VAELoader`, `KSampler`, `SaveImage`, and `LoadImage`. No third-party custom node is required by this graph.

The tested generation settings to preserve are:

- Writer CLIP: `qwen3.8_27b_minimax_h3_image_pe_w4a8_gptq.safetensors`, type `minimax`.
- UNET: `minimax_h3_image_pruned_int8_convrot.safetensors`.
- Generation CLIP: `qwen3vl_32b_minimax_h3_int8_convrot.safetensors`.
- VAE: `minimax_h3_image_vae_fp16.safetensors`.
- Conditioning dimensions: 2496×1664.
- Sampler: 8 steps, CFG 1, Euler, simple scheduler, denoise 1.
- Seed: randomized per new job unless the owner explicitly enters a seed for reproducibility.
- Output: PNG through `SaveImage`.
- Prompt writer defaults to off, matching the saved test; keep outfit defaults to off, also matching the saved test.

The graph's dynamic image inputs support omitting unused references. The builder must prune unused `pic1`–`pic5` nodes and their connections rather than inserting blank images that could change conditioning.

### Privacy and local execution

All backend URLs use literal `127.0.0.1`, not `localhost`, a LAN address, T5500, or a hostname alias. Loopback alone is not proof of local inference.

The currently observed Comfy Desktop launch enables assets, agent, manager, and a telemetry feature flag. Her-Me must not submit private work to that process merely because it listens on loopback.

ComfyUI 0.49.3 supports `--offline`, which disables partner/API nodes and applies a restrictive frontend Content-Security-Policy. Its telemetry feature flag defaults to false. The managed launch omits agent, manager, assets, sign-in, and telemetry-enabling flags and uses `--disable-all-custom-nodes` because this graph needs none.

### Performance

The machine has an RTX 4070 Ti with approximately 12 GB VRAM and 64 GB RAM. The workflow's writer and generation models are large and may offload to RAM. A successful owner test establishes feasibility, not latency or concurrent-render smoothness.

The existing Studio Node queue serializes its own jobs. The MCP `GENERATION_LOCK` is process-local, and there is no verified global GPU mutex shared with every external application. This design does not invent such a guarantee.

## Approaches

### 1. Direct sanitized ComfyUI API integration — recommended

Convert the tested graph into a sanitized API-format template, validate its nodes/models against a dedicated local ComfyUI process, upload generated-name reference copies, submit the graph, and ingest exactly one pending PNG into the existing review/asset boundary.

**Tradeoffs:** API-graph conversion and durable job handling require focused implementation and tests. In return, this preserves the owner's working models and layout, provides real application progress/recovery, and avoids browser automation or a second image pipeline.

### 2. Import-only

Let the owner generate in Comfy Desktop manually, then upload the resulting sheet into Her-Me for review and character attachment.

**Tradeoffs:** much less integration code, but no in-app generation, parameter controls, job state, managed privacy boundary, or recovery. It also relies on the Desktop process whose agent/telemetry launch flags differ from the required managed boundary.

### 3. Recreate through the existing Pinokio local studio

Approximate the sheet with the existing prompt/aspect-ratio image route.

**Tradeoffs:** reuses more current code, but does not preserve the tested MiniMax H3 reference conditioning, local prompt writer, exact three-view graph, or item-reference behavior. This would be a different feature rather than integration of the workflow the owner verified.

**Decision recorded for review:** proceed with approach 1 if the owner approves this document. Approaches 2 and 3 do not meet the requested in-app use of the tested workflow.

## Architecture

```mermaid
flowchart LR
  UI[World Book character card] --> API[Her-Me Express Character Sheet routes]
  API --> Guard[21+, lane, prompt and reference validation]
  Guard --> InputReview[Existing input image review]
  InputReview --> Queue[Studio Node JobRunner]
  Queue --> Graph[Sanitized parameterized API graph]
  Graph --> Comfy[Managed offline ComfyUI 127.0.0.1:8189]
  Comfy --> Pending[Exactly one pending PNG]
  Pending --> OutputReview[Existing two-stage output image review]
  OutputReview -->|clear| Asset[Character-bound clear asset]
  OutputReview -->|held or quarantined| Safety[Existing locked safety path; no attachment]
```

### Dedicated managed ComfyUI

Use a separate Her-Me-managed ComfyUI listener at:

`http://127.0.0.1:8189`

Leave the existing Desktop listener at `127.0.0.1:8188` untouched. Do not kill, adopt, reconfigure, or submit Her-Me jobs to it.

The setup/startup configuration detects and records these local paths in `%LOCALAPPDATA%\HerMeStudio\studio.env`; `.env.example` receives placeholders only:

- `COMFYUI_URL=http://127.0.0.1:8189`
- `HM_COMFY_ROOT=<local-comfy-root>`
- `HM_COMFY_PYTHON=<local-comfy-python>`
- `HM_COMFY_MODEL_PATHS_CONFIG=<local-model-paths-yaml>`

On this node, the detected runtime is the install's `.venv\Scripts\python.exe`, and the existing Desktop-generated model-path YAML points at the shared local model catalog. Her-Me reads that YAML configuration without editing it. Setup verifies the four exact model filenames through the managed server's live `object_info`; it does not assume that a path or a previous Desktop run proves availability.

The managed launch uses dedicated Her-Me input, output, temp, and user directories under `%LOCALAPPDATA%\HerMeStudio\comfyui`, plus:

- `--listen 127.0.0.1 --port 8189`
- `--offline`
- `--disable-assets`
- `--disable-all-custom-nodes`
- `--disable-metadata`
- `--database-url sqlite:///:memory:`
- `--max-concurrent-workflows 1`
- the detected `--extra-model-paths-config`
- the dedicated directory arguments

Do not pass `--enable-agent`, `--enable-manager`, `--enable-assets`, `--feature-flag enable_telemetry=true`, or `--feature-flag show_signin_button=true`. The in-memory database and disabled file metadata prevent ComfyUI from writing raw prompts/graphs into its database or PNG metadata; prompts exist only in local process memory while needed for execution. Her-Me must not add its own disk copy. Keep ComfyUI's normal dynamic VRAM/offload behavior initially; benchmark before adding a reserve/headroom tuning knob.

Character Sheet ComfyUI is an interactive-logon integration, like the existing optional ComfyUI startup. Boot recovery continues to start core services without claiming that CUDA/Desktop-dependent work is available before sign-in. If port 8189 is occupied by an unrecognized process, leave it untouched and fail the feature closed with `COMFY_UNAVAILABLE`.

### Studio Node client and process policy

Add a small `studio_node/character_sheet.py` adapter and a narrow ComfyUI HTTP client. The client must:

- Accept only an `http:` URL whose hostname is literally `127.0.0.1`, with no credentials, fragments, or unexpected path.
- Reject redirects rather than following them.
- Use bounded JSON/response reads and explicit connect/read/overall timeouts.
- Preflight `/system_stats` and `/object_info/<node>` for every required node and exact model filename before the first job.
- Require the managed process identity/launch configuration established by startup; an arbitrary loopback listener is insufficient.
- Require `/queue` to contain no other running or pending prompt before submission. Return `COMFY_BUSY` rather than joining behind unknown work.
- Upload references with generated random filenames, never the owner's original filenames.
- Submit only the sanitized graph through `POST /prompt`.
- Poll queue/history with an indeterminate stage label and elapsed time. Do not invent sampler percentages without real progress events.
- Extract only output file metadata from `/history/{prompt_id}`. Never log or persist the returned prompt, input values, or full history response.
- Resolve the reported output beneath the dedicated output directory, reject traversal/symlinks, and require exactly one expected PNG from the bound prompt ID.
- Never call queue/history clearing routes and never interrupt unrelated work.

The initial overall generation deadline is 45 minutes, configurable only within a bounded owner setting. Slow RAM offload is an acceptable outcome to report; silently routing elsewhere is not.

### Sanitized graph template

Commit `studio_node/workflows/character-sheet.api.json` in ComfyUI API format. It contains no UI positions, notes, original reference filenames, saved user prompt, absolute owner paths, or secrets.

The adapter may change only these allowlisted inputs:

- `pic0`: required character image.
- `pic1`–`pic5`: supplied item images; unused nodes/connections are pruned.
- Direct prompt text.
- Prompt-writer enabled switch.
- Keep-outfit enabled switch.
- Writer and sampler seeds.

The fixed prompt-writer rules, face/outfit preservation rules, final sheet-layout wrapper, models, dimensions, sampler, and output structure remain identical to the tested graph. Prompt text is inserted as data, never evaluated as graph JSON or a node selector.

The adapter validates the final graph structurally before submission: expected node classes, no unexpected node types, valid local links, exact model names, one `SaveImage`, no API/partner/custom nodes, and no unresolved placeholders. Tests compare these invariants rather than snapshotting private source content.

## API and durable data contract

### Create a job

`POST /api/worlds/:worldId/characters/:characterId/character-sheet`

The owner must already have created the character. The route verifies that the character belongs to the world, the world lane matches the request lane, and the existing 21+/adult authorization checks pass.

JSON body:

- `characterImage`: required `{ name, mime, dataBase64 }` object.
- `itemImages`: zero to five objects of the same shape.
- `prompt`: optional direct prompt or outfit description, maximum 12,000 Unicode code points.
- `usePromptWriter`: boolean, default false.
- `keepOutfit`: boolean, default false.
- `seed`: optional integer in ComfyUI's unsigned 64-bit range; absent means cryptographically random.

Apply existing text/age guards before any review or generation. When the writer is disabled, require a non-empty direct prompt. When enabled, allow the prompt to serve as the outfit/description input while preserving the graph's fixed writer instructions.

Each image is limited to 8 MiB, with a 30 MiB combined decoded ceiling so the existing JSON request limits remain bounded. Allow PNG, JPEG, and WebP only. Validate actual decoding, dimensions, and a 24-megapixel-per-image ceiling server-side; do not trust the declared MIME type. The builder may use a pinned image decoder dependency if stdlib validation is insufficient.

Each input passes through the existing lane-aware image judge before generation. Clear references are persisted as ordinary reviewable assets with `source: 'character-sheet-reference'` and their world/character association. Any held/quarantined reference prevents job creation and follows the existing locked safety path. No reference is sent to a hosted judge in NSFW. For SFW only, the existing approved configured judge may be hosted, consistent with the owner's provider policy; the ComfyUI prompt writer and image generation remain local in both lanes. The UI privacy notice must distinguish local generation from the currently selected SFW review route rather than implying that every SFW review is local.

After every reference clears, Express sends the validated image bytes and allowlisted parameters to Studio Node in the internal job request. Original filenames are not forwarded. Only the `character_sheet` job branch uses a 48 MiB internal request ceiling, sufficient for the 30 MiB decoded/40 MiB base64 aggregate bound; existing generic job request limits remain unchanged. Studio Node writes generated-name staging files only in the dedicated Her-Me ComfyUI input directory.

On success, return HTTP 202 with a `character_sheet` StudioJob. This is a new kind; do not overload `card`, `motion`, or an existing StudioJob kind.

Creation requires a client-generated UUID `requestId`. Express atomically reserves a durable Character Sheet request record containing the world/character binding, a digest of the complete request (including image content digests), clear reference asset IDs as they become available, and the eventual job ID. It stores no raw NSFW prompt. Repeating the same `requestId` and digest returns the existing outcome; reusing it with different content returns HTTP 409. A crash during validation leaves a recoverable failed request rather than permitting duplicate generation on retry.

Only one queued/running Character Sheet job per character is allowed; a different request while one is active returns HTTP 409 `CHARACTER_SHEET_ACTIVE`. Once a job reaches a terminal or awaiting-review state, the owner may start another. Creating the newer job marks it as the character's latest sheet job. Only that latest job can subsequently attach; older outputs remain retained but cannot unexpectedly replace a newer choice. The current clear sheet remains attached until a newer clear sheet is explicitly attached.

### Job state and recovery

Extend `JobRunner` with a `character_sheet` branch and a durable `characterSheet` metadata record containing:

- `worldId` and `characterId`.
- Clear input reference asset IDs.
- `usePromptWriter`, `keepOutfit`, and the selected seed.
- Prompt digest only; never persist the raw NSFW prompt in job state or logs.
- Managed ComfyUI prompt ID once submitted.
- Output/review state and release eligibility.

Persist Character Sheet jobs in a separate versioned recovery file beside the existing motion recovery state. Keep the existing motion format and behavior unchanged.

The existing single `JobRunner` worker executes the job, so motion, Blender, and Character Sheet jobs within Studio Node cannot overlap. The managed ComfyUI queue is also limited to one and must be idle before submission.

After restart:

- Queued/running Character Sheet jobs become failed with an explicit interruption message. Do not automatically submit them again.
- Do not reconcile late ComfyUI completion back into a failed/interrupted job in the initial implementation. If submission succeeded but its response was lost, or generation finishes during a Studio Node outage, that output remains retained but ineligible for attachment. This avoids ambiguous ownership and duplicate GPU work; the owner starts a new job only after the managed queue is idle.
- A job already durably marked complete remains reviewable only if its binding and exactly one pending PNG pass full validation.
- Invalid/incomplete/late output remains pending and cannot be attached.
- Existing artifacts and state are retained; no cleanup deletion is introduced.

`releaseEligible` remains false for Character Sheet jobs. The generic motion release route does not publish sheets.

### Review and attach

`POST /api/worlds/:worldId/characters/:characterId/character-sheet/:jobId/attach`

This route is the only way to turn a completed sheet into a character asset. It:

1. Verifies world, character, lane, job kind, durable binding, completion, latest-job status for that character, and exactly one pending PNG.
2. Reads the pending artifact through the existing bounded Studio Node pending-file client; the 16 MiB output ceiling remains.
3. Validates PNG structure/decoding and the expected 2496×1664 dimensions before judging. The managed `--disable-metadata` flag prevents ComfyUI from embedding the graph/prompt; Her-Me still re-encodes the PNG without textual/exif metadata before asset persistence so downloaded/attached sheets cannot carry the raw prompt or workflow.
4. Runs the existing two-stage lane-aware image review.
5. Persists the metadata-stripped result with `source: 'character-sheet'`, `sourceJobId`, `worldId`, and `characterId`.
6. If and only if clear, sets `character.sheetAssetId` and `character.sheetJobId` in the same serialized database mutation as the asset record.
7. If held or quarantined, retains the existing locked record/alert behavior and leaves the character unchanged.

Make finalization idempotent by `sourceJobId`: repeated requests return the existing outcome rather than duplicate assets or re-run generation. A clear asset alone is not enough to attach it to a different character; the binding must match.

The pending Studio Node artifact remains private and retained for recovery/audit. It is not exposed through the public released-file route. Clear viewing/download uses the existing asset URLs and lane checks.

Extend `Character` with optional `sheetAssetId` and `sheetJobId`, and extend asset records with optional world/character/source-job association. Existing characters/assets require no migration beyond absent optional fields.

## World Book UI

Add **Character sheet** to each cast card. The dialog contains:

1. Required character photo selector and preview.
2. Item-reference selectors, explicitly labeled **up to five**.
3. Prompt/outfit description editor.
4. **Use local prompt writer** toggle, off by default.
5. **Keep the outfit in the picture** toggle, off by default.
6. Optional seed field, blank for random.
7. A local-only notice explaining that large models may offload and take several minutes.

After submission, show real stages—validating references, waiting for Studio Node, running local ComfyUI, ready for review—plus elapsed time and bounded error codes. Do not show fabricated percentages.

When generation completes, offer **Review and attach**. Until that succeeds with a clear verdict, show no generated thumbnail and do not mark the character as having a sheet. Held/quarantined results show the existing safety status without an image.

A clear attached sheet appears on the character card with view and download actions. Starting a new sheet does not replace the current attachment until the new output clears and the idempotent attachment mutation completes.

Browser state must not persist NSFW prompts or image data to local storage, analytics, or logs.

## Failure behavior

- Missing managed process, wrong process identity, missing node/model, non-loopback URL, redirect, or enabled hosted/agent path: fail closed before upload.
- Busy managed ComfyUI queue: HTTP 409 `COMFY_BUSY`.
- Another Studio Node job: remain queued with an honest queue position/state.
- Invalid/held/quarantined input: no ComfyUI submission.
- ComfyUI failure/timeout/interruption: failed job, retained local state, no attachment, no hosted retry.
- Missing/extra/non-PNG/wrong-dimension/oversized output: failed review eligibility, no attachment.
- Held/quarantined output: existing locked retention/alert path, no preview or attachment.
- Restart after completion: validated pending output remains attachable; interrupted execution is not silently repeated.

## Testing and verification

### Focused automated tests

- Sanitized graph has no private filenames, saved user prompt, absolute owner paths, secrets, custom/API/partner nodes, or unresolved placeholders.
- Exact input mapping: `pic0` character; `pic1`–`pic5` items; unused references pruned without blank conditioning.
- Fixed models, dimensions, sampler, layout/preservation text, and switches match the approved template.
- Literal `127.0.0.1` enforcement, credential/redirect rejection, managed identity checks, and hosted-path rejection.
- Input count, byte, MIME, decode, dimension, pixel, prompt, seed, age, world/character, and lane validation.
- Request-ID idempotency, one-active-job enforcement, latest-only attachment, and no duplicate GPU work after retries/restart.
- Input judging must clear before submission; SFW follows the configured approved judge route, while NSFW never uses a hosted judge or generation fallback.
- Busy queue and Studio Node serialization, including a Character Sheet versus motion job.
- Generated upload names and bounded/redacted history handling.
- Exactly-one-PNG output validation and pending-only access.
- Clear/held/quarantined output behavior, idempotent attachment, and cross-character binding rejection.
- Durable restart recovery without automatic re-execution.
- Frontend controls, real progress states, no premature thumbnail, and clear-only view/download.

Tests use newly generated synthetic images, not the owner's private references or previous private motion videos.

### Live verification after implementation

1. Start the managed instance on `127.0.0.1:8189` while leaving Desktop `8188` untouched.
2. Verify offline/managed arguments, loopback-only socket, required nodes/models, and an idle queue.
3. Run a synthetic SFW one-character/no-item job, then a one-character/five-item job with writer off and on and keep-outfit both ways.
4. Measure wall time, peak RAM/VRAM where observable, offload behavior, and output validity. Do not claim smooth concurrent 3D without a separate measured 3D test.
5. Verify pending output is invisible until review, clear attachment works, and failure/held paths remain hidden.
6. Restart Studio Node and verify completed-output recovery and interrupted-job behavior.
7. Only after synthetic SFW passes, run any owner-requested NSFW test entirely locally with local input/output judges and no hosted fallback.
8. Update the README, `.env.example`, operator handoff, and verification evidence with actual results and remaining limitations.

## Builder decisions

Unless the owner changes a requirement above, the builder may choose internal module/function names, focused test fixtures, exact error wording, and the smallest safe image-decoding implementation. These choices do not permit changing lane policy, the tested graph's fixed behavior, external-process ownership, retention, or the approval boundary.

## Approval gate

No product code, dependency installation, workflow conversion, ComfyUI configuration, or managed-process launch is authorized by this document alone. After owner approval, invoke the writing-plans skill, produce the implementation plan, then implement and independently review the focused changes.
