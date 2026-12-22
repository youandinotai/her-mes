# Rigging Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local live rig editor with real bones/skin weights, prompt commands, 256 procedural motions, GLB export, scenery controls, and no cartoon pet presentation.

**Architecture:** Browser-local Three.js modules inspect and edit cloned GLTF scenes, generate real animation tracks, and pass the working avatar into the existing `Scene3D`. React panels expose bounded commands and controls; no backend upload or hosted inference is used.

**Tech Stack:** React 18, TypeScript, Three.js 0.170, GLTFLoader/GLTFExporter, Node built-in test runner, existing CSS.

**Spec:** `docs/superpowers/specs/2026-12-19-rigging-studio-design.md`

## Global Constraints

- Local-only files and prompts; never upload a mesh or use a hosted model.
- Existing skins are preserved by auto-bind; Reset restores an immutable source clone.
- Report bones, geometry, and rebound vertices separately; never invent a visible tail for “Add tail bones.”
- 256 presets must generate real tracks; missing anatomy is an explicit compatibility result.
- Initial auto-weights require refinement; no production-quality arbitrary-mesh claim.
- No cartoon/pet replacement artwork and no primitive avatar substitute.
- Preserve private assets, secrets, unrelated startup edits, and Character Sheet documents.

## Review Focus

- Empty, corrupt, or unsupported imports must leave the previous rig intact (Task 1 import validation test).
- Zero-length bones, missing parents, and unweighted vertices must not create NaN transforms (Task 2 validation tests).
- Commands with ambiguous counts or unsupported anatomy must fail without mutation (Task 3 transaction test).
- Exact loop boundaries and reduced-motion changes must not jump or autoplay unexpectedly (Task 4 controller tests).
- Unmount/file replacement must release object URLs, mixer actions, helpers, and GPU resources (Task 6 cleanup test).

---

### Task 1: Rig model and safe local import

**Files:**
- Create: `app/src/rigging/types.ts`
- Create: `app/src/rigging/rigModel.ts`
- Test: `app/src/rigging/rigModel.test.ts`

**Interfaces:**
- Produces: `RigAudit`, `RigSource`, `inspectRig(root: Object3D): RigAudit`, `cloneRigSource(root: Object3D): Object3D`, `loadLocalRig(file: File): Promise<Object3D>`, `validateRig(root: Object3D): string[]`.
- `RigAudit` contains `meshes`, `skinnedMeshes`, `bones`, `skinnedVertices`, `clips`, `roles`, and `errors`.

- [ ] Write failing tests using a real `Bone`, `Skeleton`, and `SkinnedMesh`: inspection counts actual joints/vertices, clone is independent, and invalid weights are reported.
- [ ] Run `node --experimental-strip-types --test app/src/rigging/rigModel.test.ts`; expect missing-module failure.
- [ ] Implement inspection, SkeletonUtils cloning, normalized-name role detection, and validation without mutating the source.
- [ ] Add loader tests for GLB and self-contained glTF; reject external resources and malformed input while preserving the caller’s existing rig.
- [ ] Implement `loadLocalRig` with GLTFLoader, bounded file size, embedded-resource checks, and object-URL cleanup.
- [ ] Re-run the focused tests and existing `sceneAnimation.test.ts`; expect PASS.

### Task 2: Real rig creation, editing, and deformation

**Files:**
- Create: `app/src/rigging/rigOperations.ts`
- Test: `app/src/rigging/rigOperations.test.ts`

**Interfaces:**
- Consumes: Task 1 model/validation.
- Produces: `createTemplateRig(kind: 'human'|'quadruped'|'fantasy'): Object3D`, `addTailBones(root: Object3D, count?: number): RigEditResult`, `addIndividualFingers(root: Object3D): RigEditResult`, `autoBindMeshes(root: Object3D): RigEditResult`.
- `RigEditResult` contains `root`, `addedBones`, `createdMeshes`, `reboundVertices`, `warnings`.

