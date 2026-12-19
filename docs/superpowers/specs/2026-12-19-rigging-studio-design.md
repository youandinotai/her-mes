# Local Rigging Studio design

## Intent

Give the owner one local **Rig. Refine. Animate.** workspace for the real avatar already used by Her-Me's Studio. It must create and edit actual Three.js bone hierarchies and skin weights, accept bounded natural-language commands such as **“Add tail bones.”**, provide at least 250 selectable motion presets with real animation tracks, export a real GLB, and add a scenery widget to the existing world preview. Remove the cartoon HER/Hermes pet presentation rather than repainting it.

This remains a private, single-admin, local-first tool. Importing, rigging, previewing, and exporting happen in the browser on this machine. No model, mesh, prompt, or adult-lane asset is sent to a hosted provider.

## Honest capability boundary

- Existing-rig editing means adding compatible bones and changing real skin-index/skin-weight attributes. The UI reports added bones and rebound vertex counts separately.
- **“Add tail bones.”** adds an articulated tail chain under the pelvis/root. If the source has no tail geometry, the result explicitly says that no tail vertices existed and no visible tail was invented. A separate command may create simple tail geometry, but that is not implied by the bone command.
- Individual fingers means five named three-joint chains per hand where a compatible hand bone exists. Initial weights are transferred from the existing hand/finger influence where possible; the result is an editable starting rig, not a claim of production-quality anatomical placement.
- Human, quadruped, and fantasy creation produces real armature templates. Templates are skeletons for binding imported meshes, not finished characters or cartoon stand-ins.
- Arbitrary-mesh auto-rigging uses measured bounds and nearest-bone-segment weights. It is labelled **initial auto-weights** and requires visual refinement. It is never described as universally reliable or production-ready.
- Motion presets are deterministic local procedural `AnimationClip` generators. Every preset produces actual quaternion/vector tracks mapped to bones present in the selected rig. Missing anatomy is reported; a preset name without tracks is not counted as working motion.
- The supplied avatar has only seven deform joints and no leg chain. The studio must not pretend those missing bones exist.

## Approaches

1. **Local Three.js rig workbench — selected.** It extends the live preview and `AnimationMixer` path, performs real bone/skin operations, exports with `GLTFExporter`, works offline, and avoids another GPU-heavy service. Its limitation is that automatic placement and weights need owner review.
2. **Blender job pipeline.** Better for advanced manual weight editing, but slower to integrate and would require new authenticated job, artifact, recovery, and process-lifecycle work. The existing Blender bridge remains available for world rendering; this pass does not claim a full Blender auto-rigging product.
3. **Preset labels or primitive avatars.** Rejected: labels without tracks and box/cartoon substitutes do not meet the request.

The owner’s direct “add … and test it” instruction is treated as approval to proceed with the selected local workbench and the explicit limitations above.

## Workspace

A **Rig studio** panel sits beneath the existing Studio preview. It owns the working rig and passes the edited clone into the same `Scene3D`, so changes replace the preview avatar live; export is not required to inspect an edit. Reset restores the immutable source clone.

- Source: current configured local mannequin or an owner-selected `.glb` or self-contained `.gltf` file. Files remain in memory; no upload request occurs. External `.bin`, image, or other resource references are rejected with a clear message rather than fetched implicitly.
- Rig actions: Human, Quadruped, Fantasy armature; Auto-bind imported meshes; Add tail bones; Add individual fingers; Reset to source.
- Command box: bounded deterministic commands, not arbitrary code and not a hidden hosted call. Supported commands cover template creation, tail chains, finger chains, auto-binding, skeleton visibility, and motion selection. Unsupported commands fail with a useful message.
- Audit: source name, mesh count, deform-bone count, skinned-vertex count, added bones, rebound vertices, missing anatomy, and validation errors.
- Preview: the actual mesh and armature, orbit/zoom, optional skeleton helper, and mature neutral lighting. No pet or cartoon substitute.
- Motion library: 256 presets (16 motion families × 4 tempos × 4 amplitudes), searchable and grouped by category, plus embedded source clips. Each generated preset is compiled against the current rig before playback.
- Controls: Play/Pause, loop, speed, timeline seek, and motion selection. Reduced-motion defaults to paused while still allowing an explicit owner play action.
- Export: `GLTFExporter` downloads the edited scene with skeleton, weights, and the selected/generated animation. Export success is reported only after the exporter returns a GLB buffer.

