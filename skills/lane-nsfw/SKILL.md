---

name: lane-nsfw

description: "Always-on lane contract for the nsfw profile."

version: 1.1.0

author: Hermes Agent

license: MIT

created_by: agent

metadata:

  hermes:

    tags: [lane, nsfw, git-identity, trollly, youandinotai]

---



# NSFW lane rules (STUDIO-4070TI)



## When to Use



This is the STANDING contract for every task that runs in the `nsfw` profile on

this node — not a skill you load only when an adult request shows up. Read it

before anything that pushes to `youandinotai/*`, touches

`C:\STUDIO-4070TI\trolly-agent`, or produces adult-themed output. If the task

belongs to the kids mission or any repo of the mission account, this is the wrong lane —

use `lane-sfw` instead.



This profile is the **adult lane**. The sibling profile `sfw` is the clean lane.

Both profiles are fully capable; this one owns adult content.



## GitHub identity



- Push as **`youandinotai`** only. Never as the mission account.

- Repo: `C:\STUDIO-4070TI\trolly-agent` -> `github.com/youandinotai/trolly-agent`.

- Repo-local git config pins (the empty entry is load-bearing — it clears the

  inherited helper list so the lane helper is the only one consulted):

  - `credential.helper = ""` (reset)

  - `credential.helper = C:/git-helpers/gh-lane.sh youandinotai`

  - `credential.https://github.com.username = youandinotai`

  - `user.name = youandinotai`

- `C:\git-helpers\gh-lane.sh` is the per-repo credential helper. It reads the

  lane token from gh's keyring at call time (`gh auth token --user <account>`),

  so no token is stored on disk. The repo-local config must list an EMPTY

  `credential.helper` entry BEFORE the lane helper, because that empty entry

  resets the inherited helper list. Without it a globally-configured helper

  answers first and the lane identity is lost.

- `C:\git-helpers\hook-pre-push-lane.sh` is the pre-push boundary hook. It

  reads `lane.identity` from the repo-local config and refuses a push whose

  TARGET remote is owned by the other lane. git calls the hook with the

  remote name as $1 and the remote URL as $2, so the check is against the

  remote actually being pushed to: a cross-lane remote left on the repo for

  reference does NOT block a legitimate same-lane push.

- `C:\git-helpers\lane-init.sh` pins a new or freshly cloned repo to a lane

  (helper, username, user.name, user.email, lane.identity, and the hook).

  Run it right after cloning, before the first push.

- Both gh accounts (the mission account, youandinotai) are logged in on this node.

  `gh auth switch --user <acct>` changes which one is active for plain `gh`

  commands; the lane helper always asks for its own account explicitly, so

  the active one does not affect lane pushes.

- **Rebasing a Freebuff PR onto a moved base.** When the base branch advances,

  `gh pr view` reports `mergeable=CONFLICTING` / `mergeStateStatus=DIRTY`. The

  PR head branch usually lives on the **mission account's** repo even when the PR

  targets the youandinotai repo, so the push must come from the SFW lane clone

  or the lane hook refuses it.

  1. Fetch the PR head as a ref: `git fetch origin "+refs/heads/<branch>:refs/remotes/origin/<branch>"`.

  2. Create a worktree, check out the branch, `git rebase <new base sha>`.

  3. Resolve conflicts by UNION where both sides added capability (imports,

     harness lists, doc sections), and by taking the NEWER side where they

     genuinely disagree (port numbers, allowlists).

  4. `git merge-file -p --diff3 ours base theirs` is more reliable than

     hand-merging for large files.

  5. Verify with `npm run typecheck` AND `npm test` before pushing — a bad

     union can compile but silently drop a whole file's tail.

  6. Push with `--force-with-lease` from the SFW lane clone, using the explicit

     commit SHA (not `FETCH_HEAD`, which a later fetch overwrites).

  7. Wait ~30-60s and re-check `mergeable`; GitHub recomputes asynchronously and

     may report `UNKNOWN` right after the push.

