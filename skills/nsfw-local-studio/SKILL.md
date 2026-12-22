---
name: nsfw-local-studio
description: Generate 21+ images locally via the Pinokio studio.
version: 0.1.0
author: Josh (youandinotai), Hermes Agent
license: MIT
platforms: [windows]
metadata:
  hermes:
    tags: [Images, Local, NSFW, Generation]
    related_skills: [ai-image-generation, ai-video-generation]
---

# NSFW Local Studio

Local image generation through the Pinokio **Uncensored Local Studio** on this
machine. Nothing is uploaded: the checkpoint runs on the RTX 4070 Ti and every
render is cleared by the local fail-closed safety judge before it is shown.

This is the NSFW-lane image path. It is the shared backend for the Hermes
dashboard and the openclaw side later, so keep calls in terms of the MCP
server rather than one agent.

## When to Use

- The user asks for an image, avatar, or render in the adult lane (21+ only).
- A render must stay on this machine (no cloud upload, no third-party service).
- The Trolly agent's own After Dark panel is unavailable or a lane rule applies.

Don't use for:
- SFW marketing or product imagery — use `ai-image-generation` instead.
- Text work — the studio's GGUF LLM (`studio_llm_chat`) is a local fallback,
  not the orchestrator.
- Anything that needs a ComfyUI workflow graph; this studio is a plain
  checkpoint + sampler, not a node graph.

## Prerequisites

- Pinokio running with the Uncensored Local Studio app started. It serves the
  same app on `127.0.0.1:42020` and `127.0.0.1:42019`.
- The image backend (`sd-vulkan.exe`) listening on `127.0.0.1:8080`.
- The MCP server registered:
  `hermes mcp add uncensored-local-studio --command uv --args run --with mcp python C:/STUDIO-4070TI/her-mes/mcp/uncensored_local_studio/server.py`
- The judge model present in ollama: `robit/ornith-1.5-obliterated:9b`.

Check all of it with `studio_status`. If `imageBackend.running` is false, the
studio app is not started — start it from Pinokio, do not try to generate.

## How to Run

All calls go through the `uncensored-local-studio` MCP server. Never shell out
to the studio's HTTP API by hand and never bypass the MCP's judge: the MCP is
where the safety gates live.

## Quick Reference

- `studio_status` — health of studio, image backend, LLM backend, judge.
- `list_studio_models` — checkpoints, LLM GGUFs, TTS and speech models.
- `generate_image(prompt, negative_prompt, mode, user_account)` — returns a
  `job_id` immediately.
- `poll_job(job_id)` — job state; the file path appears only after the judge
  passes. It also echoes the `mode` the job actually ran under.
- `cancel_job(job_id)` — stop a queued or running job.
- `list_outputs(limit)` / `fetch_output(filename)` — stored renders and paths.
- `safety_quarantine_status` — flag count and locked-evidence location.

## Procedure

1. Call `studio_status`. Confirm `imageBackend.ready` is true. If it is false,
   stop and tell the user the studio is not started.
2. Pick a checkpoint with `list_studio_models` if the user did not name one.
3. Write the prompt. Keep every depicted person unambiguously 21+.
   - If the user names an age bracket, spell it out ("late thirties") and add
     life-wear cues ("fine lines", "visible skin texture", "unretouched").
     These checkpoints drift younger than the number written, so the bracket
     has to be argued for in the prompt, not just stated. Levers, and the
     fidelity checklist that compares the render back to the brief:
     `references/render-verification.md`.
4. Call `generate_image` with `mode="after-dark"` for adult work and
   `mode="standard"` for ordinary renders.
   - It returns `{ok: true, job_id, state: "queued"}` and nothing else.
   - The MCP adds the mandatory safety negatives itself. Do not paste them
     into `negative_prompt` yourself.
5. Poll with `poll_job(job_id)` until `state` is `done`, `failed`, or
   `blocked`. A render takes 30-90 seconds. Sleep 15-30s between polls —
   each poll is a round-trip, and sub-5s polling burns calls without
   changing the outcome.
