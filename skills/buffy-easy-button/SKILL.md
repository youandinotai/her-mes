---
name: buffy-easy-button
description: "Green-light status and one-button ship for Her-Me's Studio: fix, test, commit, push, merge, delete merged branches and keep the preview up."
version: 1.0.0
author: Buffy (Freebuff)
license: MIT
created_by: agent
metadata:
  hermes:
    tags: [deploy, preview, git, status, mcp, studio]
    related_skills: [lane-nsfw, nsfw-local-studio]
---

# Buffy Easy Button

One green light and one button for the Her-Me's Studio repo. Use it to see at a
glance that the studio works and is up, and to ship work in one safe step:
optional fix scripts, typecheck, build, tests, commit, merge, push `main`, delete
merged branches, keep the preview server running.

The shared rule book is `AGENTS.md` at the repo root. This skill only covers the
Easy Button.

## When to Use

- The user asks "is it up?", "green light", "does it work?", or wants the studio
  preview checked.
- The user asks to push, merge a branch, delete merged branches, deploy to the
  preview panel, or "press the Buffy Easy Button".
- A fix script needs to run before shipping (a migration, a small repair, a
  build step): name it with `--run` / `run_scripts` / `runScripts`.
- Not for image generation (use `nsfw-local-studio`) or lane rules (use
  `lane-nsfw`).

## The green light

| Light | Label | Meaning |
| --- | --- | --- |
| green | WORKS — UP | `/api/health` answers 200, `app/dist` is newer than the source, local GIF art is in `app/data/her-images/` |
| yellow | UP — NEEDS A SHIP | the server answers, but the build is missing or stale, or the GIF art is missing |
| red | DOWN — NOT RUNNING | nothing answers on `127.0.0.1:3101` |

The git check runs beside the light: branch, short SHA, uncommitted file count,
commits to push and commits behind `origin/main`. The light itself stays green
while there are merely uncommitted or unpushed changes; the git badge shows them.

## Quick Reference

- **Page**: `http://127.0.0.1:3101/easy` (loopback owner only). The **Ship it**
  button posts to `/api/easy/ship` and shows every step and the URLs.
- **CLI** (from the repo root):
  - `node app/scripts/easy-button.mjs status` — print the light and checks (`--json` for machines).
  - `node app/scripts/easy-button.mjs preview` — make sure the server is up and print the URLs.
  - `node app/scripts/easy-button.mjs ship` — the full pipeline.
    - `--message "subject"` commit subject; a body can follow after a newline.
    - `--run <script>` run a fix script first; repeatable; `.mjs`, `.js`, `.cjs`, `.sh` or `.py`. With no `--run`, a repo `scripts/easy-fix.mjs` runs first when it exists.
    - `--no-commit`, `--no-push`, `--no-delete`, `--no-start` skip a step.
  - Inside `app/`: `npm run easy -- status`.
- **HTTP** (loopback owner only, `HM_EASY_DISABLED=1` turns it off):
  - `GET /api/easy/status` → `{ ok, light, label, reasons, urls, checks }`.
  - `POST /api/easy/ship` → header `X-Easy-Button: ship`, JSON body
    `{ message?, runScripts?, commit?, push?, deleteBranches? }`. Refuses other
    origins and requests that carry proxy headers.
- **MCP** (`mcp/buffy_easy_button/server.mjs`, Node, zero dependencies; start it
  from the repo root):
  - `easy_status({ port? })` — the light and checks.
  - `easy_ship({ message?, run_scripts?, commit?, push?, delete_branches?, port? })` — the full pipeline.
  - `easy_preview({ port? })` — start or reuse the server and return the URLs.
  - Registered in `.mcp.json`, `.gemini/settings.json`, `.cursor/mcp.json`,
    `.vscode/mcp.json`, `.codex/config.toml` and `opencode.json`.
  - Hermes: `hermes mcp add buffy-easy-button --command node --args mcp/buffy_easy_button/server.mjs`.

## Procedure

1. Call `easy_status` (or run `status`). Read the light and each check.
2. If the light is red, call `easy_preview` (or `preview`) to start the server,
   then check again.
3. If the light is yellow, a ship is needed: the build is stale or the art is
   missing.
4. To ship, call `easy_ship` with a clear message. Add `run_scripts` only for
   fix scripts that are already in the repo (or that the user named).
5. Read the result:
   - `ok: true` — every step ran. Report the commit, whether it pushed, what
     branch was merged or deleted, and the app URL (`http://127.0.0.1:3101/`) and
     Easy Button URL (`http://127.0.0.1:3101/easy`). In Freebuff, also register
     the running server (`url` + `pid`) in the Preview panel.
   - `ok: false` — read `failedStep` and `error`. The ship stopped before
     committing or pushing after the failed step. Fix the cause, then ship again.
