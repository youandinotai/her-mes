# Skills and agents: what Hermes can load

Notes for Hermes. Facts marked **Verified** were checked on 2026-12-14, in this
repo or on the public web page named. The rest is the owner's plan.

## The hubs

- **Verified:** `skills.sh` is Vercel's open directory for Agent Skills. The CLI
  is `npx skills`: `add <owner/repo>`, `find <term>`, `list`, `init <name>`,
  `remove`. It installs into 79 agent targets, OpenCode among them, keeps one
  copy in `.agents/skills` and links it into each agent's folder. It writes
  `skills-lock.json` with a hash per file. The site's security rating is a
  signal, not a review. Source: https://skills.sh/docs and
  https://www.skills.sh/docs/cli
- **Verified:** ClawHub is the OpenClaw registry:
  `openclaw skills search`, `install`, `update --all`.
  Source: https://docs.openclaw.ai/clawhub
- **Verified:** Hermes has its own hub: `hermes skills search <term>` and
  `hermes skills install <owner/repo/path> --yes`. `PLAN.md` records that on
  this node `npx skills add` fails with `spawn EPERM`, so the Hermes command is
  the working route here.
- **Verified:** `agent-browser` is a Vercel Labs CLI that drives Chrome or
  Firefox and returns the page as text with a ref per element. Its skill
  installs with `npx skills add vercel-labs/agent-browser`, and the CLI serves
  its own current skills: `agent-browser skills get core`. It also ships
  `electron`, `slack`, `dogfood`, `derive-client` and `webmcp-gen`.
  Source: https://github.com/vercel-labs/agent-browser
- **Verified:** Agency Agents is `msitarzewski/agency-agents` (MIT). It holds
  one Markdown file per role in 18 divisions, such as engineering, design,
  marketing and sales. The count moves with each batch: the README says 230+,
  and public counts in 2026 ran from 267 to 283. It has install and convert
  scripts for Claude Code, Cursor, Codex, OpenCode and others, a desktop app,
  and https://agencyagents.dev. It is not the same thing as skills.sh: these
  are role personas, not installable `SKILL.md` skills.

## What this machine has

- **Verified:** the repo's own `skills/` folder holds two skills:
  `lane-nsfw` and `nsfw-local-studio`.
- **Verified:** `PLAN.md` lists the installed set: `find-skills`,
  `hermes-agent-skill-authoring`, `ai-image-generation`, `ai-video-generation`,
  `reddit-automation`, `remotion-best-practices`, `hyperframes-cli`,
  `design-taste-frontend`, `webcmd-browser` and others.
- **Verified:** the studio app has no skills surface. The Setup tab has Harness,
  Pet and Safety. No server route lists, searches or installs a skill.

## What the owner wants

- Every agent on the platform starts with a mandatory baseline of skills. He
  calls this "superpowers". Confirm whether he means a named pack or the idea of
  a fixed baseline.
- One search that reaches skills.sh, ClawHub, the Hermes hub and Agency Agents.
- Load the right agency role for the job, and write a custom skill when no
  existing one fits.
- The result he wants: the platform agent can do almost any task.

## Where it would wire, if the owner asks for it

- **UI:** a Skills tab in Setup, beside Harness and Pet
  (`app/src/components/SettingsPanel.tsx`, `SettingsView`).
- **Server:** list, search and install routes. `hermes skills` is a command line
  tool, so the server either calls it or reads a folder that is already synced
  from the Hermes node.
- **Safety:** a skill runs with the agent's full permissions. Install only after
  the owner says yes, pin a commit, and keep `skills-lock.json`. Never let a
  public preview user install one.
- **Lane:** the 21+ gate, the lane lock and the preset-only image rule still
  apply to any skill that is loaded.

## Questions before code

1. What is "superpowers": a named pack, or the baseline set the owner picks?
2. Does the studio call `hermes skills` on the Hermes node, or read a synced
   folder?
3. Which node owns the install: the 4070 Ti or the other node?
4. Are skills owner-only, or visible to a verified preview user without install
   rights?

## Check after the work

- `cd app && npm run build` passes.
- The Skills tab lists installed skills and shows the source repo and commit.
- Search returns skills.sh, Hermes hub and Agency Agents results in separate
  groups.
- No install runs without an owner click, and no key reaches a skill file.

## Update 2026-12-22: every AI entry file, the Buffy Easy Button skill and MCP

- The repo root now carries the shared rules for every tool: `AGENTS.md`
  (canonical), `CLAUDE.md` and `GEMINI.md` (both import `@AGENTS.md`),
  `.github/copilot-instructions.md` (Copilot), `.cursor/rules/her-mes.mdc`
  (Cursor) and `.aider.conf.yml` (Aider reads `AGENTS.md`).
- Every MCP config lists the same two servers: `buffy-easy-button` (Node, zero
  dependencies, `mcp/buffy_easy_button/server.mjs`) and
  `uncensored-local-studio` (Python via `uv`, Hermes node only). Files:
  `.mcp.json`, `.gemini/settings.json`, `.cursor/mcp.json`, `.vscode/mcp.json`,
  `.codex/config.toml`, `opencode.json`.
- New repo skill `skills/buffy-easy-button/` (`SKILL.md` + `agents/openai.yaml`):
  green-light status and one-button ship. Page `http://127.0.0.1:3101/easy`; CLI
  `node app/scripts/easy-button.mjs status|ship|preview`; MCP tools `easy_status`,
  `easy_ship`, `easy_preview`; HTTP `GET /api/easy/status`, `POST /api/easy/ship`.
- `app/server/agentSetup.test.mjs` checks that every entry file and MCP config
  exists, parses and points at real server paths, so adding a tool means updating
  all of them together.
- The studio app still has no Skills tab; nothing installs a skill without the owner.
