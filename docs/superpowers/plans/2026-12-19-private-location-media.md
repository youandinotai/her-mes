# Private Location Media Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace placeholder/commerce presentation with private, verified location galleries and real bathing-suit imagery for Her.

**Architecture:** A focused server module validates and writes versioned four-file media sets; Express authorizes owner imports and lane-correct file delivery while the store retains prior sets. React renders typed location galleries and a simplified real-image Her panel. Private source media stays in runtime storage and is never committed.

**Tech Stack:** Node.js built-in test runner, Express, React 18, TypeScript, CSS, FFmpeg, local ComfyUI/Ollama only for owner-visible media review/production.

**Spec:** `docs/superpowers/specs/2026-12-19-private-location-media-design.md`

## Global Constraints

- Private single-admin 21+ app; no public, customer, payment, checkout, price, subscription, or paywall behavior.
- One motion (GIF/MP4) and exactly three stills (PNG/JPEG/WebP) per complete location; no placeholders or false completeness.
- Every displayed adult woman wears a bathing suit; no nude display, lingerie substitution, cartoon, anime, or pet sprite.
- Runtime media and owner sources stay outside Git. Never upload them to hosted services or print secrets/private prompts.
- Preserve old sets, owner sources, runtime data, and unrelated uncommitted Character Sheet/startup files.
- Use literal `127.0.0.1`; never touch Desktop ComfyUI 8188. Separate media production may use only managed 8189 after VRAM coordination.
- Every commit ends with `Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>`.

## Review Focus

- Kind changes: a location with media must not silently become another lore kind and strand active media; Task 2 tests a 409 refusal.
- Concurrent replacement: two valid imports must produce distinct sets and retain both old files; Task 2 runs concurrent PUTs and checks both retained records.
- Reduced-motion GIF: an animated GIF cannot be paused natively; Task 3 tests initial still substitution and explicit opt-in.
- Broken/incomplete media: a missing file or malformed metadata must not produce substitute artwork or a complete badge; Tasks 3 and 6 test model and browser behavior.
- Source mismatch: visually consistent frames can still depict the wrong lore location; Task 6 requires human-readable source notes and local visual review before import, with no automatic completeness claim from file count alone.

---

### Task 1: Validated private media-set files

**Files:**
- Create: `app/server/locationMedia.mjs`
- Test: `app/server/locationMedia.test.mjs`

**Interfaces:**
- Produces: `LocationMediaError(message, status = 400, code = 'BAD_LOCATION_MEDIA')`.
- Produces: `parseLocationMediaSet(body)` returning `{ sourceNote, motion, stills }`, where each item has `buffer`, `mime`, `alt`, and `extension`.
- Produces: `writeLocationMediaSet(dataDir, locationId, parsed)` returning the `LocationMedia` metadata defined in the spec.
- Produces: `findLocationMediaItem(location, history, setId, file)` returning `{ set, item } | null`.

- [ ] **Step 1: Write failing validation tests**

Create fixtures with real minimal signatures: PNG, JPEG, WebP, GIF89a, and MP4 with `ftyp` at byte offset 4. Assert valid input returns one motion and three stills; wrong counts, duplicate/missing fields, short alt text, MIME disagreement, non-location motion formats, malformed base64, and totals over 30 MiB throw the specified `LocationMediaError`. Assert MP4 is detected as `video/mp4`, not by its filename.

- [ ] **Step 2: Run tests and verify the module is missing**

