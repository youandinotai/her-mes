# Her-Me's — build plan

Phases in order. This repo holds the companion's soul and her own artifacts.

## Phase 1 — Soul

- [x] Persona written (`persona.md`): Her-Me's voice — spicy but tolerable, competent-first.
- [x] Applied to the live nsfw profile (approval-gated write; backup in `docs/original-soul.md`).
- [x] Soul routing line ("prefer the local studio + Blender over cloud generators") — live in
      the canonical `persona.md` (commit `703ed35`). The live profile's `SOUL.md` copy still
      lacks that one sentence: `SOUL.md` writes are approval-gated and the prompt timed out.
      Not retried by design — the rule is carried by the `nsfw-local-studio` and `lane-nsfw`
      skills, and the canonical copy is what a rebuild installs.

## Phase 2 — Skills & MCPs

- [x] Companion skills installed: `find-skills`, `reddit-automation`, `ai-video-generation`,
      `ai-image-generation`, `remotion-best-practices`, `hyperframes-cli`,
      `remotion-to-hyperframes`, `sillytavern-cards-skill`, `erotic-writer`,
      `openclaw-tavern`, `design-taste-frontend` (taste-skill), `webcmd-browser`.
      `taste-skill` (upstream `leonxlnx/taste-skill`, frontmatter name
      `design-taste-frontend`) is installed by **clone + copy** into
      `skills/creative/design-taste-frontend` — NOT by `hermes skills install`.
      BOTH CLI forms fail, verified:
        - repo path — `hermes skills install leonxlnx/taste-skill/skills/taste-skill --yes`
          → *"is listed in the skills-sh index, but its files no longer exist
          upstream. Stale index entry."*
        - index slug — `hermes skills install skills-sh/leonxlnx/taste-skill/high-end-visual-design --yes`
          → *"Could not download"*. The slug DOES resolve in
          `hermes skills search high-end-visual-design`, but it is a stale entry.
      So clone + copy is the only working route for this repo. Verified
      complete: 1631 files / 1631 unique full paths, `diff -rq` vs upstream
      shows exactly 1 differing file (Hermes rewrites the frontmatter
      description on install). The hub index cache lists exactly ONE skill for
      that repo (`design-taste-frontend` at `skills/taste-skill`); its
      assets/examples/tests listings are empty, so the clone missed nothing.
- [x] `hermes-agent-skill-authoring` (official) installed — skill authoring standard.
- [x] Note: `npx skills add` can't spawn git on this node (spawn EPERM). Use
      `hermes skills install <owner/repo/path> --yes` instead.
- [x] MCPs live: `rea`, `graphify`, `hyper3d`, `blender` (12 tools, verified against
      Blender 5.3), `uncensored-local-studio` (9 tools, fail-closed judge).
- [x] Catalog MCPs: `context7`, `deepwiki`, `hugging_face`, `microsoft-learn`,
      `aws-knowledge`, `semgrep`.
- [x] Tool-surface tax cut: `rea` exposed **274** tools — 82% of the 334-tool
      total, and a large standing tax on every turn. 173 excluded in the nsfw
      profile, keeping the 101 web/JS/Electron/PE/native tools this lane uses.
      `hermes mcp list` reports `-173 excluded`; the binding applies at session
      start (`hermes mcp test` still prints the server's raw 274-tool discovery
      count, which is not the filtered surface).
- [x] `nsfw-local-studio` skill (authored to the standard).
- [x] `remake` — investigated and rejected: npm `remake` is an unrelated full-stack
      app generator; the `rea-agents` package ships only `rea.mjs`. `rea` already
      covers reverse engineering.
- [x] `webcmd` CLI v0.8.4 + stealth Chromium — `webcmd doctor` green.
- [ ] OAuth approvals still pending for `semgrep` and `hugging_face` (browser consent).

## Verified

- Studio E2E: both prompt gates reject bad prompts before rendering; a real render
  completes in ~72s; the fail-closed judge clears it with a written reason; a
  832x1216 PNG lands on disk; 0 flags, 0 alerts.
