import type { PlayerStats, UpgradeDef } from '../core/types';

export function createBaseStats(): PlayerStats {
  return {
    maxHp: 100,
    hp: 100,
    spirit: 45, // Start with enough spirit to feel close to Crane Storm right away!
    maxSpirit: 100,
    spiritGainMul: 1.0,
    // Grounded, deliberate, crisp samurai stride (never zips off screen!)
    moveSpeed: 6.1,
    attackDamage: 24,
    attackSpeedMul: 1.0,
    slashRangeMul: 1.0,
    dashCharges: 3,
    maxDashCharges: 3,
    dashCooldown: 1.15,
    dashDistance: 4.4,
    dashDamage: 0,
    maxCreases: 3,
    snapBaseDamage: 50,
    snapPolygonMul: 2.35,
    snapLineWidth: 1.55,
    snapHealOnMulti: 0,
    crimsonCranesPerHit: 0,
    razorCrossingDamage: 0,
    comboFinisherCrease: false,
    echoFoldRatio: 0,
    bleedDps: 0,
    paperGuardPerWave: 0,
    paperGuardActive: false,
    maxAirJumps: 1, // Double-jump origami air-flip by default!
  };
}

export const UPGRADE_POOL: UpgradeDef[] = [
  {
    id: 'fourth-fold',
    name: 'Fourth Fold',
    kanji: '四折',
    tag: 'CREASE',
    description: '+1 max floor crease and +35% Snap polygon damage. Sketch huge quads to trap entire waves.',
    maxStacks: 2,
    apply: (s) => {
      s.maxCreases += 1;
      s.snapPolygonMul += 0.35;
    },
  },
  {
    id: 'crimson-cranes',
    name: 'Crimson Cranes',
    kanji: '紅鶴',
    tag: 'CREASE',
    description: 'Every enemy sliced by Snap launches 2 homing origami cranes that dive-bomb nearby foes.',
    maxStacks: 2,
    apply: (s) => {
      s.crimsonCranesPerHit += 2;
    },
  },
  {
    id: 'razor-crossing',
    name: 'Razor Crossing',
    kanji: '刃交',
    tag: 'CREASE',
    description: 'Dashing or stepping across your own crease triggers a sudden shockwave slash along the line.',
    maxStacks: 2,
    apply: (s) => {
      s.razorCrossingDamage += 28;
    },
  },
  {
    id: 'echo-fold',
    name: 'Echo Fold',
    kanji: '残折',
    tag: 'CREASE',
    description: 'Snapped creases reverberate 0.45s later for a second phantom slice dealing 55% damage.',
    maxStacks: 2,
    apply: (s) => {
      s.echoFoldRatio += 0.55;
    },
  },
  {
    id: 'blood-seal',
    name: 'Blood Seal',
    kanji: '血印',
    tag: 'WARD',
    description: 'Catching 2+ enemies inside a Sealed Polygon Snap restores +14 HP and boosts Max HP by +20.',
    maxStacks: 2,
    apply: (s) => {
      s.snapHealOnMulti += 14;
      s.maxHp += 20;
      s.hp = Math.min(s.maxHp, s.hp + 20);
    },
  },
  {
    id: 'gale-step',
    name: 'Gale Step',
    kanji: '疾風',
    tag: 'DASH',
    description: '+1 Fold-Dash charge, 25% faster dash recharge, and +1 extra mid-air Origami Flip.',
    maxStacks: 2,
    apply: (s) => {
      s.maxDashCharges += 1;
      s.dashCharges = s.maxDashCharges;
      s.dashCooldown *= 0.75;
      s.maxAirJumps += 1;
    },
  },
  {
    id: 'tempest-lunge',
    name: 'Tempest Lunge',
    kanji: '閃衝',
    tag: 'DASH',
    description: 'Fold-Dashing through enemies slices them directly for 32 damage and grants +8 Ink Spirit.',
    maxStacks: 2,
    apply: (s) => {
      s.dashDamage += 32;
      s.spiritGainMul += 0.2;
    },
  },
  {
    id: 'ink-rend',
    name: 'Ink Rend',
    kanji: '墨裂',
    tag: 'BLADE',
    description: 'Your 3rd combo finisher automatically etches a free floor crease across your swing and hits +25% harder.',
    maxStacks: 1,
    apply: (s) => {
      s.comboFinisherCrease = true;
      s.attackDamage = Math.round(s.attackDamage * 1.25);
    },
  },
  {
    id: 'thousand-cuts',
    name: 'Thousand Cuts',
    kanji: '千斬',
    tag: 'BLADE',
    description: '+24% attack speed and +20% wider katana slash arcs for relentless combos.',
    maxStacks: 3,
    apply: (s) => {
      s.attackSpeedMul *= 1.24;
      s.slashRangeMul *= 1.20;
    },
  },
  {
    id: 'spirit-well',
    name: 'Spirit Reservoir',
    kanji: '霊墨',
    tag: 'WARD',
    description: '+45% faster Ink Spirit charge for [R] Crane Storm and [F] Thousand-Fold Flash + instant +50 Spirit.',
    maxStacks: 2,
    apply: (s) => {
      s.spiritGainMul += 0.45;
      s.spirit = Math.min(s.maxSpirit, s.spirit + 50);
    },
  },
  {
    id: 'torn-edge',
    name: 'Torn Edge',
    kanji: '裂縁',
    tag: 'CREASE',
    description: 'Enemies struck by Snap bleed crimson ink for 16 damage/sec over 3s. Snap width +30%.',
    maxStacks: 2,
    apply: (s) => {
      s.bleedDps += 16;
      s.snapLineWidth *= 1.3;
    },
  },
  {
    id: 'paper-guard',
    name: 'Paper Ward',
    kanji: '紙護',
    tag: 'WARD',
    description: 'Fold a glowing ward at the start of every Act that negates 1 full hit + restores 25 HP now.',
    maxStacks: 1,
    apply: (s) => {
      s.paperGuardPerWave = 1;
      s.paperGuardActive = true;
      s.hp = Math.min(s.maxHp, s.hp + 25);
    },
  },
  {
    id: 'grand-origami',
    name: 'Grand Seal',
    kanji: '大折',
    tag: 'CREASE',
    description: '+35% base Snap damage and +20% katana damage. Pure lethal woodblock mastery.',
    maxStacks: 3,
    apply: (s) => {
      s.snapBaseDamage = Math.round(s.snapBaseDamage * 1.35);
      s.attackDamage = Math.round(s.attackDamage * 1.2);
    },
  },
];

export function rollUpgrades(
  takenCounts: Map<string, number>,
  count = 3
): UpgradeDef[] {
  const eligible = UPGRADE_POOL.filter(
    (u) => (takenCounts.get(u.id) ?? 0) < u.maxStacks
  );
  const copy = [...eligible];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}
