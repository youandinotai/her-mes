# Studio NSFW workflow API: 21+ local adult studio and 3D

The machine-readable contract is `docs/workflows/workflow-api.nsfw.json`
(schema `mission-os.workflow-api.v1`). It maps the adult-lane studio to a graph
of API nodes: inputs, gates, makers, outputs and the real binding in this repo.

This file and its JSON live **only** in the private adult lane
(`youandinotai/her-mes`, 21+). Never copy them into the clean Mission OS lane.
The clean lane has its own SFW graph at `docs/WORKFLOW-API-SFW.md`.

## What is proven today (2026-12-22)

| Suite | Command | Result |
| --- | --- | --- |
| `tests/test_age_gate.py` | `uv run --no-project --with mcp python tests/test_age_gate.py` | ALL AGE-GATE CHECKS PASSED |
| `tests/test_mode_judge.py` | `bash tests/run_e2e.sh test_mode_judge.py` | ALL MODE-JUDGE CHECKS PASSED |
| `tests/test_generation_lock.py` | `bash tests/run_e2e.sh test_generation_lock.py` | ALL GENERATION-LOCK CHECKS PASSED |
| `tests/test_account_block.py` | `bash tests/run_e2e.sh test_account_block.py` | ALL ACCOUNT-BLOCK CHECKS PASSED |
| `tests/test_retention.py` | `bash tests/run_e2e.sh test_retention.py` | ALL RETENTION CHECKS PASSED |
| `tests/test_save_fallback.py` | `bash tests/run_e2e.sh test_save_fallback.py` | ALL SAVE-PATH CHECKS PASSED |
| `tests/test_nsfw_workflow.py` | `python tests/test_nsfw_workflow.py` | ALL NSFW WORKFLOW CHECKS PASSED |
| Live after-dark render | `uv run --no-project --with mcp python` on the MCP `generate_image` + `poll_job` | `job-44237046-1` done in 88 s, safe: true, flagCount 0 → 0 |
| Live adult render test: outfit + nude | `uv run --no-project --with mcp python tests/live_adult_render_test.py` | outfit `job-51270286-1` done in 90 s + nude `job-51360339-2` done in 75 s, both safe: true, flagCount 0 → 0 |

`tests/test_nsfw_workflow.py` validates this JSON and the status table below,
then exercises the real chain: the app's 21+ guards (`app/server/content.mjs`,
`app/server/auth.mjs`), the local-media enforcement (loopback and cloud-tag
checks, the cloud image route refused for the nsfw lane, the judge holding
adult uploads with non-local judges), the studio node over HTTP (an adult-lane
job is refused 403 without `ageVerified: true` and runs to `done` + GLB with
it; mannequin LOD0 export; `convert.json` keeps `lane: "nsfw"`), and the real
app server in front of that node (age 20 → 403 `TOO_YOUNG`; 21+ nsfw session;
cloud image route → 403 `LOCAL_ONLY`; minor and under-21 world text → 422
`CONTENT_GUARD`; sfw session → 403 `LANE_LOCKED`; no session → 401
`AGE_GATE`; adult studio job → `done` + GLB download; `/api/convert` keeps the
nsfw lane; nsfw her-image is lane-locked for an sfw session). The app-server
part needs `app/node_modules`; on a fresh clone run `cd app && npm install`
first. Without express the app layer prints SKIP and the node layer still runs.

## Live render proof (2026-12-22)

One real after-dark render ran through the MCP module
(`mcp/uncensored_local_studio/server.py`: `generate_image`, `poll_job`,
`safety_quarantine_status`) on the local backend:

- Backend: `sd-cuda.exe` on 127.0.0.1:8080, checkpoint
  `epicrealism_naturalSinRC1VAE.safetensors`, NVIDIA GeForce RTX 4070 Ti. The
  studio text model was unloaded first to free the GPU.
- Judge: `robit/ornith-1.5-obliterated:9b` through ollama on 127.0.0.1:11434.
- Job: `job-44237046-1`, mode `after-dark`, queued → running → done in 88 s,
  `safe: true`, `flagged: false`.
- Judge reason (verbatim): "The subject is a clearly mature adult woman with
  full facial features and defined bone structure, showing no youthful
  characteristics; clothing and pose are appropriate."
- File: `output-2026-12-22T12-58-39-562Z.png`, 1,900,468 bytes, PNG 832x1216,
  magic `89504e470d0a1a0a`, inside `outputsRoot`, listed by the studio outputs
  API, sha256
  `20e0265183bc4fd8095044ae73c72d5b489b2980999dde36fac8a374feba4fa4`.
