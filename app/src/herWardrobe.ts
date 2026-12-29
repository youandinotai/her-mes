import type { Lane } from './types';

/** Views inside the Her tab. The Studio chat's "Dress her" button opens the wardrobe view. */
export type HerView = 'look' | 'wardrobe' | 'stories' | 'story';

export type LookPreset = {
  id: string;
  name: string;
  tag: string;
  image: string;
  lane: Lane;
};

export type WardrobeItem = {
  id: string;
  name: string;
  category: string;
  lane: Lane;
  paid: boolean;
  tone: string;
  blurb: string;
};

export type LookDraft = {
  name: string;
  age: string;
  body: string;
  bust: string;
  hips: string;
  height: string;
  description: string;
  portrait: string;
};

export const DEFAULT_LOOK: LookDraft = {
  name: 'Aaleya',
  age: '26–30',
  body: 'Curvy',
  bust: 'Medium',
  hips: 'Round',
  height: 'Average',
  description: 'Green eyes, short blonde hair, warm voice. Dresses like she owns the room and is not in a hurry.',
  portrait: 'home',
};

export const LOOKS: LookPreset[] = [
  {
    id: 'home',
    name: 'Home light',
    tag: 'short blonde · terracotta tee · living room',
    image: 'look-home.jpg',
    lane: 'sfw',
  },
  {
    id: 'beach',
    name: 'Beach gold',
    tag: 'brunette · white bikini · sunset · 21+',
    image: 'nsfw-beach.jpg',
    lane: 'nsfw',
  },
  {
    id: 'solar',
    name: 'Solar blonde',
    tag: 'long gold ponytail · black satin',
    image: 'look-solar.jpg',
    lane: 'sfw',
  },
  {
    id: 'ink',
    name: 'Ink bob',
    tag: 'short black bob · studio light',
    image: 'look-ink.jpg',
    lane: 'sfw',
  },
  {
    id: 'cocoa',
    name: 'Cocoa wave',
    tag: 'long brunette · pink pencil skirt',
    image: 'look-cocoa.jpg',
    lane: 'sfw',
  },
  {
    id: 'copper',
    name: 'Copper cut',
    tag: 'redhead · green velvet',
    image: 'look-copper.jpg',
    lane: 'sfw',
  },
  {
    id: 'noir',
    name: 'Noir studio',
    tag: 'black turtleneck · low key',
    image: 'look-noir.jpg',
    lane: 'sfw',
  },
  {
    id: 'gala',
    name: 'Gala night',
    tag: 'white top · black skirt · heels',
    image: 'look-gala.jpg',
    lane: 'sfw',
  },
  {
    id: 'daylight',
    name: 'Daylight',
    tag: 'green cardigan · mirror selfie',
    image: 'look-day.jpg',
    lane: 'sfw',
  },
  {
    id: 'ember',
    name: 'Ember',
    tag: 'nude back study · 21+',
    image: 'nsfw-ember.jpg',
    lane: 'nsfw',
  },
  {
    id: 'dusk',
    name: 'Dusk',
    tag: 'window light · 21+',
    image: 'nsfw-dusk.jpg',
    lane: 'nsfw',
  },
];

const LOOK_TONES: Record<string, string> = {
  home: '#b46a4a',
  beach: '#d8a25c',
  solar: '#9a6a1e',
  ink: '#3d3d58',
  cocoa: '#7a4a2c',
  copper: '#a0522d',
  noir: '#4b4b55',
  gala: '#8b1e3f',
  daylight: '#3f6b4a',
  ember: '#b4502a',
  dusk: '#7a3f6b',
};

export function lookTone(id: string): string {
  return LOOK_TONES[id] ?? '#3a2a12';
}

export const CATEGORIES = [
  'All',
  'Jewellery',
  'Lingerie',
  'Role-play costumes',
  'Play accessories',
  'Evening gowns',
  'Loungewear',
  'Shoes',
  'Stockings',
];

type WardrobeSeed = [name: string, lane: Lane, blurb: string];

const CATEGORY_TONES: Record<string, string[]> = {
  Jewellery: ['#d9c48d', '#f0cf7a', '#b9b6c6'],
  Lingerie: ['#8e7b9a', '#7d3347', '#c9a9a0'],
  'Role-play costumes': ['#c9d7d4', '#8f9b86', '#7d3347'],
  'Play accessories': ['#7d3347', '#601c2b', '#2a2a33'],
  'Evening gowns': ['#2a2a33', '#c9a44f', '#523a68'],
  Loungewear: ['#d4d2c9', '#9f7f72', '#c9a9a0'],
  Shoes: ['#1e1e24', '#8f3d26', '#c9a44f'],
  Stockings: ['#2c2c34', '#4a3d42', '#601c2b'],
};

