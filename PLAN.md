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
- Her-Me's is the hermes side's agent; her soul is this repo's `SOUL.md`.

## Lane

`youandinotai` only. Trollz1004 = kids mission / clean lane, read-only from this lane.
