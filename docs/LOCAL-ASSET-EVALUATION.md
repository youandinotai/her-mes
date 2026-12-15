# Local asset and tool evaluation

This note records the local rendering/archive decisions for Her-Me. It is an
evaluation record, not a grant of rights to third-party assets. Private prompts,
negative prompts, generated media, and adult metadata are not included here.

## Rendering and archive implementation

- Blender is discovered from `BLENDER_PATH`, `PATH`, or the standard Windows
  installation folders. The verified installation used for the smoke render was
  `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`.
- `studio_node/blender_ops.py` builds a detailed control-room scene with mesh
  assemblies, materials, lighting, signage, consoles, cables, and verified local
  rigged mannequin imports. A diagnostic blockout is reported explicitly if an
  avatar import fails; it is not presented as a finished avatar.
- `studio_node/blender_mcp.py` exposes bounded `scene_glb`, `render_still`, and
  `turntable` jobs through the existing Python MCP server. It validates world
  size, depth, collections, strings, numbers, vectors, colors, object shapes,
  and character fields before creating a Blender job. It accepts no arbitrary
  Python code, rejects adult-labelled requests, confines outputs to the
  configured local directory, and returns generic errors.
- `studio_node/convert.py` adds one `application/json` archive output per
  successful conversion. It records source/kind, output names and SHA-256
  digests, bounded tags/provenance/license metadata, and lore/card
  relationships. License defaults to `unknown`; no license is inferred.
  `/api/convert` accepts only the optional `title`, `provenance`, `license`,
  and `tags` metadata fields, never arbitrary converter options or private
  prompts. Conversion-ID-prefixed storage names are assigned before archive
  references are serialized, so pending and released downloads match the
  manifest. Conversion outputs remain subject to the existing pending review,
  lane matching, authenticated download, and explicit release flow.

Example local checks (from the repository root):

```powershell
python -m unittest tests.test_blender_pipeline tests.test_blender_mcp tests.test_archive_manifest -v
uv run --no-project --with mcp python mcp/uncensored_local_studio/server.py
```

The MCP process speaks JSON-RPC over stdio; it is not a network listener. Use
its `blender_status` and `render_blender_world` tools through an MCP client.
The converter can also be exercised locally without a server:

```powershell
python -c "import sys; sys.path.insert(0, 'studio_node'); from convert import convert; outputs, notes, world = convert('notes.md', 'text/markdown', b'# Local lore\\n\\nAn offline entry.', {'tags': ['lore']}); print([item['name'] for item in outputs])"
```

## External repositories inspected

The following repositories were shallow-cloned into ignored evaluation folders
for reading only. No external repository code or assets were imported into
Her-Me, and no external code was executed. The evaluation folders are not part
of the product or its commits.

| Project | Exact revision inspected | License/boundary | Decision |
| --- | --- | --- | --- |
| `jeffreykentjr/deloreis` | `128d7b0e7e6feb9293644af8451d39033fb86ead` | MIT; Rust local fictional-world continuity checker using `.dli` lore files | Useful continuity-checking reference only. It is not a file converter and is not a runtime dependency. |
| `civitai/civitai` | `f77243670bd289ac343a4d887b03ff9b39dde173` | Apache-2.0 hosted Next.js/tRPC/Prisma/Postgres/Cloudflare platform | Hosted APIs and metadata were reference material only. Do not send private prompts, media, or adult metadata to Civitai; do not import the hosted stack. |
| `jofizcd/Soul-of-Waifu` | `55b02c58fa3eccb9ee0019bb38ae873af4b499d9` | SoW-SAL 1.0 source-available terms; not an open-source license | VRM/2.5D and archive concepts may inform future design discussion only. No Soul of Waifu code, assets, or redistribution is included. |

Civitai developer documentation was likewise treated as hosted-service
reference material, not as a local archive implementation. LoRA/card/lore
metadata in Her-Me is user-supplied local data with explicit provenance and
license fields; the archive does not claim Civitai compatibility.

## Startup and privacy boundaries

The working-directory-independent startup command and the original relative
path failure are documented in `docs/STUDIO-BOOT.md`. Scheduled-task
registration is not claimed until Windows accepts it; registration can require
an elevated terminal. No automatic-logon or lock-screen policy is changed.

Adult processing remains local-only and loopback-bound with the existing age,
consent, review, quarantine, and release gates. This evaluation does not verify
a local NSFW model, external service integration, native desktop packaging, or
full facial animation. Fast Anything was installed and its doctor check passed;
no local Rust acceleration benchmark is claimed.
