# GEMINI.md — Gemini CLI

@AGENTS.md

The import above is the shared rule book for every AI tool in this repo. Read it
first; it wins if anything here disagrees.

## Gemini CLI specifics

- **Settings and MCP**: `.gemini/settings.json` in the repo root lists the two
  MCP servers: `buffy-easy-button` (Node, zero dependencies) and
  `uncensored-local-studio` (Python via `uv run --with mcp`, Hermes node only).
  Start `gemini` from the repo root so the relative server paths resolve.
  MausBot (remote HTTP) is not in the project file because Gemini CLI expands
  variables only in the `env` block and the MausBot link carries a private key.
  Add it once in your user config:
  `gemini mcp add --transport http --scope user mausbot "<your MausBot link>"`.
- **Prompt and safety best practices**: `.github/instructions/prompt-engineering-safety.instructions.md`
  applies to every file; follow it for prompts, system prompts, tools and safety text.
- **Easy Button**: call the `easy_status`, `easy_ship` and `easy_preview` MCP
  tools, run `node app/scripts/easy-button.mjs status|ship|preview`, or open
  `http://127.0.0.1:3101/easy`. Green light = works and up; **Ship it** runs
  fix scripts, typecheck, build, tests, commit, merge, push and branch cleanup.
- **Skills**: repo skills live in `skills/` (`buffy-easy-button`, `lane-nsfw`,
  `nsfw-local-studio`). Keep their `SKILL.md` frontmatter valid.
- **Checks before you say done**: `cd app && npx tsc --noEmit -p .`,
  `node --test app/src/*.test.ts`, `node --test app/server/*.test.mjs`.
- Keep `GEMINI.md`, `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`,
  `.cursor/rules/her-mes.mdc` and the MCP configs in sync.
  `app/server/agentSetup.test.mjs` fails when a config points at a missing file.
