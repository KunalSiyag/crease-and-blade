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
}

export interface PlayerDashCompleteEvent {
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  grounded: boolean;
}

const GRAVITY = -28.0;
const JUMP_VELOCITY = 10.6;
const DOUBLE_JUMP_VELOCITY = 9.4;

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

  // Vertical & Wall-Sprint traversal state
  public isGrounded = true;
  public isWallRunning = false;
  public isPlunging = false;
  private activeWallChasm: ChasmGap | null = null;
  private wallRunDir = 1; // +1 East or -1 West
  private wallSparkTimer = 0;
  private airJumpsLeft = 1;
  private flipSpin = 0;
  private lastSafeX = 1.6;
  private lastSafeZ = 0.2;

  // Combat state machine
  private attackTimer = 0;
  private attackDuration = 0;
  private attackDidStrike = false;
  private activeAttackStep = 0;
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

    // Luminous Golden-Crimson Ink Parry Stance Ring (horizontal waist-level halo, visible from every facing angle!)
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
    this.activeWallChasm = null;
    this.airJumpsLeft = stats.maxAirJumps;
    this.flipSpin = 0;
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

  public tryStartParry(): boolean {
    if (this.parryCooldown > 0 || this.isDashing || this.isWallRunning || this.isPlunging) return false;
    this.parryTimer = 0.42;
    this.parryCooldown = 0.85;
    this.attackTimer = 0;
    this.vx *= 0.35;
    this.vz *= 0.35;
    this.visual.playAnim('idle', { loop: true, fade: 0.03, force: true });
    this.onParryStart?.();
    return true;
  }

  public tryJumpOrWallSprint(moveX: number, hazards: HazardManager, bounds?: WorldBounds): boolean {
    // 1. If currently Wall-Sprinting, Space performs a dramatic Wall-Vault Hop!
    if (this.isWallRunning) {
      this.isWallRunning = false;
      this.activeWallChasm = null;
      this.vy = 9.2;
      this.vx = this.wallRunDir * 7.0;
      this.vz = 2.6; // Vault gracefully back onto road lane!
      this.airJumpsLeft = Math.max(1, this.airJumpsLeft);
      this.flipSpin = Math.PI * 2;
      this.onJumpEffect?.(this.x, this.y, this.z, true);
      return true;
    }

    // 2. If near a broken-ground Wall-Sprint Mural Wall (and road isn't sealed by a Seal Gate), latch into Wall-Sprint!
    const wallZone = hazards.getWallSprintZone(this.x, this.z);
    if (wallZone && (!bounds || bounds.maxX >= wallZone.maxX - 0.2) && (!this.isGrounded || this.z <= -2.2)) {
      this.startWallSprint(wallZone, moveX >= -0.1 ? 1 : -1);
      return true;
    }

    // 3. Normal Ground Jump
    if (this.isGrounded) {
      this.isGrounded = false;
      this.vy = JUMP_VELOCITY;
      this.airJumpsLeft = this.stats.maxAirJumps;
      this.isPlunging = false;
      this.visual.playAnim('run', { loop: true, fade: 0.04, speed: 1.6 });
      this.onJumpEffect?.(this.x, 0.08, this.z, false);
      return true;
    }

    // 4. Mid-Air Origami Double-Flip!
    if (this.airJumpsLeft > 0) {
      this.airJumpsLeft -= 1;
      this.vy = DOUBLE_JUMP_VELOCITY;
      this.isPlunging = false;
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
    this.isPlunging = false;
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
    this.parryTimer = 0;
    this.isWallRunning = false;
    this.isPlunging = false;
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
      this.vy = Math.max(0, this.vy * 0.15); // Crisp horizontal air-dash hang!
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
    this.attackDuration = (isFinisher ? 0.30 : 0.22) / spd;
    this.attackTimer = this.attackDuration;
    this.attackCooldown = (isFinisher ? 0.32 : 0.20) / spd;
    this.attackDidStrike = false;
    this.comboResetTimer = 0.78;
    this.parryTimer = 0;

    // Grounded, subtle forward step (never launches off-screen!)
    const lungeSpd = isFinisher ? 4.4 : 2.8;
    this.vx = Math.sin(this.yaw) * lungeSpd;
    this.vz = Math.cos(this.yaw) * lungeSpd;

    if (!this.isGrounded) {
      this.vy = Math.max(this.vy, 2.8); // Graceful air-combo hang time!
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
      this.parryCooldown = 0.22; // Quick chain-parry reward!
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

    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.snapCooldown > 0) this.snapCooldown = Math.max(0, this.snapCooldown - dt);
    if (this.attackCooldown > 0) this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.snapPoseTimer > 0) this.snapPoseTimer = Math.max(0, this.snapPoseTimer - dt);
    if (this.parryTimer > 0) this.parryTimer = Math.max(0, this.parryTimer - dt);
    if (this.parryCooldown > 0) this.parryCooldown = Math.max(0, this.parryCooldown - dt);
    if (this.flipSpin > 0) this.flipSpin = Math.max(0, this.flipSpin - dt * 16.5);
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

    // ─── WALL-SPRINT STATE (running sideways along painted North Chasm mural!) ───
    if (this.isWallRunning && this.activeWallChasm) {
      const ch = this.activeWallChasm;
      const sprintSpeed = 7.9;
      this.vx = this.wallRunDir * sprintSpeed;
      this.vz = 0;
      this.vy = 0;
      this.x += this.vx * dt;
      this.z = damp(this.z, ch.wallZ + 0.45, 16, dt);
      this.y = damp(this.y, 1.85, 12, dt);
      this.yaw = this.wallRunDir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;

      this.wallSparkTimer -= dt;
      if (this.wallSparkTimer <= 0) {
        this.wallSparkTimer = 0.055;
        this.onWallSprintTick?.(this.x, this.y, this.z);
      }

      // Clean automatic vault onto far ledge when clearing the wall!
      const clearedEast = this.wallRunDir > 0 && this.x >= ch.wallMaxX - 0.15;
      const clearedWest = this.wallRunDir < 0 && this.x <= ch.wallMinX + 0.15;
      if (clearedEast || clearedWest) {
        this.isWallRunning = false;
        this.activeWallChasm = null;
        this.vy = 5.2;
        this.vx = this.wallRunDir * 5.2;
        this.vz = 2.8; // Step gracefully back into center of road!
      }
    } else if (this.isDashing) {
      const dashSpeed = this.stats.dashDistance / this.dashDuration;
      this.vx = this.dashDirX * dashSpeed;
      this.vz = this.dashDirZ * dashSpeed;
      this.dashTimer -= dt;
      this.dashGhostTimer -= dt;
      if (this.dashGhostTimer <= 0) {
        this.dashGhostTimer = 0.045;
        this.onDashGhost?.(this.x, this.y, this.z, this.yaw);
      }

      if (this.dashTimer <= 0) {
        this.isDashing = false;
        this.vx *= 0.35;
        this.vz *= 0.35;
        this.onDashFinish?.({
          startX: this.dashStartX,
          startZ: this.dashStartZ,
          endX: this.x,
          endZ: this.z,
          grounded: this.dashStartedGrounded && this.y < 0.35,
        });
      }
    } else if (this.isPlunging) {
      this.vy = -21.5;
      this.vx = damp(this.vx, 0, 8, dt);
      this.vz = damp(this.vz, 0, 8, dt);
    } else if (this.attackTimer > 0) {
      this.attackTimer -= dt;
      this.vx = damp(this.vx, moveX * this.stats.moveSpeed * 0.28, 14, dt);
      this.vz = damp(this.vz, moveZ * this.stats.moveSpeed * 0.28, 14, dt);

      if (!this.attackDidStrike && this.attackTimer <= this.attackDuration * 0.78) {
        this.attackDidStrike = true;
        const step = this.activeAttackStep;
        const isFinisher = step === 2;
        this.onSlashStrike?.({
          x: this.x,
          y: this.y,
          z: this.z,
          yaw: this.yaw,
          range: (isFinisher ? 3.55 : 2.9) * this.stats.slashRangeMul,
          arcHalfAngle: isFinisher ? Math.PI * 0.84 : Math.PI * 0.58,
          damage: Math.round(this.stats.attackDamage * (isFinisher ? 1.55 : 1.0)),
          comboStep: step,
          knockback: isFinisher ? 8.2 : 4.2,
          isAerial: !this.isGrounded,
        });
        this.comboStep = (this.comboStep + 1) % 3;
      }
    } else {
      const targetVx = moveX * this.stats.moveSpeed;
      const targetVz = moveZ * this.stats.moveSpeed;
      const accel = Math.hypot(moveX, moveZ) > 0.05 ? 20 : 26;
      this.vx = damp(this.vx, targetVx, accel, dt);
      this.vz = damp(this.vz, targetVz, accel, dt);

      const moveSpd = Math.hypot(this.vx, this.vz);
      if (moveSpd > 0.65) {
        const moveYaw = Math.atan2(this.vx, this.vz);
        this.yaw = lerpAngle(this.yaw, moveYaw, 1 - Math.exp(-16 * dt));
        if (this.isGrounded) {
          this.visual.playAnim('run', { loop: true, fade: 0.09, speed: 1.18 });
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
      if (!this.isGrounded && !this.isDashing && !this.isPlunging && this.y > 0.35) {
        const wz = hazards.getWallSprintZone(this.x, this.z);
        if (wz && bounds.maxX >= wz.maxX - 0.2 && (moveZ < -0.15 || this.z <= -2.6) && Math.abs(moveX) > 0.1) {
          this.startWallSprint(wz, moveX >= 0 ? 1 : -1);
        }
      }

      if (!this.isWallRunning) {
        if (!this.isDashing) {
          this.vy += GRAVITY * dt;
        }
        this.y += this.vy * dt;

        if (hasSolidFloor && this.y <= 0) {
          const wasPlunging = this.isPlunging;
          this.y = 0;
          this.vy = 0;
          this.isGrounded = true;
          this.isPlunging = false;
          this.airJumpsLeft = this.stats.maxAirJumps;

          // Record safe ledge spot whenever solidly planted away from chasm lips
          if (!hazards.getChasmAt(this.x + 0.8, this.z) && !hazards.getChasmAt(this.x - 0.8, this.z)) {
            this.lastSafeX = this.x;
            this.lastSafeZ = clamp(this.z, -2.5, 2.5);
          }

          if (wasPlunging) {
            this.onPlungeImpact?.(this.x, this.z, Math.round(this.stats.attackDamage * 1.9));
          }
        } else if (!hasSolidFloor) {
          this.isGrounded = false;
          // Fell down into broken chasm / ink river -> cleanly reform on nearest safe ledge!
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
            this.invulnTimer = 1.0;
            this.onChasmFall?.(12);
          }
        }
      }
    }

    // ─── Visual Sync + Crisp Combat, Wall-Sprint & Flip Animation Polish ───
    this.visual.root.position.set(this.x, this.y, this.z);
    this.visual.root.rotation.y = this.yaw;

    // Grounded shadow stays at y=0.025 (hides cleanly over deep chasms!)
    const overGapNow = Boolean(hazards.getChasmAt(this.x, this.z));
    this.shadowMesh.visible = !overGapNow && this.y >= -0.2;
    this.shadowMesh.position.set(this.x, 0.025, this.z);
    const shadowScale = clamp(1 - this.y * 0.14, 0.42, 1.0);
    this.shadowMesh.scale.setScalar(shadowScale);

    let tiltX = 0;
    let tiltZ = 0;
    let twistY = 0;
    let scaleY = 1;
    let scaleXZ = 1;

    if (this.isWallRunning) {
      // Dramatic 55° shinobi lean sideways onto the painted North mural wall!
      tiltZ = this.wallRunDir > 0 ? 0.92 : -0.92;
      tiltX = 0.28;
    } else if (this.flipSpin > 0) {
      tiltX = this.flipSpin;
    } else if (this.isPlunging) {
      tiltX = 0.65;
      scaleY = 1.12;
      scaleXZ = 0.9;
    } else if (this.isDashing) {
      tiltX = 0.34;
      scaleY = 0.92;
      scaleXZ = 1.07;
    } else if (this.attackTimer > 0 && this.attackDuration > 0) {
      const p = 1 - this.attackTimer / this.attackDuration;
      tiltX = 0.16 * Math.sin(p * Math.PI);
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
    } else if (this.snapPoseTimer > 0) {
      tiltX = -0.08;
      scaleY = 1.06;
    }

    this.visual.modelRoot.rotation.x =
      this.flipSpin > 0 ? tiltX : damp(this.visual.modelRoot.rotation.x, tiltX, 20, dt);
    this.visual.modelRoot.rotation.z = damp(this.visual.modelRoot.rotation.z, tiltZ, 18, dt);
    this.visual.modelRoot.rotation.y =
      this.attackTimer > 0 && this.activeAttackStep === 2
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
