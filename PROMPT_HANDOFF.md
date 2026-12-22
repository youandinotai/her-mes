# Hermes handoff — two separate lanes

Repo docs MCP: https://gitmcp.io/Youandinotai/her-mes

Setup provider sign-in: `docs/SETUP-PROVIDER-AUTH.md`.

Lane homes on this node:

- Clean sandbox: `C:\Users\joshi\.freebuff\worktrees\0bb60ce7\6ad542a01095b498e55b47f81ea7269de3bd57d7b49f9b74`
  (a Trolly Agent clone, branch `freebuff/antigravity-sandbox-evaluation-workbench-setup`).
- Adult install: `C:\STUDIO-4070TI\trolly-agent`, described below.

They share code as source. They do not share data, keys or installs.
Skills and agents: `docs/SKILLS-HANDOFF.md`. Shared rules for every AI tool: `AGENTS.md` (imported by `CLAUDE.md` and `GEMINI.md`).
Buffy Easy Button (green light, ship, preview): `skills/buffy-easy-button/SKILL.md`, `http://127.0.0.1:3101/easy`.
Decision model: `docs/DECISION-MODEL.md`.
AI Studio decision prompt: `docs/AI-STUDIO-PROMPT.md`.
AI Studio 3D world revision: `docs/AI-STUDIO-3D-PROMPT.md`.
SFW workflow API JSON: `docs/WORKFLOW-API-SFW.md` (JSON at `docs/workflows/workflow-api.sfw.json`).
NSFW workflow API JSON (adult lane only, 21+): `docs/WORKFLOW-API-NSFW.md` (JSON at `docs/workflows/workflow-api.nsfw.json`, tests at `tests/test_nsfw_workflow.py`).
Boot after a power loss: `docs/STUDIO-BOOT.md`.

| Lane | Prompt | What it is |
| --- | --- | --- |
| Her-Me's adult studio | `HERMES_PROMPT.md` | The adult companion and studio agent |
| Mission OS clean | `MISSION_OS_PROMPT.md` | The clean-lane 3D technical director |

**Load exactly one.** Do not merge them. The clean 3D prompt is not part of
Her-Me's soul. The adult soul is not loaded in the clean profile.

## Adult lane — Her-Me Agent Studio

The local studio app is `C:\STUDIO-4070TI\trolly-agent`. The LAN URL is the one
printed by `npm run start:lan`; the current browser uses
`http://192.168.0.78:48701/`. The visible product name is **Her-Me Agent
Studio**. The internal package name stays `trolly-agent` so the existing data
folder keeps loading. The OS package name stays `Trolly Agent` for data
compatibility; the window title, tray, HTML title and UI say **Her-Me Agent
Studio**.

The working tree already has these changes:

- A first-run 21+ gate. After the check, the app starts in **Adult 21+**. The
  start-in-Adult preference defaults on, including an older verified install; a
  deliberate Clean choice is remembered. The check is self-reported and the date
  is not stored.
- The old top-bar SFW/Adult content toggle is gone. It is replaced by a content
  state chip and a **Privacy** button.
- **Privacy** is a screen cover, not a content filter. It blurs and inerts the
  shell, keeps the agent and chat running, and unlocks with a 4–8 digit PIN. It
  stays locked across a renderer reload. The lock screen has no reset button;
  the PIN is changed or removed only in the unlocked Privacy tab. The PIN is a
  salted SHA-256 record in local storage. It is a screen cover, not disk
  encryption.
- **Clean content** is a separate switch in the Privacy tab and Mind. It filters
  common sexual wording. It does not hide the screen. Never wire the cover to
  `setAdultMode(false)`.
- `Ctrl+Alt+C`, the tray **Privacy cover** and the floating pet cover the
  screen.
- Opening the app no longer persists Clean over the saved adult preference. A
  fresh renderer reload asks the backend for a current-session Adult unlock when
  the start-in-Adult preference is on.

Verify without rewriting the feature:

1. `npm run typecheck`
2. `node --test tests/privacy-pin.test.mjs tests/privacy-cover.test.mjs tests/content-policy.test.mjs tests/session-mode.test.mjs tests/mind.test.mjs`
3. `npm run build`
4. Open the LAN URL in a fresh browser profile. The 21+ gate must show on a
   fresh data directory. After the gate, the top bar must read **Adult 21+**.
   Set a PIN, cover the screen, reload, and confirm the cover is still there and
   the shell is inert. Confirm the lock screen has no reset. Unlock and confirm
   the same Stage, scroll and draft return. Open Privacy and confirm **PIN set**
   and **Cover now** is enabled. The content mode must not change when the cover
   locks.
5. For an older verified `data/mind.json` with no `startAdult` field, the app
   must skip the gate and show **Adult 21+**. A deliberate Clean choice must be
   remembered on the next launch.
6. Only then continue with new work.

The app changes are uncommitted in `C:\STUDIO-4070TI\trolly-agent`. Do not
`git reset` or `git checkout` them.

The Electron main process must be restarted for the new window title, tray and
global shortcut. The browser only needs a reload.

Do not push the adult app to a clean-lane repo. Push as `youandinotai` only.

## Clean lane — Mission OS

Load `MISSION_OS_PROMPT.md`. Use the clean 3D technical director rules. Do not
copy the adult app, the adult soul or any adult asset into this lane. Do not
push to `youandinotai/her-mes` from the clean lane.

## URLs

- GitMCP: https://gitmcp.io/Youandinotai/her-mes
- Adult prompt: https://github.com/youandinotai/her-mes/blob/main/HERMES_PROMPT.md
- Clean prompt: https://github.com/youandinotai/her-mes/blob/main/MISSION_OS_PROMPT.md
- This handoff: https://github.com/youandinotai/her-mes/blob/main/PROMPT_HANDOFF.md