- [ ] Write failing tests for human, quadruped, and fantasy hierarchies, including five three-joint chains per human hand.
- [ ] Run focused tests; expect missing-module failure.
- [ ] Implement canonical role-based `Bone` templates with finite transforms and no mesh/cartoon body.
- [ ] Write failing tests proving “Add tail bones” adds a chain, updates skeletons/inverse binds, rebinds eligible vertices, and reports zero created tail meshes.
- [ ] Implement tail and finger edits transactionally on a clone; preserve existing geometry when no compatible parent exists.
- [ ] Write failing tests proving auto-bind skips existing skins, creates normalized four-influence weights, and produces measurable vertex deformation.
- [ ] Implement distance-to-bone-segment initial weights, inverse binds, real `SkinnedMesh` construction, and explicit warnings.
- [ ] Run focused tests plus Task 1 tests; expect PASS.

### Task 3: Bounded prompt commands

**Files:**
- Create: `app/src/rigging/rigCommands.ts`
- Test: `app/src/rigging/rigCommands.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces: `applyRigCommand(root: Object3D, command: string): RigCommandResult`; result contains `root`, `message`, `audit`, `changed`, and `motionRequest?: string`.

- [ ] Write failing tests for exact “Add tail bones.”, “add 5 tail bones”, “add individual fingers”, human/quadruped/fantasy creation, auto-bind, skeleton toggle, and motion selection.
- [ ] Run focused tests; expect missing-module failure.
- [ ] Implement a deterministic parser with count bounds (1–12 tail bones), normalized whitespace/case, and no eval/network calls.
- [ ] Add failing tests for unsupported/ambiguous commands and invalid counts; assert the original root is unchanged.
- [ ] Implement structured errors and human-readable audit messages, including “no tail geometry was created.”
- [ ] Run Tasks 1–3 tests; expect PASS.

### Task 4: 256 real motion presets and playback controls

**Files:**
- Create: `app/src/rigging/motionPresets.ts`
- Modify: `app/src/sceneAnimation.ts`
- Test: `app/src/rigging/motionPresets.test.ts`
- Modify: `app/src/sceneAnimation.test.ts`

**Interfaces:**
- Consumes: role mapping from Task 1.
- Produces: `MOTION_PRESETS` (exactly 256), `compileMotionPreset(root: Object3D, id: string): MotionCompilation`, and controller methods `setSpeed(number)`, `setLoop(boolean)`, `seek(seconds)`, `getState()`.
- `MotionCompilation` contains `clip: AnimationClip|null`, `matchedBones`, `missingRoles`, and `preset`.

- [ ] Write failing tests asserting 256 unique IDs/names, 16 families × 4 tempos × 4 amplitudes, finite tracks, and distinct variants.
- [ ] Run focused tests; expect missing-module failure.
- [ ] Implement deterministic quaternion/vector tracks for the 16 specified families and role aliases for the supplied seven-joint avatar.
- [ ] Add failing tests for compatible supplied-rig motion and honest refusal when no track can resolve.
- [ ] Implement compatibility reporting and never return an empty playable clip.
- [ ] Add failing controller tests for speed, loop off, seek, time reporting, exact duration boundaries, and reduced motion.
- [ ] Extend the existing mixer controller without changing current select/pause behavior.
- [ ] Run all frontend tests; expect PASS.

### Task 5: Live Rig Studio panel and GLB export

**Files:**
- Create: `app/src/components/RigStudio.tsx`
- Create: `app/src/rigging/exportRig.ts`
- Modify: `app/src/components/Scene3D.tsx`
- Modify: `app/src/App.tsx`
- Test: `app/src/rigging/exportRig.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces: `RigStudio` props `{ sourceUrl: string; onWorkingRigChange(root: Object3D|null): void }`; Scene3D optional `workingRig?: Object3D|null` and `onAvatarLoaded?: (root: Object3D)=>void`; `exportRig(root: Object3D, clip?: AnimationClip): Promise<ArrayBuffer>`.

