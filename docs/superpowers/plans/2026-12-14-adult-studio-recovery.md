# Adult Studio Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore Buffy's Her/pet/owner studio with enforceable local-only adult routing, a verified rigged preview, and passwordless service recovery on the Windows workstation.

**Architecture:** Preserve the recovered branch and existing React/Express/Python boundaries. Add a small server-side endpoint/policy module at network boundaries, repair the existing UI and local asset serving, then add a watchdog/startup wrapper around the real services. Validate each safety and recovery change with focused tests before the production build and live preview.

**Tech Stack:** React 18, TypeScript, Vite, Three.js, Express 4, Node.js built-in test runner, Python 3, PowerShell, Windows Task Scheduler.

**Spec:** `docs/superpowers/specs/2026-12-14-adult-studio-recovery-design.md`

## Global Constraints

- Work only in this feature worktree; never push adult material to clean upstreams.
- Every depicted person is explicitly 21+, consenting, and free of minors, non-consensual content, gore, and extreme violence.
- Adult prompts, chat, images, uploads, and judging requests use validated loopback endpoints only; missing local services fail closed.
- Negative prompts live in gitignored local JSON and are never printed, logged, returned, or committed.
- Alerts and audit records contain digests/rule codes/status, never raw adult prompts or media; quarantined media is neither displayed nor deleted by this phase.
- Server authorization, not React visibility, controls age, lane, owner, and privileged operations.
- No Windows password collection/storage, large model download, unmeasured performance claim, or invented remote portrait URL.
- Keep existing JS/Python fallbacks and optional ComfyUI/Pinokio/Freebuff integrations disabled unless explicitly configured.

## Review Focus

- A cloud URL, redirect, or malformed provider URL in an adult request must be rejected before any network call; Task 2 tests assert the fake cloud server receives zero requests.
- A missing local judge or local image result must hold/fail closed rather than leaking media; Task 2 tests cover absent judges and remote image results.
- A privileged request without the owner session must not succeed merely because the UI is unlocked; Task 3 tests exercise direct HTTP authorization.
- A missing GLB/portrait or lost WebGL context must produce an honest usable fallback, not a broken image or primitive person presented as finished; Task 4 checks asset/error states and the production build.
- A occupied port, dead child, or missed scheduled start must not kill unrelated processes or claim recovery without a health check; Task 5 tests port selection, bounded restart, and task-script dry-run/status behavior.

---

### Task 1: Recover Buffy's baseline and align contracts

**Files:**
- Modify: `app/src/App.tsx`, `app/src/api.ts`, `app/src/types.ts`, `app/src/components/HerPanel.tsx`, `app/src/components/PetPanel.tsx`, `app/src/components/PetOverlay.tsx`, `app/src/components/PetSprite.tsx`, `app/src/pets.ts`, `app/src/her.css`, `app/server/index.mjs`, `app/server/content.mjs`, `app/server/auth.mjs`, `README.md` through the recovered branch merge.
- Test: `app/package.json` scripts and existing Python test wrapper.

**Interfaces:**
- Consumes: `origin/freebuff/agentic-orchestrator-3d-studio-worldbuilding` at `7d17305` and current `4f48980` baseline.
- Produces: a compiling merged app with `Tab` including `her`, `Me.admin/plan` aligned with server responses, and existing world/pet APIs preserved.

- [ ] **Step 1: Record the baseline and merge the recovered branch.** Confirm a clean worktree, merge `origin/freebuff/agentic-orchestrator-3d-studio-worldbuilding` into the current feature branch without pushing, and inspect conflicts. Expected: recovered Her/pet/owner files are present and history is preserved.
- [ ] **Step 2: Run the existing install/build or type check to identify integration failures.** Run `npm install` only if dependencies are absent, then `npm run build` in `app`. Expected: either a successful baseline build or a concrete list of merge errors.
- [ ] **Step 3: Resolve only merge-induced contract/type errors.** Align client/server `Me`, tab, lane, and asset types; preserve the recovered behavior and existing routes. Expected: build errors from the merge are resolved without changing unrelated features.
- [ ] **Step 4: Commit the verified baseline.** Run the same build again, then commit the merge and any necessary integration fixes with the Copilot trailer.

### Task 2: Enforce the adult lane at network boundaries

**Files:**
- Create: `app/server/localPolicy.mjs`, `app/server/localPolicy.test.mjs`.
- Modify: `app/server/agent.mjs`, `app/server/assets.mjs`, `app/server/store.mjs`, `app/server/index.mjs`, `.gitignore`, `README.md`.

**Interfaces:**
- `isLoopbackUrl(value: string): boolean` accepts only valid HTTP(S) URLs whose hostname is `localhost`, `127.0.0.1`, or `::1`.
- `assertLocalProvider(provider: object|undefined, lane: string, purpose: string): object` returns the provider for SFW or a valid loopback provider for NSFW; otherwise throws the existing provider/asset error type with a non-sensitive message.
- `assertLocalImageResult(result: object, lane: string): object` rejects remote result URLs in NSFW and permits local data/base64 or loopback URLs.
- Existing `runAgent`, `generateImage`, and `judgeImage` retain their public signatures and call these guards immediately before provider selection/fetch/result acceptance.