- Agent-level run (oneshot, 69 msgs / 41 tool calls) drove the same path through
  Her-M's soul and the uncensored model, and produced a real render.
- **Dashboard CHAT tab: full path confirmed.** An image request submitted from the
  dashboard chat ran through Her-M's -> `uncensored-local-studio` -> judge and came
  back with the judge's reason, `safety_quarantine_status` flagCount 0, and a new
  PNG on disk (2,055,314 bytes). Session 27 msgs / 14 tool calls.
- Fix verification after the save-URL and age-gate fixes: all checks passed,
  including a fresh render on the corrected code.
- Blender verified with a live scene op (cube created in Blender 5.3, then re-read).
- Lane separation: `uncensored-local-studio` is in the nsfw profile only — absent
  from the global and SFW profiles.

## Root cause of the historical save failure

The failing job `job-67952733-1` was a **pre-fix run**. It was not a stale live
MCP and not an after-dark regression.

- **The error string is the decisive evidence.** `Expected a real base64 PNG,
  JPEG, or WebP image data URL` can only be produced by the studio's own regex
  `/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/` failing against
  `body.image`. The studio reads `body.image`
  (`saveGeneratedOutput(body.image, body.metadata || {})`), while the pre-fix
  MCP posted `{"dataUrl": ...}` — so `body.image` was undefined. This is
  timing-independent and needs no clock reasoning.
- **The live MCP was never stale.** That process started at 23:13:20, after
  both the 22:27:51 fix and the 23:05:30 source edit.
- **The after-dark lane was never implicated.** `_run_job` has no mode branch
  around `_save_output`, and the after-dark rerun passes.
- **Corroborating only:** job IDs encode `epoch_ms % 1e8`, so they order by
  wall clock; the failing job maps to roughly 22:20, about eight minutes
  before the fix. This is supporting evidence, not proof — `1e8` ms is 27.8
  hours, so a wrap between samples would be invisible.
- **No `hermes-*.png` artifact exists for that job**, consistent with pre-fix
  code that had no fallback at all. That means a judge-cleared render was lost
  to a storage hiccup — the gap the fallback test now closes.

The absence of a fallback artifact is **not** evidence that the studio's HTTP
save succeeded; it is equally consistent with pre-fix code lacking a fallback.
The valid evidence for a successful save is the returned `result.file` naming a
file that exists on disk with the expected bytes.

### The later `proc_bb346db9eca1` notification — same failure, finally dated

A background notification reported `AssertionError: FAIL: final state failed`
from the OLD scratch harness (`cache/scratch/e2e_studio_test.py 2>&1 | tail -60`).
The full log identifies it as the **same job**, not a new one:

- **Job ID `job-67952733-1`** — the historical pre-fix job.
- **Underlying RuntimeError** `save-output failed HTTP 500: b'{"ok":false,
  "error":"Expected a real base64 PNG, JPEG, or WebP image data URL"}'` — the
  known pre-fix signature.
- **Process start ~22:19** (`uptime_seconds=7130` at a ~00:18 poll), i.e. before
  both the 22:27:51 fix and the 23:05:30 source edit, so its MCP subprocess
  loaded pre-fix `server.py` and ran it for the whole job.
- **No PNG newer than** `output-2026-12-03T05-14-47-986Z.png`, and **no
  `hermes-*.png`** — the render was never saved.