Run: `node --test app/server/locationMedia.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 3: Implement validation and versioned file writing**

Use `Buffer.from(value, 'base64')` plus canonical base64 validation, byte-signature detection, generated `motion.<ext>` and `still-1.<ext>` names, SHA-256 digests, and `crypto.randomUUID()` set IDs. Write only beneath `location-media/<locationId>/<setId>/`; create directories with `recursive: true`, use `flag: 'wx'`, and never accept an input path. URLs have the form `/api/location-media/<locationId>/<setId>/<file>`.

- [ ] **Step 4: Run tests and verify they pass**

Run: `node --test app/server/locationMedia.test.mjs`
Expected: all Task 1 validation tests PASS.

- [ ] **Step 5: Commit**

Commit only `app/server/locationMedia.mjs` and its test with message `feat: validate private location media sets`.

### Task 2: Persistent metadata and protected routes

**Files:**
- Modify: `app/server/store.mjs`
- Modify: `app/server/index.mjs`
- Test: `app/server/locationMedia.test.mjs`

**Interfaces:**
- Consumes Task 1's parse/write/find functions.
- Produces: `PUT /api/lore/:itemId/media` returning `{ item: LoreEntry, bundle: Bundle }`.
- Produces: `GET /api/location-media/:locationId/:setId/:file` streaming a current or retained item.
- Store invariant: `getDb().locationMediaHistory` is an object mapping location IDs to prior media arrays; it never appears in `buildBundle()`.

- [ ] **Step 1: Add failing HTTP integration tests**

Start an isolated server with `HM_HOST=0.0.0.0` and `HM_ADMIN_KEY`. Test unauthenticated 401, non-owner 403, wrong-lore-kind 400, wrong-lane import 403 `LANE_LOCKED`, valid owner import, exact response counts, persisted metadata after reinitializing from disk, file signatures/content types, wrong-lane/unknown set/file/encoded traversal GET 404 `NOT_FOUND`, and no absolute paths in JSON. Replace a set and assert the old bytes still download; reject a malformed replacement and assert active metadata is unchanged. Issue two concurrent replacements and assert distinct active/retained set IDs and all files remain available.

- [ ] **Step 2: Run integration tests and verify route failures**

Run: `node --test app/server/locationMedia.test.mjs`
Expected: new HTTP tests FAIL with 404 while Task 1 tests still PASS.

- [ ] **Step 3: Implement store and route behavior**

Initialize `locationMediaHistory` without reseeding. Preserve `existing.media` on location patches; reject changing a media-bearing location to another kind with 409 `LOCATION_MEDIA_KIND`. PUT validates the location and lane before writing, writes a new set, then uses `mutate()` to append the previous current set to history and install the new one. On mutation failure restore in-memory metadata/history so the active set is unchanged. GET checks current plus retained metadata, resolves the path, verifies containment and regular-file status, and sends `nosniff` plus `Cache-Control: private, max-age=3600`.

- [ ] **Step 4: Run focused and existing server tests**

Run: `node --test app/server/locationMedia.test.mjs app/server/admin.test.mjs`
Expected: all PASS; no test prints source media or secrets.

- [ ] **Step 5: Commit**

Commit the three Task 2 files with message `feat: protect and retain location media`.

### Task 3: Typed gallery model and component

**Files:**
- Modify: `app/src/types.ts`
- Create: `app/src/locationMedia.ts`
- Create: `app/src/components/LocationMediaGallery.tsx`
- Test: `app/src/locationMedia.test.ts`
- Modify: `app/src/api.ts`

**Interfaces:**
- Produces: `LocationMediaItem`, `LocationMedia`, and optional `LoreEntry.media` exactly as specified.
- Produces: `isCompleteLocationMedia(value: unknown): value is LocationMedia`.
- Produces: `shouldShowGif(mime: string, reducedMotion: boolean, optedIn: boolean): boolean`.
- Produces: `LocationMediaGallery({ entry, reducedMotion })`.
- Produces: `LocationMediaUpload` with `sourceNote`, one `motion`, and exactly three `stills`; each upload item has `name`, `mime`, `dataBase64`, and `alt`.
- Produces: `api.replaceLocationMedia(id: string, body: LocationMediaUpload): Promise<{ item: LoreEntry; bundle: Bundle }>`.

- [ ] **Step 1: Write failing model tests**

Assert a valid set requires exactly three stills and one GIF/MP4 motion; missing/extra stills, wrong MIME, empty alt, and malformed URLs return false. Assert reduced-motion GIF initially returns false, explicit opt-in returns true, and non-reduced GIF returns true. Assert MP4 metadata does not trigger GIF substitution.

- [ ] **Step 2: Run the frontend test and verify failure**

Run: `node --experimental-strip-types --test app/src/locationMedia.test.ts`
Expected: FAIL because `locationMedia.ts` does not exist.

- [ ] **Step 3: Implement types, model, API helper, and gallery**

Render semantic `<figure>` elements with real `<img>`/`<video>` sources. MP4 has controls, muted, playsInline, metadata preload, and no forced autoplay under reduced motion. GIF reduced-motion fallback uses still 1 plus a Show motion button. Track failed item URLs in state and render one compact text status; never insert fallback artwork. Incomplete metadata gets text naming the required `1 motion + 3 stills` count.

- [ ] **Step 4: Run model and presentation tests**

Run: `node --experimental-strip-types --test app/src/locationMedia.test.ts app/src/nonCartoonPresentation.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