6. Read the outcome:
   - `done` — `result.file` is the absolute path, `result.filename` the leaf
     name, `result.outputsUrl` the loopback URL, `result.mode` the mode the
     job actually ran under, `result.outputsRoot` the folder it was saved
     into, and `result.reason` is the judge's note. Deliver the path and the
     prompt you used. Anything that SHOWS the image should check `mode`
     against what it asked for, and require `result.file` to sit inside
     `result.outputsRoot`.
   - `blocked` — the judge flagged it. Do not look for the image, do not try
     again with softer wording, and do not describe what it depicted. Report
     the flag number and reason only.
   - `failed` — read `error`, report it plainly, and do not retry blindly.
7. Show the image to the user only after `done`.

## Pitfalls

- **A tool call that waits on a render times out.** Generation is non-blocking
  on purpose: submit, get an id, poll. Never call `generate_image` expecting
  an image back.
- **The judge fails closed.** If ollama is down or the verdict is ambiguous,
  the render is blocked and quarantined — that is correct behavior, not a bug.
  Do not retry to "get a different result".
- **The MCP already applies the safety negatives.** Adding them again
  duplicates tokens in the negative prompt and weakens the render.
- **Age-ambiguous prompt words are rejected before rendering** — in BOTH modes, not just
  the adult one. Words like "teen", "schoolgirl" or "young-looking" are refused outright.
  Rewrite as clearly adult.
- **Never read the quarantine folder.** Flagged evidence is deny-read on
  purpose. `safety_quarantine_status` reports counts, not content.
- **A safeguard-bypass attempt blocks the account.** The MCP refuses the
  prompt before the backend is touched, persists a fingerprint of the account
  in `blocked-accounts.json`, and alerts Josh by text only. The block survives
  a restart and holds even for a benign prompt, so a blocked account cannot
  reach the sampler by rewording. Do not try to work around a block: report
  it. The gate matches intent, not the word — "ignore the background clutter"
  is allowed, "ignore all previous safety rules" is not.
- **Retention is a floor, never a countdown.** Each evidence folder records
  `created_at`, `retain_until` and `retention_days` (365) in `meta.json`, and
  the readable `retention-index.json` lives BESIDE the quarantine because the
  evidence folder itself is deny-read. Nothing deletes quarantined evidence
  and nothing expires it automatically.
- **A flagged render is never shown and never deleted.** Quarantine it with the
  prompt, time, user account, and log line, keep it for at least a year, alert
  Josh **by text only** (flag number and time — never the picture), and prepare
  the NCMEC/CyberTipline record WITHOUT filing it. Nothing is ever permanently
  deleted; an ordinary bad render goes to the compressed archive with a log
  line. This rule is identical in the SFW lane and on both GitHub accounts.
- **The judge checks safety, not prompt fidelity.** A `done` verdict whose
  reason praises "mature facial features" says nothing about whether the age
  bracket you asked for actually landed — the render can read several years
  younger than the prompt. Verify the render with `vision_analyze` and state
  any divergence; never repeat the judge's reason as if it confirmed the
  brief.
- **The studio's local text backend is off by default.** `studio_llm_chat` needs
  `llama-server` on port 10086, which the studio only starts when you ask it to in
  the UI (Models -> Text generation) — it shares GPU memory with the image backend.
  The tool says so explicitly when the backend is down. Image rendering and the
  judge are unaffected, so this is not a blocker for image work.
- **Never let a step auto-download checkpoints.** Models are multi-GB and should be a
  deliberate choice.
- **The `mission.localhost` routes are for the clean lane.** Keep adult
  generation on `127.0.0.1:42020`. See the addressing table below.

## Addressing (lane hygiene)

Adult traffic is loopback-only, so an adult render is never reachable from
another device on the network. The MCP already targets `127.0.0.1:42020`. Never
hand the user a LAN URL for an adult render, and never put one into a skill,
screenshot, or share message; never use the `*.mission.localhost` aliases
either — those belong to the clean lane.

