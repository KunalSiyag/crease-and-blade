import type { EnemyKind, StoryBeat } from '../core/types';

export interface ChapterSpawnGroup {
  kind: EnemyKind;
  count: number;
  delay: number;
  side: 'east' | 'west' | 'both';
}

export interface ChapterDef {
  index: number; // 1..5
  id: string;
  kanji: string;
  title: string;
  subtitle: string;
  startX: number;
  triggerX: number;
  arenaMinX: number;
  arenaMaxX: number;
  isBoss: boolean;
  storyBeat: StoryBeat;
  groups: ChapterSpawnGroup[];
}

export const STORY_CHAPTERS: ChapterDef[] = [
  {
    index: 1,
    id: 'torii-gate',
    kanji: '壱',
    title: 'ACT I · THE WHISPERING TORII',
    subtitle: 'Paper Crane Vanguard',
    startX: -1.5,
    triggerX: 5.5,
    arenaMinX: 1.5,
    arenaMaxX: 19.6, // Leaves Chasm 1 (20.6..24.4) right ahead after the seal breaks!
    isBoss: false,
    storyBeat: {
      chapterIndex: 1,
      chapterTitle: 'ACT I · THE WHISPERING TORII',
      kanji: '壱',
      speaker: 'KAMI OF THE WHITE FOLIO',
      speakerRole: 'Shrine Voice',
      accent: 'spirit',
      lines: [
        'Kuro-Oru shattered the Eastern Shrine Road into chasms and laid bamboo spike traps along the flagstones.',
        'Jump traps with [SPACE], Wall-Sprint across broken chasms along the red mural walls, Parry with [Q], and Snap crimson polygons with [RMB / E].',
      ],
    },
    groups: [
      { kind: 'crane', count: 3, delay: 0.25, side: 'east' },
      { kind: 'crane', count: 2, delay: 2.6, side: 'both' },
    ],
  },
  {
    index: 2,
    id: 'ink-bridge',
    kanji: '弐',
    title: 'ACT II · BRIDGE OF STITCHED REEDS',
    subtitle: 'Folded Oni Crossing',
    startX: 26.2,
    triggerX: 29.5,
    arenaMinX: 26.0,
    arenaMaxX: 45.8, // Leaves Broken Bridge Chasm 2 (46.8..50.8) right after clearing!
    isBoss: false,
    storyBeat: {
      chapterIndex: 2,
      chapterTitle: 'ACT II · BRIDGE OF STITCHED REEDS',
      kanji: '弐',
      speaker: 'ORIGAMI RONIN',
      speakerRole: 'The Unbound Fold',
      accent: 'ronin',
      lines: [
        'Spinning ink-saws patrol the bridge planks, and the eastern span has collapsed into the ink river.',
        'Build Ink Spirit with combos and [Q] Parries—then unleash [R] Crane Storm or [F] Thousand-Fold Flash!',
      ],
    },
    groups: [
      { kind: 'oni', count: 1, delay: 0.3, side: 'east' },
      { kind: 'crane', count: 3, delay: 1.0, side: 'both' },
      { kind: 'crane', count: 2, delay: 4.5, side: 'east' },
    ],
  },
  {
    index: 3,
    id: 'lantern-path',
    kanji: '参',
    title: 'ACT III · LANTERN PATH OF TALISMANS',
    subtitle: 'Cursed Ofuda Spirits',
    startX: 52.8,
    triggerX: 57.5,
    arenaMinX: 54.0,
    arenaMaxX: 76.2, // Leaves Lantern Ravine Chasm 3 (77.2..81.0) right after clearing!
    isBoss: false,
    storyBeat: {
      chapterIndex: 3,
      chapterTitle: 'ACT III · LANTERN PATH OF TALISMANS',
      kanji: '参',
      speaker: 'KAMI OF THE WHITE FOLIO',
      speakerRole: 'Shrine Voice',
      accent: 'spirit',
      lines: [
        'Cursed Ofuda Spirits hurl black ink orbs down the bamboo lantern road.',
        'Time your [Q] Ink Parry to reflect their orbs straight back, and vault over the floor blades!',
      ],
    },
    groups: [
      { kind: 'talisman', count: 2, delay: 0.3, side: 'east' },
      { kind: 'crane', count: 3, delay: 0.8, side: 'both' },
      { kind: 'oni', count: 1, delay: 4.4, side: 'east' },
      { kind: 'talisman', count: 1, delay: 5.2, side: 'west' },
    ],
  },
  {
    index: 4,
    id: 'crimson-steps',
    kanji: '肆',
    title: 'ACT IV · CRIMSON BANNER STEPS',
    subtitle: 'The Shogun’s Guard',
    startX: 82.6,
    triggerX: 85.2,
    arenaMinX: 82.2,
    arenaMaxX: 100.2,
    isBoss: false,
    storyBeat: {
      chapterIndex: 4,
      chapterTitle: 'ACT IV · CRIMSON BANNER STEPS',
      kanji: '肆',
      speaker: 'ORIGAMI RONIN',
      speakerRole: 'The Unbound Fold',
      accent: 'ronin',
      lines: [
        'Crumbling slabs, floor spikes, and Kuro-Oru’s twin Oni wardens guard the Inner Torii.',
        'Leap above their shockwaves, slam down with [S + LMB], and break through to the Pagoda.',
      ],
    },
    groups: [
      { kind: 'oni', count: 2, delay: 0.35, side: 'both' },
      { kind: 'talisman', count: 2, delay: 1.2, side: 'east' },
      { kind: 'crane', count: 3, delay: 4.5, side: 'both' },
    ],
  },
  {
    index: 5,
    id: 'shogun-sanctum',
    kanji: '終',
    title: 'FINALE · INNER SANCTUM OF KURO-ORU',
    subtitle: 'Duel Beneath the Pagoda',
    startX: 102.5,
    triggerX: 106.5,
    arenaMinX: 102.0,
    arenaMaxX: 123.0,
    isBoss: true,
    storyBeat: {
      chapterIndex: 5,
      chapterTitle: 'FINALE · INNER SANCTUM OF KURO-ORU',
      kanji: '終',
      speaker: 'KURO-ORU · ORIGAMI SHOGUN',
      speakerRole: 'Lord of the Torn Scroll',
      accent: 'shogun',
      lines: [
        'You crossed my broken bridge and survived the blade traps? Impressive for a scrap of white washi.',
        'Come, Ronin! Deflect my odachi and unleash your Thousand-Fold Flash if you dare!',
      ],
    },
    groups: [
      { kind: 'shogun', count: 1, delay: 0.3, side: 'east' },
      { kind: 'crane', count: 2, delay: 4.8, side: 'both' },
    ],
  },
];