Commit Task 3 files with message `feat: add accessible location media gallery`.

### Task 4: WorldBook import and responsive gallery

**Files:**
- Create: `app/src/components/LocationMediaImport.tsx`
- Modify: `app/src/components/WorldBook.tsx`
- Modify: `app/src/App.tsx`
- Modify: `app/src/her.css`
- Test: `app/src/locationMedia.test.ts`

**Interfaces:**
- Consumes Task 3's gallery and `api.replaceLocationMedia`.
- Produces: `LocationMediaImport({ location, onBundle, notify })`, visible only when `me.admin` is true.
- WorldBook receives new props `admin: boolean` and `reducedMotion: boolean`; existing props remain unchanged.

- [ ] **Step 1: Add failing source-contract tests**

Assert WorldBook renders `LocationMediaGallery` only for `kind === 'location'`, App passes `admin={me.admin}` and `reducedMotion={reducedMotion}`, and the import enforces exactly one motion plus three selected stills before submission. Assert no placeholder media component or public URL field is introduced.

- [ ] **Step 2: Run the focused test and verify missing integration**

Run: `node --experimental-strip-types --test app/src/locationMedia.test.ts`
Expected: new assertions FAIL.

- [ ] **Step 3: Implement owner import and card layout**

Use four labeled file inputs, four alt inputs, and one source-note input. Read files locally with `FileReader`, disable submission while pending, surface `ApiError.message`, and call `onBundle(result.bundle)` only after success. Insert the gallery ahead of location body text. Style a motion column beside a three-image grid on wide screens and one column on narrow screens; use intrinsic aspect ratios and `object-fit: cover` without fixed empty media boxes.

- [ ] **Step 4: Run frontend tests, typecheck, and build**

Run all `app/src/**/*.test.ts` through Node's strip-types runner, then `npm --prefix app run typecheck` and `npm --prefix app run build`.
Expected: all PASS and build succeeds.

- [ ] **Step 5: Commit**

Commit Task 4 files with message `feat: manage real media from World Book`.

### Task 5: Real Her imagery and private story presentation

**Files:**
- Modify: `app/src/components/HerPanel.tsx`
- Modify: `app/src/her.css`
- Test: `app/src/nonCartoonPresentation.test.ts`

**Interfaces:**
- Preserve `HerPanel` props, `hm_her_look`, and `onStartStory` world-brief behavior.
- Consume only installed `/api/her-images/look-beach.jpg`, `look-tide.jpg`, `look-current.jpg`, and `look-reef.jpg`.

- [ ] **Step 1: Write failing presentation tests**

Assert exactly those four local look URLs occur; `nsfw-ember`, wardrobe arrays, `GarmentIcon`, `Studio Plus`, `checkout`, `price`, `paid`, `public`, `Artwork not installed`, and `Portrait not installed` do not occur. Assert story cards retain Start story and appearance edits retain local draft persistence. Preserve the `.studio-fine` hook and active no-cartoon assertions.

