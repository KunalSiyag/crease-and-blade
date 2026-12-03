import * as THREE from 'three';
import { clamp, damp, dist, lerpAngle } from '../core/math';
import type { EnemyKind, WorldBounds } from '../core/types';
import {
  createTalismanCasterVisual,
  type CharacterVisual,
  type ModelBank,
} from '../render/models';
import { getSoftContactShadowTexture, getSoftWarmGlowTexture } from '../render/textures';
import type { EnemyTelegraph, VfxManager } from '../render/vfx';

type AiState = 'spawn' | 'chase' | 'windup' | 'attack' | 'recover' | 'stagger';

export interface EnemyEntity {
  id: number;
  kind: EnemyKind;
  name: string;
  isBoss: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  radius: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  scoreValue: number;
  state: AiState;
  stateTimer: number;
  windupDuration: number;
  attackCooldown: number;
  attackVariant: number;
  targetX: number;
  targetZ: number;
  hitFlash: number;
  bleedDps: number;
  bleedTimer: number;
  visual: CharacterVisual;
  hpBarBg: THREE.Mesh;
  hpBarFill: THREE.Mesh;
  telegraph: EnemyTelegraph | null;
  didHitThisAttack: boolean;
}

export interface EnemyProjectile {
  mesh: THREE.Mesh;
  x: number;
  z: number;
  vx: number;
  vz: number;
  radius: number;
  damage: number;
  age: number;
  maxAge: number;
  reflected: boolean;
}

export class EnemyManager {
  public enemies: EnemyEntity[] = [];
  public projectiles: EnemyProjectile[] = [];
  private nextId = 1;
  private scene: THREE.Scene;
  private models: ModelBank;
  private vfx: VfxManager;

  public onPlayerHit?: (damage: number, fromX: number, fromZ: number, attacker?: EnemyEntity) => void;
  public onProjectileParried?: (px: number, pz: number) => void;
  public onReflectedOrbKill?: (scoreValue: number) => void;
  public onTaikoSlam?: () => void;
  public onSummonRequested?: (kind: EnemyKind, x: number, z: number) => void;

  constructor(scene: THREE.Scene, models: ModelBank, vfx: VfxManager) {
    this.scene = scene;
    this.models = models;
    this.vfx = vfx;
  }