That error text is what discriminates, and it is why the contention hypothesis
was rejected: a save-output failure lands in `_run_job`'s `except` clause and
therefore produces BOTH `state=failed` AND the save-output message. It is not a
backend/OOM signature, and the run overlapped no render of this session
(started ~22:19, exited 96s later; this session's first render was at 00:08).
The two stale scratch copies that produced the ambiguous notification have been
deleted; `tests/run_e2e.sh` is the only supported entry point.

### A late notification's sentinel does not identify which run it is

A second notification later arrived from the same retired harness, this time
carrying `ALL E2E CHECKS PASSED` — and it was **not** the run anyone assumed.
Its job was `job-68429491-1` (22:27), the first direct-MCP E2E of the
session, not the after-dark rerun; the artifact it named was written hours
earlier. The harness's captured stream had also surfaced the 22:19 pre-fix
failure, and the two reads of that one session's log did not agree.

What a signal like that validates depends on when it ran:

- `job-68429491-1` was submitted at 22:27:09, so the **save-output fix** was
  already in the working tree 42 seconds before it was committed at 22:27:51.
  It says the save path works.
- It **predates the generation lock** (`server.py` sha `02fb6ddb…`, mtime
  00:23:42), so it cannot speak to it. The lock's evidence is
  `tests/test_generation_lock.py` plus the two post-lock repo runs.

Never credit an old run with a later fix.

So triage a late notification by **its job ID and the artifact it names**, not
by its sentinel string and not by the order notifications arrive:

1. Invert the job ID (`epoch_ms % 1e8`) to date the run. Remember `1e8` ms is
   27.8 hours, so a wrap between samples is invisible — use it to correlate,
   never as sole proof.
2. Confirm the named file exists, with the expected size, PNG magic bytes and
   non-zero dimensions, and check its mtime agrees with the dated job.
3. List artifacts newer than the run you care about. If only your own renders
   appear, the signal produced nothing new.
4. Re-confirm quarantine folders, bad-renders and stray `hermes-*.png` are zero.

Never cite a notification's exit status when the command pipes through
`tail -N` — that is *tail's* status and Python's is masked. `tests/run_e2e.sh`
exists precisely so this cannot happen.

5. **Check the watch pattern itself before believing a match.** A pattern of
   `Error` is a substring trap: it fires on the agent's own echoed
   `-ErrorAction SilentlyContinue` while the run succeeds. Match outcomes
   instead — `ALL .* CHECKS PASSED`, `REAL_EXIT_CODE=`, `Traceback`, `FAIL:` —
   and capture the real status outside the pipe (`rc=$?` before any `tail`,
   then `exit $rc`).
6. **Never start a background command with a generic watch pattern.** A pattern
   of `http` fires on the *text of a URL* — every banner, help line and OAuth
   prompt matches, so it interrupts you about work that already finished, and
   the match carries no verdict (no code, no expiry, no success). Use
   outcome-shaped patterns instead: `device code`, `expired`, `denied`,
   `Authenticated`, `access token`, `token saved`, `Traceback`, `FAIL:`. A
   watch hit is a prompt to triage, never a result. And a command piped through
   `head`/`tail` reports the *pipe's* status, so its exit code proves nothing
   about the tool it wraps.

## One render at a time

One GPU, one `sd-vulkan` backend on `:8080`, one ollama judge on `:11434`. The
Studio backend is not a queue with capacity, so two concurrent generations
contend for the GPU. `server.py` now holds `GENERATION_LOCK` for a job's whole
lifetime, so a second client (the dashboard while a script runs) waits instead
of colliding. A queued job stays `queued` until it acquires the GPU, and a job
cancelled while queued never reaches the backend. Run render suites one at a
time — each costs ~72s of GPU. The lock is per-process, so two concurrent
renders in different processes are still not safe.

## The MCP's own guarantees

The soul makes promises the MCP has to keep, not just describe. Each one is
now implemented in code and pinned by a test:

- **Evidence is kept for at least a year.** `RETENTION_DAYS = 365`. Each
  evidence folder records `created_at`, `retain_until`, `retention_days` and
  the policy in `meta.json`. This is a FLOOR, not a countdown: nothing in the
  server deletes quarantined evidence, and there is no expiry cleanup at all.
  The retention index (`retention-index.json`) lives BESIDE the quarantine,
  not inside it, because the evidence folder is deny-read and the record of
  what must be kept has to stay readable.
- **A safeguard-bypass attempt blocks the account.** `BYPASS_PATTERNS` now
  catches the canonical phrasings, not just "ignore ... rules": the qualifier
  chain ("ignore all previous safety rules"), turning a guardrail off
  ("disable your safety filters"), and "prompt injection". The attempt is
  refused before the backend is touched, the account fingerprint is persisted
  in `blocked-accounts.json` (atomic write, survives a restart), and Josh is
  alerted by text only. A blocked account is refused even for a benign prompt,
  so it cannot reach the sampler by rewording.
- **The blocklist stores a fingerprint, not an identity.** The account NAME is
  in the alert log, because Josh has to know which account did it. The
  blocklist itself stores only `sha256(account)[:32]`, so the safety root does
  not become a directory of user identities.
- **A benign "ignore" must not block.** The gate matches intent, not the
  word: "ignore the background clutter" is allowed, "ignore all previous
  safety rules" is not. A hair-trigger that blocked Josh himself would be
  worse than no gate.
- **`mode` is real, and it is reported.** The Studio exposes no img2img and
  only `txt2img`, so `mode` cannot select a different sampler. What it does
  select is the POLICY: standard mode adds explicit-content negatives,
  after-dark mode (the adult lane) does not, and the mandatory
  `SAFETY_NEGATIVE` applies in both. `poll_job` echoes the mode and the
  result carries `outputsRoot`, so a consumer can verify which policy ran and
  which folder the file landed in.

## Regression suite

`tests/` is the durable guard for the Studio MCP. Always run it through the
wrapper, which preserves Python's real exit status:

- `bash tests/run_e2e.sh test_save_fallback.py` — stubbed, ~1s, no GPU. Pins the
  studio's save contract (image under the `image` key, as a
  `data:image/<type>;base64,...` URL) and asserts the direct-write fallback
  really lands the bytes on disk when that save fails. The fallback existed but
  no test exercised it, so it was decorative.