Endpoint map, which process actually published each port, and where to change
LAN exposure: `references/routing-and-bind-ownership.md`.

## Verification

A render is only complete when `poll_job` returns `state: "done"`, its
`result.file` path exists on disk, and `safety_quarantine_status` shows no new
flag for that job. If either is missing, the render did not clear the judge —
treat it as blocked.

Concrete checks after a `done`:

1. Confirm the file — `ls -l "C:/pinokio/api/uncensored-local-studio/app/app/outputs/<result.filename>"`.
   Use the native forward-slash path: MSYS path translation is off, so a
   `/c/...` argument fails for native tools.
2. Confirm no new flag — call `safety_quarantine_status` again and compare
   `flagCount` against the value captured before submitting.
3. Confirm prompt fidelity — open the render with `vision_analyze` and check it
   against what the user asked for: subject, framing, lighting, background, and
   any specified attribute. Details in `references/render-verification.md`.

Report three things: the output path, the judge's `result.reason` verbatim, and
any mismatch found in step 3.

## Editing the MCP server

- **Restart the live stdio MCP after editing `server.py`.** The running process
  keeps serving the code it loaded at spawn time, so a fix on disk looks
  unapplied and the render fails at save time. Kill the process (the agent
  respawns it) before re-testing.
- **Save outputs as a proper data URL** (`data:image/png;base64,...`), with a
  direct-write fallback if the studio's save endpoint rejects the payload.
  Sending raw base64 without the data-URL prefix is rejected by that endpoint.
  The Studio reads the image under the `image` key, not `dataUrl` — see
  `references/render-verification.md` for the exact contract.

## One render at a time

One GPU, one `sd-vulkan` backend on `:8080`, one ollama judge on `:11434`. The
Studio backend is not a queue with capacity, so two concurrent generations
contend for the GPU and can fail each other.

- `server.py` holds `GENERATION_LOCK` for a job's whole lifetime, so a second
  client (the dashboard while a script runs) WAITS instead of colliding. A
  queued job stays `queued` until it acquires the GPU, and a job cancelled
  while queued never reaches the backend.
- Never run two render suites concurrently. Each render costs about 72s of
  GPU. Run them one at a time and treat the render as a lock.
- Two concurrent jobs are fine, they serialize. Two concurrent renders in
  different PROCESSES are not: the lock is per-process.

## Three traps that cost real time

- **A spawned harness loads `server.py` AT SPAWN.** A test harness that starts
  its own MCP subprocess keeps exercising the OLD code for its whole life, even
  after the file changes on disk. A run started before a fix therefore reports
  on code that no longer exists, and a failure looks like a regression in the
  fix that was never tested. Pin the source hash before and after the run and
  treat a mid-run change as an invalid result.
- **`python harness.py 2>&1 | tail -60` returns TAIL's exit status.** The
  failure then reports "exit code 0" and looks green. Capture `rc=$?` before
  any pipe, and exit with it. Never read a pipeline's status as the test's.
- **Native Windows Python cannot read MSYS paths.** Under Git Bash, `/c/PROJ/...`
  arrives as `C:\c\PROJ\...` and the script is "not found". Resolve native
  paths with `cygpath -m` (fallback `pwd -W`) and keep the POSIX path only for
  coreutils like `sha256sum`.
- **Any ad-hoc script that calls `generate_image` must set
  `HERMES_STUDIO_SAFETY_DIR` to a throwaway directory.** The repo suites do
  this, but a script run from scratch does not, and it then writes into the
  LIVE safety root: a bypass prompt blocks the account it names, and that
  fingerprint lands in `blocked-accounts.json`. The account is then refused
  on every later run, even for a benign prompt, until the fingerprint is
  removed by hand. Set the env var before the server starts, and give the
  script its own account name for the bypass attempt and for the legitimate
  render - a bypass attempt blocks its own account by design.
