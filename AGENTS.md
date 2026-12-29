# AGENTS.md — Her-Me's Studio (all AI agents read this first)

Canonical instructions for every coding agent, local or hosted: Buffy / Freebuff,
Codex, Claude Code, Gemini CLI, Cursor, GitHub Copilot, OpenCode, Aider and
Hermes. The tool-specific files (`CLAUDE.md`, `GEMINI.md`,
`.github/copilot-instructions.md`, `.cursor/rules/her-mes.mdc`) import or point
to this file. If two files disagree, this file wins.

## What this repo is

- **Her-Me's Studio**: an adult-gated (21+) companion and world-building studio.
  - Front end: `app/src/` — Vite 6 + React 18 + TypeScript (`app/src/*.tsx`).
  - Server: `app/server/index.mjs` — Express on loopback `127.0.0.1:3101` by default.
  - Data: `app/data/studio.json` and `app/data/her-images/` (runtime data, not in git).
- **Repo**: `youandinotai/her-mes`, branch `main`. **Push as `youandinotai` only.**
  Never push to any repo of the clean-lane / mission account.
- **Prompts** (load exactly one): `HERMES_PROMPT.md` (adult studio) or
  `MISSION_OS_PROMPT.md` (clean 3D lane). `persona.md` is the canonical copy of
  the live soul. Writes to a file named `SOUL.md` are approval-gated; edit
  `persona.md` instead.

## Hard rules

- **21+ everywhere.** No minors, no gore, no non-consensual content, in text, images, 3D or metadata.
- **Adult lane stays local.** The adult lane never sends content to a hosted model; it uses the active adult local provider only. SFW-lane stock search (Pexels / Unsplash) is safe-lane only.
- **Lane safety at serve time.** A safe (SFW) session never sees adult diary entries, facts, skip counts or art. `/api/her-images/:file` serves `nsfw-*` files and `scene-her-adult.gif` only in the 21+ lane (403 in SFW). `wornItems` / `chatHerLook` count only items of the active lane.
- **Keys never reach the browser.** Provider keys and stock-photo keys stay on the server. Never commit `.env`, keys, `app/data/` or generated media (`*.gif`, `*.jpg`, `*.png`, `*.mp4`); `.gitignore` already excludes them. `.env.example` holds placeholders only.
- **Admin = only the unlocked board.** Admin gets every feature free; the public path keeps its paid preview labels and the gated `Save this look` button.
- **Local GIF art** lives in `app/data/her-images/` (names: `look-*.gif`, `wear-*.gif`, `nsfw-wear-*.gif`, `nsfw-*`, `story-*`, `world-*`, `cast-*`, `scene-*`, `card-*`). It is local media and is not committed. If a GIF is missing, the UI falls back to the still photo, then to a CSS tone tile.
- **Commit only when the user asks.** End commit messages with:

  ```
  🤖 Generated with Freebuff
  Co-Authored-By: Freebuff <noreply@freebuff.com>
  ```

## Run, build, test

Commands work in Git Bash on Windows and in any POSIX shell. Node 22.6+ runs
TypeScript test files directly (this machine uses Node 26).

| Task | Command |
| --- | --- |
| Install | `npm --prefix app ci` |
| Build (tsc + vite) | `cd app && npm run build` |
| Typecheck only | `cd app && npx tsc --noEmit -p .` |
| Source tests | `node --test app/src/*.test.ts` |
| Server tests | `node --test app/server/*.test.mjs` |
| Run the studio | `PORT=3101 node app/server/index.mjs` (or `cd app && npm start`) |
| Full launcher (studio node) | `.\scripts\studio-boot.ps1` (opens `http://127.0.0.1:3101`) |
| Preview watchdog (always up) | `.\scripts\studio-preview.ps1` (keeps `127.0.0.1:3101` up; `-Once` = one check) |