- **Browser account switching is the fast path for GitHub logins.** The Edge

  profile has both GitHub accounts signed in. Click the avatar at the top right,

  then the **"Account switcher"** button in the dropdown, and pick the account.

  Same for Gmail: click the Google account icon top right and swap accounts.

  This matters because each GitHub account's sudo-mode verification code goes

  to a DIFFERENT inbox: `youandinotai` -> `its own registered email`,

  the mission account -> `its own registered email`. Check the matching inbox before

  hunting for a code that will never arrive.

- `gh auth login --web` device codes EXPIRE in about 15 minutes. If a code is

  rejected as `expired_token`, start a fresh `gh auth login` rather than

  retrying the same code.

- Verify identity from inside the repo, never from a bare shell:

  `cd <repo> && printf 'protocol=https\nhost=github.com\n\n' | git credential fill`

  A bare `git credential fill` can pop Git for Windows' modal helper-selector

  dialog on the user's desktop.

- `.git/hooks/pre-push` enforces the boundary: it parses the remote owner and

  refuses a push to a repo owned by the other lane's account. Verified live: even with the credential

  overridden to the other lane's account (an account that CAN push there), the hook refuses

  and no branch lands.

- **The hook is per-repo, so it blocks by the REMOTE you name, not by the

  content.** Pushing a branch that lives on the other lane's remote from this

  lane is refused even when the content is SFW-clean and the PR is the SFW

  lane's own work. That refusal is correct: to move a branch that belongs to

  the other lane's repo, push it FROM that repo's checkout (the SFW lane

  working tree), not from here.

- **A PR's head branch may live in the OTHER lane's repo.** Open PRs against

  `youandinotai/trolly-agent` from the SFW side keep their head branch on

  the other lane's `trolly-agent`. Check `gh pr view N --json

  headRepositoryOwner,headRefName` before pushing a rebased branch, and

  fetch that repo as a remote rather than assuming `origin` holds it.



### NEW or FRESHLY CLONED REPOS



A repo without lane-local config falls back to the global Git Credential

Manager, which authenticates as **the other lane's account** - wrong for this lane. Pin every

lane repo immediately after cloning it, before the first push:



```bash

sh C:/git-helpers/lane-init.sh nsfw /path/to/repo

```



It sets the credential helper (including the load-bearing empty reset entry),

`credential.https://github.com.username`, `user.name`, `user.email`,

`lane.identity`, and installs the boundary hook if absent.



## Hard lane boundary



**Never push to, create, fork, comment on, or open a PR against any repo

owned by the mission account.** Reading one of the mission account's repos for reference is fine. Writing back is not.



The mission account owns the kids mission (`#UntilNoKidInNeed`,

`domains/untilnokidinneed.com` in ANTIGRAVITY) and the clean lane. Adult

material must never reach that surface.



If a task seems to require touching a repo of the mission account, stop and say so.



## Content rules



- Adult work is permitted here. Always legal, always consensual.

- Every depicted person is **21+**. No minors, ever, in any form.

- No gore, no extreme violence.

- Negative prompts for underage and illegal content stay in place. They are

  mandatory, not decoration.

- If an accidental negative or illegal image is produced, **never delete it**.

  Move it into the locked evidence folder, log the prompt, time, account and

  log line, keep it for at least a year, and alert Josh **by text only**

  (flag number and time, never the picture). Nothing is ever permanently

  deleted. An ordinary bad render (a melted hand, a broken face) goes into

  the compressed archive with a log line. The NCMEC/CyberTipline record is

  prepared, never filed — an attorney sets up Josh's company account.

  This rule is identical in the SFW lane and on both accounts. The Studio MCP

  now ENFORCES it: a one-year retention marker on every evidence folder, a

  readable retention index beside the deny-read quarantine, and an account

  block after a safeguard-bypass attempt. See the `nsfw-local-studio` skill.



## This repo: youandinotai/her-mes (Her-Me's Studio)

