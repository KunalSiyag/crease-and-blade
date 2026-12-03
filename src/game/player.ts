import * as THREE from 'three';
import { clamp, damp, lerpAngle } from '../core/math';
import type { PlayerStats, WorldBounds } from '../core/types';
import type { CharacterVisual, ModelBank } from '../render/models';
import { getSoftContactShadowTexture } from '../render/textures';
import type { ChasmGap, HazardManager } from './hazards';

export interface PlayerAttackEvent {
  x: number;
  y: number;
  z: number;
  yaw: number;
  range: number;
  arcHalfAngle: number;
  damage: number;
  comboStep: number;
  knockback: number;
  isAerial?: boolean;
  isPlunge?: boolean;
  fromSlide?: boolean;
}

export interface PlayerKickEvent {
  x: number;
  y: number;
  z: number;
  yaw: number;
  range: number;
  damage: number;
  knockback: number;
  kind: 'roundhouse' | 'vault' | 'dive';
  targetEnemyId?: number;
}

export interface PlayerDashCompleteEvent {
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  grounded: boolean;
}

export interface VaultTarget {
  id: number;
  x: number;
  z: number;
  radius: number;
}

const GRAVITY = -28.0;
const JUMP_VELOCITY = 10.6;
const DOUBLE_JUMP_VELOCITY = 9.6;
const SLIDE_DURATION = 0.42;
const SLIDE_COOLDOWN = 0.62;
const KICK_DURATION = 0.24;
const KICK_COOLDOWN = 0.40;
const COYOTE_WINDOW = 0.12;

export class PlayerController {
  public x = 1.6;
  public y = 0;
  public z = 0.2;
  public vx = 0;
  public vy = 0;
  public vz = 0;
  public yaw = Math.PI * 0.5;
  public radius = 0.56;

  public stats: PlayerStats;
  public visual: CharacterVisual;
  private shadowMesh: THREE.Mesh;
  private shieldRing: THREE.Mesh;
  private parryRing: THREE.Mesh;

  // Vertical, Momentum & Parkour traversal state
  public isGrounded = true;
  public isWallRunning = false;
  public isPlunging = false;
  public isSliding = false;
  public isDiveKicking = false;
  private activeWallChasm: ChasmGap | null = null;
  private wallRunDir = 1; // +1 East or -1 West
  private wallSparkTimer = 0;
  private wallKickCooldown = 0;
  private airJumpsLeft = 1;
  private coyoteTimer = 0;
  private flipSpin = 0;
  private landingSpring = 0;
  private bankRoll = 0;
  private visualYOffset = 0;
  private lastSafeX = 1.6;
  private lastSafeZ = 0.2;

  // Kinetic Slide state (C / Ctrl / Down+Dash)
  private slideTimer = 0;
  public slideCooldown = 0;
  private slideDirX = 1;
  private slideDirZ = 0;
  private slideTickTimer = 0;
  public slideHitEnemyIds = new Set<number>();

  // Shinobi Kick / Air Dive-Kick state (V / X)
  private kickTimer = 0;
  private kickDuration = KICK_DURATION;
  public kickCooldown = 0;
  private kickDidStrike = false;
  private diveDirX = 1;
  private diveDirZ = 0;
  private diveTickTimer = 0;
  public diveHitEnemyIds = new Set<number>();

  // Combat state machine
  private attackTimer = 0;
  private attackDuration = 0;
  private attackDidStrike = false;
  private activeAttackStep = 0;
  private attackFromSlide = false;
  private comboStep = 0;
  private comboResetTimer = 0;
  private attackCooldown = 0;
  private snapPoseTimer = 0;

  // Ink Parry stance (Q)
  public parryTimer = 0;
  public parryCooldown = 0;
  public get isParrying(): boolean { return this.parryTimer > 0; }

  // Dash state (Shift / K)
  public isDashing = false;
  private dashTimer = 0;
  private dashDuration = 0.195;
  private dashDirX = 1;
  private dashDirZ = 0;
  private dashStartX = 0;
  private dashStartZ = 0;
  private dashStartedGrounded = true;
  private dashRechargeTimer = 0;
  private dashGhostTimer = 0;
  public dashHitEnemyIds = new Set<number>();

  // Invulnerability & hit feedback
  public invulnTimer = 0;
  private hitFlashTimer = 0;
  public snapCooldown = 0;

  // Callbacks to engine
  public onSlashStrike?: (ev: PlayerAttackEvent) => void;
  public onPlungeImpact?: (x: number, z: number, damage: number) => void;
  public onDashFinish?: (ev: PlayerDashCompleteEvent) => void;
  public onDashGhost?: (x: number, y: number, z: number, yaw: number) => void;
  public onJumpEffect?: (x: number, y: number, z: number, isDouble: boolean) => void;
  public onWallSprintTick?: (x: number, y: number, z: number) => void;
  public onSlideStart?: (x: number, y: number, z: number, dirX: number, dirZ: number) => void;
  public onSlideTick?: (x: number, y: number, z: number, dirX: number, dirZ: number) => void;
  public onSlideVault?: (x: number, y: number, z: number, dirX: number, dirZ: number) => void;
  public onWallKick?: (x: number, y: number, z: number, reboundX: number, reboundZ: number) => void;
  public onShinobiKick?: (ev: PlayerKickEvent) => void;
  public onEnemyVaultKick?: (ev: PlayerKickEvent) => void;
  public onDiveKickStart?: (x: number, y: number, z: number, dirX: number, dirZ: number) => void;
  public onDiveKickTick?: (x: number, y: number, z: number, dirX: number, dirZ: number) => void;
  public onParryStart?: () => void;
  public onParryDeflect?: (fromX: number, fromZ: number) => void;
  public onChasmFall?: (damage: number) => void;