- Preview startup: `.\scripts\studio-preview-startup.ps1` copies the watchdog to `%LOCALAPPDATA%\HerMeStudio\bin\` and registers `HerMe-Studio-Preview-Logon` at logon without admin rights. Add `-AtBoot` from an elevated PowerShell for `HerMe-Studio-Preview-Boot`. When task registration is denied, it falls back to a hidden launcher in the Startup folder. Watchdog log: `%LOCALAPPDATA%\HerMeStudio\preview.log`. Re-run the installer after you change the watchdog script.

- The server binds `127.0.0.1` only. A loopback request without proxy headers is
  owner/admin; `HM_ADMIN=1` or `HM_ADMIN_KEY` unlocks admin on other hosts.
- A Freebuff shell may export `PORT=0`. Set `PORT=3101` explicitly or the server
  picks a random port.
- Age gate: a fresh data dir asks for a 21+ date of birth before any session.
- Python E2E suites for the local image studio MCP: `bash tests/run_e2e.sh <file>`
  (see `skills/nsfw-local-studio/SKILL.md`).

## Buffy Easy Button — green light and one-button ship

One button that shows a **green light** ("WORKS — UP") and ships the studio: fix
scripts, typecheck, build, tests, commit, merge, push `main`, delete merged
branches, keep the preview server up.

- **Page**: `http://127.0.0.1:3101/easy` (loopback owner only). The light is
  **green** when the server answers `/api/health`, `app/dist` is newer than the
  source and local GIF art is present; **yellow** when up but a ship is needed;
  **red** when down. The **Ship it** button runs the full pipeline.
- **CLI**: `node app/scripts/easy-button.mjs status|ship|preview [--json] [--port 3101]`
  - `ship` options: `--message "subject"`, `--run <fix-script>` (repeatable, `.mjs` / `.js` / `.cjs` / `.sh` / `.py`), `--no-commit`, `--no-push`, `--no-delete`, `--no-start`. With no `--run`, a repo `scripts/easy-fix.mjs` runs first when it exists.
  - `npm run easy -- status` works from `app/`.
- **HTTP** (loopback owner only):
  - `GET /api/easy/status` → JSON `{ ok, light, label, reasons, urls, checks }`.
  - `POST /api/easy/ship` → header `X-Easy-Button: ship`, JSON body
    `{ message?, runScripts?, commit?, push?, deleteBranches? }`. Refuses other
    origins and tunneled requests. `HM_EASY_DISABLED=1` turns the button off.
- **MCP**: `mcp/buffy_easy_button/server.mjs` (Node, zero dependencies) exposes
  `easy_status`, `easy_ship`, `easy_preview`. Registered in `.mcp.json`,
  `.gemini/settings.json`, `.cursor/mcp.json`, `.vscode/mcp.json`,
  `.codex/config.toml` and `opencode.json`.
- **Engine**: `app/server/easyButton.mjs` (shared by the server, the CLI and the MCP).
- **Ship order**: fix scripts → typecheck → build → tests → commit → feature-branch
  push/merge → fetch + merge `origin/main` → push `main` → delete merged local and
  remote branches → keep or start the server → fresh status. A failed check stops
  the ship before anything is committed or pushed.
- **Guards**: one ship at a time per repo (in-process set + `.git/easy-button.lock`);
  secret-looking files (`credentials.json`, `id_rsa`, `*.pem`, `token.json`, a
  stray `.env.*`) refuse the commit and are listed for you; `.env.example` and
  `*.example.*` stay allowed.
- **Skill**: `skills/buffy-easy-button/SKILL.md`.

## Preview and deploy

- Local preview: run the server on `127.0.0.1:3101` with the real data dir
  (`app/data`, where `her-images/` live), then register it in the Freebuff
  Preview panel. Leave the server running.
- There is no cloud deploy target: the studio is a local Node server. Cloud
  Workers cannot run it (no persistent filesystem, no Node server).
- After a rebuild the running server serves the new `dist/` at once. Server-code
  changes need a restart before the new routes answer.

## Prompt and safety best practices (all agents)

`.github/instructions/prompt-engineering-safety.instructions.md` applies to
every file (`applyTo: "**"`). GitHub Copilot loads it automatically; every other
agent reads it through this file. Use it when you write or review prompts,
system prompts, tool descriptions, safety text or moderation flows: state the
task, context and constraints; never interpolate untrusted input into a prompt;
do not echo secrets; test prompts for safety, bias and privacy.

## Context widget and MausBot MCP

- **Context widget** (`app/src/components/ContextWidget.tsx`): the top-bar
  **Context** button on every tab opens a popup. Paste context, press **Send**,
  then choose **Send new** or **Send old**. The chosen text is saved per lane in
  `localStorage` (`hm_context_<lane>_active|old|draft`) and rides with every
  `/api/chat` request as `context`; the server validates it and sends it as a
  separate untrusted user message, not as part of the system prompt. Max 60,000
  characters; the content guard runs on it. Server code:
  `app/server/agent.mjs` (`normalizeOwnerContext`) and `app/server/index.mjs`
  (`/api/chat`).