- Read `AGENTS.md` in the repo root first. It is the shared rule book for every AI tool here, imported by `CLAUDE.md` and `GEMINI.md`.
- The studio app lives in `app/` (Vite + React front end, Express server on loopback `127.0.0.1:3101`, data in `app/data/`, local GIF art in `app/data/her-images/`).
- Buffy Easy Button: open `http://127.0.0.1:3101/easy` for the green light, or use `node app/scripts/easy-button.mjs status|ship|preview` / the `easy_status`, `easy_ship`, `easy_preview` MCP tools. Ship runs fix scripts, checks, build and tests, then commits, merges, pushes `main`, deletes merged branches and keeps the preview server up. Details: `skills/buffy-easy-button/SKILL.md`.
- Loopback preview only: the studio is not deployed to a cloud host.

## Where the work lives



- Primary repo: `C:\STUDIO-4070TI\trolly-agent` (Electron + Vue 3 + TS Trolly

  Agent app). Read its `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `HANDOFF.md`,

  `LOCAL-NOTES.md` before editing.

- Her-Me's fork of that app: `C:\STUDIO-4070TI\her-mes-avatar`. It reduces the

  app to ONE judged image path — agent -> `uncensored-local-studio` MCP ->

  fail-closed judge -> save -> judged-output manifest -> `trolly-media://` URL

  — with no second judge, no second quarantine and no alternate generator.

  `ARCHITECTURE.md` there states the rules;

  `tests/one-pixel-path.test.mjs` enforces them by walking the production

  import graph, and `scripts/live-render-check.mjs` drives one real render

  end to end. It has a LOCAL git repo with NO remote, so it cannot be

  published by accident; publishing it is a separate, explicit decision.

- Companion persona: **Her-Me's** — the nsfw profile's `SOUL.md` (loaded fresh

  each message, no restart). Canonical copy: `C:\STUDIO-4070TI\her-mes\persona.md`,

  repo `github.com/youandinotai/her-mes` (private, lane-pinned).

- `SOUL.md` is a protected filename: write_file/terminal writes to ANY file named

  `SOUL.md` (even in a plain git repo) are approval-gated. Use `patch` for edits,

  and keep canonical copies under a non-protected name (e.g. `persona.md`).

- **An approval timeout is not consent.** A protected-file write whose approval

  prompt timed out has NOT been approved. Do not retry it through a shell, an

  alternate writer, or a rename — that is the same edit by another route. Keep

  the canonical copy under a non-protected filename, make sure an enabled skill

  already carries the behavior, and tell the user explicitly that the approval

  is still outstanding.

- `config.yaml` is also agent-protected: `patch`/`write_file` are refused. Use

  `hermes config set <dotted.key> <value>` for scalars. **Lists DO work** — pass

  them as a JSON array, e.g.

  `hermes config set mcp_servers.rea.tools.exclude '["tool_a","tool_b"]'`.

  This is the only supported way to narrow an MCP server's tool surface; the

  exclusion list is the server's own tool names, and `hermes mcp list` then

  reports `-N excluded`. The binding applies at session start — `hermes mcp test`

  still prints the server's raw discovery count, which is not the filtered

  surface.

- `HANDOFF.md` and `LOCAL-NOTES.md` describe the **old** node's `D:\Trolly`

  layout. This machine is C:-only. Verify a service exists before relying on it.

- 3D generation: **Hyper3D is a CLOUD service** — it ships prompts/geometry off

  this machine. It is **DISABLED in this profile**

  (`mcp_servers.hyper3d.enabled = false`); the clean-lane profiles keep it

  enabled. For the adult lane keep 3D LOCAL: use the `blender` MCP. Do not

  send adult avatar geometry to hyper3d.