- [ ] Write failing export tests with a real skinned mesh and generated clip; parse the GLB JSON chunk and assert skin, joints, weights, and animation exist.
- [ ] Run focused export test; expect missing-module failure.
- [ ] Implement GLTFExporter binary export with only the selected clip and no external resources.
- [ ] Build RigStudio with source/file selection, template and edit buttons, command box, audit, searchable 256-preset library, playback/speed/loop/seek, skeleton toggle, Reset, and Export.
- [ ] Wire the working clone into Scene3D without recursive source reloads; preserve the existing default LOD1 route and embedded clips.
- [ ] Add cleanup tests/checks for object URLs, mixers, skeleton helpers, and replaced roots.
- [ ] Run frontend tests and `npm run typecheck`; expect PASS.

### Task 6: Scenery widget in the existing scene

**Files:**
- Create: `app/src/scenery.ts`
- Create: `app/src/components/SceneryPanel.tsx`
- Modify: `app/src/components/Scene3D.tsx`
- Modify: `app/src/styles.css`
- Test: `app/src/scenery.test.ts`

**Interfaces:**
- Produces: `SCENERY_PRESETS`, `ScenerySettings`, `applyScenery(scene: Scene, settings: ScenerySettings): SceneryHandle`, and per-world storage helpers.

- [ ] Write failing tests for Control room, Night observatory, Forest clearing, and Desert ruins settings, grid/orbit behavior, and reduced motion.
- [ ] Run focused tests; expect missing-module failure.
- [ ] Implement real background/fog/floor/light changes and local set dressing with disposal; do not replace world objects/cast.
- [ ] Add the compact scenery panel and remember settings per world in local storage.
- [ ] Run frontend tests/typecheck; expect PASS.

### Task 7: Remove cartoon HER/Hermes presentation

**Files:**
- Modify: `app/src/App.tsx`
- Modify: `app/src/components/AgentChat.tsx`
- Modify: `app/src/components/SettingsPanel.tsx`
- Modify: `app/src/her.css`
- Delete rendered modules only after references are gone: `PetSprite.tsx`, `PetOverlay.tsx`, `PetPanel.tsx`, `pets.ts` (archive-first preference: leaving unreferenced source is acceptable).
- Test: `app/src/nonCartoonPresentation.test.ts`

**Interfaces:**
- Produces: restrained live-status header; no pet props/state/navigation.

- [ ] Write a failing static/render-boundary test asserting no pet imports, `hm_pet` reads/writes, admin auto-enable, pet settings tab, or cartoon SVG render path remains.
- [ ] Run the test; expect failures on current references.
- [ ] Remove pet state, overlay, header sprite, settings navigation, mood wiring, and obsolete CSS while preserving unrelated provider/settings behavior and stored data.
- [ ] Replace blockout/flirt copy with mature studio language and a textual live-status indicator.
- [ ] Run the focused and full frontend tests/typecheck; expect PASS.

### Task 8: Integration verification, documentation, and publication

**Files:**
- Modify: `README.md`
- Modify: `docs/HERMES-MAUS-HANDOFF.md`
- Verify: all files above.

- [ ] Run all frontend/rigging tests, server tests, relevant Python tests, typecheck, and production build; record exact counts and warnings.
- [ ] Start the owned local preview with the supplied private GLB override; verify `/api/health` and Studio Node health.
- [ ] In a live browser use synthetic gate data, exercise import/current rig, “Add tail bones.”, fingers, all templates, several motions, playback/speed/loop/seek, export, all scenery presets, and responsive layout; check console/network privacy.
- [ ] Record honest limitations and leave subjective visual quality to the owner.
- [ ] Review `git status`/diff; stage only intentional rigging/scenery/non-cartoon/docs files, excluding private assets and unrelated work.
- [ ] Commit with the required Copilot trailer, recheck remote `main`, push non-force, and publish the verified preview/handoff.