## Rig operations

Canonical roles include root/pelvis, spine/chest/neck/head, upper/lower arms and hands, individual fingers, upper/lower legs and feet, tail, and wings. Name normalization supports the supplied avatar’s `figure`, `upper_left`, `forearm_left`, `fingers_left`, `arm_right`, and `head` names without inventing absent limbs.

Template bones use real `THREE.Bone` parent/child relationships. Creating a template replaces the working rig only after explicit selection of that template action; the immutable source remains available through Reset. Auto-binding processes only unskinned meshes and never overwrites existing skin weights. It clones mesh geometry into a common coordinate space, creates four-influence skin attributes, computes inverse bind matrices, normalizes weights, and constructs real `SkinnedMesh` objects. Existing-rig edits extend each affected `Skeleton` and its inverse-bind list, then update actual geometry attributes. Validation rejects missing bones, non-finite weights, empty weights, invalid bone indices, and empty generated clips.

## Motion generation

Sixteen families cover idle, walk, run, wave, reach, shrug, listen, decline, bow, dance, sneak, jump, turn, quadruped gait, tail sway, and wing flight. Four tempo and four amplitude variants create 256 distinct presets. Each family samples role-specific rotations over a timed loop; locomotion may include root displacement/bounce. Provenance is shown as **procedural local**, not motion-captured or AI-generated footage.

A clip compiles only tracks for resolved bones. If no compatible track exists, playback is refused with a compatibility message. The library count is fixed at 256, while the UI separately reports how many presets compile on the current rig.

## Scenery widget

The existing `Scene3D` receives a compact scenery selector and controls rather than a disconnected mock. Presets: Control room, Night observatory, Forest clearing, and Desert ruins. They change real background/fog, floor material, key/fill/rim lighting, and local set dressing. Controls include scenery preset, grid visibility, and auto-orbit. The selected preset is remembered per world in local storage; world objects and cast remain unchanged. Reduced-motion disables automatic camera orbit.

## Non-cartoon presentation

Remove rendered `PetSprite`, `PetOverlay`, and the pet catalog/settings navigation. Remove admin auto-enable behavior and pet mood state. Keep the existing `hm_pet` storage key untouched as archived user data; it is simply no longer read or written. Replace the chat-header mascot with a restrained live-status mark and text. Replace outdated blockout/flirt copy with mature studio language. Remove obsolete pet CSS and imports. Do not delete source history or private assets.

## Testing and acceptance

Test-first coverage includes:

- command parsing and unsupported-command refusal;
- human/quadruped/fantasy bone hierarchies and individual finger chains;
- tail creation with explicit zero-geometry reporting;
- real skin indices, normalized weights, inverse binds, and measurable vertex deformation;
- 256 distinct presets, real tracks, supplied-rig aliases, missing-anatomy behavior, playback/seek/speed/loop;
- GLB export/re-import where browser support is available;
- scenery changes and cleanup;
- absence of rendered pet components, imports, defaults, and cartoon copy;
- existing server, frontend, Python, typecheck, and production-build suites.

Live browser verification must exercise the supplied GLB, “Add tail bones.”, fingers, all three template kinds, several motion families, playback controls, export, scenery presets, responsive layout, and console errors. Functional evidence does not replace the owner’s subjective visual judgment.

## Non-goals

No commerce, customers, payments, cloud adult processing, arbitrary Python execution, new model downloads, Character Sheet implementation, seamless MP4 retargeting, or claim that automatic weights are final production quality.