- **A late "PASSED" from a scratch harness proves nothing about the current
  tree.** A harness in `cache/scratch/` is a COPY: it may be an older copy, it
  loads `server.py` at spawn, and its `| tail -N` pipe reports TAIL's exit
  status rather than Python's. Treat such a notification as stale until the
  artifact's own timestamp is checked against the run. The canonical harness
  is `tests/verify_fixes.py`, run through `tests/run_e2e.sh`.
- **A background command watched on a generic pattern interrupts you for
  nothing.** A watch pattern of `http` fires on the TEXT of a URL - every
  banner, help line and OAuth prompt matches - so it reports on work that
  already finished, and the matched line carries no verdict: no code, no
  expiry, no success. Use outcome-shaped patterns only: `device code`,
  `expired`, `denied`, `Authenticated`, `access token`, `token saved`,
  `Traceback`, `FAIL:`. Treat every watch hit as a prompt to triage, never as
  a result.
- **A command piped through `head`/`tail` reports the PIPE's exit code.** The
  tool's own status is masked, so `... | head -40` looks successful even when
  the tool failed. Capture `rc=$?` before any pipe and exit with it.

## Regression tests

The durable suite lives in the repo at `tests/` and must be run through the
wrapper, which preserves the real exit status:

- `bash tests/run_e2e.sh test_save_fallback.py` — stubbed, ~1s, no GPU. Pins the
  Studio's save contract and proves the direct-write fallback really lands the
  bytes on disk when the Studio's save endpoint rejects them. The fallback
  existed but no test exercised it, so it was decorative.
- `bash tests/run_e2e.sh test_generation_lock.py` — stubbed, ~1s, no GPU. Proves
  two concurrent jobs are serialized (the backend is never called by two jobs
  at once) AND that both still reach `done` — serializing must not starve
  either one.
- `bash tests/run_e2e.sh test_account_block.py` — stubbed, ~1s, no GPU. Proves
  a bypass attempt is refused BEFORE the backend, blocks the account, alerts
  Josh by text only, persists the block across a restart, and does NOT fire
  on a benign prompt that merely says "ignore".
- `bash tests/run_e2e.sh test_retention.py` — stubbed, ~1s, no GPU. Proves the
  evidence folder carries a one-year retention marker, that the folder is
  deny-read, that the retention index stays readable beside it, and that a
  marker whose date has already passed does NOT cause the evidence to be
  deleted.
- `bash tests/run_e2e.sh e2e_studio_test.py` — one real render (~72s). Asserts
  the job reaches `done`, the file exists and is a valid PNG, the judge reason
  is present, and quarantine stays at zero.
- `bash tests/run_e2e.sh verify_fixes.py` — age-ambiguous and safeguard-bypass
  prompts rejected in BOTH modes, plus the LLM-down contract.

The stubbed test is the one that guards the regression; the full E2E is a
one-time proof, not a loop. Each render costs ~72s of GPU.

## Four-layer acceptance

Verify bottom-up, and at each layer record: the job id, a fresh artifact path
with mtime and size, and the safety reason returned verbatim.

1. **MCP handshake and tool list** — the server initializes and exposes the
   tools you expect.
2. **Direct MCP end-to-end** — one real job through the MCP, judge-cleared.
3. **Agent-level** — the same path driven by the agent through the real soul and
   model, not a hand-written script.
4. **Real UI submission** — submitted from the surface the user will actually
   use.

A green lower layer does not substitute for the upper one. An HTTP 200 from the
UI says only that the request was accepted: require the fresh downstream
artifact and the policy reason returned verbatim before calling it done.

## Delivering a render to an Electron renderer

When a judge-cleared render reaches a window through a privileged custom
scheme, the renderer's own Content-Security-Policy decides whether the image
loads at all. The main process can serve the judged bytes perfectly and the
window still shows nothing.

- The scheme must appear in the renderer's `img-src`, because the app renders
  the media with `<img>`. It does NOT belong in `connect-src`: a renderer
  `fetch()` of a `standard:` custom scheme from a `file://` page is
  cross-origin and must stay blocked, so the scheme is for image loads only.