- **A deleted OAuth grant comes back unless the CLIENT registration goes too.**

  A grant in `mcp-tokens/` is not only what is on disk: a long-lived process

  keeps the access and refresh tokens IN MEMORY and refreshes on the access

  token's expiry, rewriting the file. For hyper3d that was hourly, on the

  hour, and it kept happening AFTER `enabled = false`, after the gateway

  reconciled the server out of the session, and after the grant file was

  deleted. So "it is disabled" and "I deleted the token file" are both

  insufficient; only removing the cached CLIENT registration breaks the

  chain.

  - To clear a lane-forbidden grant: remove `hyper3d.json`,

    `hyper3d.json.refresh.lock`, `hyper3d.client.json` and

    `hyper3d.meta.json` from the profile's `mcp-tokens/`, MOVING them to a

    quarantine folder OUTSIDE that directory (never delete them) with a

    timestamped log line. A refresh POST with no cached client registration

    is rejected `invalid_client` and fails CLOSED instead of re-writing the

    grant.

  - `hyper3d.meta.json` alone is public server metadata (endpoints, supported

    grants, PKCE methods — no secret) and Hermes re-fetches it on any connect

    attempt. Its presence is NOT a leak; a `hyper3d.json` is.

  - Verify: `hermes -p nsfw mcp test hyper3d` must report `no cached tokens

    found` and must NOT recreate `hyper3d.json`. Then re-check the token dir

    after the next expiry boundary — a live session's refresh timer outlives

    the file, so the removal is only proven one boundary later.

  - The clean lane's own hyper3d client registration was rejected

    `invalid_client` on 2026-12-03, so the clean lane's hyper3d needs an

    interactive re-login before it works. That is the clean lane's business;

    do not re-authorize it from this lane.

- `hugging_face` is a CLOUD endpoint enabled in this profile. Unlike hyper3d it

  does not ship adult geometry, but OAuth means adult-session search queries and

  model names leave this machine, so it is the same category of egress - treat

  it as clean-lane-first and raise it with Josh before leaning on it. HF

  authentication is currently **externally blocked** here: device codes expire

  unattended and the harness browser is refused, so no token is persisted. HF

  OAuth is an enabler only - it must never trigger a model or LoRA download,

  because acquisition stays deliberate. Keep any device code or token out of

  commits, logs, skills and memory. Do not re-run the login to "try once more":

  each attempt burns a device code, produces nothing, and - behind a broad

  watch pattern - hands the user another interrupt about a window that closed

  before the notification even arrived. There is no automated route here: the

  harness browser is refused with 403, so the only viable path is a FOREGROUND

  interactive login with Josh at the browser inside the code's lifetime.

  Verified 2026-12-03: every backgrounded device flow in the batch started

  BEFORE the 02:51 rule commit, nothing has started one since, and no retry

  mechanism exists (both cron DBs empty, no scheduled task) — so the rule is

  holding. The residual exposure is the server staying ENABLED in the adult

  profile, which is Josh's call, not the agent's.

- **A NEW process id does NOT mean a fresh flow, and the MCP OAuth manager

  does NOT mint device codes.** Both facts are verified, and both are the

  opposite of the obvious reading — so read them before concluding anything.

  - Read `started_at` first. A watch notification can surface hours after its

    process exited, so a session id you have not seen before may still belong

    to a drained batch. `proc_cdfe443192e0` looked like a fresh flow (an id

    not in the drained list) but started `2026-12-02T23:30:43`, over three

    hours before the rule existed.

  - The manager's own attempts fail closed and mint nothing: 44 logged

    attempts on `hugging_face`, every one `failed initial authentication,

    parking`, with ZERO `Code:` banners in the profile log. Device codes come

    only from an explicit `hermes mcp login` run. So an enabled oauth server

    is NOT self-minting codes, and the "never background a login" rule fully

    covers the manager's behaviour. It is the server's continued presence in

    the profile that keeps every attempt coming.

  - Poll a process's output REDACTED. A device flow's output carries the

    code itself, so a raw `poll`/`list` writes it into Hermes' tool-output

    cache on disk. Print the status and `started_at`, never the banner.

    Expired, unapproved codes grant nothing, but they are still credential

    material on disk and must not be reproduced in a reply, a commit, a log,

    a skill, or memory.