- **MausBot MCP** (remote HTTP; your link looks like
  `https://mcp.mausbot.com/mcp/move/<key>`): the link carries a private key, so it
  never goes in git. Repo configs point at `MAUSBOT_MCP_URL` (`.mcp.json`,
  `.cursor/mcp.json`, `opencode.json`) or ask for the link once (`.vscode/mcp.json`
  input `mausbot-link`). Put the real link in the gitignored `.env` and export
  `MAUSBOT_MCP_URL` before you start Claude Code, Cursor or OpenCode. Codex and
  Gemini CLI cannot expand variables in a remote URL: add the server once in the
  user config (`codex mcp add mausbot --url "<link>"`,
  `gemini mcp add --transport http --scope user mausbot "<link>"`). MausBot must
  be open on this computer. Tools: `hand_off_task`, `task_status`,
  `move_status`, `send_export`, `send_page`, `send_file`.

## Repo map

| Path | What it is |
| --- | --- |
| `app/src/` | React app: `App.tsx`, `components/` (AgentChat, ContextWidget, HerPanel, WorldBook, OurStory, SettingsPanel, CardArt, ...), `cardArt.ts`, `herWardrobe.ts`, `herStyle.ts`, `useHerStyle.ts`, `contextWidget.ts`, `types.ts`, `api.ts`, styles `styles.css` / `her.css` |
| `app/server/` | Express API and modules: `index.mjs`, `store.mjs`, `auth.mjs`, `agent.mjs`, `diary.mjs`, `memory.mjs`, `stockImages.mjs`, `assets.mjs`, `easyButton.mjs`, `easyRoutes.mjs`, `studioNode.mjs`, `content.mjs`, `localPolicy.mjs`, tests `*.test.mjs` |
| `app/scripts/` | `easy-button.mjs` (Buffy Easy Button CLI), `studio.mjs`, `dev-api.mjs` |
| `app/easy.html` | Buffy Easy Button page served at `/easy` |
| `app/data/` | Local runtime data + `her-images/` art (not in git) |
| `mcp/` | `buffy_easy_button/server.mjs` (Easy Button MCP, Node) and `uncensored_local_studio/server.py` (local image studio MCP, Python) |
| `skills/` | `buffy-easy-button`, `lane-nsfw`, `nsfw-local-studio` |
| `docs/` | Handoffs, boot, provider auth, workflow API JSON (`docs/workflows/`) |
| `tests/` | Python E2E suites for the local image studio MCP |
| `scripts/` | Windows studio launcher and verification scripts |

## AI entry files and configs (keep in sync)

When you change a command, port, rule or tool, update all of these in the same
commit. `app/server/agentSetup.test.mjs` checks that each file exists, parses
and points at real server paths.

| Tool | Instruction file | MCP config |
| --- | --- | --- |
| Codex, Freebuff, Copilot CLI, OpenCode | `AGENTS.md` | `.codex/config.toml` (Codex), `opencode.json` (OpenCode) |
| Aider | `.aider.conf.yml` (`read: [AGENTS.md]`) | none |
| Claude Code | `CLAUDE.md` (imports `@AGENTS.md`) | `.mcp.json` |
| Gemini CLI | `GEMINI.md` (imports `@AGENTS.md`) | `.gemini/settings.json` |
| GitHub Copilot (VS Code) | `.github/copilot-instructions.md` | `.vscode/mcp.json` |
| Cursor | `.cursor/rules/her-mes.mdc` | `.cursor/mcp.json` |
| Hermes | `HERMES_PROMPT.md` (adult) or `MISSION_OS_PROMPT.md` (clean); skills in `skills/` | `hermes mcp add buffy-easy-button --command node --args mcp/buffy_easy_button/server.mjs` |

- MCP server paths are relative to the repo root; start each client from the repo
  root. `buffy-easy-button` needs only Node. `uncensored-local-studio` needs
  `uv` with the `mcp` package (Hermes node only); it talks to the Pinokio studio
  on `127.0.0.1:42020`.
- Skills use `SKILL.md` with YAML frontmatter; `skills/buffy-easy-button/agents/openai.yaml`
  carries the UI metadata some skill loaders read.

## Working style

- Read `README.md` and the nearest module before editing. Keep the existing look
  and language of each file.
- Make one focused change at a time. Run the smallest check that covers it
  (typecheck, build, the affected test file), then stop.
- Do not commit or push unless the user asks. When they ask, the Easy Button
  (`easy_ship` / `ship`) does commit, merge, push and branch cleanup in one step.
- Never rewrite published history, never force-push `main`.
