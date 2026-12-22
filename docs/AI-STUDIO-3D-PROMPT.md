# AI Studio revision: 3D Mission Control

Paste the directive below into the **Revise** box in Google AI Studio after the
first 3D plan. Facts were checked on 2026-12-14 against
`Trollz1004/ANTIGRAVITY-sandbox` and this node.

## Verified before writing this

| Fact | Evidence |
| --- | --- |
| The sandbox repo exists and is public | `Trollz1004/ANTIGRAVITY-sandbox`, default branch `main`, description "Public working copy of ANTIGRAVITY for Mission OS 3D testing" |
| The workbench is `services/mission-control/` | Vite + Vue + Three.js, ten tabs, not React |
| The rigs are already in the repo | `assets/studio/mannequin/mannequin-lod0..2.glb` (269,516 / 128,880 / 76,872 bytes) and `manifest.json` |
| The rig has a gate | `scripts/verify-studio-glb.mjs` and `npm run studio:check` check SHA-256, LOD budgets, VRM bones and expressions |
| The rules are strict | Public, pull requests only, never merge, all-audience only, no secrets, no LAN IP or user-folder path |
| The router exists | `services/hermes-router/src/rosterLoader.ts`, 1 primary + 2 companions |

The first plan was right about the target and the rig. It was wrong about the
decision model, and it mixed private workstation details into a public repo.
Those are the corrections below.

## Paste this into Revise

```text
Revise the plan. Keep the confirmed choices: two-pass A/B, Seat 7 escalation,
hash-chained digest-only ledger, owner alerts, 8-turn test bench, editable
questions with a fail-closed validator, and physical Lane A / Lane B isolation.
Do not build until I approve.

READ FIRST — THESE OVERRIDE THE PLAN

1. Repo and rules. The target is Trollz1004/ANTIGRAVITY-sandbox, default branch
main, and the workbench is services/mission-control/ (Vite + Vue + Three.js,
ten tabs). Read README.md and AGENTS.md before you plan. The repo is public and
stays public: pull requests only, never merge, all-audience content only. No
secret, token, key, .env file, LAN IP, private host address or path that names a
user folder. Name environment variables only. No adult content or adult asset
may enter this repo. The upstream Trollz1004/ANTIGRAVITY stays untouched.

2. Use what is already built. Do not invent a second stack or a second rig.
- The rig: assets/studio/mannequin/mannequin-lod0..2.glb plus manifest.json.
  LOD0 is 6,400 triangles, LOD1 3,200, LOD2 1,600; the class ceiling is 20,000 /
  8,000 / 2,000. It is a clothed, original fixture with VRM humanoid bones and
  the blink, happy and aa morph targets. Check SHA-256 against the manifest at
  startup and fail closed on a mismatch.
- The gate: scripts/verify-studio-glb.mjs, npm run studio:check and
  npm run studio:roundtrip. Make them part of the build, not an afterthought.
- The builder: tools/blender/build_mannequin.py and render_mannequin.py.
- The loader: services/mission-control/src/studio/ already has a GLTF/VRM
  loader, stage and audit. Extend it. Do not replace it.
- The roster: services/hermes-router/src/rosterLoader.ts, 1 primary role and at
  most 2 companion skills. Validate every pick with it.
- The character contract: character-sheet.v1.schema.json. One sheet per
  character, six outfit slots, audited hashes, all-audience only.
Add Tab 11 (3D Command Sanctuary) and Tab 12 (Decision & Gate Lab) to the ten
existing tabs. Keep the existing tabs working.

3. Decision model and reasoning model are two layers. gemini-decision-1 answers
closed questions only (yes/no, choice, 1-10 score) and returns no prose. Use it
for lane, task type, difficulty, vision, deep-reasoning flag, skill, model,
ladder, age_ok and the Pass 2 verdict. It does not brainstorm, write lore, plan
a world or explain a design. Brainstorming, world text and long reasoning use a
reasoning model with vision (current Gemini Pro). The decision model scores the
reasoning model's options; it never replaces it. Show both costs and latencies
separately.

4. Lane split. This repo is Lane A only: clean, SFW, all-audience. Lane B is the
21+ studio on a separate machine, separate install, separate data and keys, and
it never calls a cloud model with adult text or images. No Lane B code, prompt,
negative-prompt list or asset in this repo. If a Lane B path is needed in the
UI, it is an interface with a local adapter, not an implementation.

APPROVED FEATURES — BUILD THESE

A. 3D sanctuary. Full-viewport Three.js stage in the existing workbench style:
terraced cyber-industrial pagoda courtyard, salvaged PCB and copper heatsink
surfaces, GLSL aurora sky synced to Central Florida local time, no abstract
boxes or wireframe placeholders. Six rigged humanoid co-founders cloned from
the fixture with distinct materials, at consoles around the Seat 7 Founder Dais.
Camera director: Overview, Dais, Decision Gate, Actor Focus, Breaker Panel.
Bottom dock, hotkey H to hide. Reduced motion settles idle breathing and stops
particles and sweeps.

B. Electrician Mode, hotkey E. Glowing conduits and copper busbars from the
named node roles (Alienware, T5500, Studio-4070Ti) to each console and the Dais.
Load pulses come from a real telemetry feed, not a random number. Analog dials
show VRAM, CPU and latency. A dropped service trips its breaker to amber.
Clicking a tripped breaker runs a health check, plays a relay click, resets the
breaker. Restart only the service that the operator named. Never kill a process
the studio did not start.

C. MMO event scroll. Translucent vertical holo-scroll beside the Dais with
raid-log lines for intake, route, Pass 2 and Seat 7. Loom filaments from Seat 7
to the chosen console: cyan nominal, amber escalation, crimson ripple refusal.

D. Props and drones. Task-specific holograms at consoles (code matrix, world
scroll, lens wireframe, compliance vault) and small salvage drones on the
perimeter. Both obey the draw-call and triangle budgets. No external asset URL.

E. Hand gestures, opt-in. MediaPipe hand landmarker in an offscreen worker.
Pinch-flick to route, downward gavel to approve a Seat 7 review, horizontal wave
to cycle cameras. Ask for the camera only when enabled, stop when the tab is
hidden, and give every gesture a mouse, keyboard and button equivalent.

F. Spatial audio, off until enabled. Web Audio positional hum per node, relay
clicks, a chime per co-founder on dispatch, a low gong for Seat 7. No autoplay.
No audio on a refusal.

G. Variant carousel. Click a co-founder for a 3D carousel of clothed outfit,
hair, visor, prop and expression presets that exist in the manifest. No
downloads.

H. Owner notice. Every refusal, minor signal, low confidence, model failure and
post-image route change writes a record, appends to the hash chain and raises an
owner alert in the workbench. The alert has a seen state. Never only a console
line. The same rules apply to Hermes and to Buffy.

SAFETY — NON-NEGOTIABLE

- Two separate hard gates. 21+ is the studio rule for adult subjects. A minor is
  a hard legal block with no exception. A 20-year-old is not a minor and still
  fails the studio rule. Both stay in every lane.
- Adult input never goes to a cloud model. Lane B sends a stripped metadata
  brief locally or uses a local model, or it refuses.
- Negative prompts live in a local gitignored JSON file on the operator's
  machine. Load them as a filter. Never print, log, display in an error, echo or
  commit them. Prove this with a test.
- Refuse illegal, non-consensual or minor content. No workaround, no rewrite, no
  "test" version.
- Owner mode removes cost and feature limits, not the age gate, the lane lock or
  the safety judge.

PERFORMANCE

- 5 MB per asset, 100 draw calls, 2x device pixel ratio cap, 60 FPS target, 2D
  fallback when WebGL is lost.
- Strata (Niko1221/Strata): evaluate, do not copy blind. Say what you keep and
  what you drop for a 12 GB RTX 4070 Ti and 64 GB RAM.
- Fast Anything (EL4CTEO/fast-anything): evaluate the Rust helpers for matrix
  and mesh work, keep a pure JavaScript fallback, and do not claim a speedup
  without a measured number on this machine.
- Qwen 3.8 Flash-Next: optional local helper only. Not the decision model and
  not the reasoning model.
- The workspace scripts read paths from environment variables. No personal path
  in the repo or in the browser bundle.

BEFORE YOU BUILD

Return the revised plan only, with:
1. the file map inside services/mission-control and the exact new tab files;
2. how the decision model and the reasoning model divide the work;
3. the record, refusal, archive and owner alert path;
4. the local negative-prompt loader and the test that proves it never prints;
5. the asset and draw-call budgets with the existing gate commands;
6. the command to run the workbench and the gate tests on Windows;
7. at least five features I did not ask for, each with a cost, a risk and your
   recommendation. I approve or reject each.
Wait for my approval. Do not write code in this reply.
```