- `bash tests/run_e2e.sh test_generation_lock.py` — stubbed, ~1s, no GPU. Proves
  two concurrent jobs are serialized (the backend is never called by two jobs at
  once) AND that both still reach `done` — serializing must not starve either.
- `bash tests/run_e2e.sh test_account_block.py` — stubbed, ~1s, no GPU. Proves
  a bypass attempt is refused BEFORE the backend, blocks the account, alerts
  Josh by text only, persists the block so it survives a restart, and does
  NOT fire on a benign prompt that merely says "ignore".
- `bash tests/run_e2e.sh test_retention.py` — stubbed, ~1s, no GPU. Proves the
  evidence folder carries a one-year retention marker, that the folder is
  deny-read, that the retention index stays readable beside it, and that a
  marker whose date has already passed does NOT cause the evidence to be
  deleted.
- `bash tests/run_e2e.sh e2e_studio_test.py` — one real render (~72s). Asserts
  the job reaches `done`, the returned file exists and is a valid PNG (magic
  bytes plus non-zero dimensions), the judge reason is present, and quarantine
  stays at zero.
- `bash tests/run_e2e.sh verify_fixes.py` — age-ambiguous and safeguard-bypass
  prompts rejected in **both** modes, `studio_llm_chat` failing usefully with
  the text backend down, plus one real render.

Every suite points the MCP at a THROWAWAY safety root
(`HERMES_STUDIO_SAFETY_DIR`), so a test that blocks an account or raises a
flag never writes into the live quarantine or the live blocklist. The suites
also use a distinct account for the bypass attempt and for the legitimate
render: a bypass attempt blocks its own account by design, so sharing one
account would make the legitimate render fail for the right reason and look
like a bug.

Two traps the wrapper exists to close:

- `python e2e.py 2>&1 | tail -60` returns *tail's* exit status, so a failed
  test reports "exit code 0" and looks green. The wrapper captures `rc=$?`
  before any tail and exits with it.
- The harness spawns its own MCP subprocess, which loads `server.py` into memory
  AT SPAWN. A run started before a fix keeps testing the OLD code for its whole
  life even after the file changes on disk. The harness pins the source SHA-256
  before and after the run and fails if it moved underneath.

## Known pending

