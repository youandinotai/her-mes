# Her-Me's — build plan

Phases in order. This repo holds the companion's soul and her own artifacts.

## Phase 1 — Soul

- [x] Persona written (`persona.md`): Her-Me's voice — spicy but tolerable, competent-first.
- [x] Applied to the live nsfw profile (approval-gated write; backup in `docs/original-soul.md`).
- [x] Soul routes local image/3D work to the studio and Blender MCPs.

## Phase 2 — Skills & MCPs

- [x] Companion skills installed: `find-skills`, `reddit-automation`, `ai-video-generation`,
      `ai-image-generation`, `remotion-best-practices`, `hyperframes-cli`,
      `remotion-to-hyperframes`, `sillytavern-cards-skill`, `erotic-writer`,
      `openclaw-tavern`, `design-taste-frontend` (taste-skill), `webcmd-browser`.
- [x] `hermes-agent-skill-authoring` (official) installed — skill authoring standard.
- [x] Note: `npx skills add` can't spawn git on this node (spawn EPERM). Use
      `hermes skills install <owner/repo/path> --yes` instead.
- [x] MCPs live: `rea`, `graphify`, `hyper3d`, `blender` (12 tools, verified against
      Blender 5.3), `uncensored-local-studio` (9 tools, fail-closed judge).
- [x] Catalog MCPs: `context7`, `deepwiki`, `hugging_face`, `microsoft-learn`,
      `aws-knowledge`, `semgrep`.
- [x] `nsfw-local-studio` skill (authored to the standard).
- [x] `remake` — investigated and rejected: npm `remake` is an unrelated full-stack
      app generator; the `rea-agents` package ships only `rea.mjs`. `rea` already
      covers reverse engineering.
- [x] `webcmd` CLI v0.8.4 + stealth Chromium — `webcmd doctor` green.
- [ ] OAuth approvals still pending for `semgrep` and `hugging_face` (browser consent).

## Phase 3 — 3D floating avatar dashboards

- Two separate builds: openclaw's avatar dashboard + hermes's avatar dashboard.
- Both based off the Trolly agent Electron app (`C:\STUDIO-4070TI\trolly-agent`).
- Her-Me's is the hermes side's agent; her soul is this repo's `SOUL.md`.

## Lane

`youandinotai` only. Trollz1004 = kids mission / clean lane, read-only from this lane.