- [ ] **Step 1: Write failing policy tests.** Use Node's test runner and fake loopback/cloud HTTP servers. Assert `isLoopbackUrl` rejects credentials, non-HTTP schemes, host lookalikes, and cloud hosts; assert NSFW agent/generation/judge calls never reach the fake cloud server; assert loopback calls can succeed; assert missing local judges fail closed; assert remote NSFW image URLs are rejected.
- [ ] **Step 2: Run the focused tests and confirm the current code fails the cloud-isolation cases.** Run `node --test server/localPolicy.test.mjs` from `app`. Expected: failures demonstrate the missing guard, not test-server errors.
- [ ] **Step 3: Implement the shared policy and wire every adult network path.** Add the exact functions above, pass lane/world context through existing calls, validate provider and image endpoints before fetch, and reject remote image results. Change the seeded/default adult image configuration to a loopback placeholder with an empty model/key rather than xAI. Preserve SFW behavior and existing error classes.
- [ ] **Step 4: Add negative-prompt and audit protections.** Add a gitignored local JSON template/path convention without adding real prompts; load it only where needed, never serialize its values. Ensure alert/audit writes use digest/rule/status fields and do not include raw adult prompts or negative prompts. Add assertions for response/log non-disclosure using a sentinel value.
- [ ] **Step 5: Run focused tests and the relevant existing safety tests.** Run the Node policy tests plus the repository's age/content/asset tests through their documented wrapper. Expected: all selected tests pass and no sentinel appears in captured output.
- [ ] **Step 6: Commit the safety boundary.** Commit only the policy, server, tests, ignore rules, and directly related documentation.

### Task 3: Make owner controls and Her/pets functional and honest

**Files:**
- Modify: `app/src/components/HerPanel.tsx`, `app/src/components/PetPanel.tsx`, `app/src/components/PetOverlay.tsx`, `app/src/components/PetSprite.tsx`, `app/src/pets.ts`, `app/src/her.css`, `app/src/App.tsx`, `app/src/api.ts`, `app/src/types.ts`.
- Modify: `app/server/index.mjs`, `app/server/auth.mjs`, `app/server/assets.mjs` for owner authorization and local asset metadata.
- Test: `app/server/localPolicy.test.mjs` or a focused `app/server/admin.test.mjs`; existing UI build.

**Interfaces:**
- Existing `Me` exposes `admin: boolean` and `plan: string`; privileged server routes require the same owner session check used by `/api/admin/unlock`.
- Her image entries use verified local URLs or an explicit unavailable state; no remote fallback is introduced.
- Pet configuration retains the recovered persistence and selection/reaction APIs.

- [ ] **Step 1: Write failing authorization and asset-state tests.** Directly request privileged routes without owner context and assert the existing denial status; test missing portrait files produce a controlled 404/empty state and no external request. Include a sentinel negative prompt and assert it is absent from responses.
- [ ] **Step 2: Run the focused tests and confirm the gaps.** Expected: any UI-only authorization or missing asset behavior is reproduced before editing.
- [ ] **Step 3: Implement server owner checks and honest local asset states.** Reuse the existing session/loopback owner policy, protect privileged mutations, and keep quarantined media unavailable. Do not add a quarantine release/delete workflow.
- [ ] **Step 4: Repair the Her/pet presentation and controls.** Preserve the recovered controls, make unlocked capabilities visible with text labels, add local-only status, handle absent portraits without broken URLs, and retain pet wandering/reactions/persistence. Use mature studio styling, accessible labels, responsive layout, and reduced-motion CSS; do not import pixel-art styling.
- [ ] **Step 5: Run focused tests and the production build.** Expected: authorization/asset tests pass and TypeScript/Vite report no new errors.
- [ ] **Step 6: Commit the UI and authorization repair.**

### Task 4: Replace primitive character stand-ins with verified local GLB preview

**Files:**
- Modify: `app/src/components/Scene3D.tsx`, `app/src/types.ts`, `app/src/her.css` or the existing scene stylesheet.
- Modify: `app/server/index.mjs` for a controlled local mannequin asset route.
- Test: `app/src/components/Scene3D.test.tsx` only if the existing test tooling supports it; otherwise a focused Node asset-route test plus production build.

**Interfaces:**
- `GET /api/studio/mannequin/:lod` serves only `lod0`, `lod1`, or `lod2` from the checked-in `studio_node/vendor/antigravity/mannequin` directory with the correct GLB MIME type and no path traversal.
- `Scene3D` continues accepting `objects`, `characters`, `accent`, `selectedId`, and `onSelect`; character rendering loads local GLB instances and exposes a textual fallback on load/WebGL failure.