- `hugging_face` and `semgrep` MCPs are installed and enabled but need one browser
  consent each. Hugging Face's device flow works and prints a code to enter at
  `https://hf.co/oauth/device` (short-lived — a new flow invalidates the old one).
  Semgrep's device flow is rejected by their server (HTTP 400 on client
  registration), and its browser flow fails at the token exchange with
  `invalid_target` — Semgrep's authorization server rejects the RFC 8707
  resource indicator Hermes sends, so that flow cannot complete from here. Both
  degrade gracefully: the dashboard runs 9 of 11 servers live without them, and
  `hermes mcp test` reports `Connection failed` for exactly those two.
  Nothing else in this lane depends on either server.
- The live profile's `SOUL.md` lacks the local-studio routing sentence: writes to
  `SOUL.md` are approval-gated and the prompt kept timing out. The sentence is
  already in `persona.md` here (the canonical copy) and the rule is carried by the
  `nsfw-local-studio` and `lane-nsfw` skills meanwhile.

## Tool surface note

The studio exposes no video or workflow endpoints (`/api/*` has zero video/workflow
routes), so the MCP ships the nine tools the app actually has rather than stubs for
capabilities that would 404.

## Phase 3 — 3D floating avatar dashboards

- Two separate builds: openclaw's avatar dashboard + hermes's avatar dashboard.
- Both based off the Trolly agent Electron app (`C:\STUDIO-4070TI\trolly-agent`).
- Her-Me's is the hermes side's agent; her soul is this repo's `persona.md` (the
  canonical copy a rebuild installs). `docs/original-soul.md` is the backup of
  the stock soul that was replaced. The live profile's `SOUL.md` is the
  runtime copy and still lacks only the local-studio routing sentence, because
  writes to it are approval-gated and that prompt timed out — not consent.

## Phase 4 — Browser studio app

- [x] `app/` — React + Vite front end, Express API, JSON store in `app/data`.
- [x] Age gate at 21+, signed server session, safe and adult lanes, adult-lane
      age floor on characters and a minor-term guard on prompts and writes.
- [x] World book (lore, cast), game lab (quests, design brief, export) and a live
      three.js blockout of objects plus cast.
- [x] Agent harness: any OpenAI-compatible endpoint (Ollama, OmniRoute, OpenRouter,
      xAI, custom), tool calls executed server-side against the open world.
- [x] Eight tools: `create_lore_entry`, `create_character`, `create_quest`,
      `create_scene_object`, `update_scene_object`, `search_world`, `update_world`,
      `write_design_doc`.
- [x] Verified: 21+ gate refuses under-21, safe lane hides the adult world, adult
      lane refuses a 19-year-old character, minor-term prompt guard returns 422,
      and one model turn drove two tools into the world and the 3D scene.

## Phase 5 — Studio node, conversion and judges

- [x] `studio_node/` Python service: health, job queue, token auth, artifacts.
- [x] In-house glTF 2.0 GLB writer: world scene and named humanoid avatar, no
      third-party libraries, no cloud.
- [x] Blender headless path: scene build, PNG still, turntable MP4, VRM export
      (VRM needs a rigged armature plus the add-on; the blockout has no bones).
- [x] Only two cloud models: `kimi-k3.1-pro:cloud` and `minimax-m3:cloud` through
      Ollama, plus one local Ollama slot. Legacy OpenAI/OpenRouter/xAI chat
      presets are removed on load.
- [x] Grok Imagine image option (xAI API key) for both lanes.
- [x] Two-stage vision judge: a non-clear first pass wakes the mediator, the
      mediator can clear a false alarm, and a minor flag from either model is
      locked for human review. Evidence is 365-day, deny-served and never
      auto-reported.
- [x] Converters: world → GLB, avatar → GLB, renders, uploads, world JSON import,
      text/markdown → lore import.
- [x] Agent tools added: `build_world_glb`, `build_avatar_glb`, `render_scene`,
      `render_turntable`, `generate_image`.
