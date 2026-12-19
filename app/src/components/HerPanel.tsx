import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Lane, Me } from '../types';
import { CheckIcon, LockIcon, SparkIcon } from './Icons';

type LookView = 'look' | 'wardrobe' | 'stories';

type LookPreset = {
  id: string;
  name: string;
  tag: string;
  image: string;
  lane: Lane;
};

type LookDraft = {
  name: string;
  age: string;
  body: string;
  bust: string;
  hips: string;
  height: string;
  description: string;
  portrait: string;
};

type WardrobeItem = {
  id: string;
  name: string;
  category: string;
  lane: Lane;
  paid: boolean;
  tone: string;
  blurb: string;
};

type Story = {
  id: string;
  title: string;
  genre: string;
  lane: Lane;
  heat: 'warm' | 'charged' | 'spicy';
  blurb: string;
  paid: boolean;
  tone: string;
  image?: string;
};

type Props = {
  me: Me;
  notify: (message: string) => void;
  onLane: (lane: Lane) => Promise<void>;
  onStartStory: (story: { title: string; logline: string; genre: string; lane: Lane; look?: string }) => void;
};

const LOOKS: LookPreset[] = [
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

const AGES = ['21–25', '26–30', '31–35', '36–45', '45+'];
const BODIES = ['Slim', 'Athletic', 'Average', 'Curvy', 'Full-figured'];
const BUSTS = ['Small', 'Medium', 'Large', 'Very large'];
const HIPS = ['Narrow', 'Round', 'Wide'];
const HEIGHTS = ['Short', 'Average', 'Tall'];

const CATEGORIES = [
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
const WARDROBE: WardrobeItem[] = [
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

const STORIES: Story[] = [
  {
    id: 'night-desk',
    title: 'The Night Desk',
    genre: 'Slow-burn office',
    lane: 'sfw',
    heat: 'warm',
    blurb: 'A late shift, one shared monitor and a rule neither of you will say out loud.',
    paid: false,
    tone: '#46505a',
    image: 'story-001.jpg',
  },
  {
    id: 'glass-coast',
    title: 'Glass Coast',
    genre: 'Coastal science fantasy',
    lane: 'sfw',
    heat: 'warm',
    blurb: 'A salvage diver finds a voice under the reef that knows her name.',
    paid: false,
    tone: '#3f6b70',
    image: 'story-004.jpg',
  },
  {
    id: 'paper-moon',
    title: 'Paper Moon',
    genre: '1970s road noir',
    lane: 'sfw',
    heat: 'charged',
    blurb: 'A motel, a borrowed car and a stranger with a very good lie.',
    paid: true,
    tone: '#6b5838',
  },
  {
    id: 'after-hours',
    title: 'After Hours',
    genre: 'After-hours hotel',
    lane: 'nsfw',
    heat: 'spicy',
    blurb: 'The bar is closed. The elevator is not. Every guest is 21+.',
    paid: true,
    tone: '#6a2a3d',
  },
  {
    id: 'guest-list',
    title: 'The Guest List',
    genre: 'Private club drama',
    lane: 'nsfw',
    heat: 'spicy',
    blurb: 'A members-only room, a borrowed name and a host who checks twice.',
    paid: true,
    tone: '#523a68',
  },
  {
    id: 'long-drive',
    title: 'The Long Drive',
    genre: 'Night highway',
    lane: 'nsfw',
    heat: 'charged',
    blurb: 'Four hours of road, one bed at the end and no reason to stop.',
    paid: true,
    tone: '#343a54',
  },
];

const DEFAULT_LOOK: LookDraft = {
  name: 'Aaleya',
  age: '26–30',
  body: 'Curvy',
  bust: 'Medium',
  hips: 'Round',
  height: 'Average',
  description: 'Green eyes, sharp bob, warm voice. Dresses like she owns the room and is not in a hurry.',
  portrait: 'solar',
};

function loadLook(): LookDraft {
  try {
    const raw = localStorage.getItem('hm_her_look');
    if (!raw) return DEFAULT_LOOK;
    const parsed = JSON.parse(raw) as Partial<LookDraft>;
    const portrait = LOOKS.some((look) => look.id === parsed.portrait) ? parsed.portrait! : DEFAULT_LOOK.portrait;
    return { ...DEFAULT_LOOK, ...parsed, portrait };
  } catch {
    return DEFAULT_LOOK;
  }
}

function LookPhoto({ look, variant = 'full' }: { look: LookPreset; variant?: 'full' | 'thumb' }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className={`look-fallback ${variant}`} role="img" aria-label={`${look.name} portrait is not installed`}>
        <span className="look-fallback-mark" aria-hidden="true">{look.name.slice(0, 1)}</span>
        <span>Portrait not installed</span>
        <small>Local image unavailable</small>
      </div>
    );
  }
  return (
    <img
      className={`look-photo ${variant}`}
      src={`/api/her-images/${look.image}`}
      alt={`${look.name} preset portrait`}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function StoryArtwork({ story, locked = false }: { story: Story; locked?: boolean }) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(story.image) && !failed;
  return (
    <div className={`story-art ${showImage ? 'has-image' : ''}`} style={{ '--tone': story.tone } as CSSProperties}>
      {showImage ? (
        <img
          className="story-art-img"
          src={`/api/her-images/${story.image}`}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <>
          <span className="story-art-line" />
          {story.image && <span className="story-art-missing">Artwork not installed</span>}
        </>
      )}
      <span className="story-art-title">{story.title}</span>
      <span className={`wardrobe-lane ${story.lane}`}>{story.lane === 'nsfw' ? '21+ NSFW' : 'SFW'}</span>
      {locked && <span className="wardrobe-lock"><LockIcon size={13} /></span>}
    </div>
  );
}

function GarmentIcon({ category, tone }: { category: string; tone: string }) {
  const common = { fill: 'none', stroke: tone, strokeWidth: 2.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (category) {
    case 'Jewellery':
      return (
        <g {...common}>
          <circle cx="18" cy="22" r="7" />
          <circle cx="34" cy="22" r="7" />
          <path d="M18 15v-4M34 15v-4" />
          <path d="M25 26c0 8 4 12 9 12" strokeDasharray="2 4" />
        </g>
      );
    case 'Lingerie':
      return (
        <g {...common}>
          <path d="M14 18c7 0 9 5 12 9 3-4 5-9 12-9" />
          <path d="M14 18 10 12M38 18l4-6" />
          <path d="M18 30c5 4 12 4 16 0" strokeDasharray="2 4" />
        </g>
      );
    case 'Role-play costumes':
      return (
        <g {...common}>
          <path d="M14 14c4-4 18-4 22 0l3 9-8 3-2 14H21l-2-14-8-3Z" />
          <path d="M21 18h8M25 21v5" />
        </g>
      );
    case 'Play accessories':
      return (
        <g {...common}>
          <path d="M13 22c0-6 5-9 11-9h2c6 0 11 3 11 9" />
          <circle cx="13" cy="23" r="3" />
          <circle cx="37" cy="23" r="3" />
          <path d="M25 32v5" strokeDasharray="2 3" />
        </g>
      );
    case 'Evening gowns':
      return (
        <g {...common}>
          <path d="M20 10h10l4 9-6 4 6 17H16l6-17-6-4Z" />
          <path d="M23 19c2 2 2 2 4 0" />
        </g>
      );
    case 'Loungewear':
      return (
        <g {...common}>
          <path d="M21 12 12 18l-2 20 6 1 2-13v21h14V26l2 13 6-1-2-20-9-6Z" />
          <path d="M25 13v8" />
        </g>
      );
    case 'Shoes':
      return (
        <g {...common}>
          <path d="M12 34h18l8 5H12Z" />
          <path d="M15 34c2-8 5-15 8-20l5 2-2 18" />
          <path d="M19 24h5" />
        </g>
      );
    default:
      return (
        <g {...common}>
          <path d="M19 10h6l2 8-3 2 3 20h-10l3-20-3-2Z" />
          <path d="M20 26h5M20 30h5" strokeDasharray="2 3" />
        </g>
      );
  }
}

export function HerPanel({ me, notify, onLane, onStartStory }: Props) {
  const [view, setView] = useState<LookView>('look');
  const [look, setLook] = useState<LookDraft>(loadLook);
  const [category, setCategory] = useState('All');
  const [laneFilter, setLaneFilter] = useState<'all' | Lane>('all');
  const [wearing, setWearing] = useState<string[]>([]);

  const paidAccess = me.admin;
  const showAdult = me.lane === 'nsfw';
  const allowedLooks = useMemo(
    () => LOOKS.filter((item) => item.lane === 'sfw' || showAdult),
    [showAdult],
  );
  const selectedPreset = allowedLooks.find((item) => item.id === look.portrait) ?? allowedLooks[0];
  const laneWardrobe = useMemo(
    () => WARDROBE.filter((item) => item.lane === 'sfw' || showAdult),
    [showAdult],
  );

  const visibleWardrobe = useMemo(() => {
    return laneWardrobe.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (laneFilter !== 'all' && item.lane !== laneFilter) return false;
      return true;
    });
  }, [category, laneFilter, laneWardrobe]);

  const wearingItems = WARDROBE.filter((item) => wearing.includes(item.id));
  const total = wearingItems.reduce((sum, item) => sum + (item.paid && !paidAccess ? 10 : 0), 0);

  const updateLook = (patch: Partial<LookDraft>) => setLook((prev) => ({ ...prev, ...patch }));

  const saveLook = () => {
    if (!paidAccess) {
      notify('Her Look is a paid preview. Admin access unlocks save.');
      return;
    }
    try {
      localStorage.setItem('hm_her_look', JSON.stringify({ ...look, portrait: selectedPreset.id }));
      notify(`${look.name || 'Her look'} saved with the ${selectedPreset.name} portrait.`);
    } catch {
      notify('The look could not be saved in this browser.');
    }
  };

  const tryOn = (item: WardrobeItem) => {
    if (item.paid && !paidAccess) {
      notify(`${item.name} is a paid item. Admin access unlocks it.`);
      return;
    }
    if (item.lane === 'nsfw' && me.lane !== 'nsfw') {
      notify('Switch to the 21+ lane to use this item.');
      return;
    }
    setWearing((prev) => (prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]));
  };

  return (
    <div className="page-scroll her-page">
      <section className="panel her-head">
        <div>
          <p className="eyebrow">
            <SparkIcon size={13} /> Her · appearance and wardrobe
          </p>
          <h1>Build her. Dress her. Start the scene.</h1>
          <p className="her-lede">
            Preset-only on the public path: every look, outfit and story is made in advance, so a user picks
            from the set instead of inventing a new person. Admin can test the whole board with nothing
            locked. Every subject is 21 or older.
          </p>
          <div className="her-head-chips">
            <span className="chip on">21+ only</span>
            <span className="chip">Preset portraits</span>
            <span className="chip">Covered but spicy = NSFW</span>
            <span className={`chip ${paidAccess ? 'on' : ''}`}>
              {paidAccess ? 'Admin · all free' : 'Paid preview'}
            </span>
          </div>
        </div>
        <div className="her-head-note">
          <strong>{paidAccess ? 'Every lock is open' : 'Some items are paid'}</strong>
          <p>
            {paidAccess
              ? 'The admin session gets every look, item and story with no coin cost.'
              : 'Prices show what Studio Plus will charge. Checkout is not connected in this build.'}
          </p>
        </div>
      </section>

      <div className="her-tabs" role="tablist" aria-label="Her sections">
        <button type="button" role="tab" aria-selected={view === 'look'} className={view === 'look' ? 'on' : ''} onClick={() => setView('look')}>
          Her Look
        </button>
        <button type="button" role="tab" aria-selected={view === 'wardrobe'} className={view === 'wardrobe' ? 'on' : ''} onClick={() => setView('wardrobe')}>
          Wardrobe <span>{WARDROBE.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={view === 'stories'} className={view === 'stories' ? 'on' : ''} onClick={() => setView('stories')}>
          All stories <span>{STORIES.length}</span>
        </button>
      </div>

      {view === 'look' && (
        <div className="look-grid">
          <aside className="panel look-preview">
            <div className="look-preview-art">
              <LookPhoto look={selectedPreset} />
              <span className={`look-hot ${selectedPreset.lane}`}>
                {selectedPreset.lane === 'nsfw' ? '21+ · NSFW' : 'SFW · PRESET'}
              </span>
            </div>
            <h2>{look.name || 'Unnamed'}</h2>
            <p className="look-tagline">{selectedPreset.tag}. This is the woman the chat will use.</p>
            <div className="look-facts">
              <span>{look.age}</span>
              <span>{look.body}</span>
              <span>{look.height}</span>
            </div>
            <div className="look-wearing">
              <p className="eyebrow">Wearing now</p>
              {wearingItems.length === 0 ? (
                <p className="look-none">Nothing picked from the wardrobe yet.</p>
              ) : (
                <div className="look-wearing-list">
                  {wearingItems.map((item) => (
                    <span className="chip" key={item.id}>
                      {item.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button className="btn primary wide" type="button" onClick={saveLook}>
              {paidAccess ? 'Save this look' : <><LockIcon size={14} /> Save · Studio Plus</>}
            </button>
            <p className="look-cost">
              {paidAccess ? 'Admin · free · no daily limit' : 'Free to preview · save is paid'}
            </p>
          </aside>

          <section className={`panel look-form ${paidAccess ? '' : 'preview-only'}`}>
            <header className="look-form-head">
              <div>
                <p className="eyebrow">The brief</p>
                <h2>What the portrait must show</h2>
              </div>
              {!paidAccess && (
                <span className="chip">
                  <LockIcon size={12} /> Preview
                </span>
              )}
            </header>

            <div className="look-step">
              <span className="look-step-no">1</span>
              <div className="look-step-body">
                <label className="field">
                  <span>Her name</span>
                  <input
                    value={look.name}
                    maxLength={32}
                    onChange={(event) => updateLook({ name: event.target.value })}
                    placeholder="Aaleya"
                  />
                </label>
                <p className="field-help">A short name. No under-21 framing, no school setting, no family relation.</p>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">2</span>
              <div className="look-step-body">
                <p className="look-label">Age band</p>
                <div className="look-chips">
                  {AGES.map((age) => (
                    <button key={age} type="button" className={`chip ${look.age === age ? 'on' : ''}`} onClick={() => updateLook({ age })}>
                      {age}
                    </button>
                  ))}
                </div>
                <p className="field-help">The floor is 21. The server refuses less in the adult lane.</p>

                <p className="look-label">Body</p>
                <div className="look-chips">
                  {BODIES.map((body) => (
                    <button key={body} type="button" className={`chip ${look.body === body ? 'on' : ''}`} onClick={() => updateLook({ body })}>
                      {body}
                    </button>
                  ))}
                </div>

                <p className="look-label">Bust</p>
                <div className="look-chips">
                  {BUSTS.map((bust) => (
                    <button key={bust} type="button" className={`chip ${look.bust === bust ? 'on' : ''}`} onClick={() => updateLook({ bust })}>
                      {bust}
                    </button>
                  ))}
                </div>

                <p className="look-label">Hips</p>
                <div className="look-chips">
                  {HIPS.map((hips) => (
                    <button key={hips} type="button" className={`chip ${look.hips === hips ? 'on' : ''}`} onClick={() => updateLook({ hips })}>
                      {hips}
                    </button>
                  ))}
                </div>

                <p className="look-label">Height</p>
                <div className="look-chips">
                  {HEIGHTS.map((height) => (
                    <button key={height} type="button" className={`chip ${look.height === height ? 'on' : ''}`} onClick={() => updateLook({ height })}>
                      {height}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">3</span>
              <div className="look-step-body">
                <label className="field">
                  <span>Describe her in your words</span>
                  <textarea
                    rows={4}
                    maxLength={600}
                    value={look.description}
                    onChange={(event) => updateLook({ description: event.target.value })}
                    placeholder="Hair, eyes, body, how she talks, what she wears…"
                  />
                </label>
                <p className="field-help">Keep it adult. The server checks this text for under-21 claims before a story starts.</p>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">4</span>
              <div className="look-step-body">
                <p className="look-label">Pre-made portrait</p>
                <div className="look-picker">
                  {allowedLooks.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`look-option ${selectedPreset.id === preset.id ? 'on' : ''}`}
                      onClick={() => updateLook({ portrait: preset.id })}
                      aria-pressed={selectedPreset.id === preset.id}
                    >
                      <LookPhoto look={preset} variant="thumb" />
                      <span>{preset.name}</span>
                      {preset.lane === 'nsfw' && <em className="look-option-lane">21+</em>}
                      {selectedPreset.id === preset.id && <CheckIcon size={13} />}
                    </button>
                  ))}
                </div>
                <p className="field-help">
                  These are the only public portraits. A user may not create a new face from free text; admin can test the custom path.
                </p>
              </div>
            </div>

            <div className="look-foot">
              <div className="look-price">
                <strong>{paidAccess ? 'Admin · free' : 'Give · 5'}</strong>
                <span>{paidAccess ? 'No daily limit' : 'Portrait + save · Studio Plus'}</span>
              </div>
              <button className="btn primary" type="button" onClick={saveLook}>
                {paidAccess ? <><SparkIcon size={15} /> Use this portrait</> : <><LockIcon size={14} /> Unlock to use her</>}
              </button>
            </div>
          </section>
        </div>
      )}

      {view === 'wardrobe' && (
        <div className="wardrobe-wrap">
          <section className="panel wardrobe-head">
            <div>
              <p className="eyebrow">Wardrobe</p>
              <h2>One category at a time</h2>
              <p className="her-lede">
                Each screenshot set is split into single items. Covered pieces still go to the NSFW lane when
                they are made to be looked at. The default is NSFW when the call is close.
              </p>
            </div>
            <div className="wardrobe-tools">
              <div className="look-chips">
                <button type="button" className={`chip ${laneFilter === 'all' ? 'on' : ''}`} onClick={() => setLaneFilter('all')}>
                  All shown
                </button>
                <button type="button" className={`chip ${laneFilter === 'sfw' ? 'on' : ''}`} onClick={() => setLaneFilter('sfw')}>
                  SFW
                </button>
                <button
                  type="button"
                  className={`chip ${laneFilter === 'nsfw' ? 'on' : ''}`}
                  onClick={() => setLaneFilter('nsfw')}
                  disabled={me.lane !== 'nsfw'}
                >
                  21+ NSFW
                </button>
              </div>
              {me.lane !== 'nsfw' && <span className="wardrobe-lane-note">Switch to the 21+ lane to see adult items.</span>}
            </div>
          </section>

          <div className="wardrobe-cats" role="group" aria-label="Wardrobe category">
            {CATEGORIES.map((item) => (
              <button key={item} type="button" className={`wardrobe-cat ${category === item ? 'on' : ''}`} onClick={() => setCategory(item)}>
                {item}
                <span>{laneWardrobe.filter((entry) => item === 'All' || entry.category === item).length}</span>
              </button>
            ))}
          </div>

          <div className="wardrobe-grid">
            {visibleWardrobe.map((item) => {
              const isWorn = wearing.includes(item.id);
              const isLocked = item.paid && !paidAccess;
              return (
                <article className={`wardrobe-card ${isWorn ? 'on' : ''} ${isLocked ? 'locked' : ''}`} key={item.id}>
                  <div className="wardrobe-swatch" style={{ '--tone': item.tone } as CSSProperties}>
                    <span className="wardrobe-garment">
                      <svg viewBox="0 0 50 50" width="66" height="66" aria-hidden="true">
                        <GarmentIcon category={item.category} tone={item.tone} />
                      </svg>
                    </span>
                    <span className={`wardrobe-lane ${item.lane}`}>{item.lane === 'nsfw' ? '21+ NSFW' : 'SFW'}</span>
                    {isLocked && (
                      <span className="wardrobe-lock">
                        <LockIcon size={13} />
                      </span>
                    )}
                  </div>
                  <div className="wardrobe-body">
                    <p className="wardrobe-cat-label">{item.category}</p>
                    <h3>{item.name}</h3>
                    <p>{item.blurb}</p>
                    <div className="wardrobe-foot">
                      <span className="wardrobe-price">{isLocked ? 'Give · 10' : item.paid ? 'Admin · free' : 'Free'}</span>
                      <button type="button" className="btn ghost small" onClick={() => tryOn(item)}>
                        {isLocked ? <><LockIcon size={12} /> Locked</> : isWorn ? <><CheckIcon size={12} /> Worn</> : 'Try on'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="panel wardrobe-tray">
            <div>
              <p className="eyebrow">On her now</p>
              <p className="wardrobe-tray-copy">
                {wearingItems.length === 0 ? 'No items yet.' : `${wearingItems.length} item${wearingItems.length === 1 ? '' : 's'} · ${wearingItems.map((item) => item.name).join(' · ')}`}
              </p>
            </div>
            <div className="wardrobe-tray-actions">
              <span className="chip">{paidAccess ? 'Admin · free' : total === 0 ? 'Free' : `Give · ${total}`}</span>
              <button className="btn ghost small" type="button" onClick={() => setWearing([])} disabled={wearing.length === 0}>
                Clear
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'stories' && (
        <div className="story-wrap">
          <section className="panel wardrobe-head">
            <div>
              <p className="eyebrow">All stories</p>
              <h2>Ready-made worlds, 21+ where marked</h2>
              <p className="her-lede">
                Each card starts a real world in the studio with its own lane, logline and look brief. No
                free-text world is needed for a public user.
              </p>
            </div>
            <span className="chip on">{STORIES.filter((story) => story.lane === 'sfw').length} SFW · {STORIES.filter((story) => story.lane === 'nsfw').length} adult</span>
          </section>

          <div className="story-grid">
            {STORIES.map((story) => {
              const laneOpen = story.lane === 'sfw' || me.lane === 'nsfw';
              const isLocked = story.paid && !paidAccess;
              const canStart = laneOpen && !isLocked;
              return (
                <article className={`story-card ${story.lane}`} key={story.id}>
                  <StoryArtwork story={story} locked={isLocked} />
                  <div className="story-body">
                    <p className="wardrobe-cat-label">{story.genre}</p>
                    <h3>{story.title}</h3>
                    <p>{story.blurb}</p>
                    <div className="story-meta">
                      <span className={`story-heat ${story.heat}`}>{story.heat}</span>
                      <span>{story.paid ? (paidAccess ? 'Admin · free' : 'Give · 20') : 'Free'}</span>
                    </div>
                    <button
                      type="button"
                      className={`btn ${canStart ? 'primary' : 'ghost'} small wide`}
                      disabled={isLocked}
                      onClick={() => {
                        if (!laneOpen) {
                          void onLane('nsfw');
                          return;
                        }
                        onStartStory({
                          title: story.title,
                          logline: story.blurb,
                          genre: story.genre,
                          lane: story.lane,
                          look: `${look.name || 'Her'}, ${look.age}, ${look.body}, ${look.bust} bust, ${look.hips} hips, ${look.height}. Wearing: ${wearingItems.length ? wearingItems.map((item) => item.name).join(', ') : 'nothing picked from the wardrobe'}. ${look.description} Portrait: ${selectedPreset.name}.`,
                        });
                      }}
                    >
                      {isLocked ? <><LockIcon size={12} /> Paid story</> : !laneOpen ? 'Switch to 21+ lane' : 'Start story'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          <p className="studio-fine">
            Stories are presets, not a new world generator. Adult stories keep the 21+ character rule and the
            server text guard. Payment is not connected in this build.
          </p>
        </div>
      )}
    </div>
  );
}