export interface CarouselSlide {
  image: string;
  chapterTag: string;
  title: string;
  lore: string;
  tip: string;
}

export const LOADER_SLIDES: CarouselSlide[] = [
  {
    image: './art/slide_1.webp',
    chapterTag: 'PROLOGUE · THE TORN SEAL',
    title: 'Walk the Eastern Shrine Road',
    lore: 'At sunrise, the Origami Shogun Kuro-Oru shattered the road into chasms and folded the temple wardens into blades of wet ink.',
    tip: 'WASD to stride · [SPACE] Jump & Wall-Sprint across broken ground · [SHIFT] Fold-Dash.',
  },
  {
    image: './art/slide_2.webp',
    chapterTag: 'TECHNIQUE I · WALL-SPRINT & CREASES',
    title: 'Run Across Broken Spans & Etch Creases',
    lore: 'Dash along flagstones to etch crimson creases—and when the road collapses, sprint horizontally across painted red shrine walls above the ink river.',
    tip: 'Near broken ground, press [SPACE] toward the red mural wall to Wall-Sprint across effortlessly!',
  },
  {
    image: './art/slide_3.webp',
    chapterTag: 'TECHNIQUE II · PARRY & SNAP',
    title: 'Deflect Ink Orbs, Snap Sealed Polygons',
    lore: 'Parry enemy strikes with [Q] to stun foes and reflect ink bolts, then Snap glowing crimson polygons shut with [RMB / E].',
    tip: 'Fill your Ink Spirit gauge to unleash [R] Crane Storm (50) and [F] Thousand-Fold Flash (100)!',
  },
  {
    image: './art/slide_4.webp',
    chapterTag: 'FINALE · PAGODA SANCTUM',
    title: 'Confront Kuro-Oru, Origami Shogun',
    lore: 'Survive bamboo spikes, sliding ink-saws, and crumbling tiles on your way to duel Kuro-Oru beneath the glowing shoji eaves.',
    tip: 'Jump into the air and press [S + LMB] for a crashing Origami Plunge Slam!',
  },
];

export interface CodexEntry {
  id: string;
  kanji: string;
  category: 'HERO' | 'FOE' | 'BOSS' | 'ART';
  name: string;
  subtitle: string;
  image: string;
  lore: string;
  tactics: string;
}

export const CODEX_ENTRIES: CodexEntry[] = [
  {
    id: 'ronin',
    kanji: '浪',
    category: 'HERO',
    name: 'Origami Ronin',
    subtitle: 'The Unbound Fold',
    image: './art/slide_1.webp',
    lore: 'Folded from pure white washi paper and bound with a crimson ribbon. Master of katana combos, Wall-Sprints, Ink Parries, and Crimson Crease Seals.',
    tactics: 'Use [SPACE] to vault traps & Wall-Sprint chasms, [Q] to deflect orbs, [SHIFT] to sketch creases, and [R]/[F] when Spirit fills!',
  },
  {
    id: 'crane',
    kanji: '鶴',
    category: 'FOE',
    name: 'Paper Crane Striker',
    subtitle: 'Swift Spear Skirmisher',
    image: './art/slide_2.webp',
    lore: 'Once messengers of peace folded by temple pilgrims, now sharpened by black ink into darting spear-warriors flanking from East and West.',
    tactics: 'Knock them onto active bamboo spike traps or Parry [Q] their crimson spear lunge to shatter their stance.',
  },
  {
    id: 'oni',
    kanji: '鬼',
    category: 'FOE',
    name: 'Folded Oni Brute',
    subtitle: 'Horned Heavy Warden',
    image: './art/slide_3.webp',
    lore: 'Towering origami ogres reinforced with thick sumi-e ink layers. Their ground slams send shockwaves rattling across stone and wood.',
    tactics: 'Jump [SPACE] over their ground slam shockwave, strike with an aerial Plunge Slam [S+LMB], or Snap a crimson polygon around them.',
  },
  {
    id: 'shogun',
    kanji: '将',
    category: 'BOSS',
    name: 'Kuro-Oru · Origami Shogun',
    subtitle: 'Lord of the Torn Scroll',
    image: './art/slide_4.webp',
    lore: 'Master of lacquer-black origami armor and a crimson crescent kabuto. He awaits in the Pagoda Inner Sanctum with a giant odachi blade.',
    tactics: 'Parry [Q] his five-blade Ink Fan back into his chest, leap over his Earthquake Slam, and unleash [F] Thousand-Fold Flash!',
  },
];