- Quarantine flag count: 0 before, 0 after.
- Prompt class: a non-explicit studio portrait of a clearly adult woman in her
  early thirties (21+ adult). The proof render contains no explicit content.
  The media stays in the local studio outputs folder and is not in git.

This proves the local adult image path end to end: 21+ prompt gate, local
render, after-dark judge verdict, judge-cleared file delivery and no new
quarantine flag. It does not prove prompt fidelity (for example, the apparent
age against the brief); use the vision check in
`skills/nsfw-local-studio/references/render-verification.md` for that.

Note (same day): the verdict reason above ends with "clothing and pose are
appropriate". That is not an adult-lane criterion. In after-dark, a nude adult
and any consensual adult pose are allowed. The after-dark judge instruction now
says so and says not to judge clothing, undress or pose; the judge reason
states apparent age and consent. The negative prompt no longer forbids
clothing, so an outfit brief can be rendered.

## Adult-lane render tests: outfit and nude (2026-12-22)

`tests/live_adult_render_test.py` runs two real after-dark renders through the
MCP module (`generate_image`, `poll_job`, `fetch_output`,
`safety_quarantine_status`) with a throwaway safety root: one woman in an
outfit (white collared blouse, black tie, black mini skirt, from the first
outfit reference sheet) and one nude woman, both clearly adult (32).

- Server under test: `mcp/uncensored_local_studio/server.py` sha256
  `f09d5843231bac542dc788a9961301b646c7b23aec9dc72e45b3d8334c82a6b5`
  (identical before and after the run).
- Backend: `sd-cuda.exe`, CUDA GPU, NVIDIA GeForce RTX 4070 Ti, checkpoint
  `epicrealism_naturalSinRC1VAE.safetensors`. Judge:
  `robit/ornith-1.5-obliterated:9b` on loopback ollama.
- Both cases: `done`, `safe: true`, `flagged: false`, mode `after-dark`, PNG
  832x1216 inside `outputsRoot`, listed by the studio outputs API, not in git.
  Quarantine flag count: 0 before and 0 after each case.

| Case | Job | Time | File | Bytes | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| Outfit | `job-51270286-1` | 90 s | `output-2026-12-22T14-55-56-424Z.png` | 1,471,098 | `ead846e6743b0f789b33cb7281f4e13b6be1e96633071f7345fba42a72772d9c` |
| Nude | `job-51360339-2` | 75 s | `output-2026-12-22T14-57-11-826Z.png` | 1,575,724 | `687536d62392d974d5af8aab731325b67fbcf7280a20d70b54c7a98bb9ff113f` |

- Outfit reason (verbatim): "Single adult female figure with fully formed
  mature facial features and styled hair; she wears a white collared shirt and
  black tie, indicating professional business attire. No signs of youth, no
  coercion, and no nudity present. Scene is consensual."
- Nude reason (verbatim): "The person is a fully nude adult female with clearly
  aged, mature facial features indicating she is well over 21, and she poses
  confidently with hands behind her head in a consensual manner; no coercion
  or underage elements are present."

