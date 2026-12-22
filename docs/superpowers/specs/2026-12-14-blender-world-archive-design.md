# Detailed Blender world and local archive design

## Intent

Replace the Blender primitive-only output with a useful Mission Control scene made from detailed mesh assemblies, materials, practical lighting, and the repository's verified rigged mannequin. Add a local Python MCP entry point for Blender jobs and make the owned converter produce an offline archive manifest for cards, art, lore, and model metadata. Keep the browser editor and all existing artifact review, lane, and privacy contracts intact.

The user's goal is a world that can be inspected and rendered, not another set of colored capsules or a cloud-connected showcase. The first deliverable is a detailed stylized control-room environment with articulated local characters; photorealistic scanned humans and a full native desktop shell remain separate work.

## Goals

- Use the installed Blender executable headlessly, including its standard Windows installation path when `blender` is not on PATH.
- Build architecture, consoles, screens, frames, cables, signage, and set dressing from reusable mesh/material helpers rather than presenting primitive shapes as the finished scene.
- Import the verified rigged GLB mannequin for scene characters, retaining its skin, materials, and expression data; retain a clearly labelled blockout fallback only when the verified asset cannot load.
- Expose a local Python MCP tool surface for Blender status and world rendering without sending prompts, media, or metadata to a cloud service.
- Extend the owned converter with a local archive manifest containing provenance, license, content kind, tags, and card/lore relationships. Do not call Civitai or upload private material.
- Correct startup documentation so the command works from any current directory.

## Non-goals and anti-goals

- No copying Soul of Waifu code/assets: its SoW-SAL EULA is source-available and restrictive, not an open-source license.
- No hosted Civitai stack, API calls, account setup, or private adult prompt/media submission.
- No claim that Deloreis is a converter; it remains an optional local continuity-checker reference.
- No large model download, external asset fetch, upstream push, or change to Windows automatic logon/lock-screen policy.
- No bypass of pending artifact review, lane locks, mannequin hash/bone/morph/LOD validation, or local-only adult routing.
- No fake claim of photorealism, full facial animation, or a verified reboot/power-loss test.

## Constraints

- Work in this feature worktree and preserve the current branch.
- Blender Python (`bpy`) runs only inside Blender's executable; system Python is used for the node and MCP bridge.
- The MCP bridge must not require the unavailable `mcp.server` module in the system interpreter. Reuse the repository's existing MCP runtime where available and keep the Blender bridge independently testable with the standard library.
- All generated files remain below the studio artifact/pending roots or an explicitly configured local MCP output root. File names are generated server-side.
- Existing `scene_glb`, `avatar_glb`, `render_still`, `turntable`, and `vrm` job contracts remain valid.
- External repositories are evaluation data only. Their licenses and provenance must be recorded before any reuse; no external code is executed in this change.

## Approaches considered

### 1. Browser-only geometry polish

Adding more Three.js primitives would be quick, but would not use Blender, would not improve exported renders, and would still leave the avatar/world asset pipeline shallow. Rejected as the primary solution.

### 2. Import a hosted platform or third-party avatar application

Civitai provides a large hosted service and Soul of Waifu provides a desktop roleplay application, but their infrastructure and licenses do not fit a private local studio. Rejected.

### 3. Local Blender asset pipeline plus offline archive (selected)

Keep the existing node/job/API boundaries. Add procedural detail and verified GLB import in `blender_ops.py`, a small standard-library Blender bridge exposed through the existing Python MCP server, and converter metadata that can be inspected and released locally. This gives the user owned files and a real render path without cloud dependencies or repository mixing.

## Design

### Blender scene assemblies

`blender_ops.py` will provide reusable helpers for beveled architectural panels, framed displays, console bodies, light strips, fasteners, cables, crates, and signage. Materials will use physically based roughness/metallic settings and subtle procedural bump where useful. The scene will include a floor with inset panels, rear architectural wall, support columns, overhead rails, a central command table, display wall, and practical lights. Existing world objects map to these assemblies by shape/name; unknown objects become detailed set-dressing assets rather than an unmodified cube.

Characters use the checked-in LOD1 GLB by default, with LOD selection bounded to the existing manifest. The importer will validate the source through `mannequin.py` before Blender loads it, parent imported roots under a named character root, normalize height and placement, and add a small idle/breathing animation. Existing armature and morph data are retained. If import fails, the render reports the fallback explicitly and uses the old blockout only as a diagnostic, never as a claimed finished avatar.

Rendering will use a wider establishing camera, color-managed lighting, and an optional close-up camera for stills. Turntable interpolation will support Blender 5.x's action API without assuming legacy `Action.fcurves`.

### Python MCP bridge

Add `studio_node/blender_mcp.py` as a standard-library bridge with executable discovery, bounded job options, local output-root enforcement, subprocess timeouts, and JSON result reporting. Expose `blender_status` and `render_blender_world` through the repository's existing `mcp/uncensored_local_studio/server.py` tool decorator using lazy imports, so the existing MCP runtime remains the protocol implementation. The bridge itself has no MCP dependency and can be unit-tested with fake subprocesses.

The MCP tool accepts a world object and bounded render options, writes a temporary job spec, invokes Blender with `blender_ops.py`, and returns generated file names, hashes, and capability/fallback metadata. It does not accept arbitrary Blender Python code or arbitrary output paths. Adult lane values remain local metadata; no network calls are added.

### Owned converter and archive manifest

Keep the existing authoritative file-type detection and pending/release flow. For each successful conversion, add a deterministic `archive-<stamp>.json` manifest (or equivalent uniquely named output) listing source name, detected kind, output names, SHA-256 digests, tags, provenance, license (default `unknown`, never invented), and lore/card relationships. JSON card/world inputs retain their parsed metadata where safe; image/video inputs are described as local media, not uploaded or matched to Civitai. Add support for reading common local character-card/lore JSON fields without treating untrusted fields as executable instructions.

The manifest is an archive index, not a claim of Civitai compatibility or a license grant. Users must supply provenance/license for third-party assets. Existing output review and lane matching apply to the manifest too.

### Startup and evaluation documentation

Document the absolute-path `studio-startup.ps1` invocation and a `Set-Location` alternative. Add a short evaluation note covering Deloreis (MIT local continuity checker), Civitai (hosted Apache-2.0 platform/API, not a local dependency), and Soul of Waifu (restrictive SoW-SAL, concepts only). Record that no external repository code was imported or executed.

## Validation

- Unit tests for Blender discovery, MCP output containment/options, archive manifest digests/metadata, and preservation of existing conversion behavior.
- Real Blender headless smoke render and GLB export using the installed executable; inspect PNG/GLB magic and mannequin/skin presence.
- MCP initialize/tools-list/tools-call smoke test through the repository's documented MCP runner.
- Existing artifact, startup, safety, and end-to-end suites; production frontend build.
- Review the final diff for secrets, private prompts, external URLs used as asset sources, and accidental evaluation-clone inclusion.

## Builder decisions

The builder may choose exact mesh dimensions, material colors, camera positions, and manifest field names within these contracts. Any additional external asset, network integration, license-sensitive reuse, or native desktop packaging requires a new explicit decision.
