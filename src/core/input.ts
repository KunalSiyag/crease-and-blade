import * as THREE from 'three';

const BUFFER_WINDOW = 0.16;

export class InputManager {
  private keys = new Set<string>();
  private mouseNdc = new THREE.Vector2(0, 0);
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private aimWorld = new THREE.Vector3(4, 0, 0);
  private hasPointerMoved = false;

  private attackBuffer = 0;
  private jumpBuffer = 0;
  private dashBuffer = 0;
  private slideBuffer = 0;
  private kickBuffer = 0;
  private snapBuffer = 0;
  private parryBuffer = 0;
  private cranePowerBuffer = 0;
  private ultimateBuffer = 0;
  private attackHeld = false;
  private touchAttackHeld = false;

  // Touch / virtual controls override
  public touchMoveX = 0;
  public touchMoveZ = 0;
  public usingTouch = false;

  private onPauseToggle?: () => void;
  private onMuteToggle?: () => void;
  private onStoryAdvance?: () => void;

  private canvas: HTMLCanvasElement;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: {
      onPauseToggle?: () => void;
      onMuteToggle?: () => void;
      onStoryAdvance?: () => void;
    } = {}
  ) {
    this.canvas = canvas;
    this.onPauseToggle = callbacks.onPauseToggle;
    this.onMuteToggle = callbacks.onMuteToggle;
    this.onStoryAdvance = callbacks.onStoryAdvance;
    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      this.usingTouch = false;
      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        if (document.activeElement === document.body || document.activeElement === this.canvas) {
          e.preventDefault();
        }
      }
      if (!this.keys.has(code)) {
        if (code === 'Enter') {
          this.onStoryAdvance?.();
        } else if (code === 'Space') {
          this.onStoryAdvance?.();
          this.jumpBuffer = BUFFER_WINDOW;
        } else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyK') {
          if (this.isDownHeld()) {
            this.slideBuffer = BUFFER_WINDOW;
          } else {
            this.dashBuffer = BUFFER_WINDOW;
          }
        } else if (code === 'KeyC' || code === 'ControlLeft' || code === 'ControlRight') {
          this.slideBuffer = BUFFER_WINDOW;
        } else if (code === 'KeyV' || code === 'KeyX') {
          this.kickBuffer = BUFFER_WINDOW;
        } else if (code === 'KeyE') {
          this.snapBuffer = BUFFER_WINDOW;
        } else if (code === 'KeyQ') {
          this.parryBuffer = BUFFER_WINDOW;
        } else if (code === 'KeyR') {
          this.cranePowerBuffer = BUFFER_WINDOW;
        } else if (code === 'KeyF') {
          this.ultimateBuffer = BUFFER_WINDOW;
        } else if (code === 'KeyJ') {
          this.attackBuffer = BUFFER_WINDOW;
        } else if (code === 'Escape' || code === 'KeyP') {
          this.onPauseToggle?.();
        } else if (code === 'KeyM') {
          this.onMuteToggle?.();
        }
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.attackHeld = false;
      this.touchAttackHeld = false;
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      this.usingTouch = false;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.hasPointerMoved = true;
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      this.usingTouch = false;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.hasPointerMoved = true;

      if (e.button === 0) {
        this.attackBuffer = BUFFER_WINDOW;
        this.attackHeld = true;
      } else if (e.button === 2) {
        this.snapBuffer = BUFFER_WINDOW;
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.attackHeld = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  public setTouchMove(x: number, z: number): void {
    this.touchMoveX = x;
    this.touchMoveZ = z;
    if (Math.hypot(x, z) > 0.05) this.usingTouch = true;
  }

  public setTouchAttackHeld(held: boolean): void {
    this.touchAttackHeld = held;
    if (held) {
      this.usingTouch = true;
      this.attackBuffer = BUFFER_WINDOW;
    }
  }

  public triggerAttack(): void { this.attackBuffer = BUFFER_WINDOW; }
  public triggerJump(): void { this.jumpBuffer = BUFFER_WINDOW; }
  public triggerDash(): void { this.dashBuffer = BUFFER_WINDOW; }
  public triggerSlide(): void { this.slideBuffer = BUFFER_WINDOW; }
  public triggerKick(): void { this.kickBuffer = BUFFER_WINDOW; }
  public triggerSnap(): void { this.snapBuffer = BUFFER_WINDOW; }
  public triggerParry(): void { this.parryBuffer = BUFFER_WINDOW; }
  public triggerCranePower(): void { this.cranePowerBuffer = BUFFER_WINDOW; }
  public triggerUltimate(): void { this.ultimateBuffer = BUFFER_WINDOW; }

  public isDownHeld(): boolean {
    return this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchMoveZ > 0.65;
  }

  public isJumpHeld(): boolean {
    return this.keys.has('Space');
  }

  public tickBuffers(dt: number): void {
    if (this.attackBuffer > 0) this.attackBuffer = Math.max(0, this.attackBuffer - dt);
    if (this.jumpBuffer > 0) this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (this.dashBuffer > 0) this.dashBuffer = Math.max(0, this.dashBuffer - dt);
    if (this.slideBuffer > 0) this.slideBuffer = Math.max(0, this.slideBuffer - dt);
    if (this.kickBuffer > 0) this.kickBuffer = Math.max(0, this.kickBuffer - dt);
    if (this.snapBuffer > 0) this.snapBuffer = Math.max(0, this.snapBuffer - dt);
    if (this.parryBuffer > 0) this.parryBuffer = Math.max(0, this.parryBuffer - dt);
    if (this.cranePowerBuffer > 0) this.cranePowerBuffer = Math.max(0, this.cranePowerBuffer - dt);
    if (this.ultimateBuffer > 0) this.ultimateBuffer = Math.max(0, this.ultimateBuffer - dt);
  }

  public consumeAttack(): boolean {
    if (this.attackBuffer > 0 || this.attackHeld || this.touchAttackHeld) {
      this.attackBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeJump(): boolean {
    if (this.jumpBuffer > 0) {
      this.jumpBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeDash(): boolean {
    if (this.dashBuffer > 0) {
      this.dashBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeSlide(): boolean {
    if (this.slideBuffer > 0) {
      this.slideBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeKick(): boolean {
    if (this.kickBuffer > 0) {
      this.kickBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeSnap(): boolean {
    if (this.snapBuffer > 0) {
      this.snapBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeParry(): boolean {
    if (this.parryBuffer > 0) {
      this.parryBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeCranePower(): boolean {
    if (this.cranePowerBuffer > 0) {
      this.cranePowerBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeUltimate(): boolean {
    if (this.ultimateBuffer > 0) {
      this.ultimateBuffer = 0;
      return true;
    }
    return false;
  }

  public clearBuffers(): void {
    this.attackBuffer = 0;
    this.jumpBuffer = 0;
    this.dashBuffer = 0;
    this.slideBuffer = 0;
    this.kickBuffer = 0;
    this.snapBuffer = 0;
    this.parryBuffer = 0;
    this.cranePowerBuffer = 0;
    this.ultimateBuffer = 0;
    this.attackHeld = false;
    this.touchAttackHeld = false;
  }

  public getMoveVector(): { x: number; z: number } {
    let sx = 0;
    let sz = 0;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) sx += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) sx -= 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) sz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) sz += 1;

    if (Math.abs(this.touchMoveX) > 0.04 || Math.abs(this.touchMoveZ) > 0.04) {
      sx = this.touchMoveX;
      sz = this.touchMoveZ;
    }

    const len = Math.hypot(sx, sz);
    if (len < 1e-4) return { x: 0, z: 0 };
    const norm = Math.max(1, len);
    return { x: sx / norm, z: sz / norm };
  }

  public updateAimWorld(camera: THREE.Camera): THREE.Vector3 {
    if (!this.hasPointerMoved) return this.aimWorld;
    this.raycaster.setFromCamera(this.mouseNdc, camera);
    this.raycaster.ray.intersectPlane(this.groundPlane, this.aimWorld);
    return this.aimWorld;
  }

  public hasPointer(): boolean { return this.hasPointerMoved && !this.usingTouch; }
  public getAimWorld(): THREE.Vector3 { return this.aimWorld; }
}