  public spawn(
    kind: EnemyKind,
    waveScale: number,
    pos: { x: number; z: number },
    bounds: WorldBounds
  ): EnemyEntity {
    const x = clamp(pos.x, bounds.minX + 0.85, bounds.maxX - 0.85);
    const z = clamp(pos.z, bounds.minZ + 0.65, bounds.maxZ - 0.65);

    const visual: CharacterVisual =
      kind === 'talisman'
        ? createTalismanCasterVisual()
        : this.models.spawnCharacter(kind);

    visual.root.position.set(x, 0, z);
    this.scene.add(visual.root);

    const shadowR = kind === 'shogun' ? 1.35 : kind === 'oni' ? 1.15 : 0.62;
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(shadowR * 2.55, shadowR * 2.55),
      new THREE.MeshBasicMaterial({
        map: getSoftContactShadowTexture(),
        transparent: true,
        opacity: 0.74,
        depthWrite: false,
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    visual.root.add(shadow);

    const barW = kind === 'oni' ? 1.45 : 1.0;
    const barY = kind === 'oni' ? 3.05 : kind === 'talisman' ? 2.6 : 2.2;
    const hpBarBg = new THREE.Mesh(
      new THREE.PlaneGeometry(barW + 0.08, 0.16),
      new THREE.MeshBasicMaterial({ color: 0x1e1713, side: THREE.DoubleSide })
    );
    hpBarBg.position.y = barY;
    hpBarBg.visible = false;
    visual.root.add(hpBarBg);

    const hpBarFill = new THREE.Mesh(
      new THREE.PlaneGeometry(barW, 0.095),
      new THREE.MeshBasicMaterial({ color: 0xd92b24, side: THREE.DoubleSide })
    );
    hpBarFill.position.set(0, barY, 0.01);
    hpBarFill.visible = false;
    visual.root.add(hpBarFill);

    const baseStats = {
      crane: { name: 'Paper Crane', hp: 54, speed: 4.5, damage: 13, radius: 0.62, score: 120 },
      oni: { name: 'Folded Oni', hp: 162, speed: 2.8, damage: 22, radius: 1.05, score: 280 },
      talisman: { name: 'Ink Talisman', hp: 62, speed: 3.4, damage: 13, radius: 0.66, score: 170 },
      shogun: { name: 'KURO-ORU · ORIGAMI SHOGUN', hp: 680, speed: 4.0, damage: 25, radius: 1.25, score: 1500 },
    }[kind];

    const maxHp = Math.round(baseStats.hp * waveScale);
    const enemy: EnemyEntity = {
      id: this.nextId++,
      kind,
      name: baseStats.name,
      isBoss: kind === 'shogun',
      x,
      z,
      vx: 0,
      vz: 0,
      yaw: -Math.PI * 0.5,
      radius: baseStats.radius,
      hp: maxHp,
      maxHp,
      speed: baseStats.speed,
      damage: Math.round(baseStats.damage * (0.92 + waveScale * 0.08)),
      scoreValue: baseStats.score,
      state: 'spawn',
      stateTimer: 0.24,
      windupDuration: 0.65,
      attackCooldown: 0.55 + Math.random() * 0.55,
      attackVariant: 0,
      targetX: x,
      targetZ: z,
      hitFlash: 0,
      bleedDps: 0,
      bleedTimer: 0,
      visual,
      hpBarBg,
      hpBarFill,
      telegraph: null,
      didHitThisAttack: false,
    };

    this.vfx.spawnShockRing(x, z, 0.3, enemy.radius * 1.9, 0x261e1a, 0.35);
    this.vfx.spawnPaperShards(x, 1.0, z, 10, false);

    this.enemies.push(enemy);
    return enemy;
  }

  public stunEnemy(e: EnemyEntity, duration: number): void {
    this.clearTelegraph(e);
    e.state = 'stagger';
    e.stateTimer = Math.max(e.stateTimer, e.isBoss ? duration * 0.55 : duration);
    e.hitFlash = 0.25;
    e.visual.playAnim('hurt', { loop: false, fade: 0.04, speed: 1.5, force: true });
  }

  public destroyAllHostileProjectiles(): number {
    let cleared = 0;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.reflected) continue;
      cleared++;
      this.vfx.spawnPaperShards(p.x, 1.15, p.z, 6, true);
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
      this.projectiles.splice(i, 1);
    }
    return cleared;
  }

  public damageEnemy(
    e: EnemyEntity,
    amount: number,
    knockX: number,
    knockZ: number,
    opts: { critical?: boolean; stun?: number; bleedDps?: number } = {}
  ): boolean {
    if (e.hp <= 0) return false;
    e.hp = Math.max(0, e.hp - amount);
    e.hitFlash = opts.critical ? 0.24 : 0.14;

    if (opts.bleedDps && opts.bleedDps > 0) {
      e.bleedDps = Math.max(e.bleedDps, opts.bleedDps);
      e.bleedTimer = 3.0;
    }

    const kbResist = e.isBoss ? 0.15 : e.kind === 'oni' ? 0.35 : 1.0;
    e.vx += knockX * kbResist;
    e.vz += knockZ * kbResist;

    if (opts.stun && opts.stun > 0 && !e.isBoss && e.state !== 'attack') {
      this.clearTelegraph(e);
      e.state = 'stagger';
      e.stateTimer = Math.max(e.stateTimer, opts.stun);
      e.visual.playAnim('hurt', { loop: false, fade: 0.04, speed: 1.7, force: true });
    } else if (!e.isBoss && e.kind === 'crane' && e.state === 'chase') {
      e.state = 'stagger';
      e.stateTimer = 0.14;
    }

    this.vfx.spawnFloatingText(
      e.x,
      e.isBoss ? 3.2 : 2.15,
      e.z,
      opts.critical ? `${Math.round(amount)}!` : `${Math.round(amount)}`,
      { critical: opts.critical }
    );

    if (e.hp <= 0) {
      this.killEnemy(e);
      return true;
    }
    return false;
  }

