export type GamePhase =
  | 'loading'
  | 'title'
  | 'story'
  | 'playing'
  | 'upgrading'
  | 'paused'
  | 'victory'
  | 'gameover';

export type EnemyKind = 'crane' | 'oni' | 'talisman' | 'shogun';

export interface Vec2 {
  x: number;
  z: number;
}

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type TouchControlScale = 'normal' | 'large' | 'xl';

export interface GameSettings {
  muted: boolean;
  screenShake: boolean;
  hitStop: boolean;
  quality: 'high' | 'medium';
  reducedMotion: boolean;
  leftHanded: boolean;
  highContrast: boolean;
  touchScale: TouchControlScale;
  assistParry: boolean;
  alwaysShowTouch: boolean;
  haptics: boolean;
}

export interface StoryBeat {
  chapterIndex: number;
  chapterTitle: string;
  kanji: string;
  speaker: string;
  speakerRole: string;
  lines: string[];
  accent?: 'ronin' | 'spirit' | 'shogun';
}

export interface PlayerStats {
  maxHp: number;
  hp: number;
  spirit: number;
  maxSpirit: number;
  spiritGainMul: number;
  moveSpeed: number;
  attackDamage: number;
  attackSpeedMul: number;
  slashRangeMul: number;
  dashCharges: number;
  maxDashCharges: number;
  dashCooldown: number;
  dashDistance: number;
  dashDamage: number;
  maxCreases: number;
  snapBaseDamage: number;
  snapPolygonMul: number;
  snapLineWidth: number;
  snapHealOnMulti: number;
  crimsonCranesPerHit: number;
  razorCrossingDamage: number;
  comboFinisherCrease: boolean;
  echoFoldRatio: number;
  bleedDps: number;
  paperGuardPerWave: number;
  paperGuardActive: boolean;
  maxAirJumps: number;
}

export interface UpgradeDef {
  id: string;
  name: string;
  kanji: string;
  tag: 'CREASE' | 'BLADE' | 'DASH' | 'WARD';
  description: string;
  maxStacks: number;
  apply: (stats: PlayerStats) => void;
}

export interface CreaseSegment {
  id: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  age: number;
  maxAge: number;
  crossingCooldown: number;
}

export interface SealedPolygon {
  points: Vec2[];
  area: number;
  centroid: Vec2;
  closedByGap: boolean;
}

export interface HudSnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  spirit: number;
  maxSpirit: number;
  shieldActive: boolean;
  chapterIndex: number;
  totalChapters: number;
  chapterTitle: string;
  chapterSubtitle: string;
  journeyProgress: number;
  lockedInArena: boolean;
  advanceEastPrompt: boolean;
  hazardHint: string | null;
  enemiesRemaining: number;
  score: number;
  combo: number;
  comboTimer: number;
  kills: number;
  snapsLanded: number;
  maxPolygonKills: number;
  dashCharges: number;
  maxDashCharges: number;
  dashRechargeFrac: number;
  activeCreases: number;
  maxCreases: number;
  polygonSealed: boolean;
  snapCooldownFrac: number;
  parryCooldownFrac: number;
  slideCooldownFrac: number;
  kickCooldownFrac: number;
  isParrying: boolean;
  isWallRunning: boolean;
  isSliding: boolean;
  isDiveKicking: boolean;
  wallKickReady: boolean;
  enemyVaultReady: boolean;
  parkourBadge: string | null;
  craneStormReady: boolean;
  ultimateReady: boolean;
  bossName: string | null;
  bossHpFrac: number;
  muted: boolean;
  settings: GameSettings;
  upgradesTaken: Array<{ id: string; name: string; count: number }>;
  offeredUpgrades: UpgradeDef[];
  waveBanner: string | null;
  activeStory: StoryBeat | null;
  elapsedSec: number;
  loadLoaded: number;
  loadTotal: number;
  loadLabel: string;
  assetsReady: boolean;
  unlockedChapter: number;
}