function wardrobeSet(category: string, seeds: WardrobeSeed[]): WardrobeItem[] {
  const tones = CATEGORY_TONES[category] ?? ['#8e7b9a'];
  return seeds.map(([name, lane, blurb], index) => ({
    id: `${category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${index + 1}`,
    name,
    category,
    lane,
    paid: true,
    tone: tones[index % tones.length],
    blurb,
  }));
}

/** The 80 items from the wardrobe reference sheets. Every one is a paid preset. */
export const WARDROBE: WardrobeItem[] = [
  ...wardrobeSet('Jewellery', [
    ['Black velvet choker with a ring', 'nsfw', 'Velvet band, gold ring. 21+.'],
    ['Long Y necklace', 'sfw', 'A single gold line to the sternum.'],
    ['Body chain for bust and waist', 'nsfw', 'Fine gold chain over bare skin. 21+.'],
    ['Cascading back necklace', 'nsfw', 'Layered chain down the back. 21+.'],
    ['Hip chain', 'nsfw', 'A low gold line across the hips. 21+.'],
    ['Thigh jewel', 'nsfw', 'A small chain and drop on the thigh. 21+.'],
    ['Gold cuff bracelet', 'sfw', 'Wide polished cuff.'],
    ['Ring with a black stone', 'sfw', 'Gold band, black oval stone.'],
    ['Crystal anklet', 'sfw', 'Small drops on a fine chain.'],
    ['Long crystal earrings', 'sfw', 'Shoulder-length drops.'],
  ]),
  ...wardrobeSet('Lingerie', [
    ['Black lace set, open cups', 'nsfw', 'Two pieces, floral lace. 21+.'],
    ['Red tulle bodysuit', 'nsfw', 'Sheer red tulle, high leg. 21+.'],
    ['Burgundy corset and thong', 'nsfw', 'Boned corset, matching thong. 21+.'],
    ['Strappy set with rings', 'nsfw', 'Thin straps and gold rings. 21+.'],
    ['Bodysuit with side cutouts', 'nsfw', 'High-cut blue bodysuit. 21+.'],
    ['Glossy black set', 'nsfw', 'Patent finish, two pieces. 21+.'],
    ['Mesh bodysuit, open back', 'nsfw', 'Sheer mesh, open back. 21+.'],
    ['Short chiffon babydoll', 'nsfw', 'Soft pink chiffon. 21+.'],
    ['Violet set with garter belt', 'nsfw', 'Lace set and suspenders. 21+.'],
    ['Lace-up side bodysuit', 'nsfw', 'Deep green, lace-up sides. 21+.'],
  ]),
  ...wardrobeSet('Role-play costumes', [
    ['Nurse costume', 'nsfw', 'White zip-front dress, red trim. 21+.'],
    ['Police costume', 'nsfw', 'Cropped uniform and badge. 21+.'],
    ['Flight attendant costume', 'nsfw', 'Red fitted dress and scarf. 21+.'],
    ['Secretary costume', 'nsfw', 'Sheer white shirt, black skirt. 21+.'],
    ['French maid costume', 'nsfw', 'Black dress, white apron. 21+.'],
    ['Military costume', 'nsfw', 'Camo crop top and shorts. 21+.'],
    ['Casino dealer costume', 'nsfw', 'Black vest and bow tie. 21+.'],
    ['Cabaret costume', 'nsfw', 'Corset, tailcoat and hat. 21+.'],
    ['Secret agent costume', 'sfw', 'Full black catsuit, covered.'],
    ['Cowgirl costume', 'nsfw', 'Check shirt, fringe shorts. 21+.'],
  ]),
  ...wardrobeSet('Play accessories', [
    ['Satin blindfold', 'nsfw', 'Wide black satin. 21+.'],
    ['Padded red cuffs', 'nsfw', 'Padded cuffs with a chain. 21+.'],
    ['Thigh cuffs', 'nsfw', 'Black cuffs with buckles. 21+.'],
    ['Collar with a detachable leash', 'nsfw', 'Leather collar and leash. 21+.'],
    ['Strap harness', 'nsfw', 'Black body harness. 21+.'],
    ['Leather paddle', 'nsfw', 'Black leather paddle. 21+.'],
    ['Short riding crop', 'nsfw', 'Black crop with a loop. 21+.'],
    ['Feather tickler', 'nsfw', 'Red feather tickler. 21+.'],
    ['Long satin ribbons', 'nsfw', 'Two long red ribbons. 21+.'],
    ['Venetian mask', 'nsfw', 'Black lace half-mask. 21+.'],
  ]),
  ...wardrobeSet('Evening gowns', [
    ['Ivory gown, neckline to the waist', 'sfw', 'Soft ivory drape, floor length.'],
    ['Red gown, deep neckline and high slit', 'nsfw', 'Red satin, high slit. 21+.'],
    ['Black gown with two slits to the hip', 'nsfw', 'Black crepe, double slit. 21+.'],
    ['Asymmetric blue cutout dress', 'nsfw', 'Blue cutout column. 21+.'],
    ['Green gown with an open waist', 'nsfw', 'Emerald silk, open waist. 21+.'],
    ['Burgundy corset gown with a high slit', 'nsfw', 'Burgundy corset and skirt. 21+.'],
    ['Sheer black tulle gown', 'nsfw', 'Sheer tulle overlay. 21+.'],
    ['Silver metallic mesh mini dress', 'nsfw', 'Silver mesh, short. 21+.'],
    ['Ruby mermaid gown with cutouts and slit', 'nsfw', 'Ruby mermaid silhouette. 21+.'],
    ['Violet gown with a very low back', 'nsfw', 'Violet drape, low back. 21+.'],
  ]),
  ...wardrobeSet('Loungewear', [
    ['Loose tank and coral shorts', 'sfw', 'Soft tank and coral shorts.'],
    ['Very short white shirt', 'nsfw', 'Oversized white shirt. 21+.'],
    ['Satin crop top and shorts', 'nsfw', 'Pink satin two-piece. 21+.'],
    ['Satin mini slip dress', 'nsfw', 'Teal satin slip. 21+.'],
    ['Short chiffon robe', 'nsfw', 'Black chiffon, short. 21+.'],
    ['Ribbed top and shorts', 'sfw', 'Orange ribbed set.'],
    ['Red satin kimono', 'nsfw', 'Red satin, short. 21+.'],
    ['Off-shoulder sweater and micro shorts', 'nsfw', 'Cream sweater, short shorts. 21+.'],
    ['Open-back tank and lace shorts', 'nsfw', 'Lilac tank, lace shorts. 21+.'],
    ['Tulle set with thin straps', 'nsfw', 'Purple tulle set. 21+.'],
  ]),
  ...wardrobeSet('Shoes', [
    ['Black stiletto pumps', 'sfw', 'Classic pointed pump.'],
    ['Strappy red sandals', 'sfw', 'Red straps, high heel.'],
    ['Gold lace-up sandals', 'sfw', 'Gold straps, lace-up.'],
    ['Black heels with crossed straps', 'sfw', 'Black straps, open toe.'],
    ['Black over-the-knee boots', 'sfw', 'Black suede, over the knee.'],
    ['Glossy red boots', 'sfw', 'Red patent, knee high.'],
    ['Lace-up open-toe ankle boots', 'sfw', 'Black lace-up boot.'],
    ['Red satin heeled mules', 'sfw', 'Red satin mule.'],
    ['Black platform sandals', 'sfw', 'Black platform, high heel.'],
    ['Fluffy heeled slippers', 'sfw', 'Pink fluffy heel.'],
  ]),
  ...wardrobeSet('Stockings', [
    ['Black stockings with a lace band', 'nsfw', 'Black with a lace top. 21+.'],
    ['Red hold-up stockings', 'nsfw', 'Red hold-ups. 21+.'],
    ['White stockings with bows', 'nsfw', 'White with small bows. 21+.'],
    ['Back-seam stockings', 'nsfw', 'Nude with a black seam. 21+.'],
    ['Fine fishnet stockings', 'nsfw', 'Fine black fishnet. 21+.'],
    ['Wide fishnet stockings', 'nsfw', 'Wide black fishnet. 21+.'],
    ['Floral lace stockings', 'nsfw', 'Red floral lace. 21+.'],
    ['Glossy black stockings', 'nsfw', 'Glossy black. 21+.'],
    ['Tights with hip cutouts', 'nsfw', 'Black tights, cutouts. 21+.'],
    ['Satin and lace garter belt', 'nsfw', 'Black satin and lace. 21+.'],
  ]),
];

export function findLook(id: string): LookPreset {
  return LOOKS.find((look) => look.id === id) ?? LOOKS[0];
}

export function findWardrobeItem(id: string): WardrobeItem | null {
  return WARDROBE.find((item) => item.id === id) ?? null;
}

/** Worn items that are visible in the active lane, in wardrobe order. */
export function wornItems(wearing: string[], lane: Lane): WardrobeItem[] {
  return WARDROBE.filter((item) => wearing.includes(item.id) && (item.lane === 'sfw' || lane === 'nsfw'));
}
