# Studio SFW workflow API: anything to anything 3D

The machine-readable contract is `docs/workflows/workflow-api.sfw.json`
(schema `mission-os.workflow-api.v1`). It maps the 3D pipeline to a graph of
API nodes: inputs, outputs, gates and the real binding in this repo. This JSON
is SFW only. Every node, recipe and output is clean and all-audience; there is
no other branch in it. Every depicted person is 21 or older and clothed.

This is the Buffy-lane copy of the clean Mission OS workflow. The clean copy
lives in the Mission OS workbench repo at
`services/mission-control/workflows/workflow-api.sfw.json`. Both share the
same schema and recipes. Only the bindings differ.

The adult-lane workflow is a separate graph in the same schema:
`docs/WORKFLOW-API-NSFW.md` (JSON at `docs/workflows/workflow-api.nsfw.json`,
21+ only, never copied into the clean lane).

## The path every task takes

1. `input.detect` reads the kind: text, JSON, image, video, GLB or VRM.
2. `gate.sfw` judges text, images and every sampled video frame. A minor is a
   hard legal block. Explicit content is refused. Fail closed.
3. `gate.decision` asks closed questions only. Pass 1 picks task type,
   difficulty, vision, deep reasoning, skill, model and ladder. Pass 2 takes
   the safety verdict and returns accept or refuse.
4. `model.reason` writes the world text, lore, plan or character brief.
5. The maker nodes run: `convert.*`, `scene.to_glb`, `avatar.*`,
   `motion.*`, `blender.mcp`, `image.to_video`.
6. `gate.asset` checks every 3D file.
7. `stage.preview` shows it in the Studio panel.
8. `gate.compliance` writes a digest-only ledger entry, a refusal record when
   needed, and an owner alert.

## The two model layers

`gemini-decision-1` on the v1beta Decisions API is the decision layer. It
answers yes/no, choice and 1-10 score questions and writes no text. It routes
and it judges. `model.reason` is the reasoning layer with vision. It writes
the world, lore, plans and briefs. The decision model scores its options; it
never replaces it.

In this lane the decision service is still an adapter: the contract is
`docs/DECISION-MODEL.md`, and the node status in the JSON says so. The
reasoning model is built (`app/server/agent.mjs`). The cloud decision call,
when built, runs only with `GEMINI_API_KEY` set on the server.

## Status words in the JSON

- **built**: runs today in this repo.
- **script**: the headless script exists here; it was not run for this doc.
- **partial**: part is built here; the gap is named.
- **adapter**: the contract is defined here and binds to an outside tool or a
  job that needs extra parts. Not verified in this lane.
- **planned**: pipeline spec only.

## How the studio node binds (what works today)

| Node | Status | Real route or job |
| --- | --- | --- |
| `input.detect` | built | `POST /api/convert` → `studio_node/convert.py detect` (text, json, image, video, glb; `.vrm` is not a converter input) |
| `gate.sfw` | built | `saveUpload`, `judgeImage` and `generateImage` in `app/server/assets.mjs`; `/api/convert` holds a flagged image or video frame (403) |
| `gate.decision` | adapter | Contract only (`docs/DECISION-MODEL.md`) |
| `model.reason` | built | `app/server/agent.mjs` (`runAgent`); providers set in Setup |
| `blender.mcp` | script | `studio_node/blender_ops.py`, `studio_node/vendor/antigravity/blender/*.py`; `BLENDER_PATH` |
| `convert.text` | built | text or Markdown → world JSON, card SVG, book GLB |
| `convert.json` | built | JSON → clean SFW world JSON, brief MD |
| `convert.image` | built | image → image, card SVG, card GLB (PNG/JPEG) |
| `convert.video` | built | first frame PNG, card GLB, card SVG; needs ffmpeg (`FFMPEG_PATH`) |
| `convert.glb` | built | GLB → world JSON, brief MD |
| `scene.to_glb` | built | `/api/studio/jobs` kind `scene_glb`; in-house GLB writer, no Blender |
| `avatar.build_rig` | script | `studio_node/vendor/antigravity/blender/build_mannequin.py`; fixture is vendored read-only |
| `avatar.cast` | built | kind `avatar_glb`; `options.avatar.preset: "mannequin"` returns LOD 0-2; otherwise a blockout GLB |
| `rig.check` | built | `GET /mannequin`; `/health` shows `mannequin.ready` |
| `glb.roundtrip` | planned | Not built in this lane |
| `scene.render` | built | kind `render_still` (`preset: mannequin` renders the fixture) or `turntable` (generic world renderer); needs Blender |
| `avatar.to_vrm` | adapter | kind `vrm`; needs Blender, the VRM add-on and a rigged armature; not verified |
| `image.to_3d` | planned | Not built |
| `image.to_video` | planned | Not built; no video generation in the studio node |
| `video.to_video` | planned | Not built |
| `motion.extract` | built | Dance avatar maker step 1 (bounded local DANCE adapter for Bear-rigged motion chunks) |
| `motion.retarget` | built | Step 2 (DANCE inference adapters and BVH validation on the Bear rig) |
| `motion.bake` | built | Step 3 (animated GLB and dance manifest, checked by `scripts/verify-motion-product.py`) |
| `gate.asset` | partial | Mannequin manifest gate built (`studio_node/mannequin.py`); Khronos, sheet and round-trip gates missing |
| `gate.compliance` | adapter | Contract in `docs/AI-STUDIO-PROMPT.md` and `docs/AI-STUDIO-3D-PROMPT.md`; not built |
| `stage.preview` | built | Studio panel in `app/src/components/NodePanel.tsx` (job status and artifacts); downloads via `/api/studio/files/:name` |