  private killEnemy(e: EnemyEntity): void {
    this.clearTelegraph(e);
    this.vfx.spawnPaperShards(e.x, 1.1, e.z, e.isBoss ? 55 : e.kind === 'oni' ? 28 : 16, true);
    this.vfx.spawnShockRing(e.x, e.z, 0.35, e.radius * 2.4, 0xe83126, 0.34);
    this.scene.remove(e.visual.root);
    const idx = this.enemies.indexOf(e);
    if (idx !== -1) this.enemies.splice(idx, 1);
  }

  private clearTelegraph(e: EnemyEntity): void {
    if (e.telegraph) {
      e.telegraph.dispose();
      e.telegraph = null;
    }
  }

  private spawnInkOrb(x: number, z: number, dirX: number, dirZ: number, damage: number): void {
    // Sculpted glossy obsidian-crimson curse orb + swirling halo ring + feathered ember glow
    const geo = new THREE.IcosahedronGeometry(0.22, 2);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1a1212,
      emissive: 0xe62c22,
      emissiveIntensity: 1.28,
      roughness: 0.18,
      metalness: 0.72,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, 1.15, z);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.032, 6, 16),
      new THREE.MeshBasicMaterial({ color: 0xff4b2e, transparent: true, opacity: 0.85 })
    );
    ring.rotation.x = Math.PI * 0.35;
    mesh.add(ring);

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getSoftWarmGlowTexture(),
        color: 0xff4428,
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    glow.scale.set(1.25, 1.25, 1);
    mesh.add(glow);

    this.scene.add(mesh);
    const spd = 8.4;
    this.projectiles.push({
      mesh,
      x,
      z,
      vx: dirX * spd,
      vz: dirZ * spd,
      radius: 0.4,
      damage,
      age: 0,
      maxAge: 3.4,
      reflected: false,
    });
  }

  public clearAll(): void {
    for (const e of this.enemies) {
      this.clearTelegraph(e);
      this.scene.remove(e.visual.root);
    }
    this.enemies = [];
    for (const p of this.projectiles) {
      this.scene.remove(p.mesh);
    }
    this.projectiles = [];
  }

  public getActiveBoss(): EnemyEntity | null {
    return this.enemies.find((e) => e.isBoss) ?? null;
  }

  public update(
    dt: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    playerRadius: number,
    playerParrying: boolean,
    camera: THREE.Camera,
    bounds: WorldBounds,
    onEnemyBleedDeath?: (e: EnemyEntity) => void,
    playerSliding = false
  ): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e) continue;

      if (e.bleedTimer > 0) {
        e.bleedTimer -= dt;
        const dmg = e.bleedDps * dt;
        e.hp -= dmg;
        if (Math.random() < dt * 8) {
          this.vfx.spawnPaperShards(e.x, 1.0, e.z, 1, true);
        }
        if (e.hp <= 0) {
          this.killEnemy(e);
          onEnemyBleedDeath?.(e);
          continue;
        }
      }

      if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      if (e.hitFlash > 0) {
        e.hitFlash = Math.max(0, e.hitFlash - dt);
        e.visual.setHitFlash(e.hitFlash / 0.22, 0xffe4d6);
      } else {
        e.visual.setHitFlash(0);
      }

      const toPx = playerX - e.x;
      const toPz = playerZ - e.z;
      const distToPlayer = Math.max(0.01, Math.hypot(toPx, toPz));
      const dirX = toPx / distToPlayer;
      const dirZ = toPz / distToPlayer;

      let sepX = 0;
      let sepZ = 0;
      for (const other of this.enemies) {
        if (other === e) continue;
        const ox = e.x - other.x;
        const oz = e.z - other.z;
        const od = Math.hypot(ox, oz);
        const minSep = e.radius + other.radius + 0.45;
        if (od < minSep && od > 0.001) {
          const push = ((minSep - od) / minSep) * 5.2;
          sepX += (ox / od) * push;
          sepZ += (oz / od) * push;
        }
      }

      if (e.state === 'spawn') {
        e.stateTimer -= dt;
        const sc = clamp(0.45 + (1 - e.stateTimer / 0.24) * 0.55, 0.45, 1);
        e.visual.modelRoot.scale.setScalar(sc);
        if (e.stateTimer <= 0) {
          e.visual.modelRoot.scale.setScalar(1);
          e.state = 'chase';
        }
      } else if (e.state === 'stagger') {
        e.stateTimer -= dt;
        e.vx = damp(e.vx, 0, 10, dt);
        e.vz = damp(e.vz, 0, 10, dt);
        if (e.stateTimer <= 0) {
          e.state = 'chase';
        }
      } else if (e.state === 'chase') {
        e.yaw = lerpAngle(e.yaw, Math.atan2(dirX, dirZ), 1 - Math.exp(-9 * dt));

        if (e.kind === 'talisman') {
          const idealDist = 7.2;
          const radial = distToPlayer < idealDist - 1.2 ? -0.85 : distToPlayer > idealDist + 1.5 ? 0.9 : 0;
          const strafe = (e.id % 2 === 0 ? 1 : -1) * 0.65;
          const tx = (dirX * radial - dirZ * strafe) * e.speed + sepX;
          const tz = (dirZ * radial + dirX * strafe) * e.speed + sepZ;
          e.vx = damp(e.vx, tx, 7, dt);
          e.vz = damp(e.vz, tz, 7, dt);

          if (e.attackCooldown <= 0 && distToPlayer < 13.5) {
            e.state = 'windup';
            e.windupDuration = 0.65;
            e.stateTimer = e.windupDuration;
            e.targetX = playerX;
            e.targetZ = playerZ;
            e.telegraph = this.vfx.createEnemyTelegraph(e.x, e.z, 1.05, 0x221b18);
          }
        } else {
          const desiredVx = dirX * e.speed + sepX;
          const desiredVz = dirZ * e.speed + sepZ;
          e.vx = damp(e.vx, desiredVx, 8, dt);
          e.vz = damp(e.vz, desiredVz, 8, dt);
          e.visual.playAnim(e.kind === 'oni' ? 'walk' : 'run', { loop: true, fade: 0.12 });

          const triggerRange = e.kind === 'crane' ? 4.4 : e.kind === 'oni' ? 3.5 : 5.6;
          if (e.attackCooldown <= 0 && distToPlayer <= triggerRange) {
            e.state = 'windup';
            e.didHitThisAttack = false;
            e.targetX = playerX;
            e.targetZ = playerZ;

            if (e.kind === 'crane') {
              e.windupDuration = 0.56;
              e.stateTimer = e.windupDuration;
              e.telegraph = this.vfx.createEnemyTelegraph(
                e.x + dirX * 2.2,
                e.z + dirZ * 2.2,
                1.35,
                0xe63529
              );
            } else if (e.kind === 'oni') {
              e.windupDuration = 0.88;
              e.stateTimer = e.windupDuration;
              e.telegraph = this.vfx.createEnemyTelegraph(e.x, e.z, 3.25, 0xe82c22);
            } else if (e.kind === 'shogun') {
              e.attackVariant = (e.attackVariant + 1) % 3;
              if (e.attackVariant === 0) {
                e.windupDuration = 0.7;
                e.stateTimer = e.windupDuration;
                e.telegraph = this.vfx.createEnemyTelegraph(
                  e.x + dirX * 3.0,
                  e.z + dirZ * 3.0,
                  2.6,
                  0xff2d22
                );
              } else if (e.attackVariant === 1) {
                e.windupDuration = 0.94;
                e.stateTimer = e.windupDuration;
                e.telegraph = this.vfx.createEnemyTelegraph(e.x, e.z, 4.3, 0xd41e18);
              } else {
                e.windupDuration = 0.72;
                e.stateTimer = e.windupDuration;
                e.telegraph = this.vfx.createEnemyTelegraph(e.x, e.z, 2.1, 0x261e1a);
              }
            }
            e.visual.playAnim('idle', { loop: true, fade: 0.08 });
          }
        }
      } else if (e.state === 'windup') {
        e.vx = damp(e.vx, 0, 14, dt);
        e.vz = damp(e.vz, 0, 14, dt);
        e.stateTimer -= dt;
        const progress = 1 - e.stateTimer / e.windupDuration;
        e.telegraph?.setProgress(progress);
        e.visual.modelRoot.scale.set(1 + progress * 0.08, 1 - progress * 0.08, 1 + progress * 0.08);
        e.yaw = lerpAngle(e.yaw, Math.atan2(dirX, dirZ), 1 - Math.exp(-5 * dt));

        if (e.stateTimer <= 0) {
          e.visual.modelRoot.scale.setScalar(1);
          this.clearTelegraph(e);
          e.state = 'attack';
          e.didHitThisAttack = false;
          e.visual.playAnim('slash', { loop: false, fade: 0.03, speed: 2.3, force: true });

          if (e.kind === 'crane') {
            const lx = Math.sin(e.yaw);
            const lz = Math.cos(e.yaw);
            e.vx = lx * 12.5;
            e.vz = lz * 12.5;
            e.stateTimer = 0.24;
            this.vfx.spawnSlashArc(e.x + lx * 0.9, e.z + lz * 0.9, e.yaw, 2.3, 0, 0xd4221b);
          } else if (e.kind === 'oni') {
            e.stateTimer = 0.22;
            this.onTaikoSlam?.();
            this.vfx.spawnShockRing(e.x, e.z, 0.7, 3.45, 0xe82c22, 0.38);
            this.vfx.spawnPaperShards(e.x, 0.4, e.z, 16, true);
            // Jumping cleanly vaults OVER ground shockwaves!
            if (playerY < 0.85 && dist(e.x, e.z, playerX, playerZ) <= 3.25 + playerRadius) {
              this.onPlayerHit?.(e.damage, e.x, e.z, e);
              e.didHitThisAttack = true;
            }
          } else if (e.kind === 'talisman') {
            e.stateTimer = 0.18;
            const spread = [-0.22, 0, 0.22];
            const baseAng = Math.atan2(dirX, dirZ);
            for (const off of spread) {
              this.spawnInkOrb(e.x, e.z, Math.sin(baseAng + off), Math.cos(baseAng + off), e.damage);
            }
          } else if (e.kind === 'shogun') {
            if (e.attackVariant === 0) {
              const lx = Math.sin(e.yaw);
              const lz = Math.cos(e.yaw);
              e.vx = lx * 14.5;
              e.vz = lz * 14.5;
              e.stateTimer = 0.28;
              this.vfx.spawnSlashArc(e.x + lx * 1.4, e.z + lz * 1.4, e.yaw, 3.9, 2, 0xff2a20);
            } else if (e.attackVariant === 1) {
              e.stateTimer = 0.26;
              this.onTaikoSlam?.();
              this.vfx.spawnShockRing(e.x, e.z, 0.9, 4.6, 0xff2c22, 0.42);
              this.vfx.spawnPaperShards(e.x, 0.5, e.z, 26, true);
              if (playerY < 1.0 && dist(e.x, e.z, playerX, playerZ) <= 4.3 + playerRadius) {
                this.onPlayerHit?.(e.damage + 6, e.x, e.z, e);
                e.didHitThisAttack = true;
              }
            } else {
              e.stateTimer = 0.25;
              const baseAng = Math.atan2(dirX, dirZ);
              for (let k = -2; k <= 2; k++) {
                const a = baseAng + k * 0.24;
                this.spawnInkOrb(e.x, e.z, Math.sin(a), Math.cos(a), Math.round(e.damage * 0.7));
              }
              if (this.enemies.length < 4) {
                this.onSummonRequested?.('crane', Math.min(bounds.maxX - 1.5, e.x + 2.4), e.z);
              }
            }
          }
        }
      } else if (e.state === 'attack') {
        e.stateTimer -= dt;
        e.vx = damp(e.vx, 0, 6, dt);
        e.vz = damp(e.vz, 0, 6, dt);

        if (!e.didHitThisAttack && (e.kind === 'crane' || (e.kind === 'shogun' && e.attackVariant === 0))) {
          const hitR = e.kind === 'shogun' ? 2.4 : 1.35;
          if (playerY < 1.4 && dist(e.x, e.z, playerX, playerZ) <= hitR + playerRadius) {
            this.onPlayerHit?.(e.damage, e.x, e.z, e);
            e.didHitThisAttack = true;
          }
        }

        if (e.stateTimer <= 0) {
          e.state = 'recover';
          e.stateTimer = e.kind === 'oni' ? 0.85 : e.kind === 'shogun' ? 0.65 : 0.52;
          e.attackCooldown = e.kind === 'talisman' ? 2.1 : e.kind === 'oni' ? 1.85 : e.kind === 'shogun' ? 1.15 : 1.25;
        }
      } else if (e.state === 'recover') {
        e.stateTimer -= dt;
        e.vx = damp(e.vx, 0, 10, dt);
        e.vz = damp(e.vz, 0, 10, dt);
        if (e.stateTimer <= 0) {
          e.state = 'chase';
        }
      }

      e.x = clamp(e.x + e.vx * dt, bounds.minX + 0.7, bounds.maxX - 0.7);
      e.z = clamp(e.z + e.vz * dt, bounds.minZ + 0.5, bounds.maxZ - 0.5);

      e.visual.root.position.set(e.x, 0, e.z);
      e.visual.root.rotation.y = e.yaw;
      e.visual.update(dt, Math.hypot(e.vx, e.vz), e.vx, e.vz);

      const damaged = !e.isBoss && e.hp < e.maxHp;
      e.hpBarBg.visible = damaged;
      e.hpBarFill.visible = damaged;
      if (damaged) {
        e.hpBarBg.quaternion.copy(camera.quaternion);
        e.hpBarFill.quaternion.copy(camera.quaternion);
        const frac = clamp(e.hp / e.maxHp, 0.01, 1);
        e.hpBarFill.scale.x = frac;
      }
    }

    // Update Ink Orbs (including Parried Reflected Orbs homing back into enemies!)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.age += dt;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, 1.15, p.z);
      p.mesh.rotation.y += dt * 7;
      p.mesh.rotation.x += dt * 5;

      const outOfBounds =
        p.x < bounds.minX - 6 ||
        p.x > bounds.maxX + 6 ||
        p.z < bounds.minZ - 3 ||
        p.z > bounds.maxZ + 3;

      let consumed = false;

      if (!p.reflected) {
        const hitDist = p.radius + playerRadius + (playerParrying ? 0.55 : 0);
        if (!playerSliding && playerY < 1.5 && dist(p.x, p.z, playerX, playerZ) <= hitDist) {
          if (playerParrying) {
            // PERFECT PARRY REFLECTION! Turn golden-crimson & fire back at nearest foe!
            p.reflected = true;
            p.age = 0;
            p.damage = 54;
            const pm = p.mesh.material as THREE.MeshStandardMaterial;
            pm.color.setHex(0xfff0c2);
            pm.emissive.setHex(0xffc94a);
            pm.emissiveIntensity = 1.6;
            let target = this.enemies[0];
            let bestD = Infinity;
            for (const en of this.enemies) {
              const dd = dist(p.x, p.z, en.x, en.z);
              if (dd < bestD) { bestD = dd; target = en; }
            }
            if (target) {
              const dx = target.x - p.x;
              const dz = target.z - p.z;
              const d = Math.max(0.01, Math.hypot(dx, dz));
              p.vx = (dx / d) * 16.5;
              p.vz = (dz / d) * 16.5;
            } else {
              p.vx *= -1.8;
              p.vz *= -1.8;
            }
            this.onProjectileParried?.(p.x, p.z);
          } else {
            this.onPlayerHit?.(p.damage, p.x, p.z);
            this.vfx.spawnPaperShards(p.x, 1.1, p.z, 8, true);
            consumed = true;
          }
        }
      } else {
        // Reflected orb strikes enemies for crisp critical burst!
        for (let k = this.enemies.length - 1; k >= 0; k--) {
          const en = this.enemies[k];
          if (dist(p.x, p.z, en.x, en.z) <= en.radius + p.radius + 0.35) {
            const killed = this.damageEnemy(en, p.damage, p.vx * 0.25, p.vz * 0.25, {
              critical: true,
              stun: 0.75,
            });
            this.vfx.spawnShockRing(en.x, en.z, 0.3, 2.2, 0xf2b544, 0.28);
            if (killed) this.onReflectedOrbKill?.(en.scoreValue);
            consumed = true;
            break;
          }
        }
      }

      if (consumed || outOfBounds || p.age >= p.maxAge) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
      }
    }
  }
}