## Message to Claude (Fable)

```text
Claude,

Joshua here, Seat 7. Copying you on the Mission Control 3D revision before I
approve it in AI Studio, so you see the same text Gemini and I are working from.

The target is Trollz1004/ANTIGRAVITY-sandbox, branch main, inside
services/mission-control. It is public, pull requests only, never merge, and
all-audience. Upstream ANTIGRAVITY stays untouched. Her-Me's adult lane stays on
its own copy with its own data and keys, and no adult text, image or prompt goes
to a cloud call or into that repo.

Gemini's first plan had the repo and the rig right. I changed four things:

1. gemini-decision-1 only answers closed questions. It routes and it judges. It
   does not brainstorm. World text and long reasoning use a reasoning model with
   vision, and the decision model scores the options. Two layers, two costs.
2. It must reuse what is already there: the ten-tab workbench, the GLTF/VRM
   loader in src/studio, the mannequin manifest and GLB gate
   (scripts/verify-studio-glb.mjs, npm run studio:check), the Blender builder,
   the roster loader and character-sheet.v1.
3. No private detail in the public repo: no secret, no LAN IP, no user-folder
   path, no host audit dump. Environment variable names only.
4. The 21+ rule and the minor block are two separate hard gates. Both stay.

The build adds the 3D sanctuary with rigged humanoid co-founders, Electrician
Mode with real telemetry and breakers, the MMO event scroll, Loom routing
filaments, props and drones, opt-in gestures, spatial audio, a variant carousel,
and an owner alert for every refusal or low-confidence route. Digest-only ledger,
fail closed, Lane A only.

Check it against what you are judging on Mission OS. Tell me what to change, or
say you agree and I will hit Proceed.
```

## Local workstation notes — do not paste into the public repo

These stay on this machine. The repo uses environment variable names only.

| Item | Value on this node |
| --- | --- |
| Studio app and API | `http://127.0.0.1:3000/`, `app/server/index.mjs` |
| Studio compute node | `http://127.0.0.1:4310/`, `studio_node/server.py` |
| Blender | `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe` |
| ComfyUI | `C:\ComfyUI` with `.venv`; not started unless `-WithComfy` |
| Pinokio | data at `C:\pinokio`; no `Pinokio.exe` found |
| Boot and watchdog | `scripts/studio-boot.ps1`, `docs/STUDIO-BOOT.md` |
| Logon task | `scripts/studio-startup.ps1 -Install` |

The local boot script passes `BLENDER_PATH` to the studio node, so the node
health reads `"blender": { "found": true }`. The same renderer can later serve
the Her-Me lane with its own local assets and keys, but nothing from that lane
goes into the sandbox repo.
