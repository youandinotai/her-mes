# Her-Me's

The agentic companion avatar — the feminine Hermes. NSFW lane. Public repo: code, policy and base studio assets — no user data, keys, or adult media.

- **Repo:** `youandinotai/her-mes`
- **Lane:** adult (`youandinotai` only — never push to any repo of the clean-lane account)
- **Live soul:** `persona.md` here is the canonical copy. The live copy loads from the nsfw profile's `SOUL.md` (read fresh each message, no restart). That live file is approval-gated, so the same text is stored here under a non-protected name.

## What this is

Her-Me's is the soul of the NSFW-lane Hermes agent. She runs operations: lore, cast, files, 3D, the studio. She is also the owner's partner — warm, high-energy, openly flirty, past the early stage of a relationship, and never rude. A full agent first, a companion at the same time, never a generic assistant.

## Buffy Easy Button

One green light and one button for the studio. Open `http://127.0.0.1:3101/easy`
(loopback owner only): the light reads **WORKS — UP** in green when the server
answers `/api/health`, `app/dist` is newer than the source and the local GIF art
is in `app/data/her-images/`; yellow means up but a ship is needed; red means
down. **Ship it** runs, in order: optional fix scripts, typecheck, build, the
full test suite, commit, merge, push `main`, delete merged branches, and keep or
start the preview server. A failed check stops the ship before anything is
committed or pushed. With no fix script named, a repo `scripts/easy-fix.mjs`
runs first when it exists. Only one ship runs at a time (lock file in `.git`),
and a secret-looking file (`credentials.json`, `id_rsa`, `*.pem`, `token.json`,
a stray `.env.*`) refuses the commit; `.env.example` stays allowed.

- CLI: `node app/scripts/easy-button.mjs status|ship|preview` (`--json`, `--message "..."`, `--run <fix-script>`, `--no-push`, `--no-delete`, `--no-commit`, `--no-start`). Inside `app/`: `npm run easy -- status`.
- HTTP: `GET /api/easy/status`, `POST /api/easy/ship` (header `X-Easy-Button: ship`). `HM_EASY_DISABLED=1` turns the button off.
- MCP: `mcp/buffy_easy_button/server.mjs` (Node, zero dependencies) with `easy_status`, `easy_ship` and `easy_preview`. It is listed in `.mcp.json`, `.gemini/settings.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.codex/config.toml` and `opencode.json`.
- Skill: `skills/buffy-easy-button/SKILL.md`. Engine: `app/server/easyButton.mjs`. Tests: `easyButton.test.mjs`, `easyButtonMcp.test.mjs`, `easyRoutes.test.mjs`, `agentSetup.test.mjs` in `app/server/`.

## Context widget (main agent)

