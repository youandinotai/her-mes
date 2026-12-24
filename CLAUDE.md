# CLAUDE.md — Claude Code

@AGENTS.md

The import above is the shared rule book for every AI tool in this repo. Read it
first; it wins if anything here disagrees.

## Claude Code specifics

- **MCP servers**: `.mcp.json` in the repo root lists `buffy-easy-button`
  (Node, zero dependencies, works anywhere), `uncensored-local-studio`
  (Python via `uv run --with mcp`, Hermes node only) and `mausbot` (remote HTTP,
  URL from the `MAUSBOT_MCP_URL` environment variable). Start Claude Code from
  the repo root with `MAUSBOT_MCP_URL` exported (`set -a; . ./.env; set +a`) so
  the relative server paths resolve and the MausBot link expands. The link is a
  private key: keep it in `.env` / user config, never in git.
- **Prompt and safety best practices**: `.github/instructions/prompt-engineering-safety.instructions.md`
  applies to every file; follow it for prompts, system prompts, tools and safety text.
- **Easy Button**: use the `easy_status`, `easy_ship` and `easy_preview` MCP
  tools, or `node app/scripts/easy-button.mjs status|ship|preview`, or open
  `http://127.0.0.1:3101/easy`. Do not hand-roll `git push`, branch deletion or
  preview restarts.
- **Skills**: the repo skills live in `skills/` (`buffy-easy-button`,
  `lane-nsfw`, `nsfw-local-studio`). To surface them in Claude Code, link or
  copy them into `.claude/skills/`; never edit the copies — edit `skills/`.
- **Subagents**: give each one its own files; keep `app/server/easyButton.mjs`,
  `app/easy.html` and the MCP server owned by one agent at a time.
- **Checks before you say done**: `cd app && npx tsc --noEmit -p .`,
  `node --test app/src/*.test.ts`, `node --test app/server/*.test.mjs`.
- Keep `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.github/copilot-instructions.md`,
  `.cursor/rules/her-mes.mdc` and the MCP configs in sync.
  `app/server/agentSetup.test.mjs` fails when a config points at a missing file.