6. After a ship that changed server code, restart the server before trusting new
   routes. Front-end changes are live after a ship because the server reads
   `app/dist` from disk on each request.

## What ship does, in order

1. **Fix scripts** — the scripts named with `--run` / `run_scripts`, else the
   repo's own `scripts/easy-fix.mjs` when present. Each path must exist and be
   `.mjs` / `.js` / `.cjs` / `.sh` / `.py`.
2. **Checks** — typecheck (`tsc --noEmit`), build (`vite build`), tests
   (`node --test` on `app/src/*.test.ts` and `app/server/*.test.mjs`).
3. **Commit** — `git add -A` and a commit when the tree is dirty. The message
   gets the `🤖 Generated with Freebuff` / `Co-Authored-By: Freebuff` footer.
   Before anything is staged, a secret guard refuses files whose names look
   like keys or credentials (`credentials.json`, `id_rsa`, `*.pem`, `token.json`,
   a stray `.env.*`). `.env.example` and `*.example.*` are allowed.
4. **Feature branch** — when HEAD is not `main`: push the branch, check out
   `main`, merge the branch.
5. **Merge `origin/main`** — fetch, and when `origin/main` is ahead merge it into
   `main`. A conflict aborts the merge and stops the ship.
6. **Push `main`** — `git push origin HEAD:main`, then fetch to refresh refs.
7. **Delete merged branches** — `git branch -d` for local branches merged into
   `main`, and `git push origin --delete` for remote branches merged into
   `origin/main`. Unmerged branches are never touched.
8. **Preview server** — reuse the server on `127.0.0.1:3101` when it answers,
   otherwise start `node server/index.mjs` detached with `PORT=3101`.
9. **Status** — collect the fresh light and return the URLs.

## Pitfalls

- **One ship at a time.** A ship holds an in-process guard and a
  `.git/easy-button.lock` file. A second ship started from another tab, the CLI
  or the MCP gets `failedStep: "lock"` and changes nothing. A lock older than
  30 minutes is treated as stale and removed.
- **The secret guard is name-based.** It catches key-like file names, not a
  secret pasted inside an ordinary source file. Read your diff before you ship.
- **`PORT=0` in a Freebuff shell.** Set `PORT=3101` explicitly. The Easy Button
  always passes its own port when it starts the server.
- **A running server keeps old server code.** Ship restarts nothing that is
  already up. Restart the server by hand after server-code changes; the preview
  server is a background process, not a child of the ship.
- **The Easy Button is loopback owner only.** Requests through a proxy or a LAN
  address get 403 (`EASY_LOCAL_ONLY`). `HM_EASY_DISABLED=1` switches it off.
- **Tests spawn servers.** The full suite takes a minute or two. Do not run two
  ships at the same time.
- **No cloud deploy.** The studio is a local Node server; the Preview panel
  shows the loopback server.
- **Keys never enter commits.** `.gitignore` excludes `.env`, `app/data/` and
  media; the Easy Button stages with `git add -A`, so check for stray secret
  files before you ship.

## Files

| Path | Role |
| --- | --- |
| `app/server/easyButton.mjs` | Engine: `collectEasyStatus`, `runEasyShip`, `ensureEasyServer` |
| `app/easy.html` | The `/easy` page (light, checks, Ship it button, status bar) |
| `app/scripts/easy-button.mjs` | CLI: `status`, `preview`, `ship` |
| `mcp/buffy_easy_button/server.mjs` | MCP stdio server: `easy_status`, `easy_ship`, `easy_preview` |
| `app/server/easyRoutes.mjs` | Routes `/easy`, `/api/easy/status`, `/api/easy/ship` (mounted from `index.mjs`) |
| `app/server/easyButton.test.mjs` | Engine tests on throwaway git repos (no network, no real push) |
| `app/server/easyButtonMcp.test.mjs` | MCP handshake, tool list, `easy_status` over stdio |
| `app/server/easyRoutes.test.mjs` | Loopback guard, confirmation header, origin check, disable flag |
| `app/server/agentSetup.test.mjs` | Every AI entry file and MCP config exists and parses |

## Verification

```bash
node --test app/server/easyButton.test.mjs app/server/easyButtonMcp.test.mjs app/server/easyRoutes.test.mjs app/server/agentSetup.test.mjs
node app/scripts/easy-button.mjs status
curl -s http://127.0.0.1:3101/api/easy/status
```