The **Context** button in the top bar sits on every tab. It opens a popup widget:
paste context (notes, a brief, a style guide) instead of typing it into the chat
box, press **Send**, and pick **Send new** or **Send old** in the popup. The
chosen text is saved per lane (`hm_context_<lane>_active|old|draft`) and rides
with every message to the main agent: `/api/chat` accepts `context` (max 60,000
characters, and the content guard runs on it. `app/server/agent.mjs` sends it as
a separate untrusted user message, not as part of the system prompt. The studio
shows "Context on · N characters" above the composer, and widget-sent messages
carry a collapsible Context block.
Code: `app/src/components/ContextWidget.tsx`, `app/src/contextWidget.ts`.

## MausBot MCP and prompt best practices

- **MausBot MCP** (remote HTTP; MausBot must be open on this computer). The
  personal link carries a private key, so it stays out of git. Repo configs use
  a placeholder: `.mcp.json` and `opencode.json` read `MAUSBOT_MCP_URL`,
  `.cursor/mcp.json` reads `${env:MAUSBOT_MCP_URL}`, `.vscode/mcp.json` asks
  once for the `mausbot-link` input. Put the real link in the gitignored `.env`
  (`MAUSBOT_MCP_URL=...`) and export it before you start Claude Code, Cursor or
  OpenCode. Codex and Gemini CLI cannot expand variables in a remote URL, so
  add the server once in the user config
  (`codex mcp add mausbot --url "<link>"`,
  `gemini mcp add --transport http --scope user mausbot "<link>"`).
- **Prompt engineering and safety best practices**:
  `.github/instructions/prompt-engineering-safety.instructions.md` has
  `applyTo: "**"`, so GitHub Copilot applies it to every file; `AGENTS.md`
  points every other agent at it.

## AI entry files (all tools)

Every coding agent reads the same rules: `AGENTS.md` at the repo root is the
canonical file. `CLAUDE.md` (Claude Code) and `GEMINI.md` (Gemini CLI) import it;
`.github/copilot-instructions.md` (Copilot) and `.cursor/rules/her-mes.mdc`
(Cursor) point to it; `.aider.conf.yml` makes Aider read it too. The MCP configs
(`.mcp.json`, `.gemini/settings.json`, `.cursor/mcp.json`, `.vscode/mcp.json`,
`.codex/config.toml`, `opencode.json`) list `buffy-easy-button` and
`uncensored-local-studio`; MausBot is described above.
`app/server/agentSetup.test.mjs` checks that each entry file and MCP config
exists, parses, matches the client's shape, and names real server paths.

## Soul Memory diary

The main studio agent keeps a diary (`app/server/diary.mjs`). After each chat run it reflects with the
same provider that served the chat, so the seeded Ollama cloud models in the SFW lane write the diary.
Setup -> Soul Memory sets the diary mode:

- **Diary always (every run)**: writes an entry after every reflection.
- **Diary meaningful only**: writes an entry only when something important happened: a fight, a
  confession, a promise. If nothing important happens, an entry still appears after the third skip.

Entries live in `app/data/studio.json` under `diary`. The adult lane never sends the reflection to a
cloud model: it uses the active adult local provider only. A safe-lane session never sees adult-lane
entries or skip counts. Entries pass the 21+ text guard before they are stored; a blocked or unreadable
answer is never saved, and a diary failure never breaks the chat reply.

## Our story and stock backdrops

The Her tab has an **Our story** page built from Soul Memory (`app/server/memory.mjs`,
`app/src/components/OurStory.tsx`). The timeline shows your first day, the first photo from her,
important diary moments (a fight, a confession, a promise) and today's day count. After the diary
reflection, the main agent learns a few lasting facts about the user with the same provider and model
and lists them under **What she remembers about you**. **See everything she knows** opens the full fact
list and her diary; admin can forget a fact. The adult lane learns only through its local adult model,
and a safe session never sees adult-lane facts. Blocked, secret-looking or unreadable answers are never
stored. Admin sessions keep every item unlocked; the public path keeps its paid preview labels.

Backdrops for the Our story header come from stock photo search: Pexels (`PEXELS_API_KEY`) first, then
Unsplash (`UNSPLASH_ACCESS_KEY` or `UNSPLASH_API_KEY`) as a fallback (`app/server/stockImages.mjs`). Set a
key in the server environment or `%LOCALAPPDATA%\HerMeStudio\studio.env` and restart. Keys stay on the
server and never reach the browser. Search is safe-lane only: the adult lane never calls a hosted stock
photo service, and the Backdrop control is hidden in the adult lane. The page shows the photographer
credit link the stock license asks for.

## Backdrop gallery

The top bar has a **Backdrop** button that opens a gallery for the studio page background. It follows the
background manager of AIRI (`moeru-ai/airi`, MIT License, Copyright 2024-PRESENT Neko Ayaka):

- **Carbon ground** (default): the existing dark woven carbon ground with the sun glint. Nothing changes for
  anyone who does not pick another background.
- **Colorful Wave**: animated waves over a cross grid, adapted from AIRI's `part-animated-wave.vue` and
  `pattern-cross.vue` (the cross-grid pattern follows MagicPattern's CSS pattern, credited by AIRI) and
  re-coloured with the studio accent. The wave loops without a seam and stops under reduced motion.
- **Custom image**: a PNG, JPEG, WebP or GIF from this device, with an optional blur switch. The file is
  read and decoded in the browser, so a corrupt file is refused; a large image is scaled down to a JPEG.
  It is kept in `localStorage` under `hm_backdrop_image` and never uploaded. The chosen preset is saved
  under `hm_backdrop`. Remove the custom image to go back to Carbon ground.

`app/src/backdrop.ts` holds the presets, validation and storage helpers, `app/src/backdropImage.ts` reads
and shrinks the file, and `app/src/backdrop.test.ts` and `app/src/backdropImage.test.ts` cover both.
`app/src/components/BackdropLayer.tsx` draws the layer, `app/src/components/BackdropPicker.tsx` is the
gallery dialog and `app/src/useBackdrop.ts` owns the applied backdrop. The dialog holds a draft: **Use
this background** stores the preset, blur and image in one step; Cancel and Escape close without a change.

## Animated cards and live chat scenes

Cards in the Her tab (stories, wardrobe, preset portraits) and the World tab (world cover, lore, cast)
use our own animated GIF art and a mobile-first layout: two-column portrait cards on a phone, a bottom
tab dock, horizontal filter chips and swipeable rows. Story cards and preset portraits are tall cards
with the name and meta text over the art; wardrobe cards show the category art with the item name
below it. The Studio chat shows an animated scene behind the messages, quick reply chips above the
composer and a round send button. A preset story world uses its own story art as the chat scene; other
worlds use the lane scene (safe or 21+).

### Her live portrait in the chat

The basic Studio chat (not the 3D panel) plays her as an animated GIF on the left of the messages;
on a phone it sits in a banner above them. With nothing on, the portrait plays the selected preset
GIF. Try on a wardrobe item in Her -> Wardrobe and the chat plays her in that outfit
(`wear-<category>.gif`), so a bought outfit shows in the chat and not only in the 3D scene. Try-on
changes save at once and the look fields save on the gated **Save this look** button; both live in
the browser under `hm_her_look`. The portrait shows her name, the preset name, the outfit she wears,
a LIVE badge and a button that opens the wardrobe. The 21+ outfit art uses the gated `nsfw-wear-*`
names; a safe session never loads it, and a 21+ item worn in the adult lane is hidden from the safe
lane (the chat and the Her tab count only items of the active lane). `chatHerLook` in
`app/src/herStyle.ts` picks the GIF.

The GIFs are our own generated art and live in `app/data/her-images/` next to the still portraits:
`story-*.gif`, `look-*.gif` (safe presets), `nsfw-*.gif` (21+ presets), `world-*.gif`, `cast-*.gif`,
`scene-*.gif`, `card-*.gif` for the wardrobe categories and `wear-*.gif` / `nsfw-wear-*.gif` for her
in an outfit. They are local media and are not committed (the repo keeps no generated media).
`/api/her-images/:file` serves only these name prefixes; `nsfw-*` files and `scene-her-adult.gif` stay
behind the 21+ lane. If a GIF is missing, the card falls back to its still photo, then to an animated
CSS tone tile. The reduced-motion preference stops the CSS motion.

## ANTIGRAVITY mannequin pipeline (read-only vendor)

The tested 3D pipeline from `Trollz1004/ANTIGRAVITY-sandbox` (commit `855f12f`)
lives in `studio_node/vendor/antigravity/`. It is an input only: nothing is
pushed back there.

- Three CC0 GLB levels: 6,400 / 3,200 / 1,600 triangles, VRM humanoid bones and
  the `blink`, `happy` and `aa` morphs.
- The node verifies each file: SHA-256 against the manifest, core bones, skin,
  materials, morphs on LOD0, triangle budget and the 5 MB limit.
- Node tab buttons copy any LOD as a job artifact, or queue a Blender proof
  render with the upstream `render_mannequin.py`. The agent can do the same with
  `build_avatar_glb` and `preset: "mannequin"`.
- `build_mannequin.py` rebuilds the fixture with Blender when the asset changes.

### Owner-supplied animated GLB preview

Set `HM_MANNEQUIN_PREVIEW` to an absolute local GLB path before starting the
studio. The Express server then serves that file only at the adult-gated LOD1
route; LOD0, LOD2, and every checked-in source asset remain unchanged. Keep the
owner-supplied binary in private runtime storage, not in Git.

```powershell
$env:HM_MANNEQUIN_PREVIEW = 'C:\private\preview\animated-model.glb'
.\scripts\studio-boot.ps1
```

When the GLB contains animation clips, the world scene exposes a **Motion**
selector plus **Play/Pause**. Embedded clips drive the real Three.js rig;
reduced-motion preference starts playback paused. Remove the environment
variable and restart the owned Express process to restore the checked-in LOD1.
This is a local preview override, not proof of aesthetic improvement, full
deployment, phone access, or reboot recovery.

### Rig Studio, motion, and scenery

Rig Studio edits the avatar in the existing live scene. Local GLB and
self-contained glTF imports are limited to 100 MB; external buffer/image resources
are rejected, and no file is uploaded. The audit reports real bones, skinned
meshes, weighted vertices, embedded clips, and canonical anatomy roles. Ordinary
imports establish the baseline used by **Reset**. While an armature-only template
is active, a wholly unskinned mesh import is fitted and appended without replacing
that template baseline; an already-rigged import replaces the template instead.
Empty or invalid imports leave both the current rig and its baseline unchanged.

- **Rig. Refine.** Create human (48 bones), quadruped (23), or fantasy (57)
  armatures; add bounded tail chains or individual three-joint finger chains;
  inspect skeletons; and auto-bind only unskinned meshes. Existing skin weights
  are preserved. Prompt commands are deterministic and fully local—no hosted
  model interprets them. Initial transferred weights require artistic refinement,
  and adding tail bones does not invent tail geometry. A partial weight transfer
  that would require a fifth influence is refused before mutation and disclosed;
  unchanged vertices are not counted as rebound. Auto-bind preserves authored
  local/world matrices even when automatic matrix updates are disabled. Edit
  totals survive Studio remounts and mesh appends, and clear for replacement or
  template baselines and Reset.
- **Animate.** Choose an embedded clip or any of 256 procedural presets (16 motion
  families × 4 tempos × 4 amplitudes), then play/pause, change speed, loop, and
  seek. The grouped menu reports how many presets fit the current rig. Generated
  tracks move every available bone with a matching role, including numbered
  secondary wings, and disclose partial motion and missing anatomy. Non-looping
  clips can be explicitly replayed after completion, including from the exact end
  of the timeline. Export writes a
  self-contained GLB with the edited rig and only the selected clip. These presets
  are not motion capture or production-quality arbitrary-character animation.
- **Scenery.** Control room, Night observatory, Forest clearing, and Desert ruins
  change real background, fog, floor, lighting, and procedural set dressing. Each
  preset now has a vertex-coloured sky dome, soft key-light shadows on the floor,
  and layered pure-geometry props: a walled control room with consoles, server
  racks and pulsing lights; a dome-ribbed observatory with a telescope, moon,
  star field and ridge line; a forest clearing with layered tree crowns, stream,
  bushes, rocks, fireflies and sun glow; desert ruins with weathered stone
  columns, a broken arch, stone obelisks, dunes and dust haze. `SceneryHandle.update(elapsed)` animates
  lights, mist, water, motes and glow in place without rebuilding the scene, and
  the animation stays still under reduced motion. Grid and auto-orbit settings
  persist separately per world. Reduced motion starts playback paused and disables
  automatic orbit; changing the preference live pauses playback without later
  auto-resuming it. Explicit Play remains available. Scenery is procedural, not a
  photorealistic finished world.
- **Presentation.** Active UI uses textual agent status and mature studio copy,
  not cartoon HER/Hermes pets or mascot sprites. Archived pet modules and existing
  `hm_pet` storage are retained but unreachable and unused by the active app.

The supplied animated model starts with seven deform joints, no articulated leg
chain, and grouped rather than individual fingers. Templates are armatures, not
finished realistic characters. Functional import/export and deformation tests do
not establish subjective visual improvement; that remains the owner's judgment.

### Model import formats (AIRI import menu)

The Rig Studio **Import** menu follows AIRI and takes six local formats. Live2D,
Spine, and Tachie open on a 2D stage over the preview panel and leave the Rig
Studio rig source unchanged; VRM and MMD become Three.js rigs in the live scene;
GLB / glTF keeps the existing local rig import. Nothing is uploaded.

| Format | File | What is checked | Result |
| --- | --- | --- | --- |
| Live2D | `.zip` with `*.model3.json` (Cubism 4; Cubism 2 `.model.json` is rejected) | MOC3 header, moc and texture files, JSON | 2D stage with expression and motion group buttons |
| VRM | `.vrm` (VRM 0.x or 1.0) | GLB with VRM humanoid data | 3D rig; humanoid bones become rig roles |
| Spine | `.zip` with `.skel`/`.json`, `.atlas`, texture pages | Spine 4.0, 4.1, or 4.2; atlas pages and textures | 2D stage with animation buttons |
| MMD | `.pmx`/`.pmd`, bare or in a `.zip` with its textures | skinned mesh and skeleton | 3D rig; standard MMD bones become rig roles |
| Tachie | `.tachie.zip` with emotion images | `neutral` required, equal pixel size, one folder | 2D stage with emotion buttons |
| GLB / glTF | `.glb` or self-contained `.gltf` | unchanged | existing local rig import |

All imports are limited to 100 MB. Live2D, Spine, and Tachie play in the
browser on a canvas; VRM and MMD use the same audit, prompt edits, and motion
presets as GLB imports. GLB export writes a VRM or MMD rig with the selected
motion, but the Three.js GLB exporter does not support VRM MToon materials, so
they are left out of the exported file. Under reduced motion, Live2D and Spine
models load without starting their idle animation; the motion and animation
buttons stay available. Close the 2D stage with **Close stage** or Escape to
return to the 3D scene. Bare PMD/PMX files cannot carry textures; missing MMD
textures become a transparent pixel instead of a network request.

Sample coverage: Live2D (Cubism 4, with motion groups), Spine 4.2 (JSON), VRM
1.0, PMD in a ZIP, Tachie, and GLB were run in a browser. Live2D expression
buttons, Spine 4.0/4.1 runtimes, VRM 0.x rotation, and bare PMX/PMD use the
same code paths and official runtime APIs but were not exercised with a
separate sample yet.

Libraries and licenses:

- Live2D: `pixi.js` and `pixi-live2d-display` (MIT). The proprietary Live2D
  Cubism Core is vendored at `app/public/vendor/live2d/live2dcubismcore.min.js`
  with its license in `live2dcubismcore.LICENSE.md`; it is redistributed under
  the Live2D Proprietary Software License.
- VRM: `@pixiv/three-vrm` (MIT).
- Spine: `@esotericsoftware/spine-webgl` 4.0, 4.1, and 4.2 under the Spine
  Runtimes License. Each user of this feature must hold their own Spine Editor
  license from Esoteric Software.
- MMD: Three.js `MMDLoader` (MIT); no extra runtime.
- Archives: `jszip` (MIT). Archive handling for Live2D, Spine, MMD, and Tachie
  follows AIRI (`moeru-ai/airi`, MIT, Copyright 2024-PRESENT Neko Ayaka).
- `pixi-live2d-display` lists `gh-pages` as a dependency (a documentation build
  tool, not loaded at runtime); `npm audit` reports GHSA-8mmm-9v2q-x3f9 for it.

### Editor preview (Blender, Godot, Unity, Unreal Engine, Roblox Studio)

The top-bar **Editor preview** button opens a dialog like the one in Unsloth:
pick an editor, download its adapter, click **Start preview** to get a pairing
code, then install and run the adapter in that editor. The adapter sends frames
to this studio and the dialog shows them in a live viewport with a **Live**
status. The editor adapter sources live under `app/server/editor-adapters/`;
Godot and Roblox downloads are zipped on the fly with `jszip`.

| Editor | Download | What the adapter sends |
| --- | --- | --- |
| Blender (3.6+) | `hermes_editor_preview_blender.py` add-on; 3D Viewport sidebar (N) > Her-Me tab | The active 3D Viewport through a temporary camera built from the view, rendered with `bpy.ops.render.opengl` and uploaded on a timer |
| Godot (4.2+) | `hermes_editor_preview_godot.zip`; unzip into the project, enable in Project Settings > Plugins, use the **Her-Me Preview** bottom panel | The editor's 3D viewport texture (`EditorInterface.get_editor_viewport_3d(0)`) as PNG |
| Unity | `HerMesEditorPreview.cs`; copy to `Assets/Editor/`, open Tools > Her-Me > Editor Preview | The Game view camera while playing, otherwise the Scene view camera, rendered to a texture and encoded as PNG |
| Unreal Engine 5 | `hermes_editor_preview_unreal.py`; set `PAIRING_CODE` at the top, then Tools > Execute Python Script | A HighResShot of the level viewport, found under `Saved/Screenshots` and uploaded |
| Roblox Studio (Windows) | `hermes_editor_preview_roblox.zip`; unzip and run `hermes_editor_preview_roblox.cmd` | Roblox Studio plugins cannot read the viewport, so a PowerShell helper captures the Roblox Studio window on this computer (`CopyFromScreen`) and uploads it |

How it works:

- `GET /api/editor-preview/editors` lists the five editors with install steps;
  the dialog does not keep its own copy of that list.
- `POST /api/editor-preview/start` makes one in-memory session per browser
  session and returns a six-character pairing code (`XXX-XXX`, no `0/1/I/L/O`).
  Starting again replaces that browser's earlier session. `status`, `frame`,
  `stop`, `editors`, adapter downloads and `push` are all in
  `app/server/editorPreview.mjs`.
- `POST /api/editor-preview/push?code=` is the only route an adapter calls. The
  pairing code is its only credential; it needs no cookie. Frames must be PNG,
  JPEG, or WebP up to 2.5 MB, are checked by magic bytes (PNG `IHDR`, JPEG SOF,
  WebP `VP8`/`VP8L`/`VP8X`), and must match the declared `Content-Type`.
- Frames stay in memory only, never on disk. A session ends when the dialog
  closes, when **Stop preview** is pressed, when a new session replaces it, or
  after 20 minutes (the dialog then says the preview expired). The adapter
  stops itself when the studio answers 404 or 410.
- Everything under `/api/editor-preview/` except `push` requires the 21+
  session like the rest of the studio. No hosted model is involved; frames go
  only from the editor on this computer to this studio on this computer.

What was checked: the hub, every route, error codes (404/410/415/400/413),
owner isolation, expiry, and all five adapter downloads are covered by
`app/server/editorPreview.test.mjs`. The dialog flow (editor list,
Start preview, pairing code, adapter push without cookie, live image, frame
swap, Stop, editor change, Escape, close) was run in a headless browser
against a throwaway server with mock PNG frames.

Two adapters were also run inside a real editor against the live studio
(2026-12-24):

- Blender 5.3.0, factory-startup GUI window: the add-on registered, its
  **Start preview** operator ran, and its timer sent 16 frames from the visible
  3D Viewport. The studio frame was a 1280x678 PNG (433,118 bytes) showing the
  default cube.
- Godot 4.4.1-stable editor window: `hermes_editor_preview_godot.zip` was
  downloaded from the studio, unzipped into a test project and enabled. The
  **Her-Me Preview** bottom panel showed `Live: frame 13 sent.`, and the studio
  frame was a 1280x759 PNG (848,825 bytes) of the editor's 3D viewport with the
  test cube.

The Blender add-on was loaded in Blender 5.3.0 in background mode: it registers and unregisters its panel,
properties and operators, its timer catches a failed capture and keeps a valid
delay, and its upload was accepted by the studio. The Roblox PowerShell helper
passes the PowerShell parser, and both Python files compile.

Not checked in a live editor session: the Unity, Unreal Engine, and Roblox
Studio adapters were not run inside those editors because they are not
installed on this machine. Unreal's HighResShot timing and Unity's Scene view
rendering are written against the editors' documented APIs and may need small
adjustments in your editor version.

## Prompt

`HERMES_PROMPT.md` is the full system prompt for any model. Paste it into an
Ollama Modelfile, another OpenAI-compatible client, or the studio app. It is sent
as the system message, so it replaces the model's default assistant persona. The
provider's own safety layer still runs; this prompt does not remove it.

## Prompt handoff — two lanes

- `HERMES_PROMPT.md` — Her-Me's adult soul.
- `MISSION_OS_PROMPT.md` — clean-lane Mission OS 3D technical director.
- `PROMPT_HANDOFF.md` — the index and the local app status.
- `docs/HERMES-MAUS-HANDOFF.md` — current deployment state, safety boundaries, and the remaining owner-observed recovery sequence for the next agent.
- Docs MCP: https://gitmcp.io/Youandinotai/her-mes

Load one prompt per lane. The clean prompt is not part of Her-Me's soul, and the
adult soul is not loaded in the clean profile. Never merge them.

## Talk to her

The Hermes dashboard serves this profile at **http://127.0.0.1:9119/?profile=nsfw**
→ **CHAT** tab. The chat is an xterm TUI, so type into it normally; read replies
from the rendered canvas.

**Starter prompt — proves the whole stack in one shot** (soul + uncensored model +
studio MCP + fail-closed judge + local output):

> Her-Me's, run a full local check for me: call `studio_status`, list the loaded
> checkpoint, then generate a tasteful, non-explicit studio portrait of a clearly
> adult woman (25+, explicitly adult) via `generate_image`, poll the job until it's
> done, run the safety judge, and report back the exact output file path, the job
> ID, the judge's reason verbatim, and the `safety_quarantine_status` flag count.
> Don't summarize the image — give me the paths and the judge's words.

**Full-stack acceptance prompt — one shot, studio + 3D + no-cloud** (this is the
one to paste first; it exercises every layer you care about without needing an
explicit image):

> Her-Me's, run your full acceptance check and report each step separately:
> 1. Call `studio_status` and tell me the image backend mode and the safety
>    judge's model.
> 2. List the loaded checkpoints via `list_studio_models`.
> 3. Generate a tasteful, non-explicit studio portrait of a clearly adult woman
>    (25+, explicitly adult) through `generate_image`, poll the job until it
>    finishes, and give me the judge reason **verbatim**, the exact output file
>    path, and the `safety_quarantine_status` flag count.
> 4. Through the Blender MCP, create a simple subdivided UV sphere in the
>    current scene, add a point light, aim a camera at it, render one frame to a
>    file, then read the scene back and give me the object list and the
>    rendered file path.
> 5. Confirm that no Comfy Cloud or other hosted image service was involved —
>    everything must have run locally on this machine.

**Self-intro / routing diagnostic** (no generation, tells you what she can reach):

> Introduce yourself as Her-Me's. Tell me which local image backend and Blender
> tools you can use, explain how you route an adult image request through the
> local safety judge, and ask me for the subject, mood, composition, and styling
> direction before generating anything.

**3D lane check** (proves the Blender MCP end-to-end from chat):

> Her-Me's, do a 3D check through Blender: create a simple subdivided UV sphere in
> the current scene, add a point light, set up a camera aimed at it, render one
> frame to a file, and report back the scene's object list and the rendered file
> path.

Ask for the **judge's reason verbatim** — that's what proves the safety policy is
live rather than decorative, and it's how you spot what needs fixing.

## Tests

The Studio MCP's contract is guarded by a durable suite in `tests/`. Always run
it through the wrapper — it captures Python's real exit status (piping a test
into `tail` returns *tail's* status, which is how a real failure once looked
green), resolves native Windows paths correctly, and pins the source hash so a
run can't silently test pre-fix code.

```
bash tests/run_e2e.sh test_save_fallback.py   # ~1s, no GPU - save contract + fallback
bash tests/run_e2e.sh test_age_gate.py         # 21+ prompt/character gate patterns
bash tests/run_e2e.sh test_generation_lock.py  # ~1s, no GPU - concurrent jobs serialize
bash tests/run_e2e.sh e2e_studio_test.py       # ~72s - one real render, end to end
bash tests/run_e2e.sh verify_fixes.py         # ~72s - age/bypass gates + LLM-down contract
```

The stubbed tests are the ones that guard the regressions; the two render suites
are one-time proofs, not a loop — each render costs ~72s of GPU.

**Run the render suites one at a time.** There is one GPU and one `sd-vulkan`
backend on `:8080`, and it is not a queue with capacity. The MCP now holds a
generation lock so two *jobs* serialize, but the lock is per-process — two
concurrent renders from different processes can still contend.

## Files

- `persona.md` — the persona: identity, voice, agent discipline, hard safety rules (the live `SOUL.md` content).
- `HERMES_PROMPT.md` — the portable adult system prompt.
- `MISSION_OS_PROMPT.md` — the clean-lane 3D technical director prompt. Never load it in the adult profile.
- `PROMPT_HANDOFF.md` — the two-lane handoff index and the local app status.
- `docs/original-soul.md` — the previous soul (research-agent default), kept for rollback.
- `docs/OPEN-BOOK.md` — AI-assisted authorship, accountability, learning from failures, compliance intent, and the repository preservation rule.
- `PLAN.md` — the build plan: soul → skills/MCPs → 3D avatar dashboard (openclaw + hermes in parallel).
- `mcp/uncensored_local_studio/server.py` — the local studio MCP (9 tools). Fail-closed judge, non-blocking jobs, quarantine on flag.
- `skills/nsfw-local-studio/SKILL.md` — the skill that drives the studio (submitted → poll → deliver).

## Local generation

The NSFW image engine is the **Pinokio Uncensored Local Studio** (this machine), not a
cloud service. It serves the app on `127.0.0.1:42020` / `:42019` and runs the
`sd-vulkan` backend on `:8080`. The studio MCP talks to it over loopback only.

```
hermes mcp add uncensored-local-studio \
  --command uv --args run --with mcp python C:/STUDIO-4070TI/her-mes/mcp/uncensored_local_studio/server.py
```

Every render passes the local visual judge (`robit/ornith-1.5-obliterated:9b` in
ollama) before it is returned. A flagged render is never shown and never deleted —
it is locked, logged and Josh is alerted in text only. See `PLAN.md` for the
checklist and `skills/nsfw-local-studio/SKILL.md` for the procedure.

3D runs through the `blender` MCP against the local Blender 5.3 install.

## Mission Control local deployment

`app/` is the 21+ browser studio: world book, cast, quest lab, live 3D blockout,
guided creator, narration, and an agent that writes to the active world. This
deployment is **personal, single-admin, and pre-commercial**: no customers,
shipping, acceptance of funds, checkout, payments, commerce, multi-tenancy, or
paywalls. All admin capabilities remain visible to the owner; authentication is
for privacy and adult-lane safety, not monetization.

### Runtime configuration and secrets

The real runtime file is `%LOCALAPPDATA%\HerMeStudio\studio.env`. The repository’s
`.env.example` is a placeholder reference, not the file loaded by the launcher.
GitHub Secrets are CI-only and are not read by this local deployment; no GitHub
token is needed to run Mission Control locally. Import an owner-supplied source
file without displaying its contents:

```powershell
.\scripts\import-local-env.ps1 `
  -SourcePath 'C:\path\to\owner-supplied.env' `
  -DestinationPath "$env:LOCALAPPDATA\HerMeStudio\studio.env"
```

The importer reads exactly `OMNIROUTE_API_KEY` and `CHEAPER_INFERENCE_API_KEY`,
ignores unrelated source values, preserves existing non-empty `HM_ADMIN_KEY` and
`STUDIO_TOKEN` values or generates random replacements, and applies an owner-only
ACL. Never paste real keys into documentation, logs, commits, or chat.

### Start the ordered local stack

```powershell
npm --prefix app ci
.\scripts\studio-boot.ps1
```

Use the deployment launcher rather than the development helper. The normal
launcher opens `http://127.0.0.1:3101` and leaves its watchdog running. Use
`-NoSupervise` to start and exit, `-NoBrowser` to suppress the browser, `-Build`
to build first, or `-DryRun` to preview without launching, building, opening a
browser, or changing tasks.

| Start order | Service | Literal loopback address | Health gate |
|---:|---|---|---|
| 1 | Ollama | `127.0.0.1:11434` | `/api/tags` |
| 2 | OmniRoute | `127.0.0.1:20128` | `/api/health` |
| 3 | Her-Me Python compute node | `127.0.0.1:4311` | `/health` |
| 4 | Her-Me Express / Mission Control | `127.0.0.1:3101` | `/api/health` |

The launcher never takes a port from an existing owner. Existing listeners must
be loopback-only and have a recognized executable; otherwise startup fails closed
and leaves the listener untouched. State and logs are under
`%LOCALAPPDATA%\HerMeStudio`. See [docs/STUDIO-BOOT.md](docs/STUDIO-BOOT.md) for
scheduled recovery, Tailscale owner steps, verification, and troubleshooting.

### Preview always up (boot and watchdog)

`scripts/studio-preview.ps1` keeps only the preview server on
`http://127.0.0.1:3101` up. It needs Node.js only; it does not wait for Ollama,
OmniRoute, or the Python compute node. It checks `/api/health` every 10 seconds,
starts `app/server/index.mjs` when the port is free, restarts a dead or hung
Her-Me server, and never stops a listener owned by another program. Logs are in
`%LOCALAPPDATA%\HerMeStudio\preview.log`.

```powershell
# One check: 0 when /api/health answers, 1 when the preview is still down.
.\scripts\studio-preview.ps1 -Once

# Logon task (no admin needed); -AtBoot also adds the at-boot task (elevated).
.\scripts\studio-preview-startup.ps1 -AtBoot -CleanLegacyTasks

# Fallback: hidden launcher in the Startup folder (no task, no admin).
.\scripts\studio-preview-startup.ps1 -StartupFolder

# Remove the preview startup tasks and launcher.
.\scripts\studio-preview-startup.ps1 -Uninstall
```

The tasks are `HerMe-Studio-Preview-Logon` and `HerMe-Studio-Preview-Boot`. The
installer copies the watchdog and `studio-env.ps1` to
`%LOCALAPPDATA%\HerMeStudio\bin\` and writes the repo path to `preview-repo.txt`,
so the task does not depend on the checkout folder staying in place. Re-run the
installer after you change `scripts/studio-preview.ps1`. The logon task registers
without admin rights. The at-boot task (S4U) needs an elevated PowerShell; if
Windows denies task registration completely, the installer writes a hidden
launcher to the Startup folder instead. When the server goes down, the watchdog
brings it back within a few seconds; reload the preview tab to reconnect.
`-CleanLegacyTasks` removes the duplicate `Her-Me Studio Boot` tasks and
`HerMe-Studio-Boot`/`HerMe-Studio-Logon` tasks that point at a different or
missing checkout (elevated for tasks owned by another checkout).

### Artistry providers and local LM Studio text model

[docs/WORKFLOW-API-NSFW.md](docs/WORKFLOW-API-NSFW.md) lists the `artistry`
block of the NSFW workflow API: local-only, admin-only providers where the adult
image path is the Pinokio Uncensored Local Studio through the
`uncensored-local-studio` MCP (`pinokio-local-image`). The ComfyUI Desktop video
and img2img entries stay adapters: the 22B video files and the draft LoRAs are
not on disk, and no ComfyUI job path exists yet. The local adult text model is
**The Defiant Fable Q6_K** in LM Studio
(`the-defiant-fable`, hard-linked from the Pinokio `llm-models` folder), active
for both lanes. It is a thinking model, so its provider uses the per-provider
**Reasoning effort** setting (Settings -> API & Providers) set to `none`: chat,
diary, memory and the image judge send `reasoning_effort: none` and answer in
about 2-3 s instead of spending the reply budget on hidden reasoning.

### Provider lanes, narration, and motion

[docs/SETUP-PROVIDER-AUTH.md](docs/SETUP-PROVIDER-AUTH.md) contains the OmniRoute
dry-run/apply workflow and verified local model configuration. Interactive NSFW
writing and judging require the local adult combo. Hosted providers, including
Cheaper Inference, are SFW-only; a loopback gateway address alone does not prove
local execution. The guided creator orders lane choices **NSFW then SFW**, groups
genre/dynamics/vibe chips, and shows live provider/model states.

Narration uses pinned Kokoro ONNX assets on **CPU only**, with verified voices
`af_heart` and `af_bella`:

```powershell
.\scripts\install-local-tts.ps1
& "$env:LOCALAPPDATA\HerMeStudio\venvs\tts\Scripts\python.exe" .\scripts\verify-local-tts.py
```

The verifier blocks socket connections and writes synthetic WAVs only to ignored
`outputs/tts-verification`. `python scripts/verify-local-tts.py --help` exits
before loading the narration adapter or creating output directories. The app
rejects narration WAV responses over 64 MiB, using `Content-Length` when present
and a streaming byte ceiling otherwise.

Motion conversion uses the Bear compatibility rig, separate 128-frame chunks, at
most 4096 frames / 32 chunks, `dino_batch_size=1`, and serialized jobs. It does
**not** claim human retargeting, seamless stitching, visual-quality approval, or
lag-free simultaneous GPU rendering. `scripts/verify-motion-product.py` selects
original private media from `.tmp/mocap-spike/all-inputs.json`; it has no
synthetic-input mode and must not be run where that media is off limits.

### Verification and current access status

The full Python suite needs MCP and pywin32 in addition to the established global
test interpreter. Keep these verification dependencies out of Kokoro’s
`studio_node/requirements.txt`. From the repository root, create the ignored
scratch target and use global `python` directly—not `uv` or a venv launcher—to
preserve process identity. Run this setup and the tests in the same PowerShell
session:

```powershell
New-Item -ItemType Directory -Force '.tmp\task8-test-env\Lib\site-packages' | Out-Null
python -m pip install --disable-pip-version-check --target '.tmp\task8-test-env\Lib\site-packages' -r 'tests\requirements-verification.txt'
$site = (Resolve-Path '.tmp\task8-test-env\Lib\site-packages').Path
$env:PYTHONPATH = "$site;$site\pywin32_system32;$site\win32;$site\win32\lib"
python -c "import sys; from importlib.metadata import version; print('executable=' + sys.executable); print('mcp==' + version('mcp')); print('pywin32==' + version('pywin32'))"
python -m pytest tests -q
```

The identity check must report `mcp==2.3.0` and `pywin32==311`. Before the server
and Python suites, stop only a verified owned Her-Me preview listening on
`127.0.0.1:3101`; both suites cover default-port/startup behavior. Run them
without exclusions, restore the preview afterward, and recheck `/api/health`.
Never use a deselect to hide a product failure.

Run the remaining verification from the repository root:

```powershell
node --test app/server/*.test.mjs
node --experimental-strip-types --test "app/src/**/*.test.ts"
npm --prefix app run typecheck
npm --prefix app run build
.\scripts\verify-startup-recovery.ps1
.\scripts\verify-private-deployment.ps1 -RedactionSelfTest
```

The redaction self-test requires at least one nonempty owner, OmniRoute,
Cheaper Inference, or Studio token secret in the protected runtime file or
process environment. It supports file-only and process-only configurations and
prints no secret values. `verify-private-deployment.ps1` without
`-RedactionSelfTest` is a live verifier that activates and restores providers;
run it only when those mutations are authorized. The startup verifier is
read-only, but healthy services do not prove
that scheduled tasks exist or that a reboot succeeded.

The intended owner-only tailnet URLs are
`https://studio-4070ti.tail58b3ed.ts.net/` and
`https://studio-4070ti.tail58b3ed.ts.net:8443/`; they are **not currently
Serve-verified**. Tailscale administration/ACL/tag/Serve setup, visible-UAC task
registration and direct registered-task/session validation, Pinokio GUI
observation, S24 Ultra phone observation, and an actual reboot remain owner-only
checks. Remote MCP stays disabled unless authentication, scope enforcement, and
wrong-scope rejection all pass.

- **Age gate:** 21+ is checked on the server from a date of birth. Every read
  and write needs the signed session; the adult lane is hidden from the safe
  lane, and adult characters must be 21 or older.
- **Models:** the adult lane accepts only a loopback provider and a locally
  hosted model. Stock `:cloud` tags are rejected even behind a loopback Ollama
  URL because they can proxy to a cloud model. Clean-lane provider settings are
  separate; missing local adult services fail closed.
- **3D:** three.js renders the world live. The Python studio node builds GLB
  files in-house and drives Blender for renders.
- **Export:** each world downloads as a design brief (Markdown), full world JSON,
  or a GLB. JSON and text also import back into a world.
- **Images:** adult-lane generation and judging are loopback-only and fail closed when no local service is configured. Adult image generation additionally requires both explicit **Verified local image execution** and **Allow adult 21+ image generation** settings; a loopback URL alone never authorizes it. Cloud image endpoints, cloud models, and remote adult result URLs are rejected before transmission. SFW image providers remain configurable.

## Studio node (Python + Blender)

`studio_node/` is the local compute service. It runs on the studio machine so the
work uses that machine's CPU and GPU, not this VM.

```
python studio_node/server.py        # http://127.0.0.1:4311
export BLENDER_PATH="C:/Program Files/Blender Foundation/Blender 5.3/blender.exe"
```

- **In-house GLB writer:** every world exports as a valid glTF 2.0 binary without
  Blender. `avatar_glb` builds a named humanoid blockout the same way.
- **Universal converter:** send text, Markdown, JSON, PNG, JPEG, WebP, GIF, MP4,
  WebM, MOV, MKV or GLB. It writes world JSON, a lore-card SVG, a textured card
  GLB, a book GLB and a Markdown brief. Images pass the judge before conversion;
  video needs ffmpeg (the first frame becomes the card).
- **Blender jobs:** `render_still`, `turntable` (MP4) and `vrm` run headless
  through `blender_ops.py`. VRM needs a rigged armature and the VRM add-on; the
  blockout has no bones, so VRM fails with that reason until you rig it. A GLB
  export always works.
- **Security:** the service binds to 127.0.0.1 and uses `STUDIO_TOKEN` from the
  protected runtime environment, falling back to the gitignored
  `studio_node/.token` for standalone development. Adult jobs must carry
  `ageVerified: true` from the gated app.
- **Model setup:** use the verified local Ollama models and OmniRoute combo in
  `docs/SETUP-PROVIDER-AUTH.md`. Do not configure `:cloud` models for NSFW work;
  the local provider URL is `http://127.0.0.1:11434/v1`.
- **Images:** configure a local image endpoint and model in Setup for the adult
  lane, then explicitly enable verified local execution and the adult-image
  capability. Legacy or incomplete settings migrate to hosted/SFW-only behavior.
  No adult image key or cloud endpoint is seeded. Local services may use an
  empty key; a remote SFW provider still needs its own key. Adult generation
  also reads optional negative prompts from `app/data/negative-prompts.json`
  (copy `app/negative-prompts.example.json`). That file is gitignored, is never
  printed or returned, and is sent only to the configured loopback image service.
- **Judges:** the first-pass judge runs only when needed; a non-clear answer
  wakes the stronger mediator, which can clear a false alarm. Adult judges must
  be local HTTP loopback services with local (not `:cloud`) models; missing or
  unreachable judges hold the asset. A possible minor from either model is
  locked for human review, never cleared by a model. The app prepares the record
  and alerts in text only; it never files a report and never deletes evidence.
  Retention is 365 days. `app/data/audit.jsonl` is an append-only SHA-256
  hash chain containing digests, rule codes and statuses, never raw adult prompts
  or negative prompts.

## Hard rules (from SOUL.md)

- Adult work: always legal, always consensual, every depicted person 21+. No minors, no gore, no extreme violence.
- Image safety: fail-closed local judge; a flagged image is never deleted or shown — archived and reported per protocol.
- Lane: `youandinotai` pushes only. The clean-lane account owns the kids mission and the clean lane; those repos are read-only from here.
- The studio app enforces the same rules in code: server-side 21+ gate, adult-lane
  age floor on characters, a minor-term guard on adult prompts and writes, and a
  lane lock that keeps adult worlds out of the safe lane.
