# ANTIGRAVITY pipeline — vendored read-only

Source: https://github.com/Trollz1004/ANTIGRAVITY-sandbox
Commit: `855f12f` ("Stream look Job B: the HUD, by fcc-glm lane (GLM 5.4) (#14)")
Pulled: 2026-12-14

## What is copied

| From | To |
| --- | --- |
| `assets/studio/mannequin/mannequin-lod0..2.glb` | `mannequin/` |
| `assets/studio/mannequin/manifest.json` | `mannequin/manifest.json` |
| `tools/blender/build_mannequin.py` | `blender/build_mannequin.py` |
| `tools/blender/render_mannequin.py` | `blender/render_mannequin.py` |
| `services/mission-control/src/characters/vrm-humanoid-bones.json` | `blender/vrm-humanoid-bones.json` |

The copied bytes are unchanged. Their SHA-256 values match the manifest.

## License

The manifest marks all three GLBs `CC0-1.0` and says they are original work
made by `tools/blender/build_mannequin.py`, with no third-party mesh, texture,
rig or animation. The upstream repository has no top-level LICENSE file.

## Rule for this copy

This is an input only. Never push, open a PR or write anything back to
`Trollz1004/ANTIGRAVITY-sandbox`. Changes to the pipeline belong in this repo,
not upstream.