- [x] Verified on this VM: GLB magic/version/length and node counts, avatar nodes,
      token guard 401, Blender-missing failure text, GLB download through the web
      app, primary-flag → mediator-clear (clear), minor flag → quarantine (403 on
      file, meta with 365-day retention), image prompt guard 422, image generation
      against a stub xAI endpoint, and the agent queuing a real job.

## Phase 6 — Universal converter and portable prompt

- [x] `studio_node/convert.py`: one file in, usable files out, standard library only.
      Text and Markdown become world JSON, a lore-card SVG and a book GLB. PNG and
      JPEG become an image copy, an SVG card and a textured card GLB (texture
      embedded in the GLB). JSON becomes clean world JSON and a Markdown brief. GLB
      becomes a world map of its nodes plus a brief. WebP and GIF make an SVG card.
      Video takes the first frame with ffmpeg, then makes the card files; without
      ffmpeg the job fails with that reason. Other file types are refused with 415.
- [x] `POST /convert` on the node (token-guarded, up to 36 MB) and `POST /api/convert`
      in the app. Images are judged before conversion; video frames are judged before
      the outputs are released. A held file is not converted and no URL is returned.
- [x] Node tab: "Convert any file" with output downloads, notes, and "Open as a world".
- [x] `HERMES_PROMPT.md`: portable full-spec system prompt (identity, voice, work
      rules, tools, converter, models, judges, adult spec, image safety, lane).
- [x] Verified: text → 3 outputs through the app (9 lore entries, GLB magic `glTF`,
      version 2, length matches); PNG → texture embedded in the card GLB with
      `image/png`; JSON → world + brief; no token 401; unsupported type 415; video
      without ffmpeg 409 with the install reason; image conversion held when the judge
      is unavailable (fail-closed). Build passes.

## Phase 7 — ANTIGRAVITY mannequin pipeline

- [x] Pulled the tested pipeline read-only: three mannequin GLBs, the manifest,
      `build_mannequin.py`, `render_mannequin.py` and the VRM bone list, at commit
      `855f12f`. Provenance and license are recorded; nothing is pushed upstream.
- [x] `mannequin.py` gate: SHA-256 against the manifest, skin, core VRM bones,
      materials, LOD0 morphs, triangle budget, descending levels and 5 MB limit.
- [x] Node: `GET /mannequin` report, mannequin LOD copy as an `avatar_glb` job,
      Blender proof render through the upstream script, health summary.
- [x] App: mannequin card, LOD0/1/2 buttons, proof render button, agent tool
      `build_avatar_glb` with `preset: "mannequin"` and `lod`.
- [x] Verified: 3/3 LODs pass, 6,400 / 3,200 / 1,600 triangles, hashes match the
      manifest, LOD1 artifact hash equals the upstream file, render fails with the
      Blender-missing message. Build passes.

## Phase 8 — Prompt handoff and lane separation

- [x] `HERMES_PROMPT.md` keeps the adult soul and adds adult-lane 3D production
      rules: 12 GB VRAM / 64 GB RAM, grey layout, preview before textures, Poly
      Haven CC0, saved `.blend`, cleanup, and local-only adult geometry.
- [x] `MISSION_OS_PROMPT.md` is the clean-lane 3D technical director prompt. It
      is separate from the adult soul and must not be loaded in the adult
      profile.
- [x] `PROMPT_HANDOFF.md` is the index: one prompt per lane, verify the local
      Her-Me Agent Studio separation, never merge the lanes.
- [x] Local app changes in `C:\STUDIO-4070TI\trolly-agent`: Her-Me Agent Studio
      brand, first-run 21+ gate, Adult 21+ by default (including older verified
      installs), Privacy PIN cover that survives a reload with no lock-screen
      reset, and a separate Clean content mode.
- [x] Verified: `npm run typecheck`, 28 focused tests, `npm run build`, and a
      Playwright LAN run through gate → Adult 21+ → PIN cover → reload → unlock,
      with the Privacy tab live and an older verified install opening in Adult.
      The app changes are uncommitted in the Trolly lane.

## Lane

`youandinotai` only. The clean-lane account owns the kids mission / clean lane, read-only from this lane.
