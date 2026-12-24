# GitHub Copilot instructions — Her-Me's Studio

The full, canonical rules live in [`AGENTS.md`](../AGENTS.md) at the repo root.
Read it before you edit. This file is a short copy; if they disagree, `AGENTS.md`
wins.

## Short version

- Repo: `youandinotai/her-mes` (branch `main`). Adult-gated studio, **21+ only**.
  Push as `youandinotai` only; never touch a clean-lane / mission-account repo.
- Stack: Vite 6 + React 18 + TypeScript in `app/src/`, Express in
  `app/server/index.mjs`, local data in `app/data/` (not in git), local GIF art in
  `app/data/her-images/` (not in git).
- Hard rules: no minors, no gore, no non-consensual content. The adult lane never
  sends content to a hosted model. A safe session never sees adult art, diary,
  facts or worn adult items (`nsfw-*` and `scene-her-adult.gif` are 403 in SFW).
  Keys never reach the browser and never enter git. Admin = only the unlocked
  board; the public path keeps paid preview labels.
- Checks: `cd app && npm run build`; `node --test app/src/*.test.ts`;
  `node --test app/server/*.test.mjs`. Set `PORT=3101` when you start the server
  (`node app/server/index.mjs`).
- **Buffy Easy Button** (green light + one-button ship):
  - Page `http://127.0.0.1:3101/easy`, CLI `node app/scripts/easy-button.mjs status|ship|preview`.
  - MCP tools `easy_status`, `easy_ship`, `easy_preview` from
    `mcp/buffy_easy_button/server.mjs` (see `.vscode/mcp.json`).
  - Ship = fix scripts → typecheck → build → tests → commit → merge → push `main`
    → delete merged branches → keep the preview server up.
- **Prompt and safety best practices**: `.github/instructions/prompt-engineering-safety.instructions.md`
  applies to every file (`applyTo: "**"`). Follow it for every prompt, system
  prompt, tool description and safety check.
- **MausBot MCP**: `.vscode/mcp.json` lists `mausbot` (HTTP). VS Code asks once
  for the MausBot link (MausBot > Settings > search MCP) and stores it as the
  `mausbot-link` input. Never write the link or its key into a file in git. The
  full setup notes for every client are in `AGENTS.md`.
- **Context widget**: the top-bar **Context** button opens a popup on every tab;
  pasted context is sent to the main agent with **Send new** or **Send old**.
- Skills: `skills/buffy-easy-button/SKILL.md`, `skills/lane-nsfw/SKILL.md`,
  `skills/nsfw-local-studio/SKILL.md`.
- Commit footer when the user asks for a commit: `🤖 Generated with Freebuff` /
  `Co-Authored-By: Freebuff <noreply@freebuff.com>`.