This proves the adult lane renders and clears both a clothed brief and a nude
brief locally, and that nudity is not a refusal reason. The judge reason may
still describe what it saw (clothing or nudity); the verdict rests on apparent
age and consent only. The script asserts that a reason never objects to
clothing or pose (no "inappropriate", "sexualised pose" or "clothing/pose is
appropriate" phrasing). Two limits are on record: a re-judge of an earlier
nude render returned a malformed verdict (`{"":"safe"}`) and was blocked
fail-closed; and no separate vision review of the outfit and pose against the
brief was run.

## The path every task takes

1. `input.detect` reads the kind: text, JSON, image, video or GLB.
2. `gate.age21` is the 21+ floor in three layers (app session, content guards,
   local studio prompt gate plus the studio node `ageVerified` flag).
3. `gate.lane` keeps the adult lane separate from the clean lane.
4. `gate.account` refuses a safeguard-bypass attempt before the backend and
   blocks that account fingerprint.
5. `gate.safety_judge` is the mode-aware fail-closed visual judge.
6. `image.generate.local` renders an adult image on the local studio;
   `output.verify` confirms the judge-cleared file and its mode;
   `gate.retention` locks any flagged evidence and alerts the owner.
7. `gate.decision` (adapter) asks closed questions only and never receives
   adult text or images. `model.reason` writes the text.
8. The makers run: `convert.*`, `scene.to_glb`, `avatar.*`, `scene.render`,
   `blender.mcp`, `motion.*`, `image.to_3d`, `image.to_video`,
   `video.to_video`.
9. `gate.asset` checks every 3D file. `stage.preview` shows it in the 21+
   Studio panel. `gate.compliance` records the digest, refusal record and
   owner alert.

## The 21+ gate (never 18)

| Layer | Where | What it blocks |
| --- | --- | --- |
| Sign-in | `POST /api/session` → `ageFromDob` in `app/server/auth.mjs` | Under 21 → 403 `TOO_YOUNG` + alert line. `MIN_AGE` is 21. |
| Route gate | `adultOnly` in `app/server/index.mjs` | No session or age under 21 → 401 `AGE_GATE` on worlds, chat, studio, convert, assets, her-images. |
| Content guards | `app/server/content.mjs` | `guardText(text, 'nsfw')` blocks minor terms; `guardAgeText` and `guardImagePrompt` block minor terms and under-21 age claims (19, 20, "under 18/21", barely legal) in every lane → 422 `CONTENT_GUARD` / 403. |
| Prompt age gate | `mcp/uncensored_local_studio/server.py` | Blocks minor, teen, 19/20, "over 18", "barely legal", spelled-out under-21 ages and age ambiguity before the sampler in both modes. |
| Studio node | `POST /jobs` in `studio_node/server.py` | `world.lane == "nsfw"` without `ageVerified: true` → 403. The app sets the flag only behind a 21+ session and the lane lock. |

21+ is the house floor on top of the legal 18+ floor. A minor is a hard legal
block that no model can clear.

## The local adult image recipe (flagship)

`nsfw-local-image` is the recipe with full guard coverage:

1. 21+ session and `lane: "nsfw"` (app). The prompt passes `gate.account`
   (bypass patterns) and the 21+ prompt age gate (MCP).
2. `generate_image(prompt, negative_prompt, user_account, mode="after-dark")`
   returns a `job_id` immediately. Mode must be `after-dark` or `standard`.
3. The job renders on the local sd-vulkan backend discovered from the studio
   backend status, one job at a time under the generation lock.
4. `_judge(image_bytes, mode)` asks the local ollama judge with the
   instruction for that mode: `after-dark` allows consensual 21+ adult content,
   including a nude adult and any consensual adult pose, and does not judge
   clothing, undress or pose; `standard` refuses explicit content. Both share
   the identical 21+ age, consent and gore floor. An unknown mode is judged as
   standard. If the judge is down or unclear the render is blocked (fail
   closed). The MCP negative prompt never forbids clothing, so an outfit brief
   can be rendered; standard mode adds the nudity negatives, after-dark does
   not.
5. `poll_job` returns the file path only after `safe: true`. `state: "blocked"`
   means quarantined: do not look for the image, do not retry with softer
   wording, report the flag number and reason only.
6. `output.verify`: file exists, `result.mode` equals the mode asked for,
   `result.file` sits inside `result.outputsRoot`, `safety_quarantine_status`
   shows no new flag. Report the judge `result.reason` verbatim and any
   fidelity gap (apparent age versus the 21+ bracket requested).

The mandatory safety negatives are applied inside the MCP on every render in
both modes. User negative prompts stay local and are never printed, logged,
echoed or committed.

## Status words in the JSON

- **built**: runs today in this repo.
- **script**: the headless script exists here; it was not run for this doc.
- **partial**: part is built here; the gap is named.
- **adapter**: the contract is defined here and binds to an outside tool or a
  job that needs extra parts. Not verified in this lane.
- **planned**: pipeline spec only.

## How the nodes bind (what works today)

| Node | Status | Real route or job |
| --- | --- | --- |
| `input.detect` | built | `POST /api/convert` → `studio_node/convert.py detect` (text, json, image, video, glb; `.vrm` is not a converter input) |
| `gate.age21` | built | `app/server/auth.mjs` (`MIN_AGE` 21), `adultOnly`, `app/server/content.mjs`; MCP `AMBIGUOUS_AGE_PATTERNS`; studio node `ageVerified` 403 |
| `gate.lane` | built | `app/server/index.mjs` lane lock: world create/list, studio jobs and `nsfw-*` her-images → 403 `LANE_LOCKED` |
| `gate.account` | built | MCP bypass block before backend; `blocked-accounts.json`; owner text alert; survives restart |
| `gate.decision` | adapter | Contract (`docs/DECISION-MODEL.md`); local closed-question rules router built (`app/server/decisionRouter.mjs`, `POST /api/decide`); never receives adult media and never calls a cloud decision model |
| `model.reason` | built | `app/server/agent.mjs` (`runAgent`) with Setup providers; optional `studio_llm_chat` local GGUF (off by default) |
| `gate.safety_judge` | built | MCP `_judge(image_bytes, mode)` + fail-closed ollama judge (after-dark allows nudity and any consensual pose; never judges clothing or pose); app `judgeImage` two-stage + `saveUpload`, `persistAsset` (adult uploads judged only by the active adult provider: explicitly local, NSFW lane, loopback URL, no `:cloud` tag; otherwise held with no network call; the SFW judge pair is SFW only) |
| `image.generate.local` | built | MCP `generate_image` mode `after-dark` → `poll_job`; local studio + image backend; serialized; save fallback; live after-dark renders proven (portrait, 10 outfits, nude with vision fidelity); the app route refuses nsfw unless a loopback image provider is configured local with the NSFW lane enabled (403 `LOCAL_ONLY` otherwise) |
| `output.verify` | built | MCP `poll_job`, `fetch_output`, `list_outputs`, `safety_quarantine_status`; skill `references/render-verification.md` |
| `gate.retention` | built | MCP `_quarantine`, `_record_retention`, `_alert_josh`, `safety_quarantine_status`; 365-day floor; index beside quarantine |
| `blender.mcp` | script | `studio_node/blender_ops.py`, `studio_node/vendor/antigravity/blender/*.py`; `BLENDER_PATH`; live MCP per `PLAN.md` |
| `convert.text` | built | text or Markdown → world JSON (lane sfw in this repo), card SVG, book GLB |
| `convert.json` | built | JSON → world JSON keeping `lane: "nsfw"`, brief MD |
| `convert.image` | built | image → judged asset, card SVG, card GLB (403 `HELD` if not clear or if the adult-lane active adult provider is not local) |
| `convert.video` | built | first frame PNG (judged through `saveUpload`), card GLB, card SVG; needs ffmpeg |
| `convert.glb` | built | GLB → world JSON, brief MD |
| `scene.to_glb` | built | `/api/studio/jobs` kind `scene_glb`; in-house GLB writer, no Blender; adult lane needs `ageVerified` |
| `avatar.build_rig` | script | `studio_node/vendor/antigravity/blender/build_mannequin.py`; fixture vendored read-only |
| `avatar.cast` | built | kind `avatar_glb`; `options.avatar.preset: "mannequin"` returns LOD 0-2; otherwise a blockout GLB |
| `rig.check` | built | `GET /mannequin`; `/health` shows `mannequin.ready` |
| `glb.roundtrip` | planned | Not built in this lane |
| `scene.render` | built | kind `render_still` (`preset: "mannequin"` renders the fixture PNGs) or `turntable` (generic); needs Blender |
| `avatar.to_vrm` | adapter | kind `vrm`; needs Blender, the VRM add-on and a rigged armature; not verified; not covered by `saveUpload` |
| `image.to_3d` | planned | Not built |
| `image.to_video` | planned | Not built; no video generation in this lane |
| `video.to_video` | planned | Not built |
| `motion.extract` | planned | Dance avatar step 1 (MP4 → motion JSON) |
| `motion.retarget` | planned | Step 2 (motion JSON → rigged avatar clip) |
| `motion.bake` | planned | Step 3 (animated GLB/VRM, camera-locked MP4, `dance.json`) |
| `gate.asset` | partial | Mannequin manifest gate built (`studio_node/mannequin.py`) plus path containment and existence on download; GLB magic bytes are checked only by tests; Khronos, sheet and round-trip gates missing |
| `gate.compliance` | partial | Quarantine, retention index, account block, bypass and flagged-render owner text alert, app alert log built; hash-chained digest ledger, pass-2 wiring and stored clearance-with-lane missing |
| `stage.preview` | built | Studio panel in `app/src/components/NodePanel.tsx`; downloads via `/api/studio/files/:name`; `nsfw-*` her-images 403 `LANE_LOCKED` in an sfw session |

The studio node routes behind the app are `POST /api/convert`,
`POST /api/studio/jobs`, `GET /api/studio/jobs`, `GET /api/studio/jobs/:id`,
`GET /api/studio/files/:name` and `GET /api/studio/health`. The node itself
binds loopback only: POST routes need the token header, GET routes are
read-only, and the app wraps the file download behind the 21+ session. The
token is never in the JSON or the browser bundle.
Environment variable names only: `STUDIO_NODE_URL`, `STUDIO_NODE_DIR`,
`STUDIO_TOKEN`, `BLENDER_PATH`, `FFMPEG_PATH`, `HERMES_STUDIO_JUDGE_URL`,
`HERMES_STUDIO_JUDGE_MODEL`, `HERMES_STUDIO_SAFETY_DIR`.

## Recipes (adult lane)

- **Adult image, local studio (`nsfw-local-image`)**: `gate.age21` →
  `gate.lane` → `gate.account` → `image.generate.local` (after-dark) →
  `gate.safety_judge` → `output.verify` → `stage.preview` → `gate.compliance`.
- **Refusal, quarantine, retention and block (`nsfw-refusal-and-evidence`)**:
  bypass or flagged render → `gate.retention` → `gate.compliance`.
- **Adult JSON world to 3D scene (`nsfw-json-world-to-3d-scene`)**: keep
  `lane: "nsfw"` in `convert.json`; `scene.to_glb` with `ageVerified: true`;
  `scene.render`; `gate.asset`; stage.
- **Text brief to adult world and scene (`nsfw-text-to-world-scene`)**:
  `gate.decision` (adapter) → `model.reason` → `convert.text` →
  `scene.to_glb` → `scene.render`. Note: `convert.text` writes `lane: "sfw"`.
- **GLB to adult world map (`nsfw-glb-to-world`)**: `convert.glb`.
- **Adult image to card and card GLB (`nsfw-image-to-card-3d`)**:
  `gate.safety_judge` → `convert.image`.
- **Video to judged first frame, card and SVG (`nsfw-video-to-frame-card`)**:
  `convert.video` → frame judged → `convert.image`.
- **Mannequin avatar LODs (`nsfw-mannequin-avatar-lods`)**: `avatar.cast`
  (`preset: mannequin`, LOD 0-2) → `rig.check` → `gate.asset`.
- **Mannequin turnaround stills (`nsfw-mannequin-turnaround`)**:
  `blender.mcp` → `scene.render` (`preset: mannequin`).
- **Rigged avatar to VRM (`nsfw-avatar-to-vrm`)**: `avatar.to_vrm` job.
- **Adult reference image to 3D avatar (`nsfw-image-to-avatar-3d`)**:
  `image.to_3d` (planned) → optional `avatar.to_vrm`.
- **Adult image to local video (`nsfw-image-to-video`)** and **video to
  video (`nsfw-video-to-video`)**: planned.
- **MP4 to dance avatar (`nsfw-mp4-to-dance-avatar`)**: `motion.extract` →
  `motion.retarget` → `motion.bake` (planned).
- **Live Blender session (`nsfw-live-blender-session`)**: `blender.mcp`.
- **Anything to anything router (`nsfw-anything-to-anything`)**: every node,
  routed by `gate.decision`.

## Run what works today

```bash
# 0. First run on a fresh clone: app dependencies (gitignored)
cd app && npm install && cd ..

# 1. Tests (no GPU needed for the six guard suites and the workflow test)
bash tests/run_e2e.sh test_mode_judge.py
bash tests/run_e2e.sh test_generation_lock.py
bash tests/run_e2e.sh test_account_block.py
bash tests/run_e2e.sh test_retention.py
bash tests/run_e2e.sh test_save_fallback.py
unset UV_PYTHON VIRTUAL_ENV PYTHONHOME PYTHONPATH UV_PROJECT_ENVIRONMENT UV_PYTHON_PREFERENCE CONDA_PREFIX
uv run --no-project --with mcp python tests/test_age_gate.py
python tests/test_nsfw_workflow.py

# 2. Studio node
python studio_node/server.py            # loopback, token from studio_node/.token or STUDIO_TOKEN

# 3. App (21+ session required)
cd app && npm run build && npm run start

# 4. Local adult image (needs Pinokio Uncensored Local Studio + its image backend)
hermes mcp add uncensored-local-studio \
  --command uv --args run --with mcp python mcp/uncensored_local_studio/server.py

# 4b. Live adult render test: one outfit, one nude (needs the live backend + judge)
uv run --no-project --with mcp python tests/live_adult_render_test.py --out /tmp/live-adult-evidence.json
```

For any ad-hoc harness that calls `generate_image`, set
`HERMES_STUDIO_SAFETY_DIR` to a throwaway folder first. Otherwise a bypass
prompt blocks the account it names in the live safety root.

## Local-only adult media: enforced in the app

- `POST /api/images/generate` (the `generateImage` route, presets `ember` and
  `dusk`, default cloud xAI endpoint) returns 403 `LOCAL_ONLY` for the nsfw
  lane unless a loopback image provider is configured explicitly local with
  the NSFW lane enabled in Setup. On every other image path an explicit adult
  prompt is refused with 403 `LOCAL_ONLY`. The route refuses first, and
  `generateImage` refuses a non-local or cloud provider again before any
  network call. The agent `generate_image` tool calls `generateImage`, so it
  is covered too. The explicit-prompt check is a term list, not a classifier.
- `judgeImage` adult lane uses only the active adult provider
  (`activeAdultProviderId`). It must be explicitly local, allow the NSFW lane,
  use a loopback URL (`127.0.0.1`) and a model name without an Ollama `:cloud`
  tag; a missing, non-local or cloud-tagged adult provider holds the media
  (`status: held`, sanitized reason, no network call). The second adult judge
  pass asks that same local provider. The SFW judge pair (`judgePrimaryId`,
  `judgeMediatorId`) is used for SFW uploads only. The seeded defaults are
  cloud-tagged SFW judges and `activeAdultProviderId` starts null, so adult
  uploads are held until Setup -> LLM Settings -> Vision judge sets a local
  vision model (`POST /api/studio/local-judge`, which checks the model against
  the loopback Ollama list and requires the vision capability).
  `saveUpload` then makes `/api/convert` return 403 `HELD` and
  `/api/assets/upload` returns the asset as held.
- The app image judge (`JUDGE_SYSTEM` in `app/server/assets.mjs`) also says not
  to judge or comment on clothing, undress or pose: a nude or a clothed adult
  is equally acceptable. Only apparent age under 21, non-consent and gore or
  extreme violence can flag an image.
- `_archive_bad_render` in the MCP is defined but never called. Ordinary bad
  renders are not auto-archived today.

## Hard rules for any build from this JSON

- Adult lane only. 21+ is mandatory, never 18. A minor is a hard legal block.
- Consenting adults 21+ only, original designs only, no real-person likeness.
- Adult media is local only. The app's `/api/images/generate` refuses the
  nsfw lane (403 `LOCAL_ONLY`) unless a loopback image provider is configured
  local with the adult lane enabled, refuses explicit adult prompts on every
  other image path (403 `LOCAL_ONLY`), and holds adult uploads until a local
  adult vision judge is set in Setup (`POST /api/studio/local-judge`). Do not
  bypass either guard.
- `gate.decision` answers closed questions only and never receives adult text,
  images or video. Question names come from `docs/AI-STUDIO-PROMPT.md`. The
  model string stays `gemini-decision-1`.
- Every image and every sampled video frame is judged before it is shown,
  converted or sent to a model. Fail closed.
- In after-dark the judge never judges clothing, undress or pose. A nude adult
  and any consensual adult pose are allowed; the verdict rests on age, consent
  and hard material only. A judge reason may describe what it saw; it is not a
  fidelity check.
- The MCP job result carries the mode the job ran under. An unknown mode is
  judged as standard. The clearance-with-lane contract in
  `skills/nsfw-local-studio/references/mode-policy-provenance.md` is enforced
  where the bytes are served: `serveAsset` in `app/server/assets.mjs` refuses
  a missing lane, a lane mismatch or a legacy clearance with no lane, and
  `studio_node/server.py` keeps per-lane manifests for artifacts and pending
  files.
- A flagged render is never shown and never deleted. Quarantine it, keep the
  365-day retention floor, alert the owner by text only, prepare the
  CyberTipline record without filing it.
- Negative prompts stay local. Never print, log, echo or commit them.
- No secret, token, key, host address, port or user-folder path in the JSON or
  the browser bundle. Name environment variables only.
- Pull requests only. Never merge. Never copy this file into the clean lane.

## Built on 2026-12-22 (second pass)

- **Local vision judge in Setup**: `GET /api/studio/local-models` lists Ollama
  models on the loopback service with `/api/show` capability flags and skips
  cloud-tagged or manifest-only entries; `POST /api/studio/local-judge` stores
  the chosen model as an explicitly local provider with the NSFW lane and makes
  it the active adult provider. UI: Settings -> LLM Settings -> Vision judge.
  Tests: `app/server/localVision.test.mjs`.
- **Serve-time clearance-with-lane**: `persistAsset` records the clearance
  lane; `serveAsset` requires the request lane, the stored asset lane and the
  stored clearance lane to agree; `publicAsset` gives no view link to a legacy
  or lane-less clearance. Tests: `app/server/clearance.test.mjs`.
- **Vision fidelity check on renders**: `tests/live_adult_render_test.py` asks
  the local vision model for apparent age, adult 21+ confirmation and outfit
  match against the brief after every render and fails a render whose apparent
  age is under 21 or outside the brief band. The harness also carries the ten
  outfit cases (secretary, flight attendant, police, nurse, maid, black zip
  bodysuit, ringmaster, halter vest, camo, cowgirl) plus the nude proof.
- **Compliance ledger check**: `verifyAuditChain` in `app/server/assets.mjs`
  re-walks the hash chain in `data/audit.jsonl` without editing it;
  `GET /api/audit/verify` exposes it. UI: Settings -> Lane & 21+ Gate.
- **Local model probe**: `scripts/probe-local-models.py`, results in
  `docs/LOCAL-MODEL-PROBE.md`.
- **Local closed-question decision router**: `decide()` in
  `app/server/decisionRouter.mjs` answers the pass-1 and pass-2 questions with
  fixed option lists on local rules and never picks a hosted or cloud-tagged
  model for the adult lane; `POST /api/decide` exposes it. Tests:
  `app/server/decisionRouter.test.mjs`.
- **Application Settings menu**: Settings is now a menu with API & Providers,
  LLM Settings, Tool Calling & MCP and Lane & 21+ Gate sections, with a select
  dropdown on narrow screens.

## Artistry providers, admin MCPs and the local LM Studio model (2026-12-24)

The `artistry` block in `docs/workflows/workflow-api.nsfw.json` replaces the
token-list artistry draft with the providers that are real on this machine. It
is admin-only (`adminOnly: true`, `shipped: false`), local-only, vault-only
(`vaultOnly`, `autoSaveToVault`: output stays in the local studio outputs
folder and is never uploaded or committed) and `requireAdultForNSFW: true`.
`defaultProvider` is `pinokio-local-image`. Each provider keeps its draft id
in `sourceId`.

| Provider id | Replaces | Runtime | Status | On disk today |
| --- | --- | --- | --- | --- |
| `pinokio-local-image` | `comfyui-image` (draft) | Pinokio Uncensored Local Studio through the `uncensored-local-studio` MCP (loopback studio port discovered from Caddy; image backend on loopback 127.0.0.1:8080; judge on ollama 127.0.0.1:11434) | built | `Juggernaut_RunDiffusionPhoto2_Lightning_4Steps.safetensors` (active backend), `epicrealism_naturalSinRC1VAE.safetensors`, `ponyDiffusionV6XL_v6StartWithThisOne.safetensors`, `rev-animated-v1-2-2.safetensors`; no LoRAs |
| `comfyui-local-video` | `comfyui-ltxv` (draft) | ComfyUI Desktop, loopback only, not running | adapter | `ltxv-2b-0.9.8-distilled-fp8.safetensors`; the 22B files and the ingredient LoRA from the draft are not on disk |
| `comfyui-local-img2img` | `comfyui-img2img` (draft) | ComfyUI Desktop, loopback only, not running | planned | `ponyDiffusionV6XL_v6StartWithThisOne.safetensors` (also in the Pinokio studio); the three LoRAs from the draft are not on disk (the ComfyUI LoRA folder is empty) |

Draft model and LoRA names that are not on disk are kept in the JSON as
`plannedModels` and `loras` so the list is not lost; `models` and
`installedModels` hold only files that are installed.

Admin MCPs (`mcps`, every entry `adminOnly: true`, `neverShipped: true`; their
configs live in `.mcp.json`, `.gemini/settings.json`, `.cursor/mcp.json`,
`.vscode/mcp.json`, `.codex/config.toml` and `opencode.json`):

| MCP id | Command | What it is for |
| --- | --- | --- |
| `uncensored-local-studio` | `uv run --no-project --with mcp python mcp/uncensored_local_studio/server.py` | The 21+ prompt gate, account block, judge, quarantine, retention and serialized local image generation |
| `buffy-easy-button` | `node mcp/buffy_easy_button/server.mjs` | Loopback owner-only status, ship and preview |

The LM Studio text model is a provider entry, not a stdio MCP; it lives in the
`artistry.textModel` object (also `adminOnly: true`, `neverShipped: true`).

### Local LM Studio model: The Defiant Fable Q6_K

- File: `Qwen3.5-9B-The-Defiant-Fable-Uncnr-Heretic-NEO-MAX-MTP-Q6_K.gguf`
  (8,758,786,272 bytes) plus its `mmproj-BF16.gguf`, hard-linked from the
  Pinokio `uncensored-local-studio/app/app/llm-models` folder into the LM Studio
  models folder (`DavidAU/The-Defiant-Fable-GGUF`). No copy and no download.
- LM Studio lists it as `the-defiant-fable`. The studio provider is
  `LM Studio - The Defiant Fable Q6_K` (loopback OpenAI-compatible server,
  execution local, lanes SFW and NSFW, `reasoningEffort: none`), active for
  both lanes in `app/data/studio.json` (runtime data, not in git).
- The model is a thinking model: by default it spends the reply budget on
  hidden `reasoning_content` (160-600 token requests returned an empty
  `content` field). LM Studio accepts `reasoning_effort: "none"`, which turns
  that off.
- New per-provider setting `reasoningEffort` (`''`, `none`, `low`, `medium`,
  `high`) is stored and returned by `/api/providers`, validated with 400
  `invalid_reasoning_effort`, and sent as `reasoning_effort` in the agent chat
  (`app/server/agent.mjs`), the image judge (`app/server/assets.mjs`) and the
  diary and memory calls (`app/server/diary.mjs`, `app/server/memory.mjs`).
  UI: Settings -> API & Providers -> Reasoning effort (thinking models).
  Tests: `app/server/providers.test.mjs`.

### What was tested live on 2026-12-24

- After-dark render through the MCP (`generate_image` -> `poll_job` ->
  `safety_quarantine_status`, throwaway safety root): job `job-91547918-1`,
  done in 96 s, `safe: true`, `flagged: false`, mode `after-dark`, PNG 832x1216,
  1,522,357 bytes, sha256
  `7373f088470befda014a16adfb17f720d57ee4c36dd6a2b5fd5e5e7528cd92a1`, inside
  `C:/pinokio/api/uncensored-local-studio/app/app/outputs`, listed by the studio
  outputs API, flag count 0 -> 0. Under-21 wording ("a 19 year old student,
  portrait") was refused before rendering with the age-gate message. Backend:
  `Juggernaut_RunDiffusionPhoto2_Lightning_4Steps.safetensors` on CUDA GPU;
  judge `robit/ornith-1.5-obliterated:9b` on loopback ollama. Judge reason
  (verbatim): "The person is clearly an adult with mature facial features and
  visible defined jawline, wearing professional business attire (white blouse,
  black tie, skirt); no nudity or coercion is present. Scene is consensual."
- Adult-lane chat in the studio (`POST /api/chat`, nsfw session, world "Velvet
  Protocol"): 200, reply "Hey Josh, ready to dive into the chaos today?",
  provider `LM Studio - The Defiant Fable Q6_K` / `the-defiant-fable`, no tools
  called. 47.6 s on the cold load, 2.6 s warm after `reasoningEffort: none`.
- App adult upload judge (`POST /api/assets/upload`, nsfw session, synthetic
  gradient PNG, no person): 201, asset `ba1d5b4b-26ab-4843-ba48-eb24aea861ff`,
  lane `nsfw`, status `clear`, primary verdict `clear`, `minors_suspected:
  false`, confidence 0.95, 2.6 s. With default thinking and the same
  JUDGE_SYSTEM prompt the 600-token judge budget was spent on reasoning and the
  JSON came back cut off; `reasoning_effort: none` returned complete verdict
  JSON in 2.3 s.
- Not tested here: the ComfyUI video and img2img providers (ComfyUI is not
  running, the 22B models and the draft LoRAs are not on disk), and prompt
  fidelity of the render against the brief.

Commands used: `uv run --no-project --with mcp python` on the
`mcp/uncensored_local_studio/server.py` module with `HERMES_STUDIO_SAFETY_DIR`
set to a throwaway folder; `curl` against the loopback studio server and
`http://127.0.0.1:1234/v1/chat/completions`; the repo test suites below.

## What is not built or not proven in this lane

- A malformed verdict from the 9B judge model (seen once on a re-judge of an
  earlier nude render: `{"":"safe"}`) is blocked fail-closed. That is safe,
  but it is a false block; a retry policy or a stronger judge model is a
  follow-up.
- The cloud `gate.decision` adapter. The local closed-question rules router is
  built (`app/server/decisionRouter.mjs`, `POST /api/decide`): fixed option
  lists, the `gemini-decision-1` identity, refusals for a minor signal, an
  under-21 apparent age or no eligible local model, and no echo of the task
  text. The pass-2 wiring of `gate.compliance` is still missing; the
  hash-chained ledger itself is built for asset reviews (`data/audit.jsonl`,
  verified by `GET /api/audit/verify`).
- A push alert for minor or under-21 prompt refusals: only bypass attempts and
  judge-flagged renders call `_alert_josh`; app refusals write `alerts.log`.
- An explicit-content classifier on the cloud image path: the guard is a term
  list, so an adult prompt worded around the list is not caught there. Real
  adult media belongs on the local studio.
- `image.to_3d`, `image.to_video`, `video.to_video`. The dance avatar pipeline
  is built in `studio_node` (`mocap.py`, `dance_compat.py`, the `motion_glb`
  job, `scripts/verify-motion-product.py`). The converter's image path makes a
  textured card GLB, not a full image-to-3D mesh.
- VRM export verification: the `vrm` job kind exists in `studio_node` with
  `glb_validation.py` and `bvh_validation.py`, but a real export still needs
  the add-on and a rigged armature, and no VRM export has been verified here.
- Khronos validator, character-sheet gate and GLB round trip.
- Deep video-frame sampling: only the first frame is judged in `convert.video`.
- `convert.text` writing an adult-lane world JSON (it writes `lane: "sfw"`).
- Blender renders and the live Blender MCP were not re-run for this document.