  constructor(scene: THREE.Scene, models: ModelBank, stats: PlayerStats) {
    this.stats = stats;
    this.visual = models.spawnCharacter('ronin');
    this.visual.root.position.set(this.x, 0, this.z);
    this.visual.root.rotation.y = this.yaw;
    scene.add(this.visual.root);

    // Soft radial ambient-occlusion contact shadow projected on ground y = 0.025
    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.76, 1.76),
      new THREE.MeshBasicMaterial({
        map: getSoftContactShadowTexture(),
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      })
    );
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.y = 0.025;
    scene.add(this.shadowMesh);

    // Paper Guard soft glowing ground ward halo
    const shieldGeo = new THREE.PlaneGeometry(2.1, 2.1);
    shieldGeo.rotateX(-Math.PI / 2);
    const shieldMat = new THREE.ShaderMaterial({
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float ang = atan(p.y, p.x);
          float petals = 0.78 + 0.22 * sin(ang * 6.0);
          float ring = exp(-pow((r - 0.80) / 0.075, 2.0)) * petals;
          float inner = exp(-pow((r - 0.62) / 0.16, 2.0)) * 0.22;
          float a = (ring * 0.78 + inner) * smoothstep(1.0, 0.9, r);
          if (a < 0.01) discard;
          vec3 col = mix(vec3(0.94, 0.72, 0.36), vec3(1.0, 0.96, 0.88), ring);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shieldRing = new THREE.Mesh(shieldGeo, shieldMat);
    this.shieldRing.position.y = 0.06;
    this.shieldRing.visible = false;
    this.visual.root.add(this.shieldRing);

    // Luminous Golden-Crimson Ink Parry Stance Ring
    const parryGeo = new THREE.PlaneGeometry(2.85, 2.85);
    parryGeo.rotateX(-Math.PI / 2);
    const parryMat = new THREE.ShaderMaterial({
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float ang = atan(p.y, p.x);
          float petals = 0.82 + 0.18 * sin(ang * 8.0);
          float ring = exp(-pow((r - 0.78) / 0.085, 2.0)) * petals;
          float core = exp(-pow((r - 0.78) / 0.03, 2.0));
          float glow = exp(-pow(r / 0.68, 2.0)) * 0.28;
          float a = (ring * 0.85 + core * 0.75 + glow) * smoothstep(1.0, 0.9, r);
          if (a < 0.01) discard;
          vec3 col = mix(vec3(0.96, 0.70, 0.20), vec3(1.0, 0.98, 0.92), core);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.parryRing = new THREE.Mesh(parryGeo, parryMat);
    this.parryRing.position.set(0, 0.95, 0);
    this.parryRing.visible = false;
    this.visual.root.add(this.parryRing);
  }

  public reset(stats: PlayerStats, startX = -1.5, startZ = 0.3): void {
    this.stats = stats;
    this.x = startX;
    this.y = 0;
    this.z = startZ;
    this.lastSafeX = startX;
    this.lastSafeZ = startZ;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = Math.PI * 0.5;
    this.isGrounded = true;
    this.isWallRunning = false;
    this.isPlunging = false;
    this.isSliding = false;
    this.isDiveKicking = false;
    this.activeWallChasm = null;
    this.wallKickCooldown = 0;
    this.airJumpsLeft = stats.maxAirJumps;
    this.coyoteTimer = 0;
    this.flipSpin = 0;
    this.landingSpring = 0;
    this.bankRoll = 0;
    this.visualYOffset = 0;
    this.slideTimer = 0;
    this.slideCooldown = 0;
    this.slideHitEnemyIds.clear();
    this.kickTimer = 0;
    this.kickCooldown = 0;
    this.diveHitEnemyIds.clear();
    this.attackTimer = 0;
    this.attackCooldown = 0;
    this.comboStep = 0;
    this.comboResetTimer = 0;
    this.snapPoseTimer = 0;
    this.parryTimer = 0;
    this.parryCooldown = 0;
    this.isDashing = false;
    this.dashTimer = 0;
    this.dashRechargeTimer = 0;
    this.invulnTimer = 0;
    this.hitFlashTimer = 0;
    this.snapCooldown = 0;
    this.visual.root.position.set(this.x, 0, this.z);
    this.visual.root.rotation.y = this.yaw;
    this.visual.modelRoot.position.set(0, 0, 0);
    this.visual.modelRoot.rotation.set(0, 0, 0);
    this.visual.modelRoot.scale.setScalar(1);
    this.shadowMesh.position.set(this.x, 0.025, this.z);
    this.visual.playAnim('idle', { loop: true, force: true });
  }

  public triggerSnapFlourish(): void {
    this.snapPoseTimer = 0.24;
    this.visual.playAnim('slash', { loop: false, fade: 0.03, speed: 3.1, force: true });
  }

  public getDashRechargeFraction(): number {
    if (this.stats.dashCharges >= this.stats.maxDashCharges) return 1;
    return clamp(this.dashRechargeTimer / this.stats.dashCooldown, 0, 1);
  }

  public getParryCooldownFraction(): number {
    if (this.parryCooldown <= 0) return 1;
    return clamp(1 - this.parryCooldown / 0.85, 0, 1);
  }

  public getSlideCooldownFraction(): number {
    if (this.slideCooldown <= 0) return 1;
    return clamp(1 - this.slideCooldown / SLIDE_COOLDOWN, 0, 1);
  }

  public getKickCooldownFraction(): number {
    if (this.kickCooldown <= 0) return 1;
    return clamp(1 - this.kickCooldown / KICK_COOLDOWN, 0, 1);
  }

  /** Detect whether the Ronin is adjacent to a kickable shrine wall, balustrade, or seal barrier */
  public getWallKickNormal(bounds: WorldBounds, assistWide = false): { nx: number; nz: number } | null {
    const margin = assistWide ? 1.55 : 1.18;
    if (this.z <= bounds.minZ + margin) return { nx: 0, nz: 1 };
    if (this.z >= bounds.maxZ - margin) return { nx: 0, nz: -1 };
    if (this.x <= bounds.minX + margin) return { nx: 1, nz: 0 };
    if (this.x >= bounds.maxX - margin) return { nx: -1, nz: 0 };
    return null;
  }

  /** Find closest enemy eligible for an airborne or close-quarters Enemy Vault-Kick */
  public findVaultEnemy(enemies: VaultTarget[], assistWide = false): VaultTarget | null {
    const reach = assistWide ? 2.45 : 1.95;
    let best: VaultTarget | null = null;
    let bestD = Infinity;
    for (const e of enemies) {
      const d = Math.hypot(e.x - this.x, e.z - this.z);
      if (d <= e.radius + reach && d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  public tryStartParry(extendedWindow = false): boolean {
    if (this.parryCooldown > 0 || this.isDashing || this.isWallRunning || this.isPlunging || this.isDiveKicking) {
      return false;
    }
    this.isSliding = false;
    this.slideTimer = 0;
    this.parryTimer = extendedWindow ? 0.68 : 0.42;
    this.parryCooldown = extendedWindow ? 0.78 : 0.85;
    this.attackTimer = 0;
    this.vx *= 0.38;
    this.vz *= 0.38;
    this.visual.playAnim('idle', { loop: true, fade: 0.03, force: true });
    this.onParryStart?.();
    return true;
  }

  /** [C / Ctrl / Touch SLIDE] Low-profile Kinetic Slide with momentum & enemy sweep */
  public tryStartSlide(moveX: number, moveZ: number, aimX: number, aimZ: number): boolean {
    if (this.isSliding || this.isDashing || this.isWallRunning || this.slideCooldown > 0) return false;
    if (!this.isGrounded && this.y > 0.35) return false;

    this.attackTimer = 0;
    this.kickTimer = 0;
    this.parryTimer = 0;
    this.isPlunging = false;
    this.isDiveKicking = false;
    this.isSliding = true;
    this.slideTimer = SLIDE_DURATION;
    this.slideCooldown = SLIDE_COOLDOWN;
    this.slideTickTimer = 0;
    this.slideHitEnemyIds.clear();

    const mLen = Math.hypot(moveX, moveZ);
    if (mLen > 0.1) {
      this.slideDirX = moveX / mLen;
      this.slideDirZ = moveZ / mLen;
    } else if (Math.hypot(this.vx, this.vz) > 1.2) {
      const vLen = Math.hypot(this.vx, this.vz);
      this.slideDirX = this.vx / vLen;
      this.slideDirZ = this.vz / vLen;
    } else {
      const dx = aimX - this.x;
      const dz = aimZ - this.z;
      const dLen = Math.hypot(dx, dz);
      if (dLen > 0.1) {
        this.slideDirX = dx / dLen;
        this.slideDirZ = dz / dLen;
      } else {
        this.slideDirX = Math.sin(this.yaw);
        this.slideDirZ = Math.cos(this.yaw);
      }
    }

    this.yaw = Math.atan2(this.slideDirX, this.slideDirZ);
    const launchSpeed = Math.max(13.8, Math.hypot(this.vx, this.vz) + 5.2);
    this.vx = this.slideDirX * launchSpeed;
    this.vz = this.slideDirZ * launchSpeed;
    this.invulnTimer = Math.max(this.invulnTimer, 0.16);
    this.visual.playAnim('run', { loop: true, fade: 0.04, speed: 1.9, force: true });
    this.onSlideStart?.(this.x, this.y, this.z, this.slideDirX, this.slideDirZ);
    return true;
  }

  /** Execute an explosive Enemy Vault-Kick (kick off enemy body to launch skyward & refresh air-jumps!) */
  private executeEnemyVaultKick(target: VaultTarget, moveX: number, moveZ: number): void {
    const dx = this.x - target.x;
    const dz = this.z - target.z;
    const dLen = Math.max(0.01, Math.hypot(dx, dz));
    const awayX = dx / dLen;
    const awayZ = dz / dLen;
    const mLen = Math.hypot(moveX, moveZ);
    const launchX = mLen > 0.15 ? (moveX / mLen) * 6.8 : awayX * 5.2;
    const launchZ = mLen > 0.15 ? (moveZ / mLen) * 5.6 : awayZ * 4.4;

    this.isGrounded = false;
    this.isSliding = false;
    this.isDashing = false;
    this.isPlunging = false;
    this.isDiveKicking = false;
    this.isWallRunning = false;
    this.activeWallChasm = null;
    this.attackTimer = 0;

    this.vy = 11.8;
    this.vx = launchX;
    this.vz = launchZ;
    this.yaw = Math.atan2(target.x - this.x, target.z - this.z);
    this.airJumpsLeft = Math.max(1, this.stats.maxAirJumps);
    this.flipSpin = Math.PI * 2;
    this.invulnTimer = Math.max(this.invulnTimer, 0.28);
    this.kickCooldown = 0.26;
    this.visual.playAnim('run', { loop: true, fade: 0.04, speed: 2.0, force: true });

    this.onEnemyVaultKick?.({
      x: this.x,
      y: this.y,
      z: this.z,
      yaw: this.yaw,
      range: target.radius + 1.8,
      damage: Math.round(this.stats.attackDamage * 0.95),
      knockback: 9.8,
      kind: 'vault',
      targetEnemyId: target.id,
    });
  }

  /** Execute a dramatic Wall-Kick Jump off a shrine wall, road rail, or arena seal gate */
  private executeWallKick(
    wallNormal: { nx: number; nz: number },
    moveX: number,
    moveZ: number
  ): void {
    this.isWallRunning = false;
    this.isSliding = false;
    this.isDashing = false;
    this.isPlunging = false;
    this.isDiveKicking = false;
    this.activeWallChasm = null;
    this.isGrounded = false;

    const mLen = Math.hypot(moveX, moveZ);
    const steerX = mLen > 0.12 ? (moveX / mLen) * 5.2 : 0;
    const steerZ = mLen > 0.12 ? (moveZ / mLen) * 4.2 : 0;

    const reboundX = wallNormal.nx * 8.6 + steerX * (wallNormal.nx === 0 ? 1.15 : 0.45);
    const reboundZ = wallNormal.nz * 8.2 + steerZ * (wallNormal.nz === 0 ? 1.15 : 0.45);

    this.vx = reboundX;
    this.vz = reboundZ;
    this.vy = 11.4;
    if (Math.hypot(reboundX, reboundZ) > 0.2) {
      this.yaw = Math.atan2(reboundX, reboundZ);
    }
    this.airJumpsLeft = Math.max(1, this.stats.maxAirJumps);
    this.flipSpin = Math.PI * 2;
    this.wallKickCooldown = 0.22;
    this.invulnTimer = Math.max(this.invulnTimer, 0.18);
    this.visual.playAnim('run', { loop: true, fade: 0.03, speed: 2.1, force: true });

    this.onWallKick?.(this.x, Math.max(0.4, this.y), this.z, wallNormal.nx, wallNormal.nz);
  }

  /** Bounce skyward with momentum when an Air Dive-Kick strikes an enemy! */
  public bounceFromDiveKick(targetX: number, targetZ: number): void {
    this.isDiveKicking = false;
    this.isGrounded = false;
    const dx = this.x - targetX;
    const dz = this.z - targetZ;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    this.vy = 9.8;
    this.vx = (dx / len) * 6.4;
    this.vz = (dz / len) * 5.2;
    this.airJumpsLeft = Math.max(1, this.stats.maxAirJumps);
    this.flipSpin = Math.PI * 2;
    this.invulnTimer = Math.max(this.invulnTimer, 0.26);
  }

  /** [V / X / Touch KICK] Shinobi Roundhouse Kick, Enemy Vault-Kick, or Mid-Air Dive-Kick */
  public tryKick(
    moveX: number,
    moveZ: number,
    enemies: VaultTarget[],
    bounds: WorldBounds,
    assistWide = false
  ): boolean {
    if (this.kickCooldown > 0 || this.isDashing || this.isPlunging) return false;

    // 1. Wall-Sprint -> explosive Wall-Kick away!
    if (this.isWallRunning) {
      this.executeWallKick({ nx: 0, nz: 1 }, this.wallRunDir, 1);
      return true;
    }

    // 2. Airborne near an enemy -> ENEMY VAULT-KICK (kick off enemy to launch high!)
    const vaultTarget = this.findVaultEnemy(enemies, assistWide);
    if (!this.isGrounded && vaultTarget) {
      this.executeEnemyVaultKick(vaultTarget, moveX, moveZ);
      return true;
    }

    // 3. Airborne near a wall -> WALL-KICK JUMP!
    if (!this.isGrounded && this.wallKickCooldown <= 0) {
      const wn = this.getWallKickNormal(bounds, assistWide);
      if (wn) {
        this.executeWallKick(wn, moveX, moveZ);
        return true;
      }
    }

    // 4. Mid-Air open space -> SHINOBI AIR DIVE-KICK!
    if (!this.isGrounded && this.y > 0.52) {
      this.isDiveKicking = true;
      this.isSliding = false;
      this.attackTimer = 0;
      this.parryTimer = 0;
      this.kickCooldown = 0.34;
      this.diveTickTimer = 0;
      this.diveHitEnemyIds.clear();

      const mLen = Math.hypot(moveX, moveZ);
      if (mLen > 0.12) {
        this.diveDirX = moveX / mLen;
        this.diveDirZ = moveZ / mLen;
      } else {
        this.diveDirX = Math.sin(this.yaw);
        this.diveDirZ = Math.cos(this.yaw);
      }
      this.yaw = Math.atan2(this.diveDirX, this.diveDirZ);
      this.vx = this.diveDirX * 15.2;
      this.vz = this.diveDirZ * 15.2;
      this.vy = -14.8;
      this.visual.playAnim('run', { loop: true, fade: 0.03, speed: 2.4, force: true });
      this.onDiveKickStart?.(this.x, this.y, this.z, this.diveDirX, this.diveDirZ);
      return true;
    }

    // 5. Grounded Shinobi Roundhouse / Push Kick (high knockback + guard break!)
    const wasSliding = this.isSliding;
    this.isSliding = false;
    this.slideTimer = 0;
    this.attackTimer = 0;
    this.parryTimer = 0;

    if (Math.hypot(moveX, moveZ) > 0.12) {
      this.yaw = Math.atan2(moveX, moveZ);
    } else if (vaultTarget) {
      this.yaw = Math.atan2(vaultTarget.x - this.x, vaultTarget.z - this.z);
    }

    this.kickDuration = KICK_DURATION;
    this.kickTimer = this.kickDuration;
    this.kickCooldown = KICK_COOLDOWN;
    this.kickDidStrike = false;

    const lunge = wasSliding ? 8.8 : 5.4;
    this.vx = Math.sin(this.yaw) * lunge;
    this.vz = Math.cos(this.yaw) * lunge;
    this.visual.playAnim('slash', { loop: false, fade: 0.03, speed: 3.0, force: true });
    return true;
  }

  public tryJumpOrWallSprint(
    moveX: number,
    moveZ: number,
    hazards: HazardManager,
    bounds?: WorldBounds,
    enemies: VaultTarget[] = [],
    assistWide = false
  ): boolean {
    // 1. If currently Wall-Sprinting, Space performs a dramatic Wall-Vault Kick!
    if (this.isWallRunning) {
      this.executeWallKick({ nx: 0, nz: 1 }, this.wallRunDir, 0.7);
      return true;
    }

    // 2. If currently Sliding, Space performs a high-momentum PARKOUR SLIDE-VAULT!
    if (this.isSliding) {
      this.isSliding = false;
      this.slideTimer = 0;
      this.isGrounded = false;
      this.vy = JUMP_VELOCITY * 1.10;
      this.vx = this.slideDirX * 12.6;
      this.vz = this.slideDirZ * 12.6;
      this.airJumpsLeft = this.stats.maxAirJumps;
      this.flipSpin = Math.PI * 2;
      this.visual.playAnim('run', { loop: true, fade: 0.04, speed: 1.85 });
      this.onSlideVault?.(this.x, 0.12, this.z, this.slideDirX, this.slideDirZ);
      return true;
    }

    // 3. If near a broken-ground Wall-Sprint Mural Wall (and road isn't sealed by a Seal Gate), latch into Wall-Sprint!
    const wallZone = hazards.getWallSprintZone(this.x, this.z);
    if (wallZone && (!bounds || bounds.maxX >= wallZone.maxX - 0.2) && (!this.isGrounded || this.z <= -2.2)) {
      this.startWallSprint(wallZone, moveX >= -0.1 ? 1 : -1);
      return true;
    }

    // 4. Airborne (or pressing against a wall) -> WALL-KICK JUMP!
    if (bounds && this.wallKickCooldown <= 0) {
      const wn = this.getWallKickNormal(bounds, assistWide);
      const pushingIntoWall = wn
        ? wn.nx * moveX + wn.nz * moveZ < -0.22
        : false;
      if (wn && (!this.isGrounded || pushingIntoWall)) {
        this.executeWallKick(wn, moveX, moveZ);
        return true;
      }
    }

    // 5. Airborne near an enemy -> ENEMY VAULT-KICK (kick off enemy to jump higher & stun them!)
    if (!this.isGrounded) {
      const vaultTarget = this.findVaultEnemy(enemies, assistWide);
      if (vaultTarget) {
        this.executeEnemyVaultKick(vaultTarget, moveX, moveZ);
        return true;
      }
    }

    // 6. Normal Ground Jump (with smooth Coyote Time forgiveness!)
    if (this.isGrounded || this.coyoteTimer > 0) {
      this.isGrounded = false;
      this.coyoteTimer = 0;
      this.vy = JUMP_VELOCITY;
      // Preserve sprint momentum seamlessly into the jump!
      this.vx *= 1.06;
      this.vz *= 1.04;
      this.airJumpsLeft = this.stats.maxAirJumps;
      this.isPlunging = false;
      this.isDiveKicking = false;
      this.visual.playAnim('run', { loop: true, fade: 0.04, speed: 1.6 });
      this.onJumpEffect?.(this.x, 0.08, this.z, false);
      return true;
    }

    // 7. Mid-Air Origami Double-Flip!
    if (this.airJumpsLeft > 0) {
      this.airJumpsLeft -= 1;
      this.vy = DOUBLE_JUMP_VELOCITY;
      this.isPlunging = false;
      this.isDiveKicking = false;
      if (Math.hypot(moveX, moveZ) > 0.15) {
        const len = Math.hypot(moveX, moveZ);
        this.vx = damp(this.vx, (moveX / len) * this.stats.moveSpeed * 1.1, 14, 0.12);
        this.vz = damp(this.vz, (moveZ / len) * this.stats.moveSpeed * 1.1, 14, 0.12);
      }
      this.flipSpin = Math.PI * 2;
      this.onJumpEffect?.(this.x, this.y, this.z, true);
      return true;
    }

    return false;
  }

  public startWallSprint(chasm: ChasmGap, dir: 1 | -1): void {
    this.isWallRunning = true;
    this.isGrounded = false;
    this.isDashing = false;
    this.isSliding = false;
    this.isPlunging = false;
    this.isDiveKicking = false;
    this.activeWallChasm = chasm;
    this.wallRunDir = dir;
    this.y = Math.max(this.y, 1.55);
    this.vy = 0;
    this.z = chasm.wallZ + 0.45;
    this.yaw = dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    this.airJumpsLeft = this.stats.maxAirJumps;
    this.invulnTimer = Math.max(this.invulnTimer, 0.25);
    this.visual.playAnim('run', { loop: true, fade: 0.04, speed: 2.3, force: true });
    this.onJumpEffect?.(this.x, this.y, this.z, true);
  }

  public tryStartDash(moveX: number, moveZ: number, aimX: number, aimZ: number): boolean {
    if (this.isDashing || this.stats.dashCharges <= 0) return false;

    this.attackTimer = 0;
    this.attackCooldown = 0;
    this.kickTimer = 0;
    this.parryTimer = 0;
    this.isWallRunning = false;
    this.isSliding = false;
    this.slideTimer = 0;
    this.isPlunging = false;
    this.isDiveKicking = false;
    this.activeWallChasm = null;

    this.stats.dashCharges -= 1;
    this.isDashing = true;
    this.dashTimer = this.dashDuration;
    this.dashStartX = this.x;
    this.dashStartZ = this.z;
    this.dashStartedGrounded = this.isGrounded;
    this.invulnTimer = Math.max(this.invulnTimer, this.dashDuration + 0.14);
    this.dashHitEnemyIds.clear();
    this.dashGhostTimer = 0;
    if (!this.isGrounded) {
      this.vy = Math.max(0, this.vy * 0.15);
    }

    const mLen = Math.hypot(moveX, moveZ);
    if (mLen > 0.1) {
      this.dashDirX = moveX / mLen;
      this.dashDirZ = moveZ / mLen;
    } else {
      const dx = aimX - this.x;
      const dz = aimZ - this.z;
      const dLen = Math.hypot(dx, dz);
      if (dLen > 0.05) {
        this.dashDirX = dx / dLen;
        this.dashDirZ = dz / dLen;
      } else {
        this.dashDirX = Math.sin(this.yaw);
        this.dashDirZ = Math.cos(this.yaw);
      }
    }

    this.yaw = Math.atan2(this.dashDirX, this.dashDirZ);
    this.visual.playAnim('run', { loop: true, fade: 0.03, speed: 2.4, force: true });
    return true;
  }

  public tryStartAttack(aimX: number, aimZ: number, useAim: boolean, downHeld = false): boolean {
    if (this.isDashing || this.isWallRunning || this.attackCooldown > 0) return false;

    const wasSliding = this.isSliding;
    if (wasSliding) {
      this.isSliding = false;
      this.slideTimer = 0;
    }
    this.isDiveKicking = false;

    if (useAim) {
      const dx = aimX - this.x;
      const dz = aimZ - this.z;
      if (Math.hypot(dx, dz) > 0.18) {
        this.yaw = Math.atan2(dx, dz);
      }
    }

    // Mid-Air Plunge Slam (S + LMB while airborne!)
    if (!this.isGrounded && downHeld && this.y > 0.75) {
      this.isPlunging = true;
      this.vy = -21.5;
      this.vx *= 0.25;
      this.vz *= 0.25;
      this.attackCooldown = 0.26;
      this.visual.playAnim('slash', { loop: false, fade: 0.03, speed: 2.6, force: true });
      return true;
    }

    const spd = this.stats.attackSpeedMul;
    this.activeAttackStep = this.comboStep;
    const isFinisher = this.activeAttackStep === 2;
    this.attackFromSlide = wasSliding;
    this.attackDuration = (isFinisher ? 0.30 : 0.22) / spd;
    this.attackTimer = this.attackDuration;
    this.attackCooldown = (isFinisher ? 0.32 : 0.20) / spd;
    this.attackDidStrike = false;
    this.comboResetTimer = 0.82;
    this.parryTimer = 0;

    // Smooth kinetic forward lunge (enhanced when canceling out of a Kinetic Slide!)
    const lungeSpd = wasSliding ? 8.2 : isFinisher ? 4.8 : 3.1;
    this.vx = Math.sin(this.yaw) * lungeSpd;
    this.vz = Math.cos(this.yaw) * lungeSpd;

    if (!this.isGrounded) {
      this.vy = Math.max(this.vy, 3.0);
    }

    this.visual.playAnim('slash', {
      loop: false,
      fade: 0.03,
      speed: (isFinisher ? 2.4 : 2.8) * spd,
      force: true,
    });
    return true;
  }

  public takeDamage(amount: number, fromX: number, fromZ: number): 'parried' | 'blocked' | 'invuln' | 'hit' | 'dead' {
    // 1. Check Active Ink Parry stance FIRST!
    if (this.parryTimer > 0) {
      this.parryTimer = 0;
      this.parryCooldown = 0.22;
      this.invulnTimer = Math.max(this.invulnTimer, 0.5);
      this.stats.dashCharges = Math.min(this.stats.maxDashCharges, this.stats.dashCharges + 1);
      this.hitFlashTimer = 0.16;
      this.onParryDeflect?.(fromX, fromZ);
      return 'parried';
    }

    if (this.invulnTimer > 0) return 'invuln';

    if (this.stats.paperGuardActive) {
      this.stats.paperGuardActive = false;
      this.invulnTimer = 0.75;
      this.hitFlashTimer = 0.2;
      return 'blocked';
    }

    this.stats.hp = Math.max(0, this.stats.hp - amount);
    this.invulnTimer = 0.7;
    this.hitFlashTimer = 0.24;
    this.isSliding = false;
    this.isDiveKicking = false;

    const dx = this.x - fromX;
    const dz = this.z - fromZ;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    this.vx = (dx / len) * 6.2;
    this.vz = (dz / len) * 6.2;

    this.visual.playAnim('hurt', { loop: false, fade: 0.04, speed: 1.8, force: true });
    return this.stats.hp <= 0 ? 'dead' : 'hit';
  }

  public update(
    dt: number,
    moveX: number,
    moveZ: number,
    aimX: number,
    aimZ: number,
    useAim: boolean,
    bounds: WorldBounds,
    hazards: HazardManager
  ): { prevX: number; prevZ: number } {
    const prevX = this.x;
    const prevZ = this.z;
    const prevVx = this.vx;
    const prevVz = this.vz;

    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.snapCooldown > 0) this.snapCooldown = Math.max(0, this.snapCooldown - dt);
    if (this.attackCooldown > 0) this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.snapPoseTimer > 0) this.snapPoseTimer = Math.max(0, this.snapPoseTimer - dt);
    if (this.parryTimer > 0) this.parryTimer = Math.max(0, this.parryTimer - dt);
    if (this.parryCooldown > 0) this.parryCooldown = Math.max(0, this.parryCooldown - dt);
    if (this.slideCooldown > 0) this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    if (this.kickCooldown > 0) this.kickCooldown = Math.max(0, this.kickCooldown - dt);
    if (this.wallKickCooldown > 0) this.wallKickCooldown = Math.max(0, this.wallKickCooldown - dt);
    if (this.coyoteTimer > 0) this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    if (this.flipSpin > 0) this.flipSpin = Math.max(0, this.flipSpin - dt * 16.5);
    if (this.landingSpring > 0.002) this.landingSpring = damp(this.landingSpring, 0, 14, dt);
    else this.landingSpring = 0;

    if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) this.comboStep = 0;
    }

    if (this.stats.dashCharges < this.stats.maxDashCharges) {
      this.dashRechargeTimer += dt;
      if (this.dashRechargeTimer >= this.stats.dashCooldown) {
        this.dashRechargeTimer -= this.stats.dashCooldown;
        this.stats.dashCharges += 1;
      }
    } else {
      this.dashRechargeTimer = 0;
    }

    // ─── WALL-SPRINT STATE ───
    if (this.isWallRunning && this.activeWallChasm) {
      const ch = this.activeWallChasm;
      const sprintSpeed = 8.4;
      this.vx = this.wallRunDir * sprintSpeed;
      this.vz = 0;
      this.vy = 0;
      this.x += this.vx * dt;
      this.z = damp(this.z, ch.wallZ + 0.45, 16, dt);
      this.y = damp(this.y, 1.85, 12, dt);
      this.yaw = this.wallRunDir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;

      this.wallSparkTimer -= dt;
      if (this.wallSparkTimer <= 0) {
        this.wallSparkTimer = 0.05;
        this.onWallSprintTick?.(this.x, this.y, this.z);
      }

      const clearedEast = this.wallRunDir > 0 && this.x >= ch.wallMaxX - 0.15;
      const clearedWest = this.wallRunDir < 0 && this.x <= ch.wallMinX + 0.15;
      if (clearedEast || clearedWest) {
        this.isWallRunning = false;
        this.activeWallChasm = null;
        this.vy = 5.4;
        this.vx = this.wallRunDir * 5.8;
        this.vz = 2.8;
      }
    } else if (this.isDashing) {
      const dashSpeed = this.stats.dashDistance / this.dashDuration;
      this.vx = this.dashDirX * dashSpeed;
      this.vz = this.dashDirZ * dashSpeed;
      this.dashTimer -= dt;
      this.dashGhostTimer -= dt;
      if (this.dashGhostTimer <= 0) {
        this.dashGhostTimer = 0.042;
        this.onDashGhost?.(this.x, this.y, this.z, this.yaw);
      }

      if (this.dashTimer <= 0) {
        this.isDashing = false;
        // Preserve smooth follow-through glide instead of hard stop!
        this.vx *= 0.52;
        this.vz *= 0.52;
        this.onDashFinish?.({
          startX: this.dashStartX,
          startZ: this.dashStartZ,
          endX: this.x,
          endZ: this.z,
          grounded: this.dashStartedGrounded && this.y < 0.35,
        });
      }
    } else if (this.isSliding) {
      // Smooth tapering Kinetic Slide with subtle steering control!
      this.slideTimer -= dt;
      const p = clamp(1 - this.slideTimer / SLIDE_DURATION, 0, 1);
      const slideSpd = 14.2 * (1 - p * 0.44);
      const steerX = moveX * 0.22;
      const steerZ = moveZ * 0.22;
      const sx = this.slideDirX + steerX * dt * 4.5;
      const sz = this.slideDirZ + steerZ * dt * 4.5;
      const sLen = Math.max(0.01, Math.hypot(sx, sz));
      this.slideDirX = sx / sLen;
      this.slideDirZ = sz / sLen;

      this.vx = damp(this.vx, this.slideDirX * slideSpd, 16, dt);
      this.vz = damp(this.vz, this.slideDirZ * slideSpd, 16, dt);
      this.yaw = lerpAngle(this.yaw, Math.atan2(this.slideDirX, this.slideDirZ), 1 - Math.exp(-18 * dt));

      this.slideTickTimer -= dt;
      if (this.slideTickTimer <= 0) {
        this.slideTickTimer = 0.055;
        this.onSlideTick?.(this.x, this.y, this.z, this.slideDirX, this.slideDirZ);
      }

      if (this.slideTimer <= 0) {
        this.isSliding = false;
        // Retain smooth exit momentum into run!
        this.vx *= 0.72;
        this.vz *= 0.72;
      }
    } else if (this.isDiveKicking) {
      this.vx = this.diveDirX * 15.2;
      this.vz = this.diveDirZ * 15.2;
      this.vy = -14.8;
      this.diveTickTimer -= dt;
      if (this.diveTickTimer <= 0) {
        this.diveTickTimer = 0.045;
        this.onDiveKickTick?.(this.x, this.y, this.z, this.diveDirX, this.diveDirZ);
      }
    } else if (this.isPlunging) {
      this.vy = -21.5;
      this.vx = damp(this.vx, 0, 8, dt);
      this.vz = damp(this.vz, 0, 8, dt);
    } else if (this.kickTimer > 0) {
      this.kickTimer -= dt;
      this.vx = damp(this.vx, moveX * this.stats.moveSpeed * 0.35, 11, dt);
      this.vz = damp(this.vz, moveZ * this.stats.moveSpeed * 0.35, 11, dt);
      if (!this.kickDidStrike && this.kickTimer <= this.kickDuration * 0.76) {
        this.kickDidStrike = true;
        this.onShinobiKick?.({
          x: this.x,
          y: this.y,
          z: this.z,
          yaw: this.yaw,
          range: 2.55,
          damage: Math.round(this.stats.attackDamage * 0.85),
          knockback: 12.2,
          kind: 'roundhouse',
        });
      }
    } else if (this.attackTimer > 0) {
      this.attackTimer -= dt;
      this.vx = damp(this.vx, moveX * this.stats.moveSpeed * 0.34, 12, dt);
      this.vz = damp(this.vz, moveZ * this.stats.moveSpeed * 0.34, 12, dt);

      if (!this.attackDidStrike && this.attackTimer <= this.attackDuration * 0.78) {
        this.attackDidStrike = true;
        const step = this.activeAttackStep;
        const isFinisher = step === 2;
        this.onSlashStrike?.({
          x: this.x,
          y: this.y,
          z: this.z,
          yaw: this.yaw,
          range: (isFinisher ? 3.55 : 2.95) * this.stats.slashRangeMul,
          arcHalfAngle: isFinisher ? Math.PI * 0.84 : Math.PI * 0.58,
          damage: Math.round(
            this.stats.attackDamage * (isFinisher ? 1.55 : this.attackFromSlide ? 1.25 : 1.0)
          ),
          comboStep: step,
          knockback: isFinisher ? 8.2 : this.attackFromSlide ? 6.0 : 4.2,
          isAerial: !this.isGrounded,
          fromSlide: this.attackFromSlide,
        });
        this.comboStep = (this.comboStep + 1) % 3;
      }
    } else {
      // Silky momentum-preserving locomotion (smooth accel on ground, fluid air control!)
      const hasInput = Math.hypot(moveX, moveZ) > 0.05;
      const targetVx = moveX * this.stats.moveSpeed;
      const targetVz = moveZ * this.stats.moveSpeed;
      const rate = this.isGrounded ? (hasInput ? 16.5 : 19.0) : hasInput ? 8.2 : 2.6;
      this.vx = damp(this.vx, targetVx, rate, dt);
      this.vz = damp(this.vz, targetVz, rate, dt);

      const moveSpd = Math.hypot(this.vx, this.vz);
      if (moveSpd > 0.55) {
        const moveYaw = Math.atan2(this.vx, this.vz);
        this.yaw = lerpAngle(this.yaw, moveYaw, 1 - Math.exp(-15 * dt));
        if (this.isGrounded) {
          const animSpd = clamp(0.85 + (moveSpd / Math.max(1, this.stats.moveSpeed)) * 0.45, 0.9, 1.55);
          this.visual.playAnim('run', { loop: true, fade: 0.09, speed: animSpd });
        }
      } else {
        if (useAim && this.isGrounded) {
          const dx = aimX - this.x;
          const dz = aimZ - this.z;
          if (Math.hypot(dx, dz) > 0.45) {
            this.yaw = lerpAngle(this.yaw, Math.atan2(dx, dz), 1 - Math.exp(-12 * dt));
          }
        }
        if (this.isGrounded && this.snapPoseTimer <= 0) {
          this.visual.playAnim('idle', { loop: true, fade: 0.14 });
        }
      }
    }

    // ─── Integrate Horizontal & Vertical Physics ───
    if (!this.isWallRunning) {
      this.x = clamp(this.x + this.vx * dt, bounds.minX + 0.55, bounds.maxX - 0.55);
      this.z = clamp(this.z + this.vz * dt, bounds.minZ + 0.45, bounds.maxZ - 0.45);

      const overChasm = hazards.getChasmAt(this.x, this.z);
      const overFallenTile = hazards.isOverFallenCrumble(this.x, this.z);
      const hasSolidFloor = !overChasm && !overFallenTile;

      // Auto-latch onto Wall-Sprint if airborne & pushing toward a North Wall-Run Mural over an open chasm!
      if (!this.isGrounded && !this.isDashing && !this.isPlunging && !this.isDiveKicking && this.y > 0.35) {
        const wz = hazards.getWallSprintZone(this.x, this.z);
        if (wz && bounds.maxX >= wz.maxX - 0.2 && (moveZ < -0.15 || this.z <= -2.6) && Math.abs(moveX) > 0.1) {
          this.startWallSprint(wz, moveX >= 0 ? 1 : -1);
        }
      }

      if (!this.isWallRunning) {
        if (!this.isDashing && !this.isDiveKicking) {
          this.vy += GRAVITY * dt;
        }
        const preLandVy = this.vy;
        this.y += this.vy * dt;

        if (hasSolidFloor && this.y <= 0) {
          const wasAirborne = !this.isGrounded;
          const wasPlunging = this.isPlunging;
          const wasDive = this.isDiveKicking;
          this.y = 0;
          this.vy = 0;
          this.isGrounded = true;
          this.isPlunging = false;
          this.isDiveKicking = false;
          this.airJumpsLeft = this.stats.maxAirJumps;

          if (wasAirborne) {
            this.landingSpring = clamp(Math.abs(preLandVy) / 14.5, 0.25, 1.0);
          }

          if (wasDive) {
            // Smooth dive-kick ground roll-out into forward momentum!
            this.vx = this.diveDirX * 9.5;
            this.vz = this.diveDirZ * 9.5;
            this.flipSpin = Math.PI * 1.4;
          }

          if (!hazards.getChasmAt(this.x + 0.8, this.z) && !hazards.getChasmAt(this.x - 0.8, this.z)) {
            this.lastSafeX = this.x;
            this.lastSafeZ = clamp(this.z, -2.5, 2.5);
          }

          if (wasPlunging) {
            this.onPlungeImpact?.(this.x, this.z, Math.round(this.stats.attackDamage * 1.9));
          }
        } else if (!hasSolidFloor) {
          if (this.isGrounded) {
            this.coyoteTimer = COYOTE_WINDOW;
          }
          this.isGrounded = false;
          this.isSliding = false;
          if (this.y < -2.6) {
            const safeX = overChasm
              ? this.x < (overChasm.minX + overChasm.maxX) * 0.5
                ? overChasm.safeWestX
                : overChasm.safeEastX
              : this.lastSafeX;
            this.x = safeX;
            this.y = 1.6;
            this.z = 0;
            this.vx = 0;
            this.vy = 0;
            this.vz = 0;
            this.isPlunging = false;
            this.isDiveKicking = false;
            this.invulnTimer = 1.0;
            this.onChasmFall?.(12);
          }
        }
      }
    }

    // ─── Smooth Cornering Bank + Kinetic Posture + Squash-Stretch Spring ───
    const ax = (this.vx - prevVx) / Math.max(0.004, dt);
    const az = (this.vz - prevVz) / Math.max(0.004, dt);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const lateralAccel = ax * rightX + az * rightZ;
    const targetBank = clamp(-lateralAccel * 0.012, -0.22, 0.22);
    this.bankRoll = damp(this.bankRoll, targetBank, 12, dt);

    this.visual.root.position.set(this.x, this.y, this.z);
    this.visual.root.rotation.y = this.yaw;

    const overGapNow = Boolean(hazards.getChasmAt(this.x, this.z));
    this.shadowMesh.visible = !overGapNow && this.y >= -0.2;
    this.shadowMesh.position.set(this.x, 0.025, this.z);
    const shadowScale = clamp(1 - this.y * 0.14, 0.42, 1.0) * (this.isSliding ? 1.18 : 1.0);
    this.shadowMesh.scale.setScalar(shadowScale);

    let tiltX = 0;
    let tiltZ = this.bankRoll;
    let twistY = 0;
    let scaleY = 1;
    let scaleXZ = 1;
    let targetYOffset = 0;

    if (this.isWallRunning) {
      tiltZ = this.wallRunDir > 0 ? 0.92 : -0.92;
      tiltX = 0.28;
    } else if (this.isSliding) {
      // Dramatic low-profile shinobi knee-slide lean!
      tiltX = -0.68;
      tiltZ = 0.16;
      twistY = -0.28;
      scaleY = 0.78;
      scaleXZ = 1.12;
      targetYOffset = -0.28;
    } else if (this.isDiveKicking) {
      tiltX = 0.82;
      tiltZ = -0.22;
      twistY = -0.45;
      scaleY = 1.14;
      scaleXZ = 0.90;
    } else if (this.flipSpin > 0) {
      tiltX = this.flipSpin;
    } else if (this.isPlunging) {
      tiltX = 0.65;
      scaleY = 1.12;
      scaleXZ = 0.9;
    } else if (this.isDashing) {
      tiltX = 0.38;
      scaleY = 0.91;
      scaleXZ = 1.08;
    } else if (this.kickTimer > 0 && this.kickDuration > 0) {
      const p = 1 - this.kickTimer / this.kickDuration;
      tiltX = -0.26 * Math.sin(p * Math.PI);
      tiltZ = 0.32 * Math.sin(p * Math.PI);
      twistY = p * Math.PI * 2;
      scaleXZ = 1.06;
    } else if (this.attackTimer > 0 && this.attackDuration > 0) {
      const p = 1 - this.attackTimer / this.attackDuration;
      tiltX = 0.18 * Math.sin(p * Math.PI);
      if (this.activeAttackStep === 0) {
        twistY = -0.35 + p * 0.72;
      } else if (this.activeAttackStep === 1) {
        twistY = 0.42 - p * 0.85;
      } else {
        twistY = p * Math.PI * 2;
        scaleY = 0.94 + Math.sin(p * Math.PI) * 0.08;
      }
    } else if (!this.isGrounded) {
      scaleY = this.vy > 0 ? 1.08 : 0.96;
      scaleXZ = this.vy > 0 ? 0.94 : 1.03;
      tiltX = clamp(this.vy * -0.014, -0.16, 0.22);
    } else if (this.snapPoseTimer > 0) {
      tiltX = -0.08;
      scaleY = 1.06;
    } else {
      // Subtle athletic forward sprint lean proportional to speed
      const hSpd = Math.hypot(this.vx, this.vz);
      tiltX = clamp(hSpd / Math.max(1, this.stats.moveSpeed), 0, 1.3) * 0.14;
    }

    // Apply smooth landing squash-and-stretch spring
    if (this.landingSpring > 0.01 && !this.isSliding) {
      scaleY *= 1 - this.landingSpring * 0.16;
      scaleXZ *= 1 + this.landingSpring * 0.11;
    }

    this.visualYOffset = damp(this.visualYOffset, targetYOffset, 20, dt);
    this.visual.modelRoot.position.y = this.visualYOffset;

    this.visual.modelRoot.rotation.x =
      this.flipSpin > 0 ? tiltX : damp(this.visual.modelRoot.rotation.x, tiltX, 20, dt);
    this.visual.modelRoot.rotation.z = damp(this.visual.modelRoot.rotation.z, tiltZ, 18, dt);
    const spinInstant = (this.attackTimer > 0 && this.activeAttackStep === 2) || this.kickTimer > 0;
    this.visual.modelRoot.rotation.y = spinInstant
      ? twistY
      : damp(this.visual.modelRoot.rotation.y, twistY, 22, dt);
    this.visual.modelRoot.scale.set(
      damp(this.visual.modelRoot.scale.x, scaleXZ, 18, dt),
      damp(this.visual.modelRoot.scale.y, scaleY, 18, dt),
      damp(this.visual.modelRoot.scale.z, scaleXZ, 18, dt)
    );

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      this.visual.setHitFlash(this.hitFlashTimer / 0.24, 0xff5a4a);
    } else {
      this.visual.setHitFlash(0);
    }

    this.shieldRing.visible = this.stats.paperGuardActive && this.isGrounded;
    if (this.shieldRing.visible) this.shieldRing.rotation.z += dt * 2.2;

    this.parryRing.visible = this.parryTimer > 0;
    if (this.parryRing.visible) {
      this.parryRing.rotation.y -= dt * 7.5;
      this.parryRing.scale.setScalar(0.96 + Math.sin(this.parryTimer * 24) * 0.08);
    }

    this.visual.update(dt, Math.hypot(this.vx, this.vz), this.vx, this.vz);
    return { prevX, prevZ };
  }
}
