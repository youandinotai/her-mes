# Private location media and real Her imagery

## Intent

Her-Me is a private, single-admin, local-first studio. Locations must show real media instead of text-only or placeholder presentation. Each location gallery contains exactly one motion item and three still images from the same visual setting. Her uses installed, owner-supplied realistic adult imagery; displayed women wear bathing suits. Cartoon, anime, pet-sprite, nude-display, lingerie-as-swimwear, public-user, payment, checkout, and fake locked-content presentation are out of scope.

## Goals

- Add typed media metadata to location lore entries without changing other lore kinds.
- Import one GIF or MP4 plus exactly three PNG, JPEG, or WebP stills through an owner-only local API.
- Keep all media in runtime data storage, outside Git, with authenticated lane-aware delivery.
- Preserve superseded uploads and never overwrite owner source files.
- Render a responsive, accessible gallery with native video controls and reduced-motion behavior.
- Replace Her's nonexistent portraits with installed local beach/bikini imagery.
- Remove the generic wardrobe SVG catalog, paid/public/checkout copy, nude look, and story artwork fallbacks.
- Keep story creation and appearance editing functional without pretending a text brief changes a pre-rendered image.

## Non-goals and anti-goals

- No public exposure, customer accounts, payments, prices, subscriptions, paywalls, or multi-tenancy.
- No third-party media upload, hosted vision review, or hosted adult generation.
- No arbitrary filesystem path input, directory listing, or unauthenticated file route.
- No colored rectangles, generic garment drawings, missing-image cards, or claims that media exists before it loads.
- No destructive reseeding or migration of the owner's runtime database.
- No automatic submission to Desktop ComfyUI on port 8188 and no implicit GPU generation in an app/API request. Any source-media production is a separate owner-visible local operation on the managed 8189 instance.
- No new cartoon or pet rendering path.

## Source-media decision

The supplied beach portrait and the first three reviewed bikini videos are eligible Her sources after local frame extraction and final visual verification. Videos four and five, coat/turtleneck location portraits, nude imagery, lingerie imagery, anime, screenshots, and unrelated footage are not compliant substitutes.

No supplied one-motion-plus-three-stills set has been verified for either current location. The product must therefore distinguish an absent set from a complete set. Location imports require an explicit per-file alt description and a shared source note; deriving stills from one clip establishes visual consistency, not lore accuracy. Scenic-only media is acceptable when it genuinely depicts the location. The implementation does not invent or mislabel source media.

## Approaches

1. **Reuse judged Studio assets.** Rejected: judgment/quarantine records are a different lifecycle and do not represent an atomic four-file location set.
2. **Hardcode public assets.** Rejected: private owner media must remain outside Git and lane checks must be enforced by the server.
3. **Versioned location-media sets attached to lore.** Selected: one owner-only replacement operation writes a new private file set, validates every item, then atomically points the lore record at it. Old sets remain on disk.

## Data contract

```ts
type LocationMediaItem = {
  file: string;
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'video/mp4';
  bytes: number;
  sha256: string;
  alt: string;
  url: string;
};

type LocationMedia = {
  setId: string;
  sourceNote: string;
  createdAt: string;
  motion: LocationMediaItem & { mime: 'image/gif' | 'video/mp4' };
  stills: [LocationMediaItem, LocationMediaItem, LocationMediaItem];
};

type LoreEntry = {
  // existing fields
  media?: LocationMedia;
};
```

Only `kind: 'location'` may carry `media`. Existing records without media remain valid. JSON exports may include metadata and relative API URLs, never absolute local paths or file bytes.

## Import API

`PUT /api/lore/:id/media` requires age verification, owner unlock, and a location in a world visible to the current lane. Its JSON body is:

```ts
{
  sourceNote: string;
  motion: { name: string; mime: string; dataBase64: string; alt: string };
  stills: Array<{ name: string; mime: string; dataBase64: string; alt: string }>; // exactly 3
}
```

The server decodes and validates all four buffers before writing. Motion must match GIF or MP4 signatures; stills must match PNG, JPEG, or WebP signatures. Declared and detected MIME types must agree. Each file is at most 25 MiB and the decoded request total at most 30 MiB, keeping base64 JSON within the server's existing 50 MiB body limit. Alt text is 8–240 characters; sourceNote is 8–500 characters. Empty, malformed, oversized, wrong-kind, cross-lane, and unauthenticated requests fail without changing current metadata.

Files are written beneath `<dataDir>/location-media/<locationId>/<newSetId>/` using generated role-based filenames. Original names are used only for diagnostics, never paths. A successful metadata mutation returns the updated bundle. Failed imports may leave an unreferenced new set for recovery; they never replace the active set or delete an older set.

## File delivery

`GET /api/location-media/:locationId/:setId/:file` requires age verification and the matching world lane. The requested set and filename must exactly match an item in that location's current or retained metadata record. The server resolves the real path and verifies containment before streaming with a fixed content type, `X-Content-Type-Options: nosniff`, and private caching. Traversal, unknown files, missing files, and cross-lane requests return generic errors without revealing disk paths.

To make retained sets addressable without exposing arbitrary history, the database keeps a top-level `locationMediaHistory` map from location ID to prior media sets. It is not included in browser bundles or exports. Current and historical records use the same file metadata shape.

## Browser gallery

`LocationMediaGallery` receives the location entry and reduced-motion preference. A complete entry renders one motion region and three stills. MP4 uses `controls`, `muted`, `playsInline`, `preload="metadata"`, and loops only after explicit play or when reduced motion is off. GIF renders only when reduced motion is off or the owner explicitly chooses Show motion; reduced motion initially shows the first still instead. Every still has meaningful alt text and lazy loading. A media load failure removes the broken visual and shows a compact text status, not substitute artwork. An absent or malformed set renders a compact incomplete status and never claims completeness.

WorldBook renders the gallery inside location cards only. Other lore kinds are unchanged. Owner import controls accept exactly one motion and three still files, collect alt text/source note, submit through the typed API client, and update the bundle from the server response.

## Her simplification

HerPanel keeps the existing `me`, `notify`, `onLane`, and `onStartStory` interface and local `hm_her_look` draft. It has two sections:

- **Her Look:** four installed realistic portraits (one beach portrait and three locally extracted bikini-video stills), appearance fields, explicit statement that selecting a portrait does not regenerate it, and free owner-only save.
- **Stories:** the six existing story presets as text-led cards with lane and heat labels. No artwork slot, price, lock, public-user language, or payment footer. Starting a story still creates the same world brief.

The wardrobe tab, 80 generic garments, wearing tray, nude Ember preset, fake image fallbacks, and all paid/public/checkout language are removed. Her images continue through `/api/her-images/:file`; only installed `look-*.jpg` files are referenced. If an image fails, its selector is disabled and the failure is reported in text without a replacement graphic.

## Verification

- Unit/integration tests cover exact grouping, MIME signatures, MP4 detection, owner and lane authorization, path containment, unknown files, retained old sets, wrong lore kinds, malformed input, and metadata persistence.
- Frontend source/model tests cover gallery completeness, reduced-motion decisions, real Her filenames, and absence of commerce/wardrobe/nude/cartoon presentation.
- Run all frontend and server tests, TypeScript, production build, and existing Python startup tests affected by deployment changes.
- Import approved media only into runtime storage. Verify HTTP signatures, actual browser image/video loading, responsive layout, reduced motion, current console messages, and loopback-only binding.
- Update README and the Hermes/Maus handoff only with observed behavior. Do not commit private media, review thumbnails, manifests containing personal paths, secrets, or runtime databases.
