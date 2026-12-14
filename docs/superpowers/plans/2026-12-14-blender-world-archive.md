# Detailed Blender World and Local Archive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce detailed local Blender worlds with rigged mannequin characters, expose them through Python MCP, and index owned conversion outputs without cloud or license-sensitive dependencies.

**Architecture:** Keep the existing Python node, Blender job runner, Express proxy, and pending/release artifact flow. Add reusable Blender mesh/material helpers and verified GLB import inside the current runner; add a standard-library bridge exposed by the existing MCP server; add an archive manifest as another reviewed converter output. Documentation records the evaluation decisions and the working-directory-independent startup command.

**Tech Stack:** Python 3.12 standard library, Blender 5.3 headless/`bpy`, existing Python MCP runtime, React/TypeScript/Express (unchanged contracts), PowerShell, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-14-blender-world-archive-design.md`

## Global Constraints

- Work only in this feature worktree and preserve the current branch; do not push or open a PR.
- Adult prompts, media, metadata, and MCP rendering remain local; no Civitai/cloud calls or external asset URLs.
- Do not copy or redistribute Soul of Waifu code/assets; its SoW-SAL EULA is restrictive. Do not import the hosted Civitai stack. Deloreis remains an optional continuity-checker reference, not a converter.
- Preserve authoritative input detection, pending review, explicit release, lane locks, mannequin SHA-256/bone/morph/LOD checks, and existing job names.
- No arbitrary Blender Python execution, arbitrary output paths, large model downloads, Windows password collection, or automatic-logon changes.
- A primitive fallback must be labelled as a diagnostic blockout, never presented as a finished avatar.

## Review Focus

- Blender installed in the standard Windows Foundation path but absent from PATH must still be discovered; test this in Task 1.
- A malformed/oversized MCP world or output-root escape must fail before Blender starts; test this in Task 2.
- A conversion with unknown license/provenance must say `unknown`, not invent a license or call a remote service; test this in Task 3.
- A Blender 5.x action without legacy `Action.fcurves` must not crash turntable creation; test the real smoke render in Task 1.
- Running the startup command from `C:\Users\joshi` must resolve the repository script explicitly; test the documentation command and PowerShell parser in Task 4.

---

### Task 1: Detailed Blender assemblies and verified avatar import

**Files:**
- Modify: `studio_node/blender_ops.py`
- Modify: `studio_node/server.py` (Blender discovery only)
- Test: `tests/test_blender_pipeline.py`

**Interfaces:**
- Consumes: existing `build_world(spec)`, `build_avatar(spec)`, `render_still(spec, out_dir)`, `render_turntable(spec, out_dir)`, `export_glb(spec, out_dir)`, and `studio_node/mannequin.py:inspect(lod)`/`read(lod)` contracts.
- Produces: detailed scene GLB/still/turntable outputs with `spec["renderProfile"]`/`spec["assetReport"]` metadata where available; existing job result shapes remain unchanged. `server.blender_info()` continues returning `{found,path,version}`.

- [ ] **Step 1: Write failing discovery and source-contract tests.** Test that discovery finds a fake `BLENDER_PATH` first, then a mocked standard Foundation path when PATH lookup is empty; test source contains a mannequin import path, detailed assembly helpers, and no character sphere/cylinder body construction. Add a bounded spec test for invalid LOD and missing mannequin fallback metadata.
- [ ] **Step 2: Run the focused tests against the baseline and record the expected failures.** Run `python -m unittest tests.test_blender_pipeline -v`; confirm the new discovery/import/detail assertions fail before implementation.
- [ ] **Step 3: Implement reusable mesh/material helpers and scene composition.** Add beveled panel/frame/display/console/cable/signage helpers, procedural PBR materials, floor/wall/columns/overhead rails/command table/practical lights, and name/shape-based object mapping. Keep geometry bounded and preserve the existing world object positions/colors.
- [ ] **Step 4: Import and animate the verified rigged mannequin.** Validate LOD with `mannequin.inspect`, import the local GLB using Blender's glTF importer, preserve armature/materials/morphs, normalize placement, and add bounded idle keyframes. Use an explicit diagnostic blockout only if import fails and record that fact. Make turntable animation compatible with Blender 5.x without assuming legacy `Action.fcurves`.
- [ ] **Step 5: Add standard Windows Blender discovery.** In `server.py`, use `BLENDER_PATH`, then PATH, then existing Blender Foundation installations; do not execute a path that is not a file. Keep environment overrides authoritative.
- [ ] **Step 6: Run unit tests and real Blender smoke jobs.** Run the focused tests, then invoke Blender headlessly for a small still and scene GLB using the installed executable. Verify PNG dimensions/magic, GLB magic/JSON chunk, rig/skin data, and a non-empty detailed scene. Fix any actual Blender API errors before proceeding.
- [ ] **Step 7: Commit the render pipeline.** `git add studio_node/blender_ops.py studio_node/server.py tests/test_blender_pipeline.py && git commit -m "Build detailed Blender worlds with rigged avatars"` with the required Copilot trailer.

### Task 2: Local Python MCP Blender bridge

**Files:**
- Create: `studio_node/blender_mcp.py`
- Modify: `mcp/uncensored_local_studio/server.py`
- Test: `tests/test_blender_mcp.py`

**Interfaces:**
- `blender_mcp.BlenderBridge(output_root: Path | None = None, executable: str | None = None)` exposes `status() -> dict` and `render(world: dict, options: dict | None = None) -> dict`.
- `render` accepts only `scene_glb`, `render_still`, and `turntable` through `options["kind"]` (default `scene_glb`), bounds size/frames, and returns `{ok,files,blender,assetReport}` or `{ok:false,error}` without stack traces/private world text.
- Existing MCP tools `blender_status() -> dict` and `render_blender_world(world: dict, options: dict | None = None) -> dict` use lazy bridge imports and the existing `@mcp.tool()` runtime.

- [ ] **Step 1: Write failing bridge tests.** Cover executable status, default/bounded options, rejection of non-dict worlds and unknown kinds, output-root containment, no arbitrary `python_code` option, subprocess timeout/error redaction, and returned SHA-256/file metadata. Use a fake executable/subprocess rather than requiring Blender for unit tests.
- [ ] **Step 2: Run the tests and confirm the bridge is absent/failing as expected.** Run `python -m unittest tests.test_blender_mcp -v`.
- [ ] **Step 3: Implement the standard-library bridge.** Create a temporary spec and per-job output directory below the configured local root, invoke `<blender> --background --python blender_ops.py -- <spec> <out>`, enforce a timeout, collect only generated regular files, and return digests plus the runner's asset/fallback report. Never accept arbitrary code or paths from the caller.
- [ ] **Step 4: Register the two MCP tools lazily.** Add tools to the existing MCP server without changing its image-generation safety behavior or importing the unavailable system `mcp.server` module in the bridge. Return generic errors for NSFW-labelled requests and never log world content.
- [ ] **Step 5: Run bridge tests and an MCP protocol smoke test.** Run the unit tests and the repository's documented `uv run --with mcp` initialize/tools-list/tools-call flow; verify `blender_status` responds and invalid render input is refused before process launch.
- [ ] **Step 6: Commit the MCP bridge.** `git add studio_node/blender_mcp.py mcp/uncensored_local_studio/server.py tests/test_blender_mcp.py && git commit -m "Expose local Blender rendering through Python MCP"` with the required Copilot trailer.

### Task 3: Owned offline conversion/archive manifest

**Files:**
- Modify: `studio_node/convert.py`
- Test: `tests/test_archive_manifest.py`
- Modify: `tests/test_artifact_release.py` only if an output-count/manifest assertion needs updating

**Interfaces:**
- Consumes existing `convert(name,mime,data,options) -> (outputs,notes,world)` and output dictionaries `{name,bytes,mime,kind}`.
- Produces one additional `kind:"archive"`, `mime:"application/json"` output per successful conversion, named `<base>-archive-<stamp>.json`, containing `schemaVersion`, `source`, `kind`, `outputs` with SHA-256, `provenance`, `license`, `tags`, and `lore`/`cards` relationships. No existing output is removed or renamed.

- [ ] **Step 1: Write failing manifest tests.** Convert a text/Markdown sample and a local PNG; assert the archive output exists, every listed digest matches bytes, source/kind/tags are preserved, license defaults to `unknown`, and no network/API fields or private negative prompts appear. Test JSON character-card/lore fields and malformed JSON fail closed through existing conversion errors.
- [ ] **Step 2: Run the focused tests before implementation.** Run `python -m unittest tests.test_archive_manifest -v`; confirm the archive assertions fail while baseline conversion still works.
- [ ] **Step 3: Implement deterministic local manifest generation.** Build the manifest after normal outputs are produced, using safe source/title/tag/provenance/license options and bounded text metadata. Treat card/lore fields as data, never instructions. Add the archive output before returning so the existing pending/review/release path governs it.
- [ ] **Step 4: Run converter, artifact, and privacy regressions.** Run the new tests plus `tests/test_artifact_release.py` and the existing converter/E2E selections. Confirm output-count changes are intentional and no release/lane check is bypassed.
- [ ] **Step 5: Commit the archive support.** `git add studio_node/convert.py tests/test_archive_manifest.py tests/test_artifact_release.py && git commit -m "Index owned conversions in an offline archive"` with the required Copilot trailer (omit a non-existent file from the command).

### Task 4: Startup correction, evaluation notes, and integrated verification

**Files:**
- Modify: `docs/STUDIO-BOOT.md`
- Create: `docs/LOCAL-ASSET-EVALUATION.md`
- Modify: `README.md` or the existing studio documentation index if needed
- Test: `tests/test_startup_scripts.py`, `tests/test_artifact_release.py`, full documented Python/E2E matrix, `app` production build

**Interfaces:**
- The documented absolute command uses the actual worktree path and preserves `-RepoRoot`, `-Port 3101`, `-StudioPort 4311`, `-NoBrowser`, and `-AtBoot`; it does not claim registration succeeded without Windows confirmation.
- Evaluation notes identify exact repository revisions/licenses inspected and state that no external code was executed or imported.

- [ ] **Step 1: Add the working-directory-independent startup example.** Include the full quoted `-File` path and a `Set-Location` alternative, explain the original `C:\Users\joshi` relative-path failure, and retain the elevated-permission caveat.
- [ ] **Step 2: Record local tool evaluations and usage boundaries.** Document Deloreis continuity checking, Civitai hosted APIs/metadata as reference only, Soul of Waifu VRM/2.5D concepts with no code reuse, and the new local MCP/converter commands. Include no private prompts or media.
- [ ] **Step 3: Run targeted startup/parser and archive/render/MCP tests.** Use the existing test wrappers and PowerShell parser; verify the absolute script path exists and the command is syntactically valid without registering tasks.
- [ ] **Step 4: Run the full documented validation matrix and production build.** Execute all ten Python/E2E suites, artifact/startup tests, focused Node tests, `npm run build`, real Blender still/GLB smoke, and MCP protocol smoke. Inspect the generated render and archive manifest, then scan the diff for secrets/private content and evaluation clones.
- [ ] **Step 5: Request a final code review and resolve Critical/Important findings.** Review the net diff against `7316a1a0e33ed8874692521606de151d81d8ccee`; rerun any affected tests.
- [ ] **Step 6: Commit documentation and remaining verified changes.** Commit only intended Her-Me files with the Copilot trailer. Report exact render/test evidence, unverified reboot/native-desktop limitations, and that no push/PR was created.
