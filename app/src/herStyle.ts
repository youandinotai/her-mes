import type { Lane } from './types';
import { herImage, lookGif, wearGif, wearStill } from './cardArt.ts';
import { DEFAULT_LOOK, findLook, findWardrobeItem, lookTone, wornItems } from './herWardrobe.ts';
import type { LookDraft, WardrobeItem } from './herWardrobe.ts';

/** Her saved look plus the wardrobe items she has on now. Stored under `hm_her_look`. */
export type HerStyle = LookDraft & { wearing: string[] };

export const HER_STYLE_KEY = 'hm_her_look';

const EMPTY_STYLE: HerStyle = { ...DEFAULT_LOOK, wearing: [] };

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** Keep only known look fields, a valid preset id and real wardrobe ids. */
export function sanitizeHerStyle(input: unknown): HerStyle {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<HerStyle>;
  const portrait = findLook(text(raw.portrait, DEFAULT_LOOK.portrait)).id;
  const wearing = Array.isArray(raw.wearing)
    ? [...new Set(raw.wearing.filter((id): id is string => typeof id === 'string' && Boolean(findWardrobeItem(id))))]
    : [];
  return {
    name: text(raw.name, DEFAULT_LOOK.name),
    age: text(raw.age, DEFAULT_LOOK.age),
    body: text(raw.body, DEFAULT_LOOK.body),
    bust: text(raw.bust, DEFAULT_LOOK.bust),
    hips: text(raw.hips, DEFAULT_LOOK.hips),
    height: text(raw.height, DEFAULT_LOOK.height),
    description: text(raw.description, DEFAULT_LOOK.description),
    portrait,
    wearing,
  };
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadHerStyle(): HerStyle {
  const store = storage();
  if (!store) return { ...EMPTY_STYLE };
  try {
    const raw = store.getItem(HER_STYLE_KEY);
    return raw ? sanitizeHerStyle(JSON.parse(raw)) : { ...EMPTY_STYLE };
  } catch {
    return { ...EMPTY_STYLE };
  }
}

let current: HerStyle = loadHerStyle();
const listeners = new Set<() => void>();

export function getHerStyle(): HerStyle {
  return current;
}

/** Update the saved style and tell every subscriber (chat, look hero, wardrobe tray). */
export function setHerStyle(patch: Partial<HerStyle>): HerStyle {
  current = sanitizeHerStyle({ ...current, ...patch });
  const store = storage();
  try {
    store?.setItem(HER_STYLE_KEY, JSON.stringify(current));
  } catch {
    /* storage full or blocked: the chat still follows this session */
  }
  for (const listener of [...listeners]) listener();
  return current;
}

export function subscribeHerStyle(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test helper: replace the in-memory style without touching localStorage. */
export function resetHerStyleForTest(style: Partial<HerStyle> = {}): HerStyle {
  current = sanitizeHerStyle({ ...EMPTY_STYLE, ...style });
  return current;
}

/** Whole-body outfits win over small accessories when she wears several items. */
const OUTFIT_PRIORITY = [
  'Evening gowns',
  'Lingerie',
  'Role-play costumes',
  'Loungewear',
  'Stockings',
  'Shoes',
  'Jewellery',
  'Play accessories',
] as const;

function pickOutfit(items: WardrobeItem[]): WardrobeItem | null {
  for (const category of OUTFIT_PRIORITY) {
    const match = items.find((item) => item.category === category);
    if (match) return match;
  }
  return items[0] ?? null;
}

export type ChatHerLook = {
  /** Name shown on her chat portrait. */
  name: string;
  presetName: string;
  /** Animated GIF for the chat portrait: her outfit art when dressed, else her preset portrait. */
  gif: string;
  /** Still photo used when the GIF is missing. */
  still: string | null;
  /** Her preset portrait GIF and still: the first fallback when outfit art is not installed. */
  presetGif: string;
  presetStill: string;
  /** Outfit art for the worn category, or null when nothing is worn. */
  outfitGif: string | null;
  outfitStill: string | null;
  tone: string;
  /** True when the chat plays her outfit GIF for a worn wardrobe pick. */
  dressed: boolean;
  /** Short label for the main worn outfit category, for example "Evening gowns +1". */
  outfit: string | null;
  outfitCategory: string | null;
  /** Names of the worn items visible in this lane. */
  items: string[];
};

/**
 * Pick what the basic chat plays for her. With an outfit on, the chat shows her
 * in that outfit; with nothing on, it shows the selected preset portrait GIF.
 * Items from the other lane never reach the chat.
 */
export function chatHerLook(style: HerStyle, lane: Lane): ChatHerLook {
  const saved = findLook(style.portrait);
  // An adult preset never loads in a safe session; the chat falls back to the safe default.
  const preset = saved.lane === 'nsfw' && lane !== 'nsfw' ? findLook(DEFAULT_LOOK.portrait) : saved;
  const name = style.name.trim() || preset.name;
  const presetGif = lookGif(preset.id);
  const presetStill = herImage(preset.image);
  const worn = wornItems(style.wearing, lane);
  const main = pickOutfit(worn);
  const outfitGif = main ? wearGif(main.category) : null;
  const outfitStill = main ? wearStill(main.category) : null;

  const base = {
    name,
    presetName: preset.name,
    presetGif,
    presetStill,
    tone: lookTone(preset.id),
    items: worn.map((item) => item.name),
  };

  if (main && outfitGif) {
    const extra = worn.length - 1;
    return {
      ...base,
      gif: outfitGif,
      still: outfitStill,
      outfitGif,
      outfitStill,
      dressed: true,
      outfit: extra > 0 ? `${main.category} +${extra}` : main.category,
      outfitCategory: main.category,
    };
  }

  return {
    ...base,
    gif: presetGif,
    still: presetStill,
    outfitGif: null,
    outfitStill: null,
    dressed: false,
    outfit: null,
    outfitCategory: null,
  };
}