- [ ] **Step 2: Run the presentation test and verify current violations**

Run: `node --experimental-strip-types --test app/src/nonCartoonPresentation.test.ts`
Expected: FAIL on current wardrobe/commerce/missing-art branches.

- [ ] **Step 3: Rewrite HerPanel around real portraits and text-led stories**

Keep the four look presets and appearance controls, remove the wardrobe tab/catalog/wearing state and all paid/public branches, and remove Ember/nude presentation. Selecting a real portrait updates the brief; copy explicitly says it does not regenerate the image. Disable a failed portrait choice and show text only. Keep six stories with their existing lane/heat/start behavior and no artwork element. Prune obsolete CSS and add responsive real-portrait styling.

- [ ] **Step 4: Run all frontend checks**

Run all frontend tests, `npm --prefix app run typecheck`, and `npm --prefix app run build`.
Expected: all PASS; no unrelated Rig Studio behavior changes.

- [ ] **Step 5: Commit**

Commit Task 5 files with message `refactor: use real private Her imagery`.

### Task 6: Produce/import media and verify the deployed app

**Files:**
- Modify: `README.md`
- Modify: `docs/HERMES-MAUS-HANDOFF.md`
- Runtime only: `%LOCALAPPDATA%\HerMeStudio\her-images\` and `%LOCALAPPDATA%\HerMeStudio\location-media\`
- Temporary only: `.tmp/media-production/` (never commit)

- [ ] **Step 1: Prepare verified Her sources**

Copy the owner-supplied beach portrait as `look-beach.jpg`. Use installed FFmpeg to extract representative stills from approved bikini videos 1–3 as the other three looks. Review locally, confirm adult subjects and bathing suits, and copy only verified images into runtime Her storage. Do not use videos 4–5, anime, pet, lingerie, or nude sources.

- [ ] **Step 2: Produce two matching location sets locally**

Coordinate GPU memory before starting managed `C:\ComfyUI` on `127.0.0.1:8189`; never submit to 8188. Use the installed local Z-Image/Turbo graph for a scenic master still and installed LTXV 2B image-to-video for real motion, with native offload and one job at a time. Produce a genuinely coastal Drowned Meridian set and a genuinely interior-listening-room Quiet Floor set, scenic-only unless every depicted adult woman is swimwear-compliant. Use the master plus two locally extracted motion frames as the three matching stills. If these installed models cannot complete after measured memory coordination, leave the gallery honestly incomplete and record the blocker rather than importing unrelated media.

- [ ] **Step 3: Import through the implemented API**

Use an age-verified owner session and the typed PUT contract with accurate alt text/source notes. Verify response counts, SHA-256 files on disk, old-set retention, and no private media under Git. Do not edit the runtime database directly or reseed worlds.

- [ ] **Step 4: Run regression suites**

Run all frontend tests, all `app/server/*.test.mjs`, TypeScript, production build, and the existing Python startup tests if startup files were touched. Expected: all relevant checks PASS.

- [ ] **Step 5: Verify production browser behavior**

Rebuild/restart only the verified preview owner process on `127.0.0.1:3101`. Check both lanes, every installed image/video response, motion controls, reduced-motion GIF behavior, responsive desktop/mobile layouts, story creation, appearance persistence, and current console messages with `all:false`. Confirm no placeholder, commerce, nude-display, cartoon, cross-lane, or external-media request remains.

- [ ] **Step 6: Document observed behavior and commit**

Update README and handoff with actual routes, media counts, limitations, and verification evidence. Commit documentation with message `docs: record verified private media deployment`, then publish non-force with `git push origin HEAD:main` and verify the remote SHA. Do not include temporary media, review thumbnails, runtime JSON, or owner sources.