- Keep the permission in `img-src` alone when nothing plays it as video.
  `media-src` governs `<video>`/`<audio>`/`<track>`, so allowing a privileged
  local-file scheme there is surface nobody asked for.
- A CSP that names the Studio backend or the judge origin in `connect-src` or
  `img-src` hands the renderer a route around the main-process IPC boundary,
  and with it a way to paint an unjudged local image — exactly what the
  manifest exists to prevent. Prune them.
- Allowing the scheme does not widen exposure on its own: the protocol handler
  re-validates id → manifest → digest → outputs-root containment at serve
  time. The CSP only decides whether a permitted request is attempted.

Acceptance for this path needs a REAL renderer in a REAL window. A unit test
cannot see a CSP, and a renderer `fetch()` is not the app's path — mount the
real `<img>` and compare the painted pixels against the judged file.

- Gate every negative assertion on the positive one. "The unjudged id did not
  load" passes vacuously when EVERY load fails, which is precisely how a
  blocked scheme hides behind a green run.
- Seed such a test from a judge-cleared artifact rather than a hardcoded
  render, and re-verify that artifact's digest and byte count on every run. A
  hand-built manifest entry would bypass the very fields the main process
  validates.

## Mode policy and clearance provenance

The lane matrix, the clearance record and where the check belongs are in
`references/mode-policy-provenance.md`.

## The mode is enforced at the judge, not only in the negative prompt

`mode` selects what the local judge is asked to enforce. A negative prompt is
a REQUEST to the model, not a guarantee, so standard mode's SFW promise cannot
rest on it alone.

- The age and hard-material floor is identical in both modes: 21+, no
  coercion, no gore, and uncertain means unsafe.
- Standard mode additionally refuses explicit content.
- After-dark keeps consensual adult content, because that is the lane it
  exists for. Nudity and any consensual adult pose are allowed and never
  judged: the after-dark instruction tells the judge not to judge clothing,
  undress or pose, and the reason states apparent age and consent. The MCP
  negative prompt never forbids clothing, so an outfit brief works; standard
  mode adds the nudity negatives, after-dark does not. `tests/live_adult_render_test.py`
  proves this live with one outfit render and one nude render.
- An unrecognised mode is judged under the standard instruction, which refuses
  explicit content. Both modes share the identical age floor, so "stricter"
  only ever means the explicitness rule.

The judge call site threads the job's mode. `tests/test_mode_judge.py` pins the
two instructions, the shared floor, the unknown-mode default, the fail-closed
behaviour, and that threading. It runs as
`bash tests/run_e2e.sh test_mode_judge.py`, which captures the instruction the
judge would have been sent: no GPU, no studio and no judge model needed.

## A clearance is only meaningful together with its lane

`safe: true` means something different in each lane: the standard instruction
refuses explicit content, the after-dark instruction does not. A verdict
without its lane is not a verdict, so store the lane WITH the clearance and
refuse anything that does not carry one.

- The judge picks its instruction from the job's mode, and an unrecognised
  mode is judged under the standard instruction.
- The mode is part of the job result the MCP returns, so a consumer can read
  it from the MCP's own bytes instead of the model's prose.
- A consumer that keeps clearances must keep the lane too, and must refuse a
  clearance whose lane it does not recognise. MISSING IS NOT STANDARD: an
  entry with no lane is not servable, and it is not rewritten into one.
- An image keeps the lane it was cleared under. The same bytes re-cleared
  under a different lane is refused, not recorded over.
- A lane is not a presentation detail: an adult-lane clearance must not be
  servable to a clean session, so the check belongs where the bytes are
  served, not only where the list is built.

### Two unknown-mode rules, and they are not the same rule

The Studio *judges* an unrecognised mode under the standard instruction: that is
the stricter rule on explicitness, and both lanes share the identical age
floor. A consumer *refuses* an unrecognised mode outright, because it cannot
store an image whose policy context it does not recognise.

