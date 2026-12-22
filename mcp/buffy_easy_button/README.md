# Buffy Easy Button MCP

A zero-dependency Node MCP server (stdio) for Her-Me's Studio. It shares the
engine in `app/server/easyButton.mjs` with the studio server and the CLI.

## Tools

| Tool | What it does |
| --- | --- |
| `easy_status` | Green light check: server health, build freshness, local GIF art, git state |
| `easy_ship` | Fix scripts → typecheck → build → tests → commit → merge → push `main` → delete merged branches → keep/start the preview server |
| `easy_preview` | Make sure the server is up and return the app, Easy Button and health URLs |

## Run it

Start the MCP client from the repo root so the relative path resolves:

```bash
node mcp/buffy_easy_button/server.mjs
```

It is already listed in the repo configs: `.mcp.json` (Claude Code),
`.gemini/settings.json` (Gemini CLI), `.cursor/mcp.json` (Cursor),
`.vscode/mcp.json` (Copilot / VS Code), `.codex/config.toml` (Codex CLI) and
`opencode.json` (OpenCode). For Hermes:

```bash
hermes mcp add buffy-easy-button --command node --args mcp/buffy_easy_button/server.mjs
```

## Notes

- The server has no secrets and makes no network calls itself. `easy_ship` runs
  `git push` through the local `git` credentials.
- The full rules and the ship order are in `skills/buffy-easy-button/SKILL.md`.
