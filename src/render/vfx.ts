import { viewW, viewH } from '../core/viewport';
import * as THREE from 'three';
import type { CreaseSegment, SealedPolygon } from '../core/types';
import { getInkSplatterTextures, type InkDecalVariant } from './textures';

/**
 * Build a tapered curved crescent blade-trail geometry with clean parametric UVs:
 * - u = 0..1 along the sweep direction (trailing wisp -> cutting blade tip)
 * - v = 0..1 across radial width (inner soft mist -> razor outer edge)
 * Tapers outer-inner width smoothly toward needle points at both ends (never blunt rings!).
 */
function buildTaperedSlashGeometry(
  innerR: number,
  outerR: number,
  arcSpan: number,
  segments = 34
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const ang = -arcSpan * 0.5 + u * arcSpan;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);

    // Taper crescent width cleanly to sharp sword points at both ends
    const taper = Math.sin(u * Math.PI);
    const radialWidth = (outerR - innerR) * Math.pow(taper, 0.58);
    const rOut = outerR - (1 - taper) * 0.08;
    const rIn = Math.max(0.05, rOut - radialWidth);

    // Inner vertex (v = 0) and Outer vertex (v = 1) in XZ plane
    positions.push(cosA * rIn, 0, sinA * rIn);
    uvs.push(u, 0);

    positions.push(cosA * rOut, 0, sinA * rOut);
    uvs.push(u, 1);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Custom GLSL Sword Slash Shader:
 * - Sweeping luminous cutting arc with needle-tapered ends
 * - Soft feathered inner mist fading organically to 0 alpha (NO flat comic strokes!)
 * - Razor-thin luminous white-parchment cutting spine + flowing blade-wind streaks
 */
function createSwordSlashMaterial(colorHex: number, coreHex = 0xfff8ee): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0.0 },
      uColor: { value: new THREE.Color(colorHex) },
      uCore: { value: new THREE.Color(coreHex) },
      uSeed: { value: Math.random() * 12.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uProgress;
      uniform vec3 uColor;
      uniform vec3 uCore;
      uniform float uSeed;
      varying vec2 vUv;

      void main() {
        float u = vUv.x;
        float v = vUv.y;

        // Animated sweeping wave: blade edge whips cleanly across the arc while smoky ribbon trails behind
        float head = smoothstep(0.0, 0.28, uProgress) * 1.24;
        float tail = smoothstep(0.32, 1.0, uProgress) * 1.15;

        float behindHead = 1.0 - smoothstep(head - 0.14, head + 0.04, u);
        float aheadTail = smoothstep(tail - 0.22, tail + 0.26, u);
        float sweepMask = behindHead * aheadTail;

        // Sharp curved crescent taper toward needle-point tips at both arc ends
        float arcEnds = smoothstep(0.0, 0.18, u) * smoothstep(1.0, 0.82, u);

        // Lush soft feathered radial mist (smooth translucent trail inward, silky feathered falloff outward)
        float softMist = pow(smoothstep(0.0, 0.84, v), 1.35) * smoothstep(1.0, 0.86, v);

        // Organic brushed air-wind streaks sweeping along the blade arc
        float streak1 = sin(v * 18.0 - u * 8.0 + uSeed) * 0.5 + 0.5;
        float streak2 = sin(v * 32.0 + u * 12.0 - uSeed * 1.3) * 0.5 + 0.5;
        float brushFlow = 0.72 + 0.28 * (streak1 * 0.65 + streak2 * 0.35);

        // Luminous razor-sharp katana light spine nestled near outer cutting edge
        float bladeSpine = exp(-pow((v - 0.84) / 0.085, 2.0)) * smoothstep(0.03, 0.22, u) * smoothstep(1.0, 0.78, u);
        // Secondary warm crimson glow aura hugging the cutting edge
        float outerGlow = exp(-pow((v - 0.74) / 0.22, 2.0));

        // Smooth fadeout in the final half of lifetime
        float lifeFade = 1.0 - smoothstep(0.55, 1.0, uProgress);

        float alpha = (softMist * brushFlow * 0.68 + outerGlow * 0.32 + bladeSpine * 1.05) * sweepMask * arcEnds * lifeFade;
        if (alpha < 0.01) discard;

        // Rich vermilion-crimson mist transitioning seamlessly into blazing HDR white-gold blade light
        float coreMix = clamp(bladeSpine * 1.2 + pow(v, 6.0) * 0.4, 0.0, 1.0);
        vec3 col = mix(uColor * 1.16, uCore * 1.32, coreMix);

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Custom GLSL Soft Feathered Shockwave Shader:
 * Replaces harsh flat RingGeometry donuts with an organic ink-mist & soft light ripple.
 */
function createSoftShockwaveMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0.0 },
      uColor: { value: new THREE.Color(colorHex) },
      uSeed: { value: Math.random() * 10.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uProgress;
      uniform vec3 uColor;
      uniform float uSeed;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        float ang = atan(p.y, p.x);
        float wisp = 0.82 + 0.18 * sin(ang * 7.0 + uSeed + uProgress * 4.0) * cos(ang * 4.0 - uSeed);

        // Soft Gaussian luminous wave crest + faint inner mist trail
        float crestPos = mix(0.24, 0.86, pow(uProgress, 0.65));
        float softness = mix(0.11, 0.19, uProgress);
        float crest = exp(-pow((r - crestPos) / softness, 2.0));
        float innerMist = smoothstep(crestPos, crestPos - 0.42, r) * (1.0 - smoothstep(crestPos - 0.04, crestPos + 0.02, r)) * 0.24;
        float edgeMask = smoothstep(1.0, 0.78, r);
        float lifeFade = pow(1.0 - uProgress, 1.45);

        float alpha = (crest * 0.72 + innerMist) * wisp * edgeMask * lifeFade;
        if (alpha < 0.008) discard;

        vec3 col = mix(uColor * 1.18, vec3(1.38, 1.26, 1.14), crest * 0.55 * (1.0 - uProgress));
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.84));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Custom GLSL Soft Painterly Telegraph Shader:
 * Keeps enemy AoE danger 100% readable while avoiding harsh solid geometric discs.
 */
function createSoftTelegraphMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0.05 },
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uProgress;
      uniform vec3 uColor;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        // Delicate feathered outer danger boundary
        float outerRim = exp(-pow((r - 0.93) / 0.042, 2.0)) * 0.78;

        // Soft expanding inner pulse wave showing exact strike timing
        float fillFront = mix(0.08, 0.93, uProgress);
        float innerWash = (1.0 - smoothstep(fillFront - 0.14, fillFront + 0.02, r)) * (0.12 + 0.24 * uProgress);
        float innerCrest = exp(-pow((r - fillFront) / 0.06, 2.0)) * 0.55;

        float alpha = (outerRim + innerWash + innerCrest) * smoothstep(1.0, 0.96, r);
        if (alpha < 0.01) discard;

        float warnHot = smoothstep(0.82, 1.0, uProgress);
        vec3 col = mix(uColor, vec3(1.0, 0.94, 0.88), warnHot * (outerRim + innerCrest) * 0.65);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Custom GLSL Soft Glowing Floor Crease Ribbon Shader:
 * Smooth Gaussian cross-section with bright parchment-white center & soft vermilion aura.
 */
function createSoftCreaseMaterial(lifeFrac: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLife: { value: lifeFrac },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uLife;
      varying vec2 vUv;

      void main() {
        float across = abs(vUv.x - 0.5) * 2.0; // 0 at center, 1 at edge
        float along = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);

        float aura = exp(-pow(across / 0.52, 2.0)) * 0.52;
        float core = exp(-pow(across / 0.14, 2.0)) * 0.96;

        float alpha = (aura + core) * along * uLife;
        if (alpha < 0.01) discard;

        vec3 col = mix(vec3(1.22, 0.24, 0.16), vec3(1.42, 1.28, 1.16), clamp(core * 1.1, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Custom GLSL Tapered Kinetic Smear Ribbon Shader:
 * Produces silky high-speed motion trails for slides, sword lunges, shinobi kicks, and wall-kicks.
 */
function createKineticStreakMaterial(colorHex: number, coreHex = 0xfff8ec): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0.0 },
      uColor: { value: new THREE.Color(colorHex) },
      uCore: { value: new THREE.Color(coreHex) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uProgress;
      uniform vec3 uColor;
      uniform vec3 uCore;
      varying vec2 vUv;

      void main() {
        // vUv.x = 0 (tail) -> 1 (leading tip), vUv.y = 0..1 across ribbon thickness
        float across = abs(vUv.y - 0.5) * 2.0;
        float headClip = 1.0 - smoothstep(0.86, 1.0, vUv.x);
        float tailAdvance = smoothstep(uProgress * 0.92, min(1.0, uProgress * 0.92 + 0.34), vUv.x);
        float taper = pow(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159), 0.72);
        float widthMask = smoothstep(taper, taper * 0.18, across);
        float spine = exp(-pow(across / max(0.08, taper * 0.36), 2.0));
        float lifeFade = pow(1.0 - uProgress, 1.25);

        float alpha = (widthMask * 0.55 + spine * 0.65) * headClip * tailAdvance * lifeFade;
        if (alpha < 0.01) discard;

        vec3 col = mix(uColor * 1.12, uCore * 1.35, clamp(spine * 0.85, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.88));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

interface KineticStreak {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
  vx: number;
  vy: number;
  vz: number;
}

interface SlashArc {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
}

interface Shard {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  scale: number;
  age: number;
  maxAge: number;
  color: THREE.Color;
}

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
  startR: number;
  endR: number;
}

interface DashGhost {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

interface GroundInkDecal {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  targetScale: number;
  baseOpacity: number;
}

export interface HomingCrane {
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  damage: number;
  age: number;
  maxAge: number;
  targetId: number | null;
}

export interface EnemyTelegraph {
  group: THREE.Group;
  mat: THREE.ShaderMaterial;
  radius: number;
  setProgress: (t: number) => void;
  dispose: () => void;
}

export interface FloatingNumber {
  x: number;
  y: number;
  z: number;
  text: string;
  critical: boolean;
  heal: boolean;
  age: number;
  maxAge: number;
  el: HTMLDivElement;
}

export class VfxManager {
  private scene: THREE.Scene;
  private slashArcs: SlashArc[] = [];
  private kineticStreaks: KineticStreak[] = [];
  private shockRings: ShockRing[] = [];
  private dashGhosts: DashGhost[] = [];
  private inkDecals: GroundInkDecal[] = [];
  private readonly MAX_INK_DECALS = 44;
  private inkDecalTextures: Record<InkDecalVariant, THREE.CanvasTexture> | null = null;
  public homingCranes: HomingCrane[] = [];
  private floatNums: FloatingNumber[] = [];
  private floatLayer: HTMLElement | null = null;

  // Origami paper-shard particle pool (InstancedMesh)
  private readonly MAX_SHARDS = 240;
  private shardMesh: THREE.InstancedMesh;
  private shards: Shard[] = [];
  private dummy = new THREE.Object3D();

  // Dynamic Crease & Polygon visual group
  private creaseGroup = new THREE.Group();
  private creaseMeshes: THREE.Object3D[] = [];
  private polygonFillMesh: THREE.Mesh | null = null;
  private previewLineMesh: THREE.Line | null = null;
  private elapsed = 0;

  // Reusable disc plane geometry for soft shader shockwaves & telegraphs
  private sharedQuadGeo: THREE.PlaneGeometry;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    scene.add(this.creaseGroup);

    this.sharedQuadGeo = new THREE.PlaneGeometry(2, 2);
    this.sharedQuadGeo.rotateX(-Math.PI / 2);

    // Origami triangular shard geometry
    const sGeo = new THREE.BufferGeometry();
    const verts = new Float32Array([
      0, 0.16, 0,
      -0.12, -0.1, 0.03,
      0.12, -0.1, -0.03,
    ]);
    sGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    sGeo.computeVertexNormals();
    const sMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    this.shardMesh = new THREE.InstancedMesh(sGeo, sMat, this.MAX_SHARDS);
    this.shardMesh.count = 0;
    this.shardMesh.frustumCulled = false;
    scene.add(this.shardMesh);
  }

  public setFloatingLayer(el: HTMLElement): void {
    this.floatLayer = el;
  }

  /**
   * Soft, feathered, sweeping katana slash crescent (GLSL ShaderMaterial)
   * Replaces hard comic strokes with luminous tapered blade energy!
   */
  public spawnSlashArc(
    x: number,
    z: number,
    yaw: number,
    radius: number,
    comboStep: number,
    colorHex = 0xe83126
  ): void {
    const arcSpan = comboStep === 2 ? Math.PI * 1.62 : Math.PI * 1.12;
    const innerR = radius * (comboStep === 2 ? 0.30 : 0.36);
    const geo = buildTaperedSlashGeometry(innerR, radius * 1.12, arcSpan, 40);
    const mat = createSwordSlashMaterial(colorHex, 0xfffbf4);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, comboStep === 2 ? 1.05 : 1.12, z);

    // Align crescent arc around character's forward facing (+Z at yaw=0)
    // Slight camera-facing tilt so the sweeping feathered slash reads magnificently in 2.5D!
    mesh.rotation.y = yaw - Math.PI / 2 + (comboStep === 1 ? 0.12 : -0.12);
    if (comboStep === 1) {
      mesh.scale.z = -1; // Reverse backhand sweep!
    }
    mesh.rotation.x = comboStep === 0 ? 0.28 : comboStep === 1 ? -0.26 : 0.14;
    mesh.rotation.z = comboStep === 0 ? 0.22 : comboStep === 1 ? -0.22 : 0.08;

    this.scene.add(mesh);
    this.slashArcs.push({
      mesh,
      mat,
      age: 0,
      maxAge: comboStep === 2 ? 0.40 : 0.32,
      startScale: 0.90,
      endScale: 1.18,
    });

    // Tangential 3D kinetic blade-smear streaks reinforcing directional motion blur
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const tanSign = comboStep === 1 ? -1 : 1;
    const tanX = Math.cos(yaw) * tanSign;
    const tanZ = -Math.sin(yaw) * tanSign;
    this.spawnKineticStreak(
      x + fwdX * (radius * 0.55),
      comboStep === 2 ? 1.08 : 1.18,
      z + fwdZ * (radius * 0.55),
      tanX * 0.82 + fwdX * 0.45,
      comboStep === 0 ? -0.18 : 0.16,
      tanZ * 0.82 + fwdZ * 0.45,
      radius * (comboStep === 2 ? 1.25 : 0.92),
      comboStep === 2 ? 0.42 : 0.28,
      colorHex,
      comboStep === 2 ? 0.24 : 0.18
    );
  }

  /** Spawn a sleek 3D directional kinetic motion-blur streak ribbon along a 3D velocity vector */
  public spawnKineticStreak(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    length = 2.4,
    width = 0.26,
    colorHex = 0xffede0,
    duration = 0.22
  ): void {
    const dir = new THREE.Vector3(dirX, dirY, dirZ);
    if (dir.lengthSq() < 1e-5) dir.set(1, 0, 0);
    else dir.normalize();

    const geo = new THREE.PlaneGeometry(length, width, 6, 1);
    const mat = createKineticStreakMaterial(colorHex, 0xfffaf0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);

    // Orient plane's +X along dir, tilted gently toward 2.5D camera so streak reads cleanly from front-above
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
    mesh.quaternion.copy(q);
    mesh.rotateX(0.55);

    this.scene.add(mesh);
    this.kineticStreaks.push({
      mesh,
      mat,
      age: 0,
      maxAge: duration,
      vx: dir.x * 2.8,
      vy: dir.y * 2.2,
      vz: dir.z * 2.8,
    });
  }

  /** Ground-skimming kinetic slipstream ribbons & cobblestone sparks for Kinetic Slide */
  public spawnSlideSmear(x: number, y: number, z: number, dirX: number, dirZ: number): void {
    const len = Math.max(0.01, Math.hypot(dirX, dirZ));
    const nx = dirX / len;
    const nz = dirZ / len;
    const sideX = -nz;
    const sideZ = nx;

    for (const s of [-0.32, 0.32]) {
      this.spawnKineticStreak(
        x - nx * 0.45 + sideX * s,
        Math.max(0.14, y + 0.18),
        z - nz * 0.45 + sideZ * s,
        nx,
        0.04,
        nz,
        2.1,
        0.22,
        s < 0 ? 0xf5e5cc : 0xe84836,
        0.21
      );
    }
    this.spawnPaperShards(x - nx * 0.35, Math.max(0.12, y + 0.12), z - nz * 0.35, 3, false);
  }

  /** Dynamic martial arts crescent & radial burst for Shinobi Kick, Enemy Vault-Kick & Air Dive-Kick */
  public spawnKickBurst(
    x: number,
    y: number,
    z: number,
    yaw: number,
    isDive = false,
    colorHex = 0xf4b644
  ): void {
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);

    // Tapered kinetic kick crescent
    const r = isDive ? 2.1 : 1.75;
    const geo = buildTaperedSlashGeometry(r * 0.36, r, Math.PI * 0.92, 28);
    const mat = createSwordSlashMaterial(colorHex, 0xfff9ee);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x + fwdX * 0.35, Math.max(0.55, y + 0.85), z + fwdZ * 0.35);
    mesh.rotation.y = yaw - Math.PI / 2;
    mesh.rotation.x = isDive ? 0.72 : 0.36;
    mesh.rotation.z = isDive ? -0.42 : 0.28;
    this.scene.add(mesh);
    this.slashArcs.push({
      mesh,
      mat,
      age: 0,
      maxAge: isDive ? 0.28 : 0.24,
      startScale: 0.75,
      endScale: 1.24,
    });

    this.spawnKineticStreak(
      x + fwdX * 0.5,
      Math.max(0.45, y + 0.8),
      z + fwdZ * 0.5,
      fwdX,
      isDive ? -0.68 : 0.14,
      fwdZ,
      isDive ? 3.1 : 2.3,
      isDive ? 0.36 : 0.26,
      colorHex,
      0.22
    );
    this.spawnShockRing(x + fwdX * 0.45, z + fwdZ * 0.45, 0.22, isDive ? 2.4 : 1.65, colorHex, 0.24);
    this.spawnPaperShards(x + fwdX * 0.5, Math.max(0.3, y + 0.8), z + fwdZ * 0.5, isDive ? 11 : 7, true);
  }

  /** Explosive wall-kick ink burst oriented flush against the kicked wall surface */
  public spawnWallKickBurst(
    x: number,
    y: number,
    z: number,
    reboundX: number,
    reboundZ: number
  ): void {
    const mat = createSoftShockwaveMaterial(0xf5be4f);
    const mesh = new THREE.Mesh(this.sharedQuadGeo, mat);
    mesh.position.set(x, Math.max(0.7, y + 0.5), z);
    // Tilt shockwave vertically to align with either north/south wall or east/west gate wall
    if (Math.abs(reboundZ) >= Math.abs(reboundX)) {
      mesh.rotation.x = Math.PI * 0.5;
    } else {
      mesh.rotation.z = Math.PI * 0.5;
    }
    mesh.scale.setScalar(1.85);
    this.scene.add(mesh);
    this.shockRings.push({ mesh, mat, age: 0, maxAge: 0.28, startR: 0.28, endR: 2.05 });

    this.spawnKineticStreak(x, Math.max(0.6, y + 0.6), z, reboundX, 0.85, reboundZ, 2.8, 0.32, 0xffd268, 0.25);
    this.spawnKineticStreak(x, Math.max(0.4, y + 0.35), z, reboundX, 0.45, reboundZ, 2.1, 0.22, 0xff4c3d, 0.22);
    this.spawnPaperShards(x, Math.max(0.6, y + 0.6), z, 12, true);
  }

  /** Soft feathered radial shockwave ripple on ground */
  public spawnShockRing(
    x: number,
    z: number,
    startR: number,
    endR: number,
    colorHex = 0xf23d30,
    duration = 0.36
  ): void {
    const mat = createSoftShockwaveMaterial(colorHex);
    const mesh = new THREE.Mesh(this.sharedQuadGeo, mat);
    mesh.position.set(x, 0.065, z);
    mesh.scale.setScalar(Math.max(startR, endR));
    this.scene.add(mesh);
    this.shockRings.push({ mesh, mat, age: 0, maxAge: duration, startR, endR });
  }

  /** Dramatic soft-feathered crossing sword slashes through a Snapped enemy! */
  public spawnSnapSliceBurst(x: number, z: number, critical: boolean): void {
    const count = critical ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const r = critical ? 2.1 : 1.45;
      const geo = buildTaperedSlashGeometry(r * 0.45, r, Math.PI * 0.82, 26);
      const mat = createSwordSlashMaterial(i === 0 ? 0xff3b2d : 0xd9251e, 0xfffaf2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, 1.18, z);
      // Tilt gracefully into dramatic diagonal X-cleaves facing the 2.5D camera
      mesh.rotation.x = Math.PI * 0.48 + (Math.random() - 0.5) * 0.22;
      mesh.rotation.y = (i === 0 ? 0.55 : -0.55) + (Math.random() - 0.5) * 0.25;
      mesh.rotation.z = (i === 0 ? 0.65 : -0.65);
      this.scene.add(mesh);
      this.slashArcs.push({
        mesh,
        mat,
        age: 0,
        maxAge: critical ? 0.30 : 0.22,
        startScale: 0.78,
        endScale: 1.24,
      });
    }
    this.spawnPaperShards(x, 1.15, z, critical ? 26 : 12, critical);
    if (critical) {
      this.spawnShockRing(x, z, 0.5, 2.7, 0xff3b2d, 0.32);
    }
  }

  /** Fold-Dash crimson mist afterimage silhouette streak */
  public spawnDashGhost(x: number, z: number, yaw: number): void {
    const geo = new THREE.ConeGeometry(0.42, 1.45, 5);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xe63529,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, 0.85, z);
    mesh.rotation.y = yaw;
    mesh.rotation.x = 0.28;
    this.scene.add(mesh);
    this.dashGhosts.push({ mesh, mat, age: 0, maxAge: 0.24 });
  }

  /** Burst of tumbling origami paper & crimson ink shards */
  public spawnPaperShards(
    x: number,
    y: number,
    z: number,
    count: number,
    crimsonHeavy = false
  ): void {
    const colors = crimsonHeavy
      ? [0xff3b2d, 0xd4221b, 0xf6ebd6, 0x1e1815]
      : [0xf6ebd6, 0xe8dcc6, 0xd4221b, 0x221b18];

    for (let i = 0; i < count; i++) {
      if (this.shards.length >= this.MAX_SHARDS) this.shards.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.4 + Math.random() * 6.2;
      this.shards.push({
        x: x + (Math.random() - 0.5) * 0.4,
        y: y + (Math.random() - 0.5) * 0.4,
        z: z + (Math.random() - 0.5) * 0.4,
        vx: Math.cos(ang) * spd,
        vy: 2.6 + Math.random() * 5.4,
        vz: Math.sin(ang) * spd,
        rx: Math.random() * 6,
        ry: Math.random() * 6,
        rz: Math.random() * 6,
        vrx: (Math.random() - 0.5) * 14,
        vry: (Math.random() - 0.5) * 14,
        scale: 0.8 + Math.random() * 1.15,
        age: 0,
        maxAge: 0.52 + Math.random() * 0.45,
        color: new THREE.Color(colors[i % colors.length]),
      });
    }
  }

  /** Spawn a homing folded paper crane projectile (Crimson Cranes upgrade) */
  public spawnHomingCrane(x: number, z: number, angle: number, damage: number): void {
    const g = new THREE.Group();
    const matW = new THREE.MeshBasicMaterial({ color: 0xfff2e4, side: THREE.DoubleSide });
    const matR = new THREE.MeshBasicMaterial({ color: 0xe62d24, side: THREE.DoubleSide });

    const body = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.55, 3), matR);
    body.rotation.x = Math.PI / 2;
    g.add(body);

    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([0, 0, 0.1, 0.42, 0.08, -0.1, 0, 0, -0.18]), 3)
    );
    const wingL = new THREE.Mesh(wingGeo, matW);
    const wingR = wingL.clone();
    wingR.scale.x = -1;
    g.add(wingL, wingR);

    g.position.set(x, 1.15, z);
    g.rotation.y = angle;
    this.scene.add(g);

    this.homingCranes.push({
      mesh: g,
      x,
      y: 1.15,
      z,
      vx: Math.sin(angle) * 14,
      vz: Math.cos(angle) * 14,
      damage,
      age: 0,
      maxAge: 2.2,
      targetId: null,
    });
  }

  public removeHomingCrane(index: number): void {
    const c = this.homingCranes[index];
    if (!c) return;
    this.scene.remove(c.mesh);
    this.homingCranes.splice(index, 1);
  }

  /** Sync soft feathered crimson floor creases and sealed polygon highlight */
  public syncCreases(
    segments: CreaseSegment[],
    sealed: SealedPolygon | null,
    previewClosing: { ax: number; az: number; bx: number; bz: number } | null
  ): void {
    for (const obj of this.creaseMeshes) {
      this.creaseGroup.remove(obj);
      obj.traverse((child) => {
        const m = child as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
          else m.material.dispose();
        }
      });
    }
    this.creaseMeshes = [];

    if (this.polygonFillMesh) {
      this.creaseGroup.remove(this.polygonFillMesh);
      this.polygonFillMesh.geometry.dispose();
      (this.polygonFillMesh.material as THREE.Material).dispose();
      this.polygonFillMesh = null;
    }

    if (this.previewLineMesh) {
      this.creaseGroup.remove(this.previewLineMesh);
      this.previewLineMesh.geometry.dispose();
      (this.previewLineMesh.material as THREE.Material).dispose();
      this.previewLineMesh = null;
    }

    for (const seg of segments) {
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const ang = Math.atan2(dx, dz);
      const lifeFrac = Math.max(0.25, 1 - seg.age / seg.maxAge);

      const holder = new THREE.Group();
      holder.position.set((seg.ax + seg.bx) * 0.5, 0.082, (seg.az + seg.bz) * 0.5);
      holder.rotation.y = ang;

      // Single smooth feathered Gaussian glow strip (no hard stacked rectangles!)
      const stripGeo = new THREE.PlaneGeometry(0.76, len + 0.36);
      stripGeo.rotateX(-Math.PI / 2);
      const stripMat = createSoftCreaseMaterial(lifeFrac);
      holder.add(new THREE.Mesh(stripGeo, stripMat));

      // Subtle glowing origami vertex sparks at endpoints
      for (const endZ of [-len * 0.5, len * 0.5]) {
        const pinGeo = new THREE.PlaneGeometry(0.36, 0.36);
        pinGeo.rotateX(-Math.PI / 2);
        const pinMat = new THREE.MeshBasicMaterial({
          color: 0xffede2,
          transparent: true,
          opacity: 0.72 * lifeFrac,
          depthWrite: false,
        });
        const pin = new THREE.Mesh(pinGeo, pinMat);
        pin.rotation.y = Math.PI / 4;
        pin.scale.setScalar(0.55);
        pin.position.set(0, 0.008, endZ);
        holder.add(pin);
      }

      this.creaseGroup.add(holder);
      this.creaseMeshes.push(holder);
    }

    if (sealed && sealed.points.length >= 3) {
      const shape = new THREE.Shape();
      shape.moveTo(sealed.points[0].x, -sealed.points[0].z);
      for (let i = 1; i < sealed.points.length; i++) {
        shape.lineTo(sealed.points[i].x, -sealed.points[i].z);
      }
      shape.closePath();

      const polyGeo = new THREE.ShapeGeometry(shape);
      polyGeo.rotateX(-Math.PI / 2);
      const polyMat = new THREE.MeshBasicMaterial({
        color: 0xff3b2d,
        transparent: true,
        opacity: 0.19,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.polygonFillMesh = new THREE.Mesh(polyGeo, polyMat);
      this.polygonFillMesh.position.y = 0.064;
      this.creaseGroup.add(this.polygonFillMesh);
    }

    if (previewClosing) {
      const pts = [
        new THREE.Vector3(previewClosing.ax, 0.062, previewClosing.az),
        new THREE.Vector3(previewClosing.bx, 0.062, previewClosing.bz),
      ];
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const lineMat = new THREE.LineDashedMaterial({
        color: sealed ? 0xffa48f : 0xff5a45,
        dashSize: 0.42,
        gapSize: 0.28,
        transparent: true,
        opacity: sealed ? 0.78 : 0.42,
      });
      this.previewLineMesh = new THREE.Line(lineGeo, lineMat);
      this.previewLineMesh.computeLineDistances();
      this.creaseGroup.add(this.previewLineMesh);
    }
  }

  /** Soft feathered painterly radial telegraph for enemy strikes */
  public createEnemyTelegraph(x: number, z: number, radius: number, colorHex = 0xe62e24): EnemyTelegraph {
    const group = new THREE.Group();
    group.position.set(x, 0.048, z);

    const mat = createSoftTelegraphMaterial(colorHex);
    const disc = new THREE.Mesh(this.sharedQuadGeo, mat);
    disc.scale.setScalar(radius);
    group.add(disc);
    this.scene.add(group);

    return {
      group,
      mat,
      radius,
      setProgress: (t: number) => {
        mat.uniforms.uProgress.value = Math.max(0.05, Math.min(1, t));
      },
      dispose: () => {
        this.scene.remove(group);
        mat.dispose();
      },
    };
  }

  /** Floating calligraphic damage / heal numbers */
  public spawnFloatingText(
    x: number,
    y: number,
    z: number,
    text: string,
    opts: { critical?: boolean; heal?: boolean } = {}
  ): void {
    if (!this.floatLayer) return;
    const el = document.createElement('div');
    el.className = `dmg-pop${opts.critical ? ' crit' : ''}${opts.heal ? ' heal' : ''}`;
    el.textContent = text;
    this.floatLayer.appendChild(el);
    this.floatNums.push({
      x: x + (Math.random() - 0.5) * 0.5,
      y,
      z: z + (Math.random() - 0.5) * 0.5,
      text,
      critical: Boolean(opts.critical),
      heal: Boolean(opts.heal),
      age: 0,
      maxAge: opts.critical ? 0.95 : 0.72,
      el,
    });
  }

  /** Paint a persistent sumi-e ink or crimson seal splatter onto solid ground flagstones / bridge planks */
  public spawnInkDecal(
    x: number,
    z: number,
    opts: { variant?: InkDecalVariant; scale?: number; rotY?: number; opacity?: number } = {}
  ): void {
    // Never paint floating splatters over open bridge/ravine chasms
    if (
      (x > 20.5 && x < 24.5) ||
      (x > 46.7 && x < 50.9) ||
      (x > 77.1 && x < 81.1)
    ) {
      return;
    }
    if (!this.inkDecalTextures) {
      this.inkDecalTextures = getInkSplatterTextures();
    }

    const variant = opts.variant ?? 'sumi';
    const targetScale = (opts.scale ?? 1.75) * (0.86 + Math.random() * 0.28);
    const baseOpacity = opts.opacity ?? (variant === 'crimson' ? 0.72 : 0.66);

    // Cap pool cleanly by removing oldest decal when full
    while (this.inkDecals.length >= this.MAX_INK_DECALS) {
      const oldest = this.inkDecals.shift();
      if (oldest) {
        this.scene.remove(oldest.mesh);
        oldest.mat.dispose();
      }
    }

    const mat = new THREE.MeshBasicMaterial({
      map: this.inkDecalTextures[variant],
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(this.sharedQuadGeo, mat);
    mesh.position.set(x, 0.022 + this.inkDecals.length * 0.0002, z);
    mesh.rotation.y = opts.rotY ?? Math.random() * Math.PI * 2;
    mesh.scale.setScalar(targetScale * 0.35);
    this.scene.add(mesh);

    this.inkDecals.push({
      mesh,
      mat,
      age: 0,
      maxAge: 24.0,
      targetScale,
      baseOpacity,
    });
  }

  public clearAll(): void {
    this.syncCreases([], null, null);
    for (const d of this.inkDecals) {
      this.scene.remove(d.mesh);
      d.mat.dispose();
    }
    this.inkDecals = [];
    for (const s of this.slashArcs) {
      this.scene.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.mat.dispose();
    }
    this.slashArcs = [];
    for (const k of this.kineticStreaks) {
      this.scene.remove(k.mesh);
      k.mesh.geometry.dispose();
      k.mat.dispose();
    }
    this.kineticStreaks = [];
    for (const r of this.shockRings) {
      this.scene.remove(r.mesh);
      r.mat.dispose();
    }
    this.shockRings = [];
    for (const g of this.dashGhosts) {
      this.scene.remove(g.mesh);
      g.mesh.geometry.dispose();
      g.mat.dispose();
    }
    this.dashGhosts = [];
    for (const c of this.homingCranes) this.scene.remove(c.mesh);
    this.homingCranes = [];
    this.shards = [];
    this.shardMesh.count = 0;
    for (const f of this.floatNums) f.el.remove();
    this.floatNums = [];
  }

  public update(dt: number, camera: THREE.Camera): void {
    this.elapsed += dt;

    if (this.polygonFillMesh) {
      const m = this.polygonFillMesh.material as THREE.MeshBasicMaterial;
      m.opacity = 0.15 + Math.sin(this.elapsed * 7.2) * 0.06;
    }

    // Sweeping soft GLSL sword slash crescents
    for (let i = this.slashArcs.length - 1; i >= 0; i--) {
      const s = this.slashArcs[i];
      s.age += dt;
      const t = s.age / s.maxAge;
      if (t >= 1) {
        this.scene.remove(s.mesh);
        s.mesh.geometry.dispose();
        s.mat.dispose();
        this.slashArcs.splice(i, 1);
      } else {
        s.mat.uniforms.uProgress.value = t;
        const sc = s.startScale + (s.endScale - s.startScale) * (1 - Math.pow(1 - t, 3));
        const flipZ = s.mesh.scale.z < 0 ? -1 : 1;
        s.mesh.scale.set(sc, sc, sc * flipZ);
      }
    }

    // 3D directional kinetic motion-blur streaks
    for (let i = this.kineticStreaks.length - 1; i >= 0; i--) {
      const k = this.kineticStreaks[i];
      k.age += dt;
      const t = k.age / k.maxAge;
      if (t >= 1) {
        this.scene.remove(k.mesh);
        k.mesh.geometry.dispose();
        k.mat.dispose();
        this.kineticStreaks.splice(i, 1);
      } else {
        k.mat.uniforms.uProgress.value = t;
        k.mesh.position.x += k.vx * dt;
        k.mesh.position.y += k.vy * dt;
        k.mesh.position.z += k.vz * dt;
      }
    }

    // Soft feathered shockwaves
    for (let i = this.shockRings.length - 1; i >= 0; i--) {
      const r = this.shockRings[i];
      r.age += dt;
      const t = r.age / r.maxAge;
      if (t >= 1) {
        this.scene.remove(r.mesh);
        r.mat.dispose();
        this.shockRings.splice(i, 1);
      } else {
        r.mat.uniforms.uProgress.value = t;
        const eased = 1 - Math.pow(1 - t, 2.5);
        r.mesh.scale.setScalar(r.startR + (r.endR - r.startR) * eased);
      }
    }

    // Persistent sumi-e ink & crimson seal ground decals (crisp splash-in, slow natural dry/fade)
    for (let i = this.inkDecals.length - 1; i >= 0; i--) {
      const d = this.inkDecals[i];
      d.age += dt;
      if (d.age >= d.maxAge) {
        this.scene.remove(d.mesh);
        d.mat.dispose();
        this.inkDecals.splice(i, 1);
      } else {
        const popT = Math.min(1, d.age / 0.09);
        const easedPop = 1 - Math.pow(1 - popT, 3);
        d.mesh.scale.setScalar(d.targetScale * (0.35 + 0.65 * easedPop));
        const fadeStart = d.maxAge - 6.0;
        if (d.age > fadeStart) {
          d.mat.opacity = d.baseOpacity * (1 - (d.age - fadeStart) / 6.0);
        }
      }
    }

    // Dash afterimages
    for (let i = this.dashGhosts.length - 1; i >= 0; i--) {
      const g = this.dashGhosts[i];
      g.age += dt;
      const t = g.age / g.maxAge;
      if (t >= 1) {
        this.scene.remove(g.mesh);
        g.mesh.geometry.dispose();
        g.mat.dispose();
        this.dashGhosts.splice(i, 1);
      } else {
        g.mat.opacity = 0.34 * (1 - t);
        g.mesh.scale.setScalar(1 - t * 0.25);
      }
    }

    // Origami paper shards
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        this.shards.splice(i, 1);
        continue;
      }
      s.vy -= 14 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < 0.06) {
        s.y = 0.06;
        s.vy *= -0.35;
        s.vx *= 0.7;
        s.vz *= 0.7;
      }
      s.rx += s.vrx * dt;
      s.ry += s.vry * dt;
    }

    this.shardMesh.count = this.shards.length;
    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      const fade = 1 - s.age / s.maxAge;
      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.rotation.set(s.rx, s.ry, s.rz);
      this.dummy.scale.setScalar(s.scale * fade);
      this.dummy.updateMatrix();
      this.shardMesh.setMatrixAt(i, this.dummy.matrix);
      this.shardMesh.setColorAt(i, s.color);
    }
    this.shardMesh.instanceMatrix.needsUpdate = true;
    if (this.shardMesh.instanceColor) this.shardMesh.instanceColor.needsUpdate = true;

    // Project floating damage numbers into screen coordinates
    const proj = new THREE.Vector3();
    const w = viewW();
    const h = viewH();
    for (let i = this.floatNums.length - 1; i >= 0; i--) {
      const f = this.floatNums[i];
      f.age += dt;
      const t = f.age / f.maxAge;
      if (t >= 1) {
        f.el.remove();
        this.floatNums.splice(i, 1);
        continue;
      }
      f.y += dt * (f.critical ? 2.4 : 1.7);
      proj.set(f.x, f.y, f.z).project(camera);
      const sx = (proj.x * 0.5 + 0.5) * w;
      const sy = (-proj.y * 0.5 + 0.5) * h;
      f.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${(1 + (f.critical ? 0.25 : 0) * (1 - t)).toFixed(2)})`;
      f.el.style.opacity = `${Math.max(0, 1 - Math.pow(t, 2.2)).toFixed(2)}`;
    }
  }
}