The studio node routes behind the app are `POST /api/convert`,
`POST /api/studio/jobs`, `GET /api/studio/jobs`, `GET /api/studio/jobs/:id`,
`GET /api/studio/files/:name` and `GET /api/studio/health`. The node itself
takes a token header; the token is never in this JSON or the browser bundle.
Environment variable names only: `STUDIO_NODE_URL`, `STUDIO_NODE_DIR`,
`STUDIO_TOKEN`, `BLENDER_PATH`, `FFMPEG_PATH`.

The studio and convert routes sit behind the app's 21+ session gate
(`adultOnly` middleware in `app/server/index.mjs`).

## Recipes (anything to anything, SFW)

- **Text or Markdown to 3D scene**: `convert.text` → `scene.to_glb` →
  `scene.render` → `gate.asset`. Converter, GLB writer and renders run today.
- **JSON to clean world**: `convert.json` → `scene.to_glb`.
- **Image to card and card GLB**: `gate.sfw` → `convert.image`.
- **Video to frame, image and card**: `convert.video` → the frame passes
  `gate.sfw` → `convert.image`. Needs ffmpeg.
- **GLB to world map and brief**: `convert.glb`.
- **Clothed avatar from the mannequin rig**: `avatar.cast` (`preset:
  mannequin`, LOD 0-2) → `rig.check` → `gate.asset` → `scene.render`.
- **Rigged avatar to VRM**: `avatar.to_vrm` job; needs a scene spec with a
  rigged armature, Blender and the add-on.
- **Image to clothed avatar**: `gate.sfw` → `model.reason` → `image.to_3d` →
  `gate.asset` → optional `avatar.to_vrm`. The image-to-3D step is planned.
- **Image to video**: planned.
- **Video to video**: planned.
- **Dance avatar maker (MP4 to animated avatar)**: `gate.sfw` →
  `motion.extract` (ffmpeg frames, local pose landmarks, motion JSON on the
  shared VRM humanoid bones) → `motion.retarget` → `motion.bake` (animated
  GLB/VRM, camera-locked MP4, `dance.json`) → `gate.asset` →
  `stage.preview`. Built in `studio_node`: `mocap.py` (bounded local DANCE
  adapter), `dance_compat.py` (single-batch inference adapters), the
  `motion_glb` job in `server.py`, and `scripts/verify-motion-product.py`.
  The bone list, clothed mannequin rig and ffmpeg frame capture exist.
- **Live Blender MCP session**: headless scripts run today; live MCP is not
  wired.
- **Anything to anything router**: `input.detect` → `gate.sfw` →
  `gate.decision` → the matching recipe → `gate.asset` →
  `gate.compliance`. Image to image means `convert.image` (card outputs);
  generative restyle is not wired in this lane.

## Run what works today

```bash
# Studio app
cd app
npm run build
npm run start

# Studio node (separate terminal)
python studio_node/server.py

# Checks
node -e "JSON.parse(require('fs').readFileSync('docs/workflows/workflow-api.sfw.json','utf8')); console.log('workflow json ok')"
```

The studio node finds Blender from `BLENDER_PATH` or PATH and ffmpeg from
`FFMPEG_PATH` or PATH. `/health` reports both.

## Hard rules for any build from this JSON

- SFW only. Every depicted person is 21 or older and clothed. No minors ever.
- A refusal is never silent: write a record and alert the owner.
- Negative-prompt patterns stay in a local untracked file. Never print, log,
  echo or commit them.
- The decision model answers closed questions only. The reasoning model
  writes. Do not swap the two.
- No secret, token, key, host address, port or user-folder path in the JSON or
  the browser bundle. Name environment variables only.
- Every character wears at least a basic outfit. Original designs only.
- Pull requests only. Never merge.

## What is not built in this lane

- The cloud `gate.decision` adapter. The local closed-question rules router is
  built (`app/server/decisionRouter.mjs`, `POST /api/decide`). The pass-2 wiring
  and alert side of `gate.compliance` are still open; the hash-chained
  asset-review ledger is built (`data/audit.jsonl`), with `GET /api/audit/verify`
  and a verify button in Settings -> Lane & 21+ Gate.
- Image-to-3D, image-to-video and video-to-video. The dance avatar pipeline
  (`motion.extract`, `motion.retarget`, `motion.bake`) is built in `studio_node`
  (`mocap.py`, `dance_compat.py`, the `motion_glb` job, `scripts/verify-motion-product.py`).
- VRM export verification: the `vrm` job kind exists in `studio_node` with
  `glb_validation.py` and `bvh_validation.py`; a real export needs Blender, the
  VRM add-on and a rigged armature, and no VRM export has been verified here.
- The Khronos validator gate, the character-sheet gate and the GLB round trip.
- Live Blender MCP: `studio_node/blender_mcp.py` exists, but no live session
  has been verified here.
- Built on 2026-12-22: the local vision judge picker in Setup
  (`GET /api/studio/local-models`, `POST /api/studio/local-judge`), serve-time
  clearance-with-lane checks (`serveAsset`), the post-render vision fidelity
  check in `tests/live_adult_render_test.py`, the local closed-question
  decision router (`app/server/decisionRouter.mjs`, `POST /api/decide`), and
  the Application Settings menu.