- [ ] **Step 1: Write failing asset-route tests.** Assert allowed LODs return bytes/content type, unknown names and traversal return 404/400, and no arbitrary file can be read. Assert the manifest files exist before wiring the client.
- [ ] **Step 2: Run the asset tests against the current server and confirm the route is absent.** Expected: controlled 404 for the new route, with no server crash.
- [ ] **Step 3: Implement the controlled route and GLB loader.** Use Three.js `GLTFLoader`, clone rigged scenes per character, apply existing character colors only as materials where safe, and add a small idle/selection controller. Keep world-object primitives explicitly labelled as blockout objects; never use a capsule/sphere as a finished person fallback.
- [ ] **Step 4: Add environment and failure/reduced-motion states.** Retain the existing orbit/picking behavior, cap pixel ratio, dispose geometries/materials, and show a clear fallback while preserving the object list when GLB/WebGL fails. Avoid external asset URLs.
- [ ] **Step 5: Run route tests, build, and inspect the live scene.** Expected: valid GLB responses, successful production build, visible rigged characters or an explicit error state, and no console 404s for the supplied assets.
- [ ] **Step 6: Commit the preview repair.**

### Task 5: Harden boot, watchdog, and optional startup recovery

**Files:**
- Create: `scripts/studio-boot.ps1`, `scripts/studio-startup.ps1`, `scripts/studio-autologon.ps1` from the reviewed generic recovered versions, adapted to this repository.
- Modify: `app/scripts/studio.mjs`, `app/package.json`, `README.md`, `docs/STUDIO-BOOT.md`.
- Test: `tests/test_startup_scripts.py` or PowerShell dry-run checks using temporary directories and fake child processes.

**Interfaces:**
- `studio-boot.ps1` supports `-Port`, `-RepoRoot`, `-WithComfy`, `-WithPinokio`, `-WithFreebuff`, and `-Once`/an equivalent test mode; it never kills a process merely because its desired port is occupied.
- Health checks target the actual Express `/api/studio/health` and Python node health endpoint; selected URLs and logs are written under `%LOCALAPPDATA%\HerMeStudio`.
- `studio-startup.ps1` installs per-user logon/at-boot tasks without credentials and reports registration status; `studio-autologon.ps1` remains read-only.

- [ ] **Step 1: Write failing startup tests/dry-run checks.** Cover occupied-port selection, health URL compatibility, missing optional applications, bounded restart/backoff, and absence of embedded passwords. Use temporary paths and fake servers/processes; do not register tasks during tests.
- [ ] **Step 2: Run checks against the current scripts and record concrete failures.** Expected: missing watchdog/health compatibility or Windows launch issues are reproduced.
- [ ] **Step 3: Implement the generic boot/watchdog scripts.** Preserve the recovered safe process handling, use the real routes, detect optional apps without requiring them, and keep all state/log paths outside Git. Make the normal Node launcher Windows-compatible without changing its production contract.
- [ ] **Step 4: Implement and inspect the startup installer.** Use per-user scheduled tasks with S4U and `StartWhenAvailable` where supported; do not configure automatic desktop login or store a password. Document exact registration and removal commands.
- [ ] **Step 5: Run startup tests and a controlled cold start/watchdog check.** Verify HTTP health and selected ports, terminate only the test child by PID, and confirm one bounded restart. Expected: no unrelated process termination and accurate status output.
- [ ] **Step 6: Commit the recovery scripts and documentation.**

### Task 6: Full validation, preview, and feature-branch commit

**Files:**
- Modify: `README.md`, `PROMPT_HANDOFF.md`, and directly related docs only where behavior changed.
- Test: existing `tests/run_e2e.sh`, focused Node tests, `app` production build, live HTTP/browser preview.

**Interfaces:**
- Consumes all prior task interfaces; produces a verified running local studio and a clean feature-branch diff.

- [ ] **Step 1: Run the focused Node and Python suites.** Use the documented wrapper for Python and preserve real exit statuses. Investigate and fix failures caused by this recovery; do not broaden unrelated repairs.
- [ ] **Step 2: Run the production build and inspect the final diff.** Confirm no secrets, negative-prompt values, private media, or unintended clean-lane files are included.
- [ ] **Step 3: Start the real services and verify health.** Use the built app and Python node, query the actual endpoints, and record selected ports and response statuses. Open the local browser preview and check Her, pets, owner controls, scene fallback/GLB, and reduced-motion controls.
- [ ] **Step 4: Verify startup registration only if the script checks pass.** Register the per-user tasks without a password, inspect them, and report that a true power-loss/reboot test remains unperformed unless one actually occurs. Leave optional apps off unless explicitly requested.
- [ ] **Step 5: Commit the final verified changes.** Include the Copilot trailer, keep the branch local, and summarize verified behavior and remaining limitations honestly.
