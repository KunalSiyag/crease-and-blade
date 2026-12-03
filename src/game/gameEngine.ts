import * as THREE from 'three';
import { SoundEngine } from '../audio/sound';
import { InputManager } from '../core/input';
import { clamp, damp, dist, pointToSegmentDistance } from '../core/math';
import type {
  CreaseSegment,
  GamePhase,
  GameSettings,
  HudSnapshot,
  PlayerStats,
  SealedPolygon,
  StoryBeat,
  UpgradeDef,
  WorldBounds,
} from '../core/types';
import { ModelBank } from '../render/models';
import { CinematicPostPipeline, type KineticBlurState } from '../render/postprocess';
import { createShrineEnvironmentMap } from '../render/shaders';
import { VfxManager } from '../render/vfx';
import {
  AdventureWorld25D,
  LANE_MAX_Z,
  LANE_MIN_Z,
  WORLD_MAX_X,
  WORLD_MIN_X,
} from '../render/world25d';
import { STORY_CHAPTERS, type ChapterDef } from './chapters';
import { CreaseSystem } from './creaseSystem';
import { EnemyManager } from './enemies';
import { HazardManager, ROAD_CHASMS } from './hazards';
import { PlayerController } from './player';
import { createBaseStats, rollUpgrades, UPGRADE_POOL } from './upgrades';

const LOAD_LABELS = [
  'Stretching Washi Parchment…',
  'Folding Origami Ronin…',
  'Sharpening Paper Cranes…',
  'Sculpting Folded Oni…',
  'Awakening Kuro-Oru Shogun…',
];