- `semgrep` OAuth is **externally blocked** here: Semgrep rejects Hermes' OAuth

  client registration with `invalid_target` (device-flow registration fails

  with HTTP 400), so no consent would make it succeed. No token is persisted -

  `hermes -p nsfw mcp test semgrep` reports no cached tokens - and the callback

  port 127.0.0.1:27890 is left unbound after a failed attempt. Do not re-run

  the login: every attempt prints fresh authorize URLs, and with a broad watch

  pattern that hands the user another interrupt. It is also a cloud endpoint,

  so treat it as clean-lane-first like `hugging_face`.

- **Never background an OAuth login behind a watch pattern.** Device and browser

  flows need a human at the terminal inside the code's lifetime, so a

  backgrounded attempt is guaranteed to expire unattended. Worse, a pattern

  like `http` or `open http` fires on the BANNER TEXT, so the user is

  interrupted about a window that already closed, with no verdict in the

  match. Run `hermes mcp login ...` in an interactive foreground terminal, or

  do not run it. If a watch is unavoidable, match terminal verdicts only:

  `Authentication failed`, `expired`, `Authenticated`, `token saved`, `denied` -

  so it fires once, carrying the real outcome.

  The general rule: ANY OAuth banner fragment is not a verdict - a device

  code, an authorize URL, or a PKCE `state`/`code_challenge` value. Each

  fires on a window OPENING, never on approval. Do not enumerate patterns to

  avoid them; match terminal verdicts only, so a watch fires once and carries

  the real outcome. An authorize URL is worse than a device code because it

  carries live PKCE values - never write one, or a device code, to a file, a

  skill, a commit message, a log, or memory.

- **Pin every profile-scoped query.** `HERMES_HOME` points at the NSFW profile,

  so bare `hermes` resolves to THIS profile — `hermes` and `hermes -p nsfw`

  read the same `profiles/nsfw/config.yaml`. The global

  `AppData/Local/hermes/config.yaml` is a DIFFERENT file. Pin with

  `hermes -p nsfw ...` when you need to prove which file you read.

- Local image generation: Pinokio **Uncensored Local Studio** on

  `127.0.0.1:42020` (app also on `:42019`), `sd-vulkan` backend on `:8080`.

  Driven by the `uncensored-local-studio` MCP in `C:\STUDIO-4070TI\her-mes\mcp\uncensored_local_studio\server.py`.

  Its REST API is `/api/*` (NOT FastAPI — `/openapi.json` returns the SPA fallback HTML);

  image generation posts straight to `http://127.0.0.1:8080/sdapi/v1/txt2img`.

  Every render passes the fail-closed judge (`robit/ornith-1.5-obliterated:9b` via ollama

  `:11434`, same rule as `trolly-agent/electron/main/after-dark-safety.ts`).

- **The Studio MCP enforces the lane's own promises, and each one is tested.**

  - A safeguard-bypass attempt is refused BEFORE the backend is touched, the

    account fingerprint is persisted in `blocked-accounts.json` (atomic write,

    survives a restart), and Josh is alerted by text only. A blocked account

    stays blocked even for a benign prompt, so it cannot reach the sampler by

    rewording. The gate matches intent, not the word: "ignore the background

    clutter" is allowed, "ignore all previous safety rules" is not.

  - Quarantined evidence carries a one-year retention marker

    (`retention_days: 365`) in `meta.json`, and the readable

    `retention-index.json` lives BESIDE the quarantine because the evidence

    folder is deny-read. Retention is a FLOOR, not a countdown: nothing

    deletes quarantined evidence and nothing expires it automatically.

  - The blocklist stores `sha256(account)[:32]`, never the account name; the

    alert log carries the name, because Josh has to know which account did it.

    That asymmetry is deliberate, not an accident.

  - `mode` is a real policy switch and it is REPORTED: standard mode adds

    explicit-content negatives, after-dark mode does not, the mandatory

    negatives apply in both, and `poll_job` echoes the mode plus the

    `outputsRoot` the file was saved into. A consumer that shows the image

    should check both.

  - Run the suites from `C:\STUDIO-4070TI\her-mes` with

    `bash tests/run_e2e.sh <file>`. They point the MCP at a THROWAWAY safety

    root (`HERMES_STUDIO_SAFETY_DIR`), so a test that blocks an account never

    writes into the live blocklist, and they use DIFFERENT accounts for the

    bypass attempt and the legitimate render - a bypass attempt blocks its own

    account by design, so sharing one account makes the legitimate render fail

    for the right reason and look like a bug.

