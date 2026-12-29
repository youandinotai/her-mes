import type { Lane } from './types';

/** Slug used for local animated art file names (for example "The Lantern Reach" -> "the-lantern-reach"). */
export function slugifyTitle(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

/** Preset story ids that have their own animated card art. */
export const STORY_ART_IDS = [
  'night-desk',
  'glass-coast',
  'paper-moon',
  'after-hours',
  'guest-list',
  'long-drive',
] as const;

/** Preset portrait ids with safe-lane GIF art (`look-<id>.gif`). */
export const LOOK_ART_IDS = ['home', 'solar', 'ink', 'cocoa', 'copper', 'noir', 'gala', 'daylight'] as const;

/** Preset portrait ids in the 21+ lane; their art uses the gated `nsfw-` prefix. */
export const ADULT_LOOK_IDS = ['beach', 'ember', 'dusk'] as const;

const WARDROBE_ART: Record<string, string> = {
  Jewellery: 'jewellery',
  Lingerie: 'lingerie',
  'Role-play costumes': 'role-play-costumes',
  'Play accessories': 'play-accessories',
  'Evening gowns': 'evening-gowns',
  Loungewear: 'loungewear',
  Shoes: 'shoes',
  Stockings: 'stockings',
};

/** Age-gated local image route. The server only serves known name prefixes. */
export function herImage(file: string): string {
  return `/api/her-images/${file}`;
}

export function storyGif(id: string): string {
  return herImage(`story-${slugifyTitle(id)}.gif`);
}

export function lookGif(id: string): string {
  const slug = slugifyTitle(id);
  const prefix = (ADULT_LOOK_IDS as readonly string[]).includes(slug) ? 'nsfw' : 'look';
  return herImage(`${prefix}-${slug}.gif`);
}

export function worldGif(title: string): string {
  return herImage(`world-${slugifyTitle(title)}.gif`);
}

export function castGif(name: string): string {
  return herImage(`cast-${slugifyTitle(name)}.gif`);
}

/** Wardrobe categories whose outfit art is 21+; their files use the gated `nsfw-` prefix. */
export const ADULT_OUTFIT_CATEGORIES = ['Lingerie', 'Role-play costumes', 'Play accessories', 'Stockings'] as const;

/** Wardrobe categories that have their own "her wearing it" outfit art. */
export const OUTFIT_ART_CATEGORIES = [
  'Jewellery',
  'Lingerie',
  'Role-play costumes',
  'Play accessories',
  'Evening gowns',
  'Loungewear',
  'Shoes',
  'Stockings',
] as const;

function outfitFile(category: string, ext: 'gif' | 'jpg'): string | null {
  const slug = WARDROBE_ART[category];
  if (!slug) return null;
  const adult = (ADULT_OUTFIT_CATEGORIES as readonly string[]).includes(category);
  return herImage(`${adult ? 'nsfw-wear' : 'wear'}-${slug}.${ext}`);
}

/** Animated "her in this outfit" GIF for a wardrobe category, or null when the category has no art. */
export function wearGif(category: string): string | null {
  return outfitFile(category, 'gif');
}

/** Still photo used when the outfit GIF is not installed. */
export function wearStill(category: string): string | null {
  return outfitFile(category, 'jpg');
}

/** Animated gradient loop for a wardrobe category, or null when the category has no art. */
export function wardrobeGif(category: string): string | null {
  const slug = WARDROBE_ART[category];
  return slug ? herImage(`card-${slug}.gif`) : null;
}

/** Full-screen chat scene for the active lane (and the preset story world, when one is open). */
export function chatSceneGif(lane: Lane, worldTitle = ''): string {
  const slug = slugifyTitle(worldTitle);
  const storySlug = STORY_ART_IDS.find((id) => slug === id || slug === `the-${id}`);
  if (storySlug) return storyGif(storySlug);
  return chatSceneFallback(lane);
}

export function chatSceneFallback(lane: Lane): string {
  return herImage(lane === 'nsfw' ? 'scene-her-adult.gif' : 'scene-her-sfw.gif');
}