const CRANE_STORM_COST = 50;
const ULTIMATE_COST = 100;

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private envMap: THREE.Texture | null = null;
  private postProcess: CinematicPostPipeline;
  private impactPulse = 0;
  private blurImpulseX = 0;
  private blurImpulseY = 0;
  private blurRadial = 0;
  private smoothBlurX = 0;
  private smoothBlurY = 0;
  private projA = new THREE.Vector3();
  private projB = new THREE.Vector3();
  private parkourBadge: string | null = null;
  private parkourBadgeTimer = 0;

  public input: InputManager;
  public sound: SoundEngine;
  private models: ModelBank;
  private world: AdventureWorld25D;
  private hazards: HazardManager;
  private vfx: VfxManager;
  private creases: CreaseSystem;
  private player!: PlayerController;
  private enemies!: EnemyManager;

  // Game & Adventure Chapter state
  private phase: GamePhase = 'loading';
  private stats: PlayerStats = createBaseStats();
  private settings: GameSettings = this.loadInitialSettings();

  private chapterIdx = 0;
  private unlockedChapter = 5;
  private chapterEncounterState: 'travel' | 'fighting' | 'cleared' = 'travel';
  private activeChapter: ChapterDef = STORY_CHAPTERS[0];
  private activeStory: StoryBeat | null = null;
  private encounterElapsed = 0;
  private pendingSpawns: Array<{
    kind: 'crane' | 'oni' | 'talisman' | 'shogun';
    count: number;
    triggerAt: number;
    side: 'east' | 'west' | 'both';
    spawned: boolean;
  }> = [];

  private waveBanner: string | null = null;
  private waveBannerTimer = 0;
  private slowMoTimer = 0;

  // Pre-game carousel loader state
  private loadLoaded = 0;
  private loadTotal = 4;
  private loadLabel = LOAD_LABELS[0];
  private assetsReady = false;

  // Score & telemetry
  private score = 0;
  private combo = 0;
  private comboTimer = 0;
  private kills = 0;
  private snapsLanded = 0;
  private maxPolygonKills = 0;
  private runElapsed = 0;
  private upgradesTaken = new Map<string, number>();
  private offeredUpgrades: UpgradeDef[] = [];

  // Juice & rock-solid tethered 2.5D camera
  private hitStopTimer = 0;
  private shakeIntensity = 0;
  private orientationPaused = false;
  private camX = 1.6;
  private camZ = 0;
  private dioramaBreath = 0;

  private lastTime = 0;
  private rafId = 0;
  private onHudUpdate: (snap: HudSnapshot) => void;
  private hudEmitAccum = 0;
  private ready = false;

  constructor(
    canvas: HTMLCanvasElement,
    floatLayer: HTMLElement,
    onHudUpdate: (snap: HudSnapshot) => void
  ) {
    this.canvas = canvas;
    this.onHudUpdate = onHudUpdate;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    this.scene = new THREE.Scene();
    this.envMap = createShrineEnvironmentMap(this.renderer);
    this.scene.environment = this.envMap;
    this.camera = new THREE.PerspectiveCamera(
      37,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.5,
      165
    );
    this.camera.position.set(1.6, 8.15, 16.4);
    this.camera.lookAt(1.6, 1.35, -0.4);

    this.setupLighting();
    this.postProcess = new CinematicPostPipeline(
      this.renderer,
      this.scene,
      this.camera,
      window.innerWidth,
      Math.max(1, window.innerHeight)
    );

    this.sound = new SoundEngine();
    this.input = new InputManager(canvas, {
      onPauseToggle: () => this.togglePause(),
      onMuteToggle: () => this.updateSettings({ muted: !this.settings.muted }),
      onStoryAdvance: () => {
        if (this.phase === 'story') this.dismissStoryBeat();
      },
    });
    this.models = new ModelBank();
    this.world = new AdventureWorld25D(this.scene);
    this.hazards = new HazardManager(this.scene);
    this.vfx = new VfxManager(this.scene);
    this.vfx.setFloatingLayer(floatLayer);
    this.creases = new CreaseSystem();

    window.addEventListener('resize', () => this.onResize());
  }

  private setupLighting(): void {
    // Cool autumn sky + warm temple earth hemisphere (balanced with PMREM IBL so normal maps stay crisp)
    const hemi = new THREE.HemisphereLight(0xaec4dc, 0x6b543e, 0.62);
    this.scene.add(hemi);

    // Golden-hour afternoon sun casting crisp soft shadows across flagstones & shrines
    const sun = new THREE.DirectionalLight(0xffe1bc, 2.2);
    sun.position.set(15, 22, 13);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 76;
    const d = 24;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;

    // Cool atmospheric slate-blue backlight rim to carve metallic armor & blade edges
    const rim = new THREE.DirectionalLight(0x8fa9cc, 0.68);
    rim.position.set(-15, 11, -16);
    this.scene.add(rim);

    // Subtle warm bounce from the south road so front-facing character details stay readable
    const fill = new THREE.DirectionalLight(0xffd2a4, 0.25);
    fill.position.set(4, 4.5, 16);
    this.scene.add(fill);
  }

  public async init(): Promise<void> {
    this.emitHud();

    this.lastTime = performance.now();
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this.step(rawDt);
    };
    this.rafId = requestAnimationFrame(tick);

    await this.models.preloadAll((loaded, total) => {
      this.loadLoaded = loaded;
      this.loadTotal = total;
      this.loadLabel = LOAD_LABELS[Math.min(loaded, LOAD_LABELS.length - 1)];
      this.emitHud();
    });

    this.player = new PlayerController(this.scene, this.models, this.stats);
    this.enemies = new EnemyManager(this.scene, this.models, this.vfx);
    this.wireCombatEvents();

    this.player.reset(this.stats, 2.2, 0.4);
    this.player.yaw = 0.72;
    this.player.visual.root.rotation.y = 0.72;

    this.ready = true;
    this.assetsReady = true;
    this.loadLabel = 'Shrine Ready — Enter When Prepared';
    this.emitHud();
  }

  public enterTitleMenu(): void {
    if (!this.assetsReady) return;
    this.sound.unlock();
    this.sound.playUpgradeChime();
    this.vfx.clearAll();
    this.creases.clear();
    this.enemies?.clearAll();
    this.world.setEncounterGates(0, 10, false);
    if (this.player) {
      this.player.reset(this.stats, 2.2, 0.4);
      this.player.yaw = 0.72;
      this.player.visual.root.rotation.y = 0.72;
    }
    this.phase = 'title';
    this.emitHud();
  }

  private loadInitialSettings(): GameSettings {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const defaults: GameSettings = {
      muted: false,
      screenShake: !prefersReduced,
      hitStop: true,
      quality: 'high',
      reducedMotion: prefersReduced,
      leftHanded: false,
      highContrast: false,
      touchScale: 'normal',
      assistParry: false,
      alwaysShowTouch: false,
      haptics: true,
    };
    try {
      const raw = window.localStorage.getItem('crease_blade_settings_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<GameSettings>;
        return { ...defaults, ...parsed };
      }
    } catch {
      // Ignore storage access errors in sandboxed iframes/private browsing
    }
    return defaults;
  }

  private saveSettings(): void {
    try {
      window.localStorage.setItem('crease_blade_settings_v1', JSON.stringify(this.settings));
    } catch {
      // Ignore storage write errors
    }
  }

  private pulseHaptic(pattern: number | number[]): void {
    if (!this.settings.haptics) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore blocked vibration calls
      }
    }
  }

  private setParkourBadge(label: string, duration = 0.95): void {
    this.parkourBadge = label;
    this.parkourBadgeTimer = duration;
  }

  /** Project a 3D world impulse direction onto screen-space UV blur vector */
  private addKineticBlurWorld(
    wx: number,
    wy: number,
    wz: number,
    strength: number,
    radial = 0
  ): void {
    if (this.settings.reducedMotion || !this.ready) return;
    this.projA.set(this.player.x, this.player.y + 1.1, this.player.z).project(this.camera);
    this.projB
      .set(this.player.x + wx, this.player.y + 1.1 + wy, this.player.z + wz)
      .project(this.camera);
    let dx = (this.projB.x - this.projA.x) * 0.5;
    let dy = (this.projB.y - this.projA.y) * 0.5;
    const len = Math.hypot(dx, dy);
    if (len > 1e-4) {
      dx /= len;
      dy /= len;
      this.blurImpulseX = clamp(this.blurImpulseX + dx * strength, -0.036, 0.036);
      this.blurImpulseY = clamp(this.blurImpulseY + dy * strength, -0.028, 0.028);
    }
    if (radial > 0) {
      this.blurRadial = Math.max(this.blurRadial, clamp(radial, 0, 1));
    }
  }

  public updateSettings(patch: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...patch };
    if (patch.reducedMotion === true) {
      this.settings.screenShake = false;
      this.blurImpulseX = 0;
      this.blurImpulseY = 0;
      this.blurRadial = 0;
    }
    if (patch.muted !== undefined && this.sound.muted !== patch.muted) {
      this.sound.toggleMute();
    }
    if (patch.quality !== undefined) {
      const pr = patch.quality === 'high' ? Math.min(window.devicePixelRatio || 1, 2) : 1.0;
      this.renderer.setPixelRatio(pr);
      this.renderer.shadowMap.enabled = patch.quality === 'high';
      this.postProcess.setEnabled(patch.quality === 'high');
      this.postProcess.setSize(window.innerWidth, Math.max(1, window.innerHeight), pr);
    }
    this.saveSettings();
    this.emitHud();
  }

  public startAdventure(startChapterNumber = 1): void {
    this.sound.unlock();
    this.stats = createBaseStats();
    this.score = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.kills = 0;
    this.snapsLanded = 0;
    this.maxPolygonKills = 0;
    this.runElapsed = 0;
    this.slowMoTimer = 0;
    this.upgradesTaken.clear();
    this.offeredUpgrades = [];

    const chapIdx = clamp(startChapterNumber - 1, 0, STORY_CHAPTERS.length - 1);
    if (chapIdx > 0) {
      const bonusScrolls = rollUpgrades(this.upgradesTaken, Math.min(chapIdx, 3));
      for (const s of bonusScrolls) {
        s.apply(this.stats);
        this.upgradesTaken.set(s.id, 1);
      }
    }

    this.vfx.clearAll();
    this.creases.clear();
    this.enemies.clearAll();
    this.input.clearBuffers();

    this.chapterIdx = chapIdx;
    this.activeChapter = STORY_CHAPTERS[chapIdx];
    this.chapterEncounterState = 'travel';
    this.encounterElapsed = 0;
    this.world.setEncounterGates(this.activeChapter.arenaMinX, this.activeChapter.arenaMaxX, false);

    this.player.reset(this.stats, this.activeChapter.startX, 0.25);
    this.camX = this.activeChapter.startX + 1.4;
    this.camZ = 0;

    this.activeStory = this.activeChapter.storyBeat;
    this.phase = 'story';
    this.sound.playWaveStart(this.activeChapter.isBoss);
    this.emitHud();
  }

  public dismissStoryBeat(): void {
    if (this.phase !== 'story') return;
    this.sound.unlock();
    this.sound.playSlash(0);
    this.activeStory = null;
    this.phase = 'playing';
    this.input.clearBuffers();

    if (this.chapterEncounterState === 'travel' && this.player.x >= this.activeChapter.triggerX - 0.5) {
      this.beginChapterEncounter();
    } else {
      this.waveBanner = `${this.activeChapter.title} · ${this.activeChapter.subtitle}`;
      this.waveBannerTimer = 3.0;
    }
    this.emitHud();
  }

  public chooseUpgrade(upgradeId: string): void {
    if (this.phase !== 'upgrading') return;
    const def = this.offeredUpgrades.find((u) => u.id === upgradeId);
    if (!def) return;
    def.apply(this.stats);
    this.upgradesTaken.set(def.id, (this.upgradesTaken.get(def.id) ?? 0) + 1);
    this.sound.playUpgradeChime();
    this.offeredUpgrades = [];

    if (this.chapterIdx + 1 < STORY_CHAPTERS.length) {
      this.chapterIdx += 1;
      this.activeChapter = STORY_CHAPTERS[this.chapterIdx];
      this.chapterEncounterState = 'travel';
      this.encounterElapsed = 0;
    }
    this.world.setEncounterGates(this.activeChapter.arenaMinX, this.activeChapter.arenaMaxX, false);
    this.waveBanner = `SEAL BROKEN — WALL-SPRINT EAST TO ${this.activeChapter.title}`;
    this.waveBannerTimer = 3.2;

    this.phase = 'playing';
    this.input.clearBuffers();
    this.emitHud();
  }

  public setOrientationPaused(paused: boolean): void {
    this.orientationPaused = paused;
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.emitHud();
    }
  }

  private gainSpirit(amount: number): void {
    this.stats.spirit = Math.min(
      this.stats.maxSpirit,
      this.stats.spirit + amount * this.stats.spiritGainMul
    );
  }

  /** [R] Crimson Crane Storm (50 Ink Spirit): unleash 5 homing origami cranes! */
  public triggerCraneStorm(): boolean {
    if (this.stats.spirit < CRANE_STORM_COST || this.phase !== 'playing') return false;
    this.stats.spirit -= CRANE_STORM_COST;
    this.sound.playUpgradeChime();
    this.sound.playSlash(2);
    this.player.triggerSnapFlourish();
    this.vfx.spawnShockRing(this.player.x, this.player.z, 0.4, 3.6, 0xff4234, 0.36);
    this.vfx.spawnFloatingText(this.player.x, this.player.y + 2.5, this.player.z, 'CRANE STORM!', {
      critical: true,
    });
    for (let i = 0; i < 5; i++) {
      const ang = this.player.yaw + ((i - 2) * 0.45);
      this.vfx.spawnHomingCrane(
        this.player.x,
        this.player.z,
        ang,
        Math.round(this.stats.attackDamage * 1.45)
      );
    }
    this.emitHud();
    return true;
  }

  /** [F] Thousand-Fold Flash Ultimate (100 Ink Spirit): slow-mo storm of 6 feathered slashes! */
  public triggerThousandFoldUltimate(): boolean {
    if (this.stats.spirit < ULTIMATE_COST || this.phase !== 'playing') return false;
    this.stats.spirit = 0;
    this.slowMoTimer = 0.55;
    this.player.invulnTimer = Math.max(this.player.invulnTimer, 0.9);
    this.player.triggerSnapFlourish();
    this.sound.playSnap(true, 4);

    // Clear hostile ink projectiles & bloom massive crimson Enso wave!
    this.enemies.destroyAllHostileProjectiles();
    this.triggerImpactPulse(1.0);
    this.vfx.spawnShockRing(this.player.x, this.player.z, 0.8, 9.6, 0xff2c22, 0.55);
    this.vfx.spawnInkDecal(this.player.x, this.player.z, { variant: 'crimson', scale: 3.8, opacity: 0.78 });
    this.vfx.spawnInkDecal(this.player.x + 0.9, this.player.z - 0.4, { variant: 'slash', scale: 3.0 });
    this.vfx.spawnInkDecal(this.player.x - 0.9, this.player.z + 0.4, { variant: 'slash', scale: 3.0 });
    this.vfx.spawnFloatingText(this.player.x, this.player.y + 2.8, this.player.z, 'THOUSAND-FOLD FLASH!', {
      critical: true,
    });

    // Spawn 6 sweeping soft feathered katana crescents radiating in every direction!
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      this.vfx.spawnSlashArc(
        this.player.x + Math.sin(ang) * 1.1,
        this.player.z + Math.cos(ang) * 1.1,
        ang,
        4.6,
        i % 3,
        i % 2 === 0 ? 0xff3b2d : 0xd9251e
      );
    }

    const ultDmg = Math.round(this.stats.attackDamage * 3.8);
    for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies.enemies[i];
      if (dist(this.player.x, this.player.z, e.x, e.z) <= 10.5) {
        this.vfx.spawnSnapSliceBurst(e.x, e.z, true);
        const killed = this.enemies.damageEnemy(e, ultDmg, 0, 0, {
          critical: true,
          stun: 0.9,
          bleedDps: Math.max(14, this.stats.bleedDps),
        });
        this.bumpCombo();
        if (killed) this.onEnemyKilled(Math.round(e.scoreValue * 1.5), { x: e.x, z: e.z, crimson: true });
      }
    }

    if (this.settings.screenShake) this.shakeIntensity = Math.max(this.shakeIntensity, 0.62);
    this.emitHud();
    return true;
  }

  private getCurrentBounds(): WorldBounds {
    if (this.chapterEncounterState === 'fighting') {
      return {
        minX: this.activeChapter.arenaMinX,
        maxX: this.activeChapter.arenaMaxX,
        minZ: LANE_MIN_Z,
        maxZ: LANE_MAX_Z,
      };
    }
    return {
      minX: WORLD_MIN_X,
      maxX: WORLD_MAX_X,
      minZ: LANE_MIN_Z,
      maxZ: LANE_MAX_Z,
    };
  }

  private getWaveScale(): number {
    return 1 + this.chapterIdx * 0.2;
  }

  private beginChapterEncounter(): void {
    this.chapterEncounterState = 'fighting';
    this.encounterElapsed = 0;
    this.world.setEncounterGates(this.activeChapter.arenaMinX, this.activeChapter.arenaMaxX, true);

    this.pendingSpawns = this.activeChapter.groups.map((g) => ({
      kind: g.kind,
      count: g.count,
      triggerAt: g.delay,
      side: g.side,
      spawned: false,
    }));

    if (this.stats.paperGuardPerWave > 0) {
      this.stats.paperGuardActive = true;
    }

    this.waveBanner = `${this.activeChapter.title} — ${this.activeChapter.subtitle}`;
    this.waveBannerTimer = 3.0;
    this.sound.playWaveStart(this.activeChapter.isBoss);
    this.emitHud();
  }

  private wireCombatEvents(): void {
    this.player.onSlashStrike = (ev) => {
      this.sound.playSlash(ev.comboStep);
      this.vfx.spawnSlashArc(ev.x, ev.z, ev.yaw, ev.range, ev.comboStep);

      // Directional kinetic motion blur aligned with the katana blade sweep!
      const fwdX = Math.sin(ev.yaw);
      const fwdZ = Math.cos(ev.yaw);
      const tanSign = ev.comboStep === 1 ? -1 : 1;
      const sweepX = Math.cos(ev.yaw) * tanSign * 0.85 + fwdX * 0.55;
      const sweepZ = -Math.sin(ev.yaw) * tanSign * 0.85 + fwdZ * 0.55;
      this.addKineticBlurWorld(
        sweepX,
        ev.comboStep === 0 ? -0.2 : 0.18,
        sweepZ,
        ev.comboStep === 2 ? 0.025 : ev.fromSlide ? 0.022 : 0.015,
        ev.comboStep === 2 ? 0.34 : 0.10
      );
      if (ev.fromSlide) {
        this.vfx.spawnFloatingText(ev.x, ev.y + 2.2, ev.z, 'SLIDE-CUT!', { critical: true });
      }
      this.pulseHaptic(ev.comboStep === 2 ? 16 : 8);

      if (ev.comboStep === 2 && this.stats.comboFinisherCrease) {
        const perpX = Math.cos(ev.yaw) * 2.5;
        const perpZ = -Math.sin(ev.yaw) * 2.5;
        const cx = ev.x + Math.sin(ev.yaw) * 1.8;
        const cz = ev.z + Math.cos(ev.yaw) * 1.8;
        this.creases.addCrease(cx - perpX, cz - perpZ, cx + perpX, cz + perpZ, this.stats.maxCreases);
        this.vfx.syncCreases(this.creases.segments, this.creases.sealed, this.creases.previewClosing);
      }

      let hits = 0;

      for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies.enemies[i];
        const dx = e.x - ev.x;
        const dz = e.z - ev.z;
        const d = Math.hypot(dx, dz);
        if (d > ev.range + e.radius) continue;

        const dot = d > 0.01 ? (dx * fwdX + dz * fwdZ) / d : 1;
        const ang = Math.acos(clamp(dot, -1, 1));
        if (d < 1.35 + e.radius || ang <= ev.arcHalfAngle) {
          hits++;
          const kbDirX = d > 0.01 ? dx / d : fwdX;
          const kbDirZ = d > 0.01 ? dz / d : fwdZ;
          const killed = this.enemies.damageEnemy(
            e,
            ev.damage,
            kbDirX * ev.knockback,
            kbDirZ * ev.knockback,
            { critical: ev.comboStep === 2 || Boolean(ev.isAerial) }
          );
          this.vfx.spawnPaperShards(e.x, 1.1, e.z, ev.comboStep === 2 ? 12 : 6, false);
          this.gainSpirit(7);
          this.bumpCombo();
          if (ev.comboStep === 2) {
            this.vfx.spawnInkDecal(e.x, e.z, { variant: 'slash', scale: 1.55, rotY: ev.yaw, opacity: 0.52 });
          }
          if (killed) this.onEnemyKilled(e.scoreValue, { x: e.x, z: e.z, crimson: ev.comboStep === 2 });
        }
      }

      if (hits > 0) {
        this.sound.playHit(ev.comboStep === 2);
        if (this.settings.hitStop) {
          this.hitStopTimer = Math.max(this.hitStopTimer, ev.comboStep === 2 ? 0.042 : 0.022);
        }
        if (this.settings.screenShake) {
          this.shakeIntensity = Math.max(this.shakeIntensity, ev.comboStep === 2 ? 0.32 : 0.14);
        }
      }
    };

    // Crashing Origami Plunge Slam (S + LMB in mid-air!)
    this.player.onPlungeImpact = (px, pz, damage) => {
      this.sound.playTaikoSlam();
      this.sound.playSlash(2);
      this.triggerImpactPulse(0.54);
      this.vfx.spawnShockRing(px, pz, 0.5, 4.1, 0xff3b2d, 0.38);
      this.vfx.spawnSlashArc(px, pz, this.player.yaw, 3.6, 2, 0xff3b2d);
      this.vfx.spawnInkDecal(px, pz, { variant: 'sumi', scale: 2.6, opacity: 0.72 });
      this.vfx.spawnInkDecal(px, pz, { variant: 'slash', scale: 2.3, rotY: this.player.yaw, opacity: 0.58 });
      this.vfx.spawnPaperShards(px, 0.4, pz, 20, true);
      if (this.settings.screenShake) this.shakeIntensity = Math.max(this.shakeIntensity, 0.42);

      for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies.enemies[i];
        const d = dist(px, pz, e.x, e.z);
        if (d <= 3.8 + e.radius) {
          const dx = e.x - px;
          const dz = e.z - pz;
          const len = Math.max(0.01, Math.hypot(dx, dz));
          const killed = this.enemies.damageEnemy(e, damage, (dx / len) * 9, (dz / len) * 9, {
            critical: true,
            stun: 0.55,
          });
          this.gainSpirit(10);
          this.bumpCombo();
          if (killed) this.onEnemyKilled(e.scoreValue, { x: e.x, z: e.z, crimson: true });
        }
      }
    };

    this.player.onDashFinish = (ev) => {
      // Only etch floor creases when grounded (air-dashes cross chasms cleanly!)
      if (ev.grounded) {
        this.creases.addCrease(ev.startX, ev.startZ, ev.endX, ev.endZ, this.stats.maxCreases);
        this.vfx.syncCreases(this.creases.segments, this.creases.sealed, this.creases.previewClosing);
      }
      this.emitHud();
    };

    this.player.onDashGhost = (x, _y, z, yaw) => {
      this.vfx.spawnDashGhost(x, z, yaw);
    };

    this.player.onJumpEffect = (x, y, z, isDouble) => {
      this.sound.playDash(isDouble ? 2 : 0);
      this.vfx.spawnShockRing(x, z, 0.2, isDouble ? 1.7 : 1.15, isDouble ? 0xff4c3d : 0xf4ead6, 0.24);
      this.vfx.spawnPaperShards(x, Math.max(0.2, y), z, isDouble ? 10 : 5, isDouble);
    };

    this.player.onWallSprintTick = (x, y, z) => {
      this.vfx.spawnPaperShards(x, y, z - 0.25, 3, true);
      this.vfx.spawnKineticStreak(
        x,
        y,
        z - 0.15,
        this.player.vx,
        0,
        0,
        1.9,
        0.2,
        0xf5be4f,
        0.16
      );
    };

    // Kinetic Slide (C / Ctrl / Touch SLIDE)
    this.player.onSlideStart = (x, y, z, dirX, dirZ) => {
      this.sound.playSlide();
      this.vfx.spawnSlideSmear(x, y, z, dirX, dirZ);
      this.vfx.spawnShockRing(x, z, 0.2, 1.45, 0xe84836, 0.24);
      this.addKineticBlurWorld(dirX, 0, dirZ, 0.013, 0.10);
      this.setParkourBadge('KINETIC SLIDE', 0.85);
      this.pulseHaptic(12);
    };

    this.player.onSlideTick = (x, y, z, dirX, dirZ) => {
      this.vfx.spawnSlideSmear(x, y, z, dirX, dirZ);
      this.addKineticBlurWorld(dirX, 0, dirZ, 0.005, 0.03);
    };

    // Parkour Slide-Vault Super-Jump!
    this.player.onSlideVault = (x, y, z, dirX, dirZ) => {
      this.sound.playDash(1);
      this.sound.playKick(false);
      this.vfx.spawnShockRing(x, z, 0.25, 2.2, 0xf2b544, 0.28);
      this.vfx.spawnKineticStreak(x, y + 0.5, z, dirX, 0.8, dirZ, 3.0, 0.34, 0xffd268, 0.24);
      this.vfx.spawnPaperShards(x, y + 0.25, z, 10, true);
      this.vfx.spawnFloatingText(x, y + 2.2, z, 'SLIDE-VAULT!', { heal: true });
      this.addKineticBlurWorld(dirX, 0.72, dirZ, 0.024, 0.22);
      this.setParkourBadge('SLIDE-VAULT', 1.0);
      this.pulseHaptic(14);
    };

    // Parkour Wall-Kick Jump (off shrine walls, railings, or arena seal gates!)
    this.player.onWallKick = (x, y, z, reboundX, reboundZ) => {
      this.sound.playKick(true);
      this.vfx.spawnWallKickBurst(x, y, z, reboundX, reboundZ);
      this.vfx.spawnFloatingText(x, y + 2.1, z, 'WALL-KICK!', { heal: true });
      this.gainSpirit(6);
      this.addKineticBlurWorld(reboundX, 0.88, reboundZ, 0.026, 0.26);
      this.setParkourBadge('WALL-KICK', 1.05);
      this.pulseHaptic(18);
    };

    // Enemy Vault-Kick (kick off an enemy's chest/head to launch high into the air!)
    this.player.onEnemyVaultKick = (ev) => {
      this.sound.playKick(true);
      this.vfx.spawnKickBurst(ev.x, ev.y, ev.z, ev.yaw, false, 0xffc84a);
      this.vfx.spawnFloatingText(ev.x, ev.y + 2.5, ev.z, 'ENEMY VAULT!', { critical: true });
      this.addKineticBlurWorld(-Math.sin(ev.yaw), 1.1, -Math.cos(ev.yaw), 0.026, 0.36);
      this.triggerImpactPulse(0.36);
      this.setParkourBadge('ENEMY VAULT', 1.15);
      this.pulseHaptic([14, 20, 18]);

      const target = this.enemies.enemies.find((e) => e.id === ev.targetEnemyId);
      if (target) {
        const dx = target.x - ev.x;
        const dz = target.z - ev.z;
        const len = Math.max(0.01, Math.hypot(dx, dz));
        const killed = this.enemies.damageEnemy(
          target,
          ev.damage,
          (dx / len) * ev.knockback,
          (dz / len) * ev.knockback,
          { critical: true, stun: 1.0 }
        );
        this.vfx.spawnPaperShards(target.x, 1.35, target.z, 12, true);
        this.gainSpirit(12);
        this.bumpCombo();
        if (this.settings.hitStop) this.hitStopTimer = Math.max(this.hitStopTimer, 0.036);
        if (this.settings.screenShake) this.shakeIntensity = Math.max(this.shakeIntensity, 0.24);
        if (killed) this.onEnemyKilled(target.scoreValue, { x: target.x, z: target.z, crimson: true });
      }
    };

    // Grounded Shinobi Roundhouse / Push Kick (heavy knockback + guard break!)
    this.player.onShinobiKick = (ev) => {
      this.sound.playKick(false);
      this.vfx.spawnKickBurst(ev.x, ev.y, ev.z, ev.yaw, false, 0xf2b544);
      const fwdX = Math.sin(ev.yaw);
      const fwdZ = Math.cos(ev.yaw);
      this.addKineticBlurWorld(fwdX, 0.1, fwdZ, 0.021, 0.18);
      this.setParkourBadge('SHINOBI KICK', 0.8);

      let hits = 0;
      for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies.enemies[i];
        const dx = e.x - ev.x;
        const dz = e.z - ev.z;
        const d = Math.hypot(dx, dz);
        if (d > ev.range + e.radius) continue;
        const dot = d > 0.01 ? (dx * fwdX + dz * fwdZ) / d : 1;
        if (d < 1.2 + e.radius || dot >= 0.25) {
          hits++;
          const kx = (d > 0.01 ? dx / d : fwdX) * ev.knockback;
          const kz = (d > 0.01 ? dz / d : fwdZ) * ev.knockback;
          const killed = this.enemies.damageEnemy(e, ev.damage, kx, kz, { stun: 0.88 });
          this.vfx.spawnPaperShards(e.x, 1.05, e.z, 9, false);
          this.gainSpirit(9);
          this.bumpCombo();
          if (killed) this.onEnemyKilled(e.scoreValue, { x: e.x, z: e.z });
        }
      }
      if (hits > 0) {
        this.sound.playKick(true);
        this.vfx.spawnFloatingText(ev.x + fwdX * 1.1, ev.y + 2.2, ev.z + fwdZ * 1.1, 'STAGGER KICK!', {
          heal: true,
        });
        this.triggerImpactPulse(0.26);
        this.pulseHaptic(18);
        if (this.settings.hitStop) this.hitStopTimer = Math.max(this.hitStopTimer, 0.032);
        if (this.settings.screenShake) this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);
      }
    };

    // Air Dive-Kick launch & flight streaks
    this.player.onDiveKickStart = (x, y, z, dirX, dirZ) => {
      this.sound.playKick(false);
      this.vfx.spawnKickBurst(x, y, z, Math.atan2(dirX, dirZ), true, 0xff5a36);
      this.addKineticBlurWorld(dirX, -0.78, dirZ, 0.028, 0.28);
      this.setParkourBadge('DIVE-KICK', 0.95);
      this.pulseHaptic(14);
    };

    this.player.onDiveKickTick = (x, y, z, dirX, dirZ) => {
      this.vfx.spawnKineticStreak(x, y + 0.4, z, dirX, -0.82, dirZ, 2.3, 0.28, 0xff7038, 0.16);
      this.addKineticBlurWorld(dirX, -0.78, dirZ, 0.016, 0.12);
    };

    this.player.onParryStart = () => {
      this.sound.playSlash(1);
    };

    this.player.onParryDeflect = (fx, fz) => {
      this.sound.playUpgradeChime();
      this.gainSpirit(22);
      this.triggerImpactPulse(0.62);
      this.vfx.spawnShockRing(this.player.x, this.player.z, 0.4, 3.2, 0xf2b544, 0.34);
      this.vfx.spawnPaperShards(this.player.x, 1.2, this.player.z, 16, true);
      this.vfx.spawnFloatingText(this.player.x, 2.5, this.player.z, 'PARRY!', { heal: true });
      if (this.settings.hitStop) this.hitStopTimer = Math.max(this.hitStopTimer, 0.055);
      // Stun nearby attacking enemy
      for (const e of this.enemies.enemies) {
        if (dist(e.x, e.z, fx, fz) < 2.2) {
          this.enemies.stunEnemy(e, 1.15);
        }
      }
    };

    this.player.onChasmFall = (damage) => {
      this.sound.playPlayerHurt();
      this.stats.hp = Math.max(1, this.stats.hp - damage);
      this.vfx.spawnShockRing(this.player.x, this.player.z, 0.3, 2.0, 0x261e1a, 0.3);
      this.vfx.spawnFloatingText(this.player.x, 2.4, this.player.z, `-${damage} CHASM`, { critical: true });
      this.emitHud();
    };

    this.enemies.onPlayerHit = (damage, fx, fz, attacker) => {
      const outcome = this.player.takeDamage(damage, fx, fz);
      if (outcome === 'parried') {
        if (attacker) this.enemies.stunEnemy(attacker, 1.25);
      } else if (outcome === 'blocked') {
        this.sound.playUpgradeChime();
        this.vfx.spawnShockRing(this.player.x, this.player.z, 0.5, 2.8, 0xfff0dc, 0.3);
        this.vfx.spawnFloatingText(this.player.x, 2.2, this.player.z, 'WARD!', { heal: true });
      } else if (outcome === 'hit' || outcome === 'dead') {
        this.sound.playPlayerHurt();
        if (this.settings.screenShake) this.shakeIntensity = Math.max(this.shakeIntensity, 0.44);
        if (this.settings.hitStop) this.hitStopTimer = Math.max(this.hitStopTimer, 0.045);
        this.combo = 0;
        this.vfx.spawnFloatingText(this.player.x, 2.2, this.player.z, `-${damage}`, { critical: true });
        if (outcome === 'dead') {
          this.phase = 'gameover';
          this.input.clearBuffers();
        }
      }
      this.emitHud();
    };

    this.enemies.onProjectileParried = (px, pz) => {
      this.sound.playUpgradeChime();
      this.gainSpirit(18);
      this.vfx.spawnShockRing(px, pz, 0.3, 2.5, 0xf2b544, 0.28);
      this.vfx.spawnFloatingText(px, 2.4, pz, 'REFLECT!', { heal: true });
      if (this.settings.hitStop) this.hitStopTimer = Math.max(this.hitStopTimer, 0.04);
    };

    this.enemies.onReflectedOrbKill = (scoreVal) => {
      this.bumpCombo();
      this.onEnemyKilled(Math.round(scoreVal * 1.4));
    };

    this.enemies.onTaikoSlam = () => {
      this.sound.playTaikoSlam();
      if (this.settings.screenShake) this.shakeIntensity = Math.max(this.shakeIntensity, 0.36);
    };

    this.enemies.onSummonRequested = (kind, sx, sz) => {
      if (this.phase === 'playing') {
        this.enemies.spawn(kind, this.getWaveScale(), { x: sx, z: sz }, this.getCurrentBounds());
      }
    };
  }

  private executeSnap(
    overrideSegs?: CreaseSegment[],
    overrideSeal?: SealedPolygon | null,
    damageMultiplier = 1.0,
    isEcho = false
  ): boolean {
    let segs: CreaseSegment[];
    let seal: SealedPolygon | null;

    if (overrideSegs) {
      segs = overrideSegs;
      seal = overrideSeal ?? null;
    } else {
      if (this.creases.segments.length === 0 || this.player.snapCooldown > 0) return false;
      this.player.snapCooldown = 0.28;
      this.player.triggerSnapFlourish();
      const consumed = this.creases.consumeForSnap(this.stats.echoFoldRatio);
      segs = consumed.segments;
      seal = consumed.sealed;
      this.vfx.syncCreases([], null, null);
    }

    let totalHits = 0;
    let polygonHits = 0;
    let polygonKills = 0;

    for (const s of segs) {
      const mx = (s.ax + s.bx) * 0.5;
      const mz = (s.az + s.bz) * 0.5;
      this.vfx.spawnShockRing(mx, mz, 0.3, 2.0, isEcho ? 0xfff0dc : 0xff3b2d, 0.26);
    }
    if (seal) {
      this.vfx.spawnShockRing(
        seal.centroid.x,
        seal.centroid.z,
        0.55,
        Math.min(7.2, Math.sqrt(seal.area) * 1.15),
        isEcho ? 0xfff5eb : 0xff2c22,
        0.4
      );
      if (!isEcho) {
        this.vfx.spawnInkDecal(seal.centroid.x, seal.centroid.z, {
          variant: 'crimson',
          scale: Math.min(3.6, Math.max(2.1, Math.sqrt(seal.area) * 0.62)),
          opacity: 0.74,
        });
      }
    }

    for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies.enemies[i];
      const check = this.creases.evaluatePoint(e.x, e.z, e.radius, this.stats, segs, seal);
      if (!check.hit) continue;

      totalHits++;
      const isCrit = check.insidePolygon;
      if (isCrit) polygonHits++;

      const dmg = Math.round(
        this.stats.snapBaseDamage *
          (isCrit ? this.stats.snapPolygonMul : 1.0) *
          damageMultiplier
      );

      let kx = 0;
      let kz = 0;
      if (seal && isCrit) {
        kx = (seal.centroid.x - e.x) * 2.2;
        kz = (seal.centroid.z - e.z) * 2.2;
      }

      this.vfx.spawnSnapSliceBurst(e.x, e.z, isCrit);
      const killed = this.enemies.damageEnemy(e, dmg, kx, kz, {
        critical: isCrit,
        stun: isCrit ? 0.45 : 0.15,
        bleedDps: this.stats.bleedDps,
      });

      if (!isEcho && this.stats.crimsonCranesPerHit > 0) {
        for (let c = 0; c < this.stats.crimsonCranesPerHit; c++) {
          const ang = (c / this.stats.crimsonCranesPerHit) * Math.PI * 2 + Math.random() * 0.6;
          this.vfx.spawnHomingCrane(e.x, e.z, ang, Math.round(this.stats.attackDamage * 0.85));
        }
      }

      this.gainSpirit(isCrit ? 14 : 8);
      this.bumpCombo();
      if (killed) {
        this.onEnemyKilled(Math.round(e.scoreValue * (isCrit ? 1.5 : 1.15)), { x: e.x, z: e.z, crimson: isCrit });
        if (isCrit) polygonKills++;
      }
    }

    if (!isEcho && this.stats.snapHealOnMulti > 0 && polygonHits >= 2) {
      const heal = Math.min(this.stats.maxHp - this.stats.hp, this.stats.snapHealOnMulti);
      if (heal > 0) {
        this.stats.hp += heal;
        this.vfx.spawnFloatingText(this.player.x, 2.3, this.player.z, `+${heal} HP`, { heal: true });
      }
    }

    if (!isEcho) {
      this.snapsLanded++;
      this.maxPolygonKills = Math.max(this.maxPolygonKills, polygonKills);
    }

    this.sound.playSnap(Boolean(seal), totalHits);
    if (this.settings.hitStop) {
      this.hitStopTimer = Math.max(
        this.hitStopTimer,
        seal && totalHits > 0 ? 0.062 : totalHits > 0 ? 0.036 : 0.015
      );
    }
    if (seal && totalHits > 0) {
      this.triggerImpactPulse(0.75);
    } else if (totalHits > 0) {
      this.triggerImpactPulse(0.34);
    }
    if (this.settings.screenShake) {
      this.shakeIntensity = Math.max(
        this.shakeIntensity,
        seal && totalHits > 0 ? 0.54 : totalHits > 0 ? 0.28 : 0.12
      );
    }

    if (seal && totalHits > 0 && !isEcho) {
      this.vfx.spawnFloatingText(
        seal.centroid.x,
        3.6,
        seal.centroid.z,
        polygonHits >= 2 ? `SEALED FOLD ×${polygonHits}!` : 'SEALED SNAP!',
        { critical: true }
      );
    }

    this.emitHud();
    return true;
  }

  private bumpCombo(): void {
    this.combo += 1;
    this.comboTimer = 3.2;
  }

  private triggerImpactPulse(strength: number): void {
    this.impactPulse = Math.max(this.impactPulse, clamp(strength, 0, 1));
  }

  private computeKineticBlur(dt: number): KineticBlurState {
    if (this.settings.reducedMotion || !this.ready || this.phase !== 'playing') {
      this.smoothBlurX = damp(this.smoothBlurX, 0, 14, dt);
      this.smoothBlurY = damp(this.smoothBlurY, 0, 14, dt);
      this.blurRadial = damp(this.blurRadial, 0, 12, dt);
      return { dirX: 0, dirY: 0, radial: 0, focusU: 0.5, focusV: 0.45 };
    }

    // Project Ronin focus center & velocity into screen UV space
    this.projA.set(this.player.x, this.player.y + 1.1, this.player.z).project(this.camera);
    const focusU = clamp(this.projA.x * 0.5 + 0.5, 0.12, 0.88);
    const focusV = clamp(this.projA.y * 0.5 + 0.5, 0.15, 0.85);

    this.projB
      .set(
        this.player.x + this.player.vx * 0.12,
        this.player.y + 1.1 + this.player.vy * 0.08,
        this.player.z + this.player.vz * 0.12
      )
      .project(this.camera);

    const velU = (this.projB.x - this.projA.x) * 0.5;
    const velV = (this.projB.y - this.projA.y) * 0.5;
    const speed3D = Math.hypot(this.player.vx, this.player.vy * 0.6, this.player.vz);

    let velScale = 0;
    if (this.player.isSliding) velScale = 0.14;
    else if (this.player.isDashing) velScale = 0.19;
    else if (this.player.isDiveKicking) velScale = 0.18;
    else if (this.player.isWallRunning) velScale = 0.13;
    else if (speed3D > 6.4) velScale = clamp((speed3D - 6.4) / 18.0, 0, 0.07);

    const targetX = clamp(velU * velScale + this.blurImpulseX, -0.022, 0.022);
    const targetY = clamp(velV * velScale + this.blurImpulseY, -0.018, 0.018);

    this.smoothBlurX = damp(this.smoothBlurX, targetX, 18, dt);
    this.smoothBlurY = damp(this.smoothBlurY, targetY, 18, dt);
    this.blurImpulseX = damp(this.blurImpulseX, 0, 11.5, dt);
    this.blurImpulseY = damp(this.blurImpulseY, 0, 11.5, dt);
    this.blurRadial = damp(this.blurRadial, 0, 9.5, dt);

    return {
      dirX: this.smoothBlurX,
      dirY: this.smoothBlurY,
      radial: this.blurRadial,
      focusU,
      focusV,
    };
  }

  private renderScene(dt: number): void {
    const kinetic = this.computeKineticBlur(dt);
    this.postProcess.render(dt, this.impactPulse, kinetic);
  }

  private onEnemyKilled(
    basePoints: number,
    pos?: { x: number; z: number; crimson?: boolean }
  ): void {
    this.kills += 1;
    this.gainSpirit(10);
    const mult = 1 + Math.min(2.5, this.combo * 0.12);
    this.score += Math.round(basePoints * mult);
    this.sound.playKill();
    if (pos) {
      this.vfx.spawnInkDecal(pos.x, pos.z, {
        variant: pos.crimson ? 'crimson' : 'sumi',
        scale: pos.crimson ? 2.15 : 1.8,
      });
    }
  }

  private step(rawDt: number, skipRender = false): void {
    if (this.impactPulse > 0.001) {
      this.impactPulse = damp(this.impactPulse, 0, 6.8, rawDt);
    } else {
      this.impactPulse = 0;
    }

    if (this.phase === 'loading' || this.phase === 'title') {
      this.dioramaBreath += rawDt;
      const swayX = Math.sin(this.dioramaBreath * 0.42) * 0.45;
      const swayY = Math.cos(this.dioramaBreath * 0.35) * 0.16;

      this.camera.position.set(0.2 + swayX, 3.05 + swayY, 9.6);
      this.camera.lookAt(0.75, 1.55, -0.6);

      this.world.update(rawDt, 1.2);
      if (this.ready) this.player.visual.update(rawDt, 0, 0, 0);
      if (!skipRender) this.renderScene(rawDt);
      return;
    }

    if (this.phase !== 'playing' || this.orientationPaused) {
      this.world.update(rawDt, this.camX);
      if (this.ready) this.player.visual.update(rawDt * 0.5, 0, 0, 0);
      this.vfx.update(rawDt * 0.25, this.camera);
      if (!skipRender) this.renderScene(rawDt);
      return;
    }

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - rawDt);
      this.updateCamera(rawDt);
      if (!skipRender) this.renderScene(rawDt);
      return;
    }

    // Cinematic slow-motion during Thousand-Fold Flash Ultimate
    let dt = rawDt;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - rawDt);
      dt = rawDt * 0.36;
    }

    this.runElapsed += dt;
    this.sound.tickAmbient(dt, true);
    this.world.update(dt, this.camX);

    if (this.waveBannerTimer > 0) {
      this.waveBannerTimer -= rawDt;
      if (this.waveBannerTimer <= 0) this.waveBanner = null;
    }
    if (this.parkourBadgeTimer > 0) {
      this.parkourBadgeTimer -= rawDt;
      if (this.parkourBadgeTimer <= 0) this.parkourBadge = null;
    }
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }

    const bounds = this.getCurrentBounds();
    const assistWide = this.settings.assistParry;

    this.input.tickBuffers(dt);
    const move = this.input.getMoveVector();
    const aimWorld = this.input.updateAimWorld(this.camera);

    // Subtle soft auto-aim toward closest foe when playing on touch or with Assist enabled
    const resolveCombatAim = (): { x: number; z: number; useAim: boolean } => {
      if (this.input.hasPointer()) {
        return { x: aimWorld.x, z: aimWorld.z, useAim: true };
      }
      if (this.input.usingTouch || assistWide) {
        let nearest = null;
        let bestD = 5.2;
        for (const e of this.enemies.enemies) {
          const d = dist(this.player.x, this.player.z, e.x, e.z);
          if (d < bestD) {
            bestD = d;
            nearest = e;
          }
        }
        if (nearest) return { x: nearest.x, z: nearest.z, useAim: true };
      }
      return { x: aimWorld.x, z: aimWorld.z, useAim: false };
    };

    if (this.input.consumeUltimate()) {
      this.triggerThousandFoldUltimate();
    }
    if (this.input.consumeCranePower()) {
      this.triggerCraneStorm();
    }
    if (this.input.consumeParry()) {
      this.player.tryStartParry(assistWide);
    }
    if (this.input.consumeSnap()) {
      this.executeSnap();
    }
    if (this.input.consumeSlide()) {
      this.player.tryStartSlide(move.x, move.z, aimWorld.x, aimWorld.z);
    }
    if (this.input.consumeKick()) {
      this.player.tryKick(move.x, move.z, this.enemies.enemies, bounds, assistWide);
    }
    if (this.input.consumeJump()) {
      this.player.tryJumpOrWallSprint(
        move.x,
        move.z,
        this.hazards,
        bounds,
        this.enemies.enemies,
        assistWide
      );
    }
    if (this.input.consumeDash()) {
      if (this.player.tryStartDash(move.x, move.z, aimWorld.x, aimWorld.z)) {
        this.sound.playDash(this.creases.segments.length);
        this.addKineticBlurWorld(this.player.vx, 0, this.player.vz, 0.028, 0.20);
        this.pulseHaptic(12);
      }
    }
    if (this.input.consumeAttack()) {
      const ca = resolveCombatAim();
      this.player.tryStartAttack(ca.x, ca.z, ca.useAim, this.input.isDownHeld());
    }

    const { prevX, prevZ } = this.player.update(
      dt,
      move.x,
      move.z,
      aimWorld.x,
      aimWorld.z,
      this.input.hasPointer(),
      bounds,
      this.hazards
    );

    // Step Path Traps (Spikes, Spinning Saws, Crumble Slabs)
    this.hazards.update(dt, this.player, {
      onSpikeHitPlayer: (dmg, hx, hz) => this.enemies.onPlayerHit?.(dmg, hx, hz),
      onSawHitPlayer: (dmg, hx, hz) => this.enemies.onPlayerHit?.(dmg, hx, hz),
      onSawParried: (hx, hz) => {
        this.sound.playUpgradeChime();
        this.gainSpirit(18);
        this.vfx.spawnShockRing(hx, hz, 0.3, 2.4, 0xf2b544, 0.28);
        this.vfx.spawnFloatingText(hx, 2.2, hz, 'PARRY +18 SPIRIT!', { heal: true });
      },
      onCheckEnemiesOnSpikes: (sx, sz, hw, hd) => {
        for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
          const e = this.enemies.enemies[i];
          if (Math.abs(e.x - sx) < hw + e.radius * 0.5 && Math.abs(e.z - sz) < hd + e.radius * 0.5) {
            const killed = this.enemies.damageEnemy(e, 18, 0, 0);
            if (killed) this.onEnemyKilled(e.scoreValue);
          }
        }
      },
    });

    // Kinetic Slide low-sweep damage & stagger
    if (this.player.isSliding) {
      for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies.enemies[i];
        if (this.player.slideHitEnemyIds.has(e.id)) continue;
        if (dist(this.player.x, this.player.z, e.x, e.z) <= this.player.radius + e.radius + 0.55) {
          this.player.slideHitEnemyIds.add(e.id);
          this.sound.playKick(false);
          const dmg = Math.round(this.stats.attackDamage * 0.58);
          const killed = this.enemies.damageEnemy(
            e,
            dmg,
            this.player.vx * 0.42,
            this.player.vz * 0.42,
            { stun: 0.58 }
          );
          this.vfx.spawnPaperShards(e.x, 0.5, e.z, 7, false);
          this.vfx.spawnFloatingText(e.x, 1.8, e.z, 'SWEEP!', { heal: true });
          this.gainSpirit(6);
          this.bumpCombo();
          if (killed) this.onEnemyKilled(e.scoreValue, { x: e.x, z: e.z });
        }
      }
    }

    // Air Dive-Kick crashing impact + Ricochet Bounce-Up!
    if (this.player.isDiveKicking) {
      for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies.enemies[i];
        if (this.player.diveHitEnemyIds.has(e.id)) continue;
        if (dist(this.player.x, this.player.z, e.x, e.z) <= this.player.radius + e.radius + 0.72) {
          this.player.diveHitEnemyIds.add(e.id);
          this.sound.playKick(true);
          this.sound.playHit(true);
          const dmg = Math.round(this.stats.attackDamage * 1.48);
          const killed = this.enemies.damageEnemy(
            e,
            dmg,
            this.player.vx * 0.55,
            this.player.vz * 0.55,
            { critical: true, stun: 0.95 }
          );
          this.vfx.spawnKickBurst(e.x, 0.6, e.z, this.player.yaw, true, 0xff4632);
          this.vfx.spawnInkDecal(e.x, e.z, { variant: 'sumi', scale: 1.9, opacity: 0.68 });
          this.vfx.spawnFloatingText(e.x, 2.3, e.z, 'DIVE-KICK!', { critical: true });
          this.triggerImpactPulse(0.45);
          this.addKineticBlurWorld(-this.player.vx, 10, -this.player.vz, 0.024, 0.36);
          this.gainSpirit(14);
          this.bumpCombo();
          this.pulseHaptic([16, 18, 22]);
          if (this.settings.hitStop) this.hitStopTimer = Math.max(this.hitStopTimer, 0.044);
          if (this.settings.screenShake) this.shakeIntensity = Math.max(this.shakeIntensity, 0.30);
          if (killed) this.onEnemyKilled(e.scoreValue, { x: e.x, z: e.z, crimson: true });
          this.player.bounceFromDiveKick(e.x, e.z);
          break;
        }
      }
    }

    // Tempest Lunge dash damage
    if (this.player.isDashing && this.stats.dashDamage > 0) {
      for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies.enemies[i];
        if (this.player.dashHitEnemyIds.has(e.id)) continue;
        if (dist(this.player.x, this.player.z, e.x, e.z) <= this.player.radius + e.radius + 0.55) {
          this.player.dashHitEnemyIds.add(e.id);
          this.sound.playHit(false);
          const killed = this.enemies.damageEnemy(
            e,
            this.stats.dashDamage,
            this.player.vx * 0.2,
            this.player.vz * 0.2
          );
          this.vfx.spawnPaperShards(e.x, 1.0, e.z, 8, true);
          this.gainSpirit(8);
          this.bumpCombo();
          if (killed) this.onEnemyKilled(e.scoreValue);
        }
      }
    }

    // Razor Crossing crease cut
    if (this.stats.razorCrossingDamage > 0) {
      const crossed = this.creases.checkPlayerCrossing(prevX, prevZ, this.player.x, this.player.z);
      if (crossed) {
        this.sound.playSlash(2);
        this.vfx.spawnShockRing(this.player.x, this.player.z, 0.35, 2.4, 0xff543e, 0.28);
        for (let i = this.enemies.enemies.length - 1; i >= 0; i--) {
          const e = this.enemies.enemies[i];
          if (
            pointToSegmentDistance(e.x, e.z, crossed.ax, crossed.az, crossed.bx, crossed.bz) <=
            e.radius + 1.45
          ) {
            const killed = this.enemies.damageEnemy(e, this.stats.razorCrossingDamage, 0, 0);
            this.vfx.spawnPaperShards(e.x, 1.0, e.z, 7, true);
            this.bumpCombo();
            if (killed) this.onEnemyKilled(e.scoreValue);
          }
        }
      }
    }

    if (this.creases.update(dt)) {
      this.vfx.syncCreases(this.creases.segments, this.creases.sealed, this.creases.previewClosing);
    }
    for (let i = this.creases.echoQueue.length - 1; i >= 0; i--) {
      const echo = this.creases.echoQueue[i];
      echo.delay -= dt;
      if (echo.delay <= 0) {
        this.creases.echoQueue.splice(i, 1);
        this.executeSnap(echo.segments, echo.sealed, echo.ratio, true);
      }
    }

    this.updateHomingCranes(dt);
    this.enemies.update(
      dt,
      this.player.x,
      this.player.y,
      this.player.z,
      this.player.radius,
      this.player.isParrying,
      this.camera,
      bounds,
      (dead) => this.onEnemyKilled(dead.scoreValue, { x: dead.x, z: dead.z }),
      this.player.isSliding
    );
    this.updateChapterProgression(dt);

    this.vfx.update(dt, this.camera);
    this.updateCamera(rawDt);
    if (!skipRender) this.renderScene(rawDt);

    this.hudEmitAccum += rawDt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private updateHomingCranes(dt: number): void {
    for (let i = this.vfx.homingCranes.length - 1; i >= 0; i--) {
      const c = this.vfx.homingCranes[i];
      c.age += dt;
      if (c.age >= c.maxAge) {
        this.vfx.removeHomingCrane(i);
        continue;
      }
      let best = null;
      let bestD = Infinity;
      for (const e of this.enemies.enemies) {
        const d = dist(c.x, c.z, e.x, e.z);
        if (d < bestD) {
          bestD = d;
          best = e;
        }
      }
      if (best) {
        const dx = best.x - c.x;
        const dz = best.z - c.z;
        const d = Math.max(0.01, Math.hypot(dx, dz));
        const desiredVx = (dx / d) * 16.5;
        const desiredVz = (dz / d) * 16.5;
        c.vx = damp(c.vx, desiredVx, 9.5, dt);
        c.vz = damp(c.vz, desiredVz, 9.5, dt);
      }
      c.x += c.vx * dt;
      c.z += c.vz * dt;
      c.mesh.position.set(c.x, c.y + Math.sin(c.age * 16) * 0.12, c.z);
      c.mesh.rotation.y = Math.atan2(c.vx, c.vz);

      if (best && bestD <= best.radius + 0.65) {
        this.sound.playHit(false);
        const killed = this.enemies.damageEnemy(best, c.damage, c.vx * 0.15, c.vz * 0.15);
        this.vfx.spawnPaperShards(best.x, 1.1, best.z, 7, true);
        if (killed) this.onEnemyKilled(best.scoreValue, { x: best.x, z: best.z, crimson: true });
        this.vfx.removeHomingCrane(i);
      }
    }
  }

  private updateChapterProgression(dt: number): void {
    if (this.chapterEncounterState === 'travel') {
      if (this.player.x >= this.activeChapter.triggerX) {
        if (this.chapterIdx > 0 && !this.activeStory && this.encounterElapsed === 0) {
          this.encounterElapsed = 0.001;
          this.activeStory = this.activeChapter.storyBeat;
          this.phase = 'story';
          this.input.clearBuffers();
          this.sound.playWaveStart(this.activeChapter.isBoss);
          this.emitHud();
          return;
        }
        this.beginChapterEncounter();
      }
      return;
    }

    if (this.chapterEncounterState !== 'fighting') return;

    this.encounterElapsed += dt;
    let remainingToSpawn = 0;
    const bounds = this.getCurrentBounds();

    for (const grp of this.pendingSpawns) {
      if (!grp.spawned) {
        if (this.encounterElapsed >= grp.triggerAt) {
          grp.spawned = true;
          for (let k = 0; k < grp.count; k++) {
            const fromWest = grp.side === 'west' || (grp.side === 'both' && k % 2 === 1);
            const sx = fromWest
              ? bounds.minX + 1.2 + Math.random() * 1.4
              : bounds.maxX - 1.2 - Math.random() * 1.4;
            const sz = (Math.random() - 0.5) * 6.0;
            this.enemies.spawn(grp.kind, this.getWaveScale(), { x: sx, z: sz }, bounds);
          }
        } else {
          remainingToSpawn += grp.count;
        }
      }
    }

    if (remainingToSpawn === 0 && this.enemies.enemies.length === 0) {
      this.chapterEncounterState = 'cleared';
      this.encounterElapsed = 0;
      this.creases.clear();
      this.vfx.syncCreases([], null, null);
      this.sound.playUpgradeChime();

      this.vfx.spawnPaperShards(this.activeChapter.arenaMaxX, 1.8, 0, 32, true);
      this.world.setEncounterGates(this.activeChapter.arenaMinX, this.activeChapter.arenaMaxX, false);

      const heal = Math.min(this.stats.maxHp - this.stats.hp, 18);
      if (heal > 0) {
        this.stats.hp += heal;
        this.vfx.spawnFloatingText(this.player.x, 2.3, this.player.z, `+${heal} HP`, { heal: true });
      }

      if (this.chapterIdx >= STORY_CHAPTERS.length - 1) {
        this.phase = 'victory';
        this.emitHud();
        return;
      }

      this.offeredUpgrades = rollUpgrades(this.upgradesTaken, 3);
      if (this.offeredUpgrades.length === 0) {
        this.chapterIdx += 1;
        this.activeChapter = STORY_CHAPTERS[this.chapterIdx];
        this.chapterEncounterState = 'travel';
      } else {
        this.phase = 'upgrading';
      }
      this.emitHud();
    }
  }

  /**
   * Rock-solid 2.5D Tethered Camera:
   * High follow responsiveness + hard viewport tether so the Ronin can NEVER exit frame!
   */
  private updateCamera(dt: number): void {
    const aim = this.input.getAimWorld();
    const lookX = this.input.hasPointer() ? clamp((aim.x - this.player.x) * 0.08, -1.0, 1.0) : 0.65;
    const velLeadX = this.settings.reducedMotion ? 0 : clamp(this.player.vx * 0.13, -1.5, 1.65);

    let targetX =
      this.player.x + (this.chapterEncounterState === 'travel' ? 1.25 : 0.25) + lookX + velLeadX;
    targetX = clamp(targetX, WORLD_MIN_X + 5.8, WORLD_MAX_X - 5.2);

    this.camX = damp(this.camX, targetX, 10.5, dt);
    // HARD VIEWPORT TETHER: guarantees Ronin NEVER leaves the center 65% of the screen!
    this.camX = clamp(this.camX, this.player.x - 3.6, this.player.x + 3.6);

    const targetZ = clamp(this.player.z * 0.22, -0.85, 0.85);
    this.camZ = damp(this.camZ, targetZ, 8.5, dt);

    let sx = 0;
    let sy = 0;
    if (this.shakeIntensity > 0.005 && !this.settings.reducedMotion) {
      sx = (Math.random() - 0.5) * this.shakeIntensity;
      sy = (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = damp(this.shakeIntensity, 0, 16, dt);
    } else {
      this.shakeIntensity = 0;
    }

    this.sunLight.position.set(this.camX + 15, 22, 13);
    this.sunLight.target.position.set(this.camX, 0, 0);

    // Dynamic speed-linked FOV (widens smoothly on slides/dashes/wall-kicks, tightens on impact)
    const speedH = Math.hypot(this.player.vx, this.player.vz);
    const speedFovBoost = this.settings.reducedMotion
      ? 0
      : clamp((speedH - 5.5) * 0.24, 0, 2.35) + (this.player.isSliding ? 1.1 : 0);
    const impactZoom = this.settings.reducedMotion ? 0 : this.impactPulse * 1.9;
    const targetFov = 37 + speedFovBoost - impactZoom;
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = damp(this.camera.fov, targetFov, 11, dt);
      this.camera.updateProjectionMatrix();
    }

    const verticalLift = Math.max(0, this.player.y * 0.25);
    this.camera.position.set(this.camX + sx, 8.15 + verticalLift + sy, 16.4 + this.camZ);
    this.camera.lookAt(this.camX, 1.35 + verticalLift * 0.6, -0.35 + this.camZ * 0.5);
  }

  private getRemainingEnemyCount(): number {
    if (this.chapterEncounterState !== 'fighting') return 0;
    let pending = 0;
    for (const g of this.pendingSpawns) {
      if (!g.spawned) pending += g.count;
    }
    return this.enemies.enemies.length + pending;
  }

  public getSnapshot(): HudSnapshot {
    const boss = this.enemies?.getActiveBoss() ?? null;
    const takenList: Array<{ id: string; name: string; count: number }> = [];
    for (const [id, count] of this.upgradesTaken.entries()) {
      const def = UPGRADE_POOL.find((u) => u.id === id);
      if (def) takenList.push({ id, name: def.name, count });
    }

    const progress = this.ready
      ? clamp((this.player.x - WORLD_MIN_X) / (WORLD_MAX_X - WORLD_MIN_X), 0, 1)
      : 0;

    return {
      phase: this.phase,
      hp: Math.ceil(this.stats.hp),
      maxHp: this.stats.maxHp,
      spirit: Math.floor(this.stats.spirit),
      maxSpirit: this.stats.maxSpirit,
      shieldActive: this.stats.paperGuardActive,
      chapterIndex: this.activeChapter.index,
      totalChapters: STORY_CHAPTERS.length,
      chapterTitle: this.activeChapter.title,
      chapterSubtitle: this.activeChapter.subtitle,
      journeyProgress: progress,
      lockedInArena: this.chapterEncounterState === 'fighting',
      advanceEastPrompt: this.phase === 'playing' && this.chapterEncounterState === 'travel',
      hazardHint: this.ready && this.phase === 'playing' ? this.hazards.getNearbyHazardHint(this.player.x) : null,
      enemiesRemaining: this.ready ? this.getRemainingEnemyCount() : 0,
      score: this.score,
      combo: this.combo,
      comboTimer: this.comboTimer,
      kills: this.kills,
      snapsLanded: this.snapsLanded,
      maxPolygonKills: this.maxPolygonKills,
      dashCharges: this.stats.dashCharges,
      maxDashCharges: this.stats.maxDashCharges,
      dashRechargeFrac: this.ready ? this.player.getDashRechargeFraction() : 1,
      activeCreases: this.creases.segments.length,
      maxCreases: this.stats.maxCreases,
      polygonSealed: Boolean(this.creases.sealed),
      snapCooldownFrac: this.ready ? clamp(1 - this.player.snapCooldown / 0.28, 0, 1) : 1,
      parryCooldownFrac: this.ready ? this.player.getParryCooldownFraction() : 1,
      slideCooldownFrac: this.ready ? this.player.getSlideCooldownFraction() : 1,
      kickCooldownFrac: this.ready ? this.player.getKickCooldownFraction() : 1,
      isParrying: this.ready ? this.player.isParrying : false,
      isWallRunning: this.ready ? this.player.isWallRunning : false,
      isSliding: this.ready ? this.player.isSliding : false,
      isDiveKicking: this.ready ? this.player.isDiveKicking : false,
      wallKickReady: this.ready
        ? Boolean(this.player.getWallKickNormal(this.getCurrentBounds(), this.settings.assistParry))
        : false,
      enemyVaultReady: this.ready
        ? Boolean(this.player.findVaultEnemy(this.enemies.enemies, this.settings.assistParry))
        : false,
      parkourBadge: this.parkourBadge,
      craneStormReady: this.stats.spirit >= CRANE_STORM_COST,
      ultimateReady: this.stats.spirit >= ULTIMATE_COST,
      bossName: boss ? boss.name : null,
      bossHpFrac: boss ? clamp(boss.hp / boss.maxHp, 0, 1) : 0,
      muted: this.sound.muted,
      settings: { ...this.settings },
      upgradesTaken: takenList,
      offeredUpgrades: this.offeredUpgrades,
      waveBanner: this.waveBanner,
      activeStory: this.activeStory,
      elapsedSec: this.runElapsed,
      loadLoaded: this.loadLoaded,
      loadTotal: this.loadTotal,
      loadLabel: this.loadLabel,
      assetsReady: this.assetsReady,
      unlockedChapter: this.unlockedChapter,
    };
  }

  private emitHud(): void {
    this.onHudUpdate(this.getSnapshot());
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.postProcess.setSize(w, h, this.renderer.getPixelRatio());
  }

  public getDebugHandle() {
    return {
      enterMenu: () => this.enterTitleMenu(),
      startChapter: (n = 1) => this.startAdventure(n),
      skipStory: () => this.dismissStoryBeat(),
      triggerEncounterNow: () => {
        this.player.x = this.activeChapter.triggerX + 1.2;
        this.player.visual.root.position.x = this.player.x;
        this.beginChapterEncounter();
      },
      teleportTo: (x: number, z = 0) => {
        this.player.reset(this.stats, x, z);
        this.camX = x;
        this.updateCamera(0.016);
        this.emitHud();
      },
      demoWallSprint: (chasmIdx = 1) => {
        const ch = ROAD_CHASMS[clamp(chasmIdx, 0, ROAD_CHASMS.length - 1)];
        this.player.x = ch.minX + 0.6;
        this.player.z = ch.wallZ + 0.45;
        this.player.startWallSprint(ch, 1);
        this.player.visual.root.position.set(this.player.x, this.player.y, this.player.z);
        this.camX = ch.minX + 2.0;
        this.updateCamera(0.016);
        this.emitHud();
      },
      parry: () => this.player.tryStartParry(),
      craneStorm: () => {
        this.stats.spirit = Math.max(this.stats.spirit, CRANE_STORM_COST);
        return this.triggerCraneStorm();
      },
      ultimate: () => {
        this.stats.spirit = ULTIMATE_COST;
        return this.triggerThousandFoldUltimate();
      },
      state: () => this.getSnapshot(),
      playerPos: () => ({ x: this.player.x, y: this.player.y, z: this.player.z, camX: this.camX }),
      modelsLoaded: () => ({
        ronin: this.models.hasModel('ronin'),
        crane: this.models.hasModel('crane'),
        oni: this.models.hasModel('oni'),
        shogun: this.models.hasModel('shogun'),
      }),
      dash: (dx: number, dz: number) => {
        if (this.player.tryStartDash(dx, dz, this.player.x + dx * 5, this.player.z + dz * 5)) {
          this.sound.playDash(this.creases.segments.length);
        }
      },
      jump: () =>
        this.player.tryJumpOrWallSprint(
          1,
          0,
          this.hazards,
          this.getCurrentBounds(),
          this.enemies.enemies,
          this.settings.assistParry
        ),
      slide: (dx = 1, dz = 0) =>
        this.player.tryStartSlide(dx, dz, this.player.x + dx * 5, this.player.z + dz * 5),
      kick: (dx = 1, dz = 0) =>
        this.player.tryKick(
          dx,
          dz,
          this.enemies.enemies,
          this.getCurrentBounds(),
          this.settings.assistParry
        ),
      wallKickDemo: () => {
        const b = this.getCurrentBounds();
        this.player.z = b.minZ + 0.55;
        this.player.y = 1.25;
        this.player.isGrounded = false;
        return this.player.tryJumpOrWallSprint(
          1,
          -1,
          this.hazards,
          b,
          this.enemies.enemies,
          true
        );
      },
      vaultKickDemo: () => {
        const e = this.enemies.enemies[0];
        if (!e) return false;
        this.player.x = e.x - 1.0;
        this.player.z = e.z;
        this.player.y = 1.1;
        this.player.isGrounded = false;
        return this.player.tryKick(
          1,
          0,
          this.enemies.enemies,
          this.getCurrentBounds(),
          true
        );
      },
      updateSettings: (patch: Partial<GameSettings>) => this.updateSettings(patch),
      slash: () => this.input.triggerAttack(),
      spawnDemoSlash: (comboStep = 0) => {
        this.vfx.spawnSlashArc(this.player.x, this.player.z, this.player.yaw, 3.3, comboStep);
      },
      snap: () => this.executeSnap(),
      advance: (seconds: number) => {
        const steps = Math.max(1, Math.ceil(seconds / 0.02));
        const dt = seconds / steps;
        for (let i = 0; i < steps; i++) this.step(dt, i < steps - 1);
      },
      spawnDemoTriangle: () => {
        const cx = this.player.x + 1.8;
        const cz = 0;
        this.creases.clear();
        this.creases.addCrease(cx - 3.4, cz + 2.4, cx + 0.9, cz + 3.0, this.stats.maxCreases);
        this.creases.addCrease(cx + 0.9, cz + 3.0, cx + 3.6, cz - 2.4, this.stats.maxCreases);
        this.creases.addCrease(cx + 3.6, cz - 2.4, cx - 3.4, cz + 2.4, this.stats.maxCreases);
        this.vfx.syncCreases(this.creases.segments, this.creases.sealed, this.creases.previewClosing);
        this.emitHud();
      },
      triggerUpgradeScreen: () => {
        this.offeredUpgrades = rollUpgrades(this.upgradesTaken, 3);
        this.phase = 'upgrading';
        this.emitHud();
      },
    };
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.envMap?.dispose();
    this.renderer.dispose();
  }
}