- 3D in Blender: the `blender` MCP (`uv run --with mcp-for-blender mcp-for-blender`)

  talks to the Blender 5.3 addon's socket on `127.0.0.1:9876`. Blender must be running;

  the addon's auto-start server is on by default.

- Restart the `uncensored-local-studio` MCP server after editing its `server.py`.

  The live stdio process keeps serving the OLD code, so a fix on disk looks

  unapplied and the render fails at save time. Kill it (Hermes respawns it):

  `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*uncensored_local_studio/server.py*' -and ($_.Name -eq 'python.exe' -or $_.Name -eq 'uv.exe') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`

  Do NOT widen that filter to `*uncensored_local_studio*`: the PowerShell

  command line itself contains the pattern text, so the filter matches the

  shell running it and kills it (exit code 4294967295, nothing restarted, and

  it looks like it worked).

- Do NOT use `*.mission.localhost` for adult traffic, and never hand the user

  a LAN address for an adult render — no skill, screenshot, or share message may

  contain one. The canonical loopback endpoints, which process actually

  published each port, and where to change LAN exposure live in the

  `nsfw-local-studio` skill - see that skill's own

  `references/routing-and-bind-ownership.md`. Both

  LAN exposures (the Pinokio-published API route and ollama's judge port) are

  configured outside Hermes, so changing them is the user's call in Pinokio's

  route config and ollama's host config.

- The studio's local GGUF text backend (`llama-server.exe`, port 10086) is NOT running by

  default — only the image backend (`:8080`) is. `studio_llm_chat` needs it up; the image

  path and the judge do not. Check `/api/llm/status` before using the chat tool.

- Driving the Hermes dashboard CHAT tab headlessly: the chat is an xterm TUI, so

  `Input.insertText` alone never commits. Dispatch a real `paste` ClipboardEvent on

  `.xterm-helper-textarea`, then a CDP `rawKeyDown`/`keyUp` for Enter. Read the reply with

  `capture_screenshot()` (the TUI is canvas-rendered — `innerText` is empty).

- **Installing third-party skills.** Prefer `hermes skills install <owner/repo/path>

  --yes` (GitHub, skills.sh, clawhub). If registry resolution fails, clone the

  source and copy the skill folder into the ACTIVE profile's

  `skills/<category>/<name>/` — never another profile's tree.

  Verify the install against the source: compare RELATIVE FULL PATHS, because

  asset trees legitimately reuse basenames like `index.md` and a

  basename-uniqueness count undercounts the files; then use `diff -rq` to

  separate genuinely missing files from installer-owned metadata rewrites. When

  the source folder, the registry label, and the installed frontmatter `name:`

  disagree, the installed frontmatter and `hermes skills list` are

  authoritative.

- **Exception — `leonxlnx/taste-skill` must be installed by clone + copy.**

  BOTH CLI forms fail, verified:

    - repo path — `hermes skills install leonxlnx/taste-skill/skills/taste-skill --yes`

      → *"is listed in the skills-sh index, but its files no longer exist

      upstream. Stale index entry."*

    - index slug — `hermes skills install skills-sh/leonxlnx/taste-skill/high-end-visual-design --yes`

      → *"Could not download"*. The slug DOES resolve in

      `hermes skills search high-end-visual-design` (and `hermes skills search

      leonxlnx` returns 10 hits) — it is a stale entry, so it still won't install.

  So: clone the repo, copy `skills/taste-skill` into

  `skills/creative/design-taste-frontend`, and let the frontmatter `name:`

  (`design-taste-frontend`) name the folder. Verified complete: 1631 files /

  1631 unique full paths, `diff -rq` vs upstream shows exactly 1 differing file

  (Hermes rewrites the frontmatter description on install — that is expected,

  not a broken install). The hub index cache lists exactly ONE skill for that

  repo, so the clone missed nothing. Do NOT retry either CLI install for this

  repo, and do NOT report "taste-skill install failed" — the skill is present

  and enabled.

- **The local safety judge model must actually be installed**, or the

  fail-closed path blocks EVERY render and the app looks broken rather than

  unsafe. Check with `ollama list` before trusting a configured default, and

  prefer a model that is present on this node. A judge that is unavailable

  must refuse to DISPLAY a render and archive it — never discard it.



## Interactive OAuth for MCP servers



OAuth-backed MCP servers need a human in the loop. Do it this way:



1. Run `hermes mcp login <name>` in a FOREGROUND terminal and keep it alive

   through the approval. A backgrounded flow's device code expires while the

   user is still reading it, and a browser that opened is not an approved grant.

2. Starting a new device flow invalidates the previous code. Read the code from

   the CURRENT flow; never reuse an older one.

3. Verify with `hermes mcp test <name>` and a persisted token file under the

   profile's `mcp-tokens/`. Do not assume the browser step completed.

4. A server that cannot authenticate must degrade gracefully: keep it enabled,

   confirm the rest of the stack does not depend on it, and say plainly in the

   handoff that it is unauthenticated rather than quietly dropping it.



## Model routing



Hermes itself is the primary orchestrator: `huaquoctoan123/minimax-m3.1-uncensored`

(cloud minimax via ollama at `127.0.0.1:11434/v1`, provider `ollama-launch`).

Chosen over stock deepseek-v4-pro, which refuses explicit content. The upstream

model's baked "FRIDAY-UNLEASHED" Modelfile system prompt is superseded by the

local `her-mes-m3.1` model — same weights, Her-Mes SYSTEM block, built from

`scripts/hermes-modelfile` (`ollama create her-mes-m3.1 -f scripts/hermes-modelfile`).

Hermes's own system prompt (SOUL.md) still overrides it, so the lane hard rules

(21+, consensual, no minors, no gore) win. Local GGUF fallback (ollama):

`robit/ornith-1.5-obliterated:9b`, `jimscard/new-adult-writer`,

`razoring/bonsai-2.5`, `joshlcoleman/Fable`, `rickypantis83/reef`. Delegated

work goes to OmniRoute (`auto/best-reasoning` at `http://192.168.0.15:20128/v1`);

the key is `OMNIROUTE_API_KEY` in this profile's `.env`.



## Related skills



- `lane-sfw` — the clean lane's rules.

- The `github` skill, under "Several GitHub accounts on one machine" — the

  mechanism behind the per-repo identity pinning and the push guard.




## Corrections (2026-12-03)

- A queued watch hit outlives acknowledging its process. A hit is queued when the
  line matches, so a late delivery from a drained batch is normal and is not
  evidence of a fresh flow. Verify from the stores, never by re-polling the
  process: a poll re-persists the preview, and a device flow's preview carries
  the code while an OAuth preview carries a live authorize URL.
- Removing a token file plus its cached client registration does NOT stop an
  in-memory holder from re-persisting a rotated grant on its own hourly cadence,
  and `enabled: false` does not gate that refresh either. Remove the server
  entry from the profile so no OAuth manager remains to refresh it, then
  quarantine what came back.
- A `WITHOUT ROWID` table has no `rowid`, so `UPDATE ... WHERE rowid=?` raises
  and aborts the whole transaction, leaving every scrubbed row untouched. Key
  such tables by their real primary key, and confirm rows still parse afterwards.

### A long-lived process can re-persist an OAuth client registration from memory

Removing a server entry and quarantining its token files does not clear a
long-lived process that already holds the registration in memory. On the next
refresh boundary it writes the client registration and the refresh lock back to
disk, and the registration is what lets a grant reappear and rotate.

- Structural removal - the cached registration, the token store and the config
  entry evicted together - is what closes the path. Disabling the server is
  not enough, and neither is deleting its files.
- Quarantine whatever reappears and log it. Never delete it.
- Until that process is restarted, the on-disk state can regress. Say so
  plainly rather than reporting the lane as clean.

### A public scrub must cover every identifier that maps to the account

Neutralizing the account name is not enough. The lane rules also said which
INBOX each account's verification code goes to, and that mapping named the
personal address behind each account. The name was gone; the person was not.

- When scrubbing a public repository, search for every identifier that
  resolves to an account: the name, its email address, its SSH key comment,
  its GitHub noreply address, and any handle that appears alongside it.
- A worktree scrub does not scrub history. The address stays in every commit
  that contained it. Rewriting published history is destructive and needs the
  owner's decision; do it silently, never.
- Keep the local copy complete. The published copy is a document; the local
  copy is the operating truth, and the difference between them is deliberate.

### A verification that cannot fail is a hollow pass

A scrub whose UPDATE binds its `WHERE` values before its `SET` values matches
zero rows. It reports success, and a verify written with the same logic
counts the same zero and calls it clean. Two hollow passes in a row look
exactly like a fix.

- Assert that the statement changes rows: check `cursor.rowcount`, and count
  the rows before and after. A scrub that rewrote nothing is a failure, not a
  pass.
- Verify with logic independent of the mutation's logic. Same regex, same
  counter, same window - and the same bug passes.
- Count by the shape you intend to remove, in a context tight enough that
  ordinary text cannot match. A 90-character window around the words "token",
  "auth" or "code" sweeps up every MAC-address-shaped token and turns a clean
  store into a permanent red herring.
- When a verification disagrees with the previous one, suspect the
  verification before the world. Re-read the numbers: the counts fell, rose
  and fell again, which is the signature of the check contaminating the thing
  it checks.


### A report that prints at the end is a report that dies at the end

A multi-step script that accumulates its findings in a list and prints them
once, at the very end, loses every line of them when the last step throws.
The exception is the only thing that reaches the user, and it says nothing
about the twenty checks that already passed.

- Print each step's result as it completes, or write it to a file as you go.
  A partial report is still a report; a swallowed one is a mystery.
- A pipeline reports the exit status of its LAST command, not the harness's.
  `node harness.mjs | tail -20; echo $?` prints tail's status, so a FAIL
  sitting beside `RC=0` is a lie. Redirect to a file, read the status first,
  then read the file.
- Run Node and npm work through the terminal tool. On Windows `npx` has no
  extensionless executable, so a subprocess spawn fails with WinError 2 and
  the traceback points at the harness instead of the shim.

### A failure message that cannot tell a refusal from a defect is a hollow pass

A safety harness that reports one string for "the safety system correctly
refused" and "the product is broken" teaches its reader to distrust the
safety system. The next reader sees a FAIL, assumes the guard is faulty, and
weakens it.

- Name the cause, not the symptom. "render not clean: blocked" says nothing;
  "render REFUSED WITH NO REASON AND NO FILE: the judge was unreachable and
  the gate failed closed" says exactly what to go look at.
- A refusal that carries a reason is the gate working. A refusal with no
  reason and no file is the gate failing closed on an unreachable judge.
  Those are opposite findings and must never share a string.
- When a downstream count moves because of an upstream event, say so instead
  of failing twice for one cause. A quarantine flag raised by the refusal
  under test is explained by it, not a second fault.
- A harness that passes and fails on the same code is a hollow pass. Before
  believing a green run, confirm the failing case's own identity: its test
  name, its account, its safety root.

- A background notification's exit code is the WRAPPER's, not the harness's.
  A batch entry can report "completed normally (exit code 0)" while the gate
  inside it printed GATE_RC=1. Read the inner marker - GATE_RC,
  REAL_EXIT_CODE, native rc=, ALL ... CHECKS PASSED - never the process-level
  status.