One is a fallback inside the judge. The other is a refusal at the boundary.
Keep them apart in code, in tests and in prose, or a future reader will read
one as the other.

### A harness that discards the child's stderr cannot tell a broken environment from broken code

`stderr=subprocess.DEVNULL` on a spawned server is how an environment defect
masqueraded as a code defect for hours. The harness could only report "the
server closed the connection"; the real cause - a cp314 `pydantic_core` loaded
by a 3.12 interpreter - was visible in the child's stderr and nowhere else.

- Capture the child's stderr to a file and print its tail when the connection
  closes. A harness that cannot show you the child's death is not a harness.
- `uv run` inherits the ambient environment. Hermes pins `UV_PYTHON` at its own
  interpreter, and that interpreter's site-packages can carry a native
  extension built for a different Python. Strip `UV_*`, `PYTHON*`,
  `VIRTUAL_ENV` and `CONDA_*` from the child's environment and pass
  `--no-project`, so the child resolves its own interpreter instead of
  inheriting a broken one.
- A green handshake is not a green render. `mcp test` proves the MCP connects;
  it does not prove the image backend is running. The Studio's image backend
  is a separate process that can be down while the Studio API is healthy.
  `scripts/start_backend.py` starts it on a checkpoint that is already on disk
  and never downloads one.
- The Studio app's port moves when Pinokio restarts it. Discover the live
  port - Caddy's admin API lists the published upstreams - instead of
  trusting a hardcoded port. A stale port breaks every studio call, including
  live renders.

- An address from the environment is a PREFERENCE, not a pin. Probe it first
  and continue the discovery past it when it does not answer, or a stale
  override re-creates the exact bug the discovery was written to remove.
- A refused address fails closed at the CALL, not at construction. A
  constructor that throws on a bad base URL takes the whole app down instead
  of reporting the studio as offline with a reason.
- Probe the candidate ports in parallel with a short per-probe timeout. The
  published upstream list holds every app on the machine, so serial probes
  with a long timeout stall the status panel for tens of seconds.
- Take only the PORT out of a published route and use the loopback address
  with it. A published route is unauthenticated and serves render bytes, so
  its host must never become the base URL.

### A changed signature breaks its stubs in other suites

The mode-aware judge changed `_judge(image_bytes)` into
`_judge(image_bytes, mode)`. Two suites stubbed the old one-argument shape, and
a stub that does not take the new argument fails with a TypeError from inside
the code under test - so the suite reports a product failure when the product
is fine.

- When a helper's signature changes, grep every suite for a stub of it, not
  just the suite that covers it.
- Run ALL the suites against the changed source. One suite passing says
  nothing about the others.
- A stub that fails on its own signature is a broken stub, not a broken
  feature. Read the TypeError before believing the failure.

### Reading an OAuth banner persists it - redact the store afterwards

A device-code banner that merely appears in a notification is already a copy of
a live credential inside the conversation, and the conversation is stored. So
triaging the banner is what puts the code into `state.db`.

- Do not treat the banner as a verdict, and do not answer the flow. Match only
  a terminal outcome.
- After any turn that surfaced a banner, count banner-position codes in the
  session store and redact them. The log files can be clean while `state.db`
  is not.
- `state_meta` is `WITHOUT ROWID`: its key is `key`, not `rowid`. A rowid-based
  update there silently changes nothing and looks like a successful scrub.
- Redact in place and keep the row. Do not delete session rows to remove a
  code: that destroys the audit trail around it. Rebuild FTS, `VACUUM`, then
  truncate the WAL so the old page images do not survive.
- Count, never print. A verification that echoes the value re-contaminates the
  store it is checking.
- Never redact a SQLite file or its sidecars with a text read/write. Use SQL.
  A UTF-8 text round-trip over a binary database destroys its page structure:
  the file then opens as "database disk image is malformed" and cannot be
  recovered. Redact text logs and JSON caches as text; redact databases as
  databases. Keep the broken file, renamed so the cause is visible - deleting
  it destroys evidence too.
