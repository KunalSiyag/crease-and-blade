import * as THREE from 'three';
import { createWoodblockMaterial, type SurfaceLightingProfile } from './shaders';
import {
  createBambooLeafTexture,
  createBannerTexture,
  createBarkPBR,
  createBridgePlankPBR,
  createCedarFoliageTexture,
  createCourtyardFloorPBR,
  createMapleFoliageTexture,
  createMossyEarthPBR,
  createRoadFlagstonePBR,
  createRoofTilePBR,
  createShojiTexture,
  createWeatheredGranitePBR,
  createWoodlandShrubTexture,
  getForgedMetalDetailMaps,
  getSoftWarmGlowTexture,
  getWashiPaperDetailMaps,
  type PBRTextureSet,
} from './textures';

export const WORLD_MIN_X = -7.5;
export const WORLD_MAX_X = 124.5;
export const LANE_MIN_Z = -4.35;
export const LANE_MAX_Z = 4.35;

interface Petal {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vr: number;
  scale: number;
}

interface FloatingRiverLantern {
  group: THREE.Group;
  glowMat: THREE.MeshStandardMaterial;
  baseX: number;
  baseZ: number;
  phase: number;
}

interface SwayTarget {
  obj: THREE.Object3D;
  baseRotZ: number;
  baseRotX: number;
  phase: number;
  amp: number;
}

interface AtmosphericMote {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  phase: number;
  scale: number;
}

/** Smooth organic rolling height profile for the northern woodland hillside (zero flat horizon cutoff!) */
function sampleNorthHillY(worldX: number, worldZ: number): number {
  const depth = Math.max(0, -worldZ - 4.8); // 0 at north road curb, up to 28 at far rear slope
  const u = Math.min(1, depth / 28.0);
  // Natural undulating knolls peaking around z ≈ -20..-22, then rolling softly DOWN behind the crest
  const undulation =
    Math.sin(worldX * 0.14 + 0.6) * 0.92 +
    Math.cos(worldX * 0.31 - 1.1) * 0.52 +
    Math.sin(worldX * 0.64 + worldZ * 0.25) * 0.22;
  const bell = Math.sin(u * Math.PI * 0.88);
  const rearDrop = u > 0.66 ? Math.pow((u - 0.66) / 0.34, 1.8) * 3.4 : 0;
  const localBump = Math.sin(worldX * 0.38) * Math.cos(worldZ * 0.42) * 0.16;
  return -0.18 + bell * (2.35 + undulation * (0.35 + 0.65 * Math.min(1, u * 1.8))) + localBump - rearDrop;
}

function pbrMat(
  pbr: PBRTextureSet,
  opts: {
    color?: number;
    normalScale?: number;
    roughness?: number;
    metalness?: number;
    envMapIntensity?: number;
    side?: THREE.Side;
    lightingProfile?: SurfaceLightingProfile;
  } = {}
): THREE.MeshStandardMaterial {
  return createWoodblockMaterial({
    color: opts.color ?? 0xffffff,
    map: pbr.map,
    normalMap: pbr.normalMap,
    normalScale: opts.normalScale ?? 1.25,
    roughnessMap: pbr.roughnessMap,
    roughness: opts.roughness ?? 1.0,
    metalness: opts.metalness ?? 0.05,
    envMapIntensity: opts.envMapIntensity ?? 0.95,
    side: opts.side,
    lightingProfile: opts.lightingProfile,
  });
}

/** Deterministic pseudo-random helper for consistent procedural placement */
function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Gently displace vertices of a BufferGeometry for natural carved/weathered rock look */
function displaceRockGeometry(geo: THREE.BufferGeometry, seed: number, amp = 0.18): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7 - seed * 0.6) * 0.55 +
      Math.sin(z * 4.3 + y * 3.5 + seed * 1.3) * 0.45;
    const scale = 1 + n * amp;
    pos.setXYZ(i, x * scale, y * scale, z * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

export class AdventureWorld25D {
  private scene: THREE.Scene;
  private banners: THREE.Mesh[] = [];
  private lanternGlows: THREE.Mesh[] = [];
  private fireMaterials: THREE.ShaderMaterial[] = [];
  private swayTargets: SwayTarget[] = [];
  private riverMat: THREE.ShaderMaterial | null = null;
  private skyMat: THREE.ShaderMaterial | null = null;
  private mistMaterials: THREE.ShaderMaterial[] = [];
  private sunShaftMaterials: THREE.ShaderMaterial[] = [];
  private riverLanterns: FloatingRiverLantern[] = [];

  // Shared procedural PBR texture sets (created once per world instance)
  private barkPBR: PBRTextureSet;
  private roofPBR: PBRTextureSet;
  private stonePBR: PBRTextureSet;
  private mapleLeafTex: THREE.CanvasTexture;
  private bambooLeafTex: THREE.CanvasTexture;
  private shrubTex: THREE.CanvasTexture;
  private cedarTex: THREE.CanvasTexture;
  private metalDetail: { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture };
  private washiDetail: { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture };

  // Shared materials for foliage & architectural trims
  private barkMat: THREE.MeshStandardMaterial;
  private stoneMat: THREE.MeshStandardMaterial;
  private darkStoneMat: THREE.MeshStandardMaterial;
  private vermilionLacquerMat: THREE.MeshStandardMaterial;
  private agedBronzeMat: THREE.MeshStandardMaterial;
  private forgedIronMat: THREE.MeshStandardMaterial;
  private darkCedarMat: THREE.MeshStandardMaterial;

  // Parallax vista layers that glide smoothly with camera X
  private sunGroup = new THREE.Group();
  private farMountains = new THREE.Group();
  private midMountains = new THREE.Group();

  // Encounter Seal Gates (left & right barriers when combat locks a chapter arena)
  private leftGate = new THREE.Group();
  private rightGate = new THREE.Group();
  private gateAlpha = 0;
  private gateTargetAlpha = 0;
  private gateMaterials: THREE.ShaderMaterial[] = [];

  // Drifting autumn maple leaves & floating golden sun-motes / embers (follows camera X)
  private petalMesh: THREE.InstancedMesh;
  private petals: Petal[] = [];
  private moteMesh!: THREE.InstancedMesh;
  private motes: AtmosphericMote[] = [];
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private elapsed = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    scene.background = new THREE.Color(0xd8c0a0);
    scene.fog = new THREE.Fog(0xd8bfa0, 24, 92);

    this.barkPBR = createBarkPBR();
    this.roofPBR = createRoofTilePBR(4, 2);
    this.stonePBR = createWeatheredGranitePBR(2, 2);
    this.mapleLeafTex = createMapleFoliageTexture();
    this.bambooLeafTex = createBambooLeafTexture();
    this.shrubTex = createWoodlandShrubTexture();
    this.cedarTex = createCedarFoliageTexture();
    this.metalDetail = getForgedMetalDetailMaps();
    this.washiDetail = getWashiPaperDetailMaps();

    this.barkMat = pbrMat(this.barkPBR, {
      color: 0xd8c8b6,
      normalScale: 1.45,
      roughness: 0.96,
      metalness: 0.02,
      envMapIntensity: 0.65,
    });
    this.stoneMat = pbrMat(this.stonePBR, {
      color: 0xc2b6a4,
      normalScale: 1.25,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.78,
    });
    this.darkStoneMat = pbrMat(this.stonePBR, {
      color: 0x564c44,
      normalScale: 1.35,
      roughness: 0.94,
      metalness: 0.06,
      envMapIntensity: 0.72,
    });
    this.vermilionLacquerMat = createWoodblockMaterial({
      color: 0xb8261d,
      normalMap: this.barkPBR.normalMap,
      normalScale: 0.26,
      roughness: 0.28,
      metalness: 0.08,
      envMapIntensity: 1.32,
      lightingProfile: 'lacquer',
    });
    this.agedBronzeMat = createWoodblockMaterial({
      color: 0xc99c46,
      normalMap: this.metalDetail.normalMap,
      normalScale: 0.44,
      roughnessMap: this.metalDetail.roughnessMap,
      roughness: 0.30,
      metalness: 0.88,
      envMapIntensity: 1.58,
      lightingProfile: 'metal',
    });
    this.forgedIronMat = createWoodblockMaterial({
      color: 0x2d2a28,
      normalMap: this.metalDetail.normalMap,
      normalScale: 0.58,
      roughnessMap: this.metalDetail.roughnessMap,
      roughness: 0.42,
      metalness: 0.82,
      envMapIntensity: 1.38,
      lightingProfile: 'metal',
    });
    this.darkCedarMat = createWoodblockMaterial({
      color: 0x3a2a20,
      normalMap: this.barkPBR.normalMap,
      normalScale: 0.82,
      roughness: 0.80,
      metalness: 0.04,
      envMapIntensity: 0.78,
      lightingProfile: 'wood',
    });

    this.buildParallaxSkyAndMountains();
    this.buildRoadAndBridge();
    this.buildZone1WhisperingTorii();
    this.buildZone2InkBridge();
    this.buildZone3LanternPath();
    this.buildZone4CrimsonSteps();
    this.buildZone5PagodaSanctum();
    this.buildVolumetricSunShafts();
    this.buildEncounterSealGates();
    this.petalMesh = this.buildDriftingPetals();
    this.moteMesh = this.buildAtmosphericMotes();
  }

  private buildParallaxSkyAndMountains(): void {
    // 1. Golden-hour atmospheric sunset sky backdrop with glowing sun disc & animated FBM cloud wisps
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p *= 2.04;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          // Horizon sits around vUv.y = 0.36..0.54 (matching camera framing of the top vista)
          float h = clamp((vUv.y - 0.30) / 0.55, 0.0, 1.0);
          vec3 valleyMist = vec3(0.84, 0.74, 0.61);
          vec3 sunsetGold = vec3(0.95, 0.72, 0.49);
          vec3 warmRose   = vec3(0.76, 0.58, 0.56);
          vec3 autumnSky  = vec3(0.42, 0.52, 0.66);

          vec3 col = mix(valleyMist, sunsetGold, smoothstep(0.0, 0.34, h));
          col = mix(col, warmRose, smoothstep(0.30, 0.62, h));
          col = mix(col, autumnSky, smoothstep(0.54, 1.0, h));

          // Golden-vermilion sun orb nestled near upper-right vista horizon
          vec2 sunPos = vec2(0.56, 0.49);
          vec2 d = (vUv - sunPos) * vec2(3.1, 1.0);
          float r = length(d);
          float sunDisc = smoothstep(0.095, 0.072, r);
          float sunHalo = exp(-r * 4.5) * 0.55 + exp(-r * 1.8) * 0.25;
          col += vec3(1.05, 0.58, 0.28) * sunHalo;
          col = mix(col, vec3(1.22, 1.02, 0.78), sunDisc * 0.94);

          // Soft backlit high autumn cloud bands drifting gently across the sky
          vec2 cuv = vec2(vUv.x * 7.5 + uTime * 0.012, vUv.y * 5.0);
          float c1 = fbm(cuv);
          float c2 = fbm(cuv * 1.8 - vec2(uTime * 0.008, 0.4));
          float cloudBand = smoothstep(0.42, 0.76, c1 * 0.65 + c2 * 0.35)
            * smoothstep(0.24, 0.42, vUv.y)
            * smoothstep(0.88, 0.56, vUv.y);
          vec3 cloudLit = mix(vec3(0.95, 0.83, 0.70), vec3(1.0, 0.92, 0.80), exp(-r * 2.0));
          col = mix(col, cloudLit, cloudBand * 0.48);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      fog: false,
      depthWrite: false,
    });

    const skyPlane = new THREE.Mesh(new THREE.PlaneGeometry(240, 72), this.skyMat);
    skyPlane.position.set(24, 3.0, -64);
    this.sunGroup.add(skyPlane);
    this.scene.add(this.sunGroup);

    // 2. Continuous procedurally displaced alpine mountain ridges (replaces low-poly cones!)
    const buildMountainRidge = (cfg: {
      width: number;
      baseY: number;
      z: number;
      seed: number;
      amp: number;
      baseColor: THREE.Color;
      peakColor: THREE.Color;
      sunColor: THREE.Color;
      freq: number;
      segsX: number;
    }): THREE.Mesh => {
      const segsY = 10;
      const geo = new THREE.PlaneGeometry(cfg.width, 1, cfg.segsX, segsY);
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const tmp = new THREE.Color();

      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i);
        const pyNorm = pos.getY(i) + 0.5; // 0 at bottom, 1 at crest
        const nx = px * cfg.freq + cfg.seed;

        // Craggy multi-peak Japanese alpine ridgeline (sharp ridge-noise profile instead of smooth mounds!)
        const r1 = 1.0 - Math.abs(Math.sin(nx * 0.42 + 0.4));
        const r2 = 1.0 - Math.abs(Math.sin(nx * 1.08 - 0.9));
        const r3 = 1.0 - Math.abs(Math.sin(nx * 2.65 + 1.7));
        const crag = Math.sin(nx * 6.8 + 0.5) * 0.045 + Math.cos(nx * 11.4) * 0.025;
        const ridge = Math.pow(r1, 1.35) * 0.62 + Math.pow(r2, 1.55) * 0.42 + r3 * 0.22 + crag + 0.16;
        const crestH = ridge * cfg.amp;

        // Slope faces slightly toward camera for natural 3D light grazing
        const zDepth = (1 - pyNorm) * 4.2 + Math.sin(nx * 2.1 + pyNorm * 3.0) * 0.9;
        const yVal = cfg.baseY + pyNorm * crestH;
        pos.setXYZ(i, px, yVal, zDepth);

        // Compute rough east-facing slope gradient to catch warm sunset light
        const nextX = (px + 0.8) * cfg.freq + cfg.seed;
        const nextRidge =
          Math.abs(Math.sin(nextX * 0.55) * 0.55 + Math.cos(nextX * 1.18 + 1.1) * 0.35) +
          Math.abs(Math.sin(nextX * 2.45 - 0.7)) * 0.28;
        const sunFace = THREE.MathUtils.clamp((nextRidge - ridge) * 4.2 + 0.35, 0, 1);

        tmp.copy(cfg.baseColor).lerp(cfg.peakColor, Math.pow(pyNorm, 0.8));
        tmp.lerp(cfg.sunColor, sunFace * pyNorm * 0.55);
        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.95,
        metalness: 0.02,
        envMapIntensity: 0.55,
        flatShading: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.z = cfg.z;
      return mesh;
    };

    // Far Misty Alpine Mountain Range (soft cool slate-indigo atmospheric perspective)
    const farRidge = buildMountainRidge({
      width: 260,
      baseY: -9.5,
      z: -52,
      seed: 1.7,
      amp: 14.5,
      baseColor: new THREE.Color(0xc4b099),
      peakColor: new THREE.Color(0x7c8290),
      sunColor: new THREE.Color(0xdfab84),
      freq: 0.056,
      segsX: 220,
    });
    farRidge.position.x = 46;
    this.farMountains.add(farRidge);
    this.scene.add(this.farMountains);

    // Mid-ground Misty Forested Foothills (recessed cleanly behind our cedar/maple forest treeline)
    const midRidge = buildMountainRidge({
      width: 240,
      baseY: -8.6,
      z: -35,
      seed: 5.2,
      amp: 11.4,
      baseColor: new THREE.Color(0xa6947e),
      peakColor: new THREE.Color(0x555c58),
      sunColor: new THREE.Color(0xb67d5b),
      freq: 0.088,
      segsX: 200,
    });
    midRidge.position.x = 52;
    this.midMountains.add(midRidge);

    // Delicate atmospheric silhouette temple pagodas nestled into distant misty mountain ridges
    const distTempleMat = createWoodblockMaterial({
      color: 0x5d5753,
      roughness: 0.95,
      metalness: 0.02,
      envMapIntensity: 0.45,
    });
    for (const px of [16, 54, 96, 126]) {
      const pg = new THREE.Group();
      const nx = (px - 52) * 0.088 + 5.2;
      const r1 = 1.0 - Math.abs(Math.sin(nx * 0.42 + 0.4));
      const r2 = 1.0 - Math.abs(Math.sin(nx * 1.08 - 0.9));
      const r3 = 1.0 - Math.abs(Math.sin(nx * 2.65 + 1.7));
      const ridgeH = (Math.pow(r1, 1.35) * 0.62 + Math.pow(r2, 1.55) * 0.42 + r3 * 0.22 + 0.16) * 11.4;
      pg.position.set(px, -8.6 + ridgeH - 0.85, -34.2);
      pg.scale.setScalar(0.75);
      for (let t = 0; t < 3; t++) {
        const w = 2.2 - t * 0.46;
        const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.58, 0.68, w * 0.58), distTempleMat);
        body.position.y = t * 0.88 + 0.34;
        pg.add(body);

        const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.88, 0.42, 4), distTempleMat);
        roof.rotation.y = Math.PI / 4;
        roof.position.y = t * 0.88 + 0.78;
        pg.add(roof);
      }
      const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.08, 1.0, 5), distTempleMat);
      sp.position.y = 3.2;
      pg.add(sp);
      this.midMountains.add(pg);
    }
    this.scene.add(this.midMountains);

    // 3. Multi-octave drifting FBM valley mist ribbons cradling the rolling forest ridge & alpine peaks
    const addValleyMist = (z: number, y: number, h: number, opacity: number, speed: number, warmMix: number) => {
      const mMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: opacity },
          uSpeed: { value: speed },
          uWarmMix: { value: warmMix },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uOpacity;
          uniform float uSpeed;
          uniform float uWarmMix;
          varying vec2 vUv;

          float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float noise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
              mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
              f.y
            );
          }

          void main() {
            vec2 p1 = vec2(vUv.x * 26.0 + uTime * uSpeed, vUv.y * 3.2);
            vec2 p2 = vec2(vUv.x * 54.0 - uTime * uSpeed * 0.65, vUv.y * 6.0 + 1.7);
            float wisp = noise(p1) * 0.62 + noise(p2) * 0.38;
            float vFade = smoothstep(0.0, 0.34, vUv.y) * smoothstep(1.0, 0.10, vUv.y);
            float a = vFade * smoothstep(0.20, 0.85, wisp) * uOpacity;
            if (a < 0.005) discard;
            vec3 coolHaze = vec3(0.76, 0.72, 0.72);
            vec3 warmSunMist = vec3(0.96, 0.85, 0.70);
            vec3 col = mix(coolHaze, warmSunMist, clamp(vUv.y * 0.75 + uWarmMix * 0.5, 0.0, 1.0));
            gl_FragColor = vec4(col, a);
          }
        `,
        transparent: true,
        depthWrite: false,
        fog: false,
      });
      this.mistMaterials.push(mMat);
      const mist = new THREE.Mesh(new THREE.PlaneGeometry(250, h), mMat);
      mist.position.set(56, y, z);
      this.scene.add(mist);
    };
    addValleyMist(-42.0, 0.6, 12.0, 0.44, 0.16, 0.55);
    addValleyMist(-26.5, 2.2, 8.6, 0.48, -0.14, 0.65);
    addValleyMist(-15.5, 1.7, 5.4, 0.24, 0.11, 0.42);
  }

  private buildRoadAndBridge(): void {
    const addRoadSpan = (x0: number, x1: number) => {
      const len = x1 - x0;
      const roadPBR = createRoadFlagstonePBR(Math.max(1, len / 4.8), 1.85);
      const mat = pbrMat(roadPBR, {
        normalScale: 1.38,
        roughness: 1.0,
        metalness: 0.05,
        envMapIntensity: 0.92,
      });
      // Solid slab thickness so edges over ravines show realistic stone depth
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, 0.44, 10.2), mat);
      mesh.position.set((x0 + x1) * 0.5, -0.22, 0);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    };

    const addBridgeSpan = (x0: number, x1: number) => {
      const len = x1 - x0;
      const cx = (x0 + x1) * 0.5;
      const bridgePBR = createBridgePlankPBR(Math.max(1, len / 3.8));
      const mat = pbrMat(bridgePBR, {
        normalScale: 1.32,
        roughness: 0.96,
        metalness: 0.06,
        envMapIntensity: 0.95,
      });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.36, 9.8), mat);
      deck.position.set(cx, -0.17, 0);
      deck.receiveShadow = true;
      deck.castShadow = true;
      this.scene.add(deck);

      // Structural dark cedar stringers beneath bridge deck
      for (const sz of [-4.1, 0, 4.1]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(len + 0.1, 0.34, 0.36), this.darkCedarMat);
        beam.position.set(cx, -0.5, sz);
        this.scene.add(beam);
      }
      // Cross joists every ~3.2m
      for (let jx = x0 + 0.8; jx < x1 - 0.4; jx += 3.2) {
        const joist = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 9.5), this.darkCedarMat);
        joist.position.set(jx, -0.48, 0);
        this.scene.add(joist);
      }
    };

    // Deep rocky chasm ravines beneath Ground Break 1 (20.6..24.4) and Ground Break 3 (77.2..81.0)
    const abyssFloorMat = new THREE.MeshBasicMaterial({ color: 0x110e0d });
    const chasmMistMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float swirl = 0.55 + 0.45 * sin(vUv.y * 14.0 + uTime * 1.1) * cos(vUv.x * 8.0 - uTime * 0.7);
          float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
          float a = swirl * edge * 0.48;
          gl_FragColor = vec4(0.56, 0.48, 0.42, a);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    this.mistMaterials.push(chasmMistMat);

    for (const [ax0, ax1, seed] of [
      [20.6, 24.4, 11],
      [77.2, 81.0, 47],
    ] as const) {
      const cx = (ax0 + ax1) * 0.5;
      const w = ax1 - ax0;

      const well = new THREE.Mesh(new THREE.PlaneGeometry(w + 2.4, 34), abyssFloorMat);
      well.rotation.x = -Math.PI / 2;
      well.position.set(cx, -3.6, 2.5);
      this.scene.add(well);

      // Rising chasm fog plane
      const mist = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.8, 28), chasmMistMat);
      mist.rotation.x = -Math.PI / 2;
      mist.position.set(cx, -1.55, 2.0);
      this.scene.add(mist);

      // Layered rugged volcanic/granite cliff buttresses lining West & East chasm walls
      for (const edgeX of [ax0, ax1]) {
        const dir = edgeX === ax0 ? -1 : 1;
        // Main cliff face wall
        const cliff = new THREE.Mesh(new THREE.BoxGeometry(0.65, 3.6, 11.4), this.darkStoneMat);
        cliff.position.set(edgeX + dir * 0.28, -2.05, 0);
        cliff.receiveShadow = true;
        this.scene.add(cliff);

        // Sculpted rocky outcroppings jutting slightly into the chasm abyss
        for (let iz = 0; iz < 6; iz++) {
          const rz = -4.2 + iz * 1.7 + (hash1(seed + iz * 3) - 0.5) * 0.45;
          const rockGeo = displaceRockGeometry(
            new THREE.IcosahedronGeometry(0.55 + hash1(seed + iz * 7) * 0.35, 1),
            seed + iz * 13,
            0.26
          );
          const rock = new THREE.Mesh(rockGeo, iz % 2 === 0 ? this.darkStoneMat : this.stoneMat);
          rock.scale.set(0.65, 1.45, 1.2);
          rock.position.set(edgeX + dir * 0.16, -0.95 - (iz % 2) * 0.55, rz);
          rock.receiveShadow = true;
          this.scene.add(rock);
        }
      }
    }

    // Segment A: Zone 1 Stone Road (-12..20.6) -> CHASM 1 (20.6..24.4) -> landing (24.4..25.1)
    addRoadSpan(-12, 20.6);
    addRoadSpan(24.4, 25.1);

    // Segment B: Zone 2 Wooden Shrine Bridge (25..46.8) -> BROKEN BRIDGE CHASM 2 (46.8..50.8) -> landing (50.8..53.1)
    addBridgeSpan(25.0, 46.8);
    addBridgeSpan(50.8, 53.1);

    // Splintered snapped bridge beams jutting into Broken Bridge Chasm 2 (46.8..50.8)
    for (const [bx, dir] of [[46.8, 1], [50.8, -1]] as const) {
      for (let i = 0; i < 4; i++) {
        const plankLen = 0.55 + hash1(bx + i * 9) * 0.72;
        const bz = -3.4 + i * 2.25;
        const splinter = new THREE.Mesh(
          new THREE.BoxGeometry(plankLen, 0.18, 0.42),
          this.darkCedarMat
        );
        splinter.position.set(bx + dir * (plankLen * 0.38), -0.24 - i * 0.03, bz);
        splinter.rotation.z = -dir * (0.14 + hash1(i * 17) * 0.18);
        splinter.rotation.y = (hash1(i * 23) - 0.5) * 0.25;
        this.scene.add(splinter);
      }
    }

    // Segment C: Zone 3 Stone Avenue (53..77.2) -> RAVINE CHASM 3 (77.2..81.0) -> Zone 4 Steps (81.0..102.2)
    addRoadSpan(53.0, 77.2);
    addRoadSpan(81.0, 102.2);

    // Segment D: Zone 5 Grand Enso Boss Forecourt (102..130)
    const sanctumPBR = createCourtyardFloorPBR();
    const sanctumMat = pbrMat(sanctumPBR, {
      normalScale: 1.38,
      roughness: 0.92,
      metalness: 0.07,
      envMapIntensity: 1.05,
    });
    const sanctumFloor = new THREE.Mesh(new THREE.BoxGeometry(29, 0.45, 13.8), sanctumMat);
    sanctumFloor.position.set(116, -0.22, 0);
    sanctumFloor.receiveShadow = true;
    this.scene.add(sanctumFloor);

    // Continuous organic rolling northern woodland hills (curved ridge crest + rear drop eliminates any flat horizon edge!)
    const northHillStretches: Array<[number, number]> = [
      [-12, 25.1],
      [53.0, 132.0],
    ];
    for (const [x0, x1] of northHillStretches) {
      const len = x1 - x0;
      const cx = (x0 + x1) * 0.5;
      const earthPBR = createMossyEarthPBR(Math.max(2, len / 7.5), 3.6);
      const hillMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: earthPBR.map,
        normalMap: earthPBR.normalMap,
        normalScale: new THREE.Vector2(1.28, 1.28),
        roughnessMap: earthPBR.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
        envMapIntensity: 0.62,
      });

      const backGeo = new THREE.PlaneGeometry(len, 28, Math.max(12, Math.floor(len / 2.2)), 14);
      backGeo.rotateX(-Math.PI / 2);
      const bPos = backGeo.attributes.position;
      const bColors = new Float32Array(bPos.count * 3);
      const nearCol = new THREE.Color(0xffffff);
      const crestCol = new THREE.Color(0xb8baa2);
      const tmpC = new THREE.Color();

      for (let i = 0; i < bPos.count; i++) {
        const vx = bPos.getX(i) + cx;
        const wz = bPos.getZ(i) - 18.8; // spans z = -4.8 .. -32.8
        const wy = sampleNorthHillY(vx, wz);
        bPos.setY(i, wy);

        const depthFrac = THREE.MathUtils.clamp((-wz - 6.0) / 22.0, 0, 1);
        tmpC.copy(nearCol).lerp(crestCol, depthFrac * 0.62);
        bColors[i * 3] = tmpC.r;
        bColors[i * 3 + 1] = tmpC.g;
        bColors[i * 3 + 2] = tmpC.b;
      }
      backGeo.setAttribute('color', new THREE.BufferAttribute(bColors, 3));
      backGeo.computeVertexNormals();
      const backBank = new THREE.Mesh(backGeo, hillMat);
      backBank.position.set(cx, 0, -18.8);
      backBank.receiveShadow = true;
      this.scene.add(backBank);

      this.populateWoodlandHillside(x0, x1);
    }

    // Front southern mossy bank & carved granite road curbs (split cleanly across Chasms 1 & 3!)
    const bankStretches: Array<[number, number]> = [
      [-12, 20.6],
      [24.4, 25.1],
      [53.0, 77.2],
      [81.0, 132.0],
    ];
    for (const [x0, x1] of bankStretches) {
      const len = x1 - x0;
      const cx = (x0 + x1) * 0.5;
      const earthPBR = createMossyEarthPBR(Math.max(1.5, len / 7.5), 2);
      const bankMat = pbrMat(earthPBR, {
        normalScale: 1.25,
        roughness: 1.0,
        metalness: 0.02,
        envMapIntensity: 0.65,
      });

      // Front southern mossy bank
      const frontBank = new THREE.Mesh(new THREE.PlaneGeometry(len, 14), bankMat);
      frontBank.rotation.x = -Math.PI / 2;
      frontBank.position.set(cx, -0.18, 11.8);
      frontBank.receiveShadow = true;
      this.scene.add(frontBank);

      // Carved unstretched granite road curb blocks along north edge
      const curbPBR = createWeatheredGranitePBR(Math.max(1, len / 2.2), 1);
      const curbMat = pbrMat(curbPBR, { color: 0xbcb09e, normalScale: 1.2, roughness: 0.94 });
      const northCurb = new THREE.Mesh(new THREE.BoxGeometry(len, 0.30, 0.48), curbMat);
      northCurb.position.set(cx, 0.11, -5.18);
      northCurb.receiveShadow = true;
      northCurb.castShadow = true;
      this.scene.add(northCurb);

      // Low mossy kerbside accent stones along the north curb
      if (len > 4) {
        for (let sx = x0 + 2.2; sx < x1 - 1.5; sx += 6.4) {
          if (Math.abs(sx - 3.2) < 2.5 || Math.abs(sx - 55.0) < 2.5 || Math.abs(sx - 100.8) < 2.5) continue;
          const r = 0.28 + hash1(sx * 3.1) * 0.26;
          const boulder = new THREE.Mesh(
            displaceRockGeometry(new THREE.IcosahedronGeometry(r, 1), sx * 5.7, 0.25),
            hash1(sx) > 0.5 ? this.stoneMat : this.darkStoneMat
          );
          boulder.scale.set(1.3, 0.65, 0.95);
          boulder.position.set(sx, 0.12, -5.65 - hash1(sx * 9) * 0.7);
          boulder.castShadow = true;
          boulder.receiveShadow = true;
          this.scene.add(boulder);
        }
      }
    }
  }

  private buildZone1WhisperingTorii(): void {
    // Iconic Vermilion Torii Gate framing the Entry Menu diorama & Chapter I entrance
    this.placeToriiGate(3.2, -0.2, Math.PI * 0.5, 1.05);

    // Gnarled Japanese autumn maple trees (Momiji) & carved granite Toro lanterns
    this.placeMapleTree(-4.8, -6.4, 1.18, 101);
    this.placeMapleTree(9.2, -6.9, 1.02, 204);
    this.placeMapleTree(18.0, -6.5, 1.16, 309);
    this.placeMapleTree(24.0, -7.8, 0.92, 412);

    this.placeStoneLantern(-1.2, -5.55);
    this.placeStoneLantern(7.8, -5.55);
    this.placeStoneLantern(16.0, -5.55);

    // Weathered timber shrine fence behind the lane (stops cleanly before Chasm 1 Wall-Sprint panel at 19.4)
    for (let x = -6; x <= 18.2; x += 3.8) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.28, 0.22), this.darkCedarMat);
      post.position.set(x, 0.62, -5.65);
      post.castShadow = true;
      post.receiveShadow = true;
      this.scene.add(post);

      const postCap = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.28), this.forgedIronMat);
      postCap.position.set(x, 1.28, -5.65);
      this.scene.add(postCap);
    }
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(25.2, 0.13, 0.16), this.darkCedarMat);
    topRail.position.set(6.4, 1.08, -5.65);
    topRail.castShadow = true;
    this.scene.add(topRail);
    const lowRail = new THREE.Mesh(new THREE.BoxGeometry(25.2, 0.10, 0.14), this.darkCedarMat);
    lowRail.position.set(6.4, 0.48, -5.65);
    this.scene.add(lowRail);

    // Foreground framing boulders & autumn pampas grass (kept well clear of lane)
    this.placeForegroundFraming(0.5, 8.7, 17);
    this.placeForegroundFraming(17.5, 8.9, 29);
  }

  private buildZone2InkBridge(): void {
    // 1. Animated Reflective GLSL Water Shader spanning underneath the bridge (X = 25..53)
    this.riverMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.48, 0.56, 0.42).normalize() },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        varying vec3 vWorldPos;
        varying vec2 vUv;

        float waveHeight(vec2 p, float t) {
          float h = 0.0;
          h += sin(p.x * 1.15 + p.y * 0.72 + t * 1.35) * 0.34;
          h += sin(p.x * -0.78 + p.y * 1.65 + t * 1.85) * 0.26;
          h += sin(p.x * 2.35 + p.y * 2.85 - t * 2.40) * 0.15;
          h += cos(p.x * 3.80 - p.y * 3.10 + t * 3.15) * 0.09;
          h += sin(p.y * 5.60 + p.x * 1.40 + t * 2.65) * 0.06;
          return h;
        }

        void main() {
          vec2 p = vWorldPos.xz;
          float t = uTime;

          // Finite-difference ripple normal
          float eps = 0.14;
          float h0 = waveHeight(p, t);
          float hx = waveHeight(p + vec2(eps, 0.0), t);
          float hz = waveHeight(p + vec2(0.0, eps), t);
          vec3 N = normalize(vec3((h0 - hx) * 0.55, 1.0, (h0 - hz) * 0.55));

          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = 0.06 + 0.94 * pow(1.0 - ndv, 3.4);

          // Deep mountain river jade-indigo blending into golden-hour sky reflection
          vec3 deepWater = vec3(0.06, 0.13, 0.16);
          vec3 shallowWater = vec3(0.11, 0.21, 0.23);
          float bankDist = min(abs(vWorldPos.x - 24.9), abs(vWorldPos.x - 53.1));
          float shallowMask = smoothstep(4.2, 0.2, bankDist);
          vec3 waterBody = mix(deepWater, shallowWater, shallowMask * 0.75);

          // Sky reflection gradient with subtle bridge under-shadow
          vec3 R = reflect(-V, N);
          vec3 skyRefl = mix(vec3(0.88, 0.72, 0.54), vec3(0.38, 0.49, 0.64), clamp(R.y * 1.4, 0.0, 1.0));
          float bridgeShadow = 1.0 - 0.52 * smoothstep(5.4, 3.6, abs(vWorldPos.z))
                                    * (1.0 - smoothstep(1.9, 2.2, abs(vWorldPos.x - 48.8)));
          vec3 col = mix(waterBody, skyRefl, fresnel * 0.72) * bridgeShadow;

          // Crisp golden sunlight specular sparkle dancing on wave crests
          vec3 H = normalize(uSunDir + V);
          float specBroad = pow(max(dot(N, H), 0.0), 26.0) * 0.44;
          float specGlint = pow(max(dot(N, H), 0.0), 150.0) * 1.95;
          col += vec3(1.08, 0.88, 0.60) * (specBroad + specGlint) * bridgeShadow;

          // Subtle frothy current streaks near riverbanks & shallow rocks
          float foamNoise = sin(p.y * 2.4 + t * 1.9 + h0 * 3.0) * 0.5 + 0.5;
          float bankFoam = smoothstep(1.35, 0.05, bankDist) * (0.45 + 0.55 * foamNoise);
          col = mix(col, vec3(0.88, 0.84, 0.76), bankFoam * 0.52);

          // Soft atmospheric distance haze
          float camDist = length(cameraPosition - vWorldPos);
          float fogFactor = smoothstep(29.0, 102.0, camDist);
          col = mix(col, vec3(0.847, 0.765, 0.647), fogFactor);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    // Strictly bounded between West (24.6) & East (53.4) riverbanks so water NEVER peeks under Chasm 1!
    const river = new THREE.Mesh(new THREE.PlaneGeometry(29.2, 48, 24, 24), this.riverMat);
    river.rotation.x = -Math.PI / 2;
    river.position.set(39.0, -1.16, -4);
    this.scene.add(river);

    // Unstretched carved granite riverbank abutments cleanly anchoring both ends of the wooden bridge
    const abutPBR = createWeatheredGranitePBR(14, 1);
    const abutMat = pbrMat(abutPBR, { color: 0xaba08f, normalScale: 1.3, roughness: 0.94 });
    const abutCapMat = pbrMat(abutPBR, { color: 0x61584f, normalScale: 1.3, roughness: 0.92 });
    for (const ax of [24.6, 53.4]) {
      const bankWall = new THREE.Mesh(new THREE.BoxGeometry(1.25, 1.65, 38), abutMat);
      bankWall.position.set(ax, -0.78, -4);
      bankWall.receiveShadow = true;
      bankWall.castShadow = true;
      this.scene.add(bankWall);

      const capStone = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.24, 38), abutCapMat);
      capStone.position.set(ax, 0.08, -4);
      capStone.receiveShadow = true;
      this.scene.add(capStone);
    }

    // LatheGeometry sculpted bronze Giboshi (onion-dome temple bridge post finials)
    const giboshiPoints = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.18, 0.0),
      new THREE.Vector2(0.16, 0.08),
      new THREE.Vector2(0.20, 0.16),
      new THREE.Vector2(0.17, 0.27),
      new THREE.Vector2(0.08, 0.36),
      new THREE.Vector2(0.02, 0.42),
      new THREE.Vector2(0.0, 0.45),
    ];
    const giboshiGeo = new THREE.LatheGeometry(giboshiPoints, 12);

    // North bridge balustrade split cleanly around Chasm 2's Wall-Sprint mural panel (45.6..51.8)
    const northSpans: Array<[number, number]> = [
      [25.0, 45.4],
      [52.0, 53.2],
    ];
    for (const [rx0, rx1] of northSpans) {
      const rlen = rx1 - rx0;
      const rcx = (rx0 + rx1) * 0.5;
      const railTop = new THREE.Mesh(new THREE.BoxGeometry(rlen, 0.18, 0.24), this.vermilionLacquerMat);
      railTop.position.set(rcx, 1.48, -4.85);
      railTop.castShadow = true;
      this.scene.add(railTop);

      const railMid = new THREE.Mesh(new THREE.BoxGeometry(rlen, 0.11, 0.16), this.darkCedarMat);
      railMid.position.set(rcx, 0.80, -4.85);
      this.scene.add(railMid);

      const railLow = new THREE.Mesh(new THREE.BoxGeometry(rlen, 0.12, 0.18), this.vermilionLacquerMat);
      railLow.position.set(rcx, 0.26, -4.85);
      this.scene.add(railLow);
    }

    for (let x = 25.2; x <= 53.0; x += 3.45) {
      // Skip posts inside the Wall-Sprint arch footprint so they never clip
      if (x > 45.5 && x < 51.9) continue;

      const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.75, 0.28), this.vermilionLacquerMat);
      post.position.set(x, 0.85, -4.85);
      post.castShadow = true;
      this.scene.add(post);

      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.32), this.agedBronzeMat);
      collar.position.set(x, 1.64, -4.85);
      this.scene.add(collar);

      const cap = new THREE.Mesh(giboshiGeo, this.agedBronzeMat);
      cap.position.set(x, 1.71, -4.85);
      this.scene.add(cap);

      // Damp structural timber pier plunging into the river with iron banding
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 2.0, 8), this.darkCedarMat);
      pier.position.set(x, -1.05, -4.55);
      this.scene.add(pier);

      const pierBand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.16, 8), this.forgedIronMat);
      pierBand.position.set(x, -0.58, -4.55);
      this.scene.add(pierBand);
    }

    // Subtle low south bridge rail (split across broken chasm 46.8..50.8 so the break reads clearly!)
    for (const [sx0, sx1] of [[25.0, 46.8], [50.8, 53.1]] as const) {
      const slen = sx1 - sx0;
      const railFront = new THREE.Mesh(new THREE.BoxGeometry(slen, 0.24, 0.24), this.vermilionLacquerMat);
      railFront.position.set((sx0 + sx1) * 0.5, 0.15, 4.90);
      this.scene.add(railFront);
    }
    for (let x = 25.2; x <= 53.0; x += 5.4) {
      if (x > 46.6 && x < 50.9) continue;
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.54, 0.24), this.vermilionLacquerMat);
      p.position.set(x, 0.27, 4.90);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.28), this.agedBronzeMat);
      cap.position.set(x, 0.56, 4.90);
      this.scene.add(p, cap);
    }

    // Floating Toro Nagashi glowing washi paper river lanterns with soft feathered golden water reflections
    const reflGeo = new THREE.PlaneGeometry(2.6, 2.6);
    reflGeo.rotateX(-Math.PI / 2);
    const warmGlowTex = getSoftWarmGlowTexture();
    const lanternPositions = [
      [29, -8.5], [34, -12.2], [38.5, -7.8], [43, -10.5], [47.5, -8.2],
      [31, 7.6], [42, 8.2], [49, 7.4],
    ];
    for (let i = 0; i < lanternPositions.length; i++) {
      const [lx, lz] = lanternPositions[i];
      const g = new THREE.Group();

      const raft = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.10, 0.74), this.darkCedarMat);
      const glowMat = createWoodblockMaterial({
        color: 0xfff5dc,
        normalMap: this.washiDetail.normalMap,
        normalScale: 0.25,
        roughness: 0.85,
        emissive: 0xffaa44,
        emissiveIntensity: 1.38,
      });
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.54, 0.44), glowMat);
      box.position.y = 0.31;
      const topTrim = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.06, 0.50), this.darkCedarMat);
      topTrim.position.y = 0.58;

      // Feathered radial amber reflection shimmer pooled smoothly on the rippling water
      const waterGlow = new THREE.Mesh(
        reflGeo,
        new THREE.MeshBasicMaterial({
          map: warmGlowTex,
          color: 0xffb862,
          transparent: true,
          opacity: 0.62,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      waterGlow.position.y = -0.02;

      g.add(raft, box, topTrim, waterGlow);
      g.position.set(lx, -1.09, lz);
      this.scene.add(g);
      this.riverLanterns.push({ group: g, glowMat, baseX: lx, baseZ: lz, phase: i * 1.4 });
    }
  }

  private buildZone3LanternPath(): void {
    this.placeToriiGate(55.0, -0.2, Math.PI * 0.5, 0.92);

    // Realistic Segmented Bamboo Grove with nodal rings & alpha-cutout bamboo leaf sprays
    const bambooMats = [
      createWoodblockMaterial({ color: 0x4b633c, roughness: 0.36, metalness: 0.04, envMapIntensity: 1.0 }),
      createWoodblockMaterial({ color: 0x3b5231, roughness: 0.40, metalness: 0.04, envMapIntensity: 0.95 }),
      createWoodblockMaterial({ color: 0x5c7244, roughness: 0.34, metalness: 0.04, envMapIntensity: 1.05 }),
    ];
    const nodeRingMat = createWoodblockMaterial({ color: 0x2d3c23, roughness: 0.65, metalness: 0.02 });
    const leafMat = createWoodblockMaterial({
      color: 0xffffff,
      map: this.bambooLeafTex,
      roughness: 0.62,
      metalness: 0.02,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      envMapIntensity: 0.72,
    });

    const nodeGeo = new THREE.TorusGeometry(0.125, 0.022, 6, 12);
    nodeGeo.rotateX(Math.PI / 2);

    for (let x = 57; x <= 81; x += 2.4) {
      // Cluster 2 bamboo culms per grove point for rich natural density
      const culmCount = x % 4.8 < 2.4 ? 2 : 1;
      for (let c = 0; c < culmCount; c++) {
        const seed = x * 11 + c * 37;
        const bx = x + (c === 0 ? 0 : (hash1(seed) - 0.5) * 1.1);
        const bz = -6.0 - hash1(seed + 5) * 3.8;
        const h = 6.6 + hash1(seed + 13) * 3.6;
        const rad = 0.085 + hash1(seed + 19) * 0.045;

        const culmGroup = new THREE.Group();
        culmGroup.position.set(bx, -0.15, bz);
        const tiltZ = (hash1(seed + 23) - 0.5) * 0.11;
        const tiltX = (hash1(seed + 29) - 0.5) * 0.08;
        culmGroup.rotation.set(tiltX, hash1(seed + 31) * Math.PI * 2, tiltZ);

        const stalk = new THREE.Mesh(
          new THREE.CylinderGeometry(rad * 0.78, rad, h, 8),
          bambooMats[Math.floor(hash1(seed + 3) * bambooMats.length)]
        );
        stalk.position.y = h * 0.5;
        stalk.castShadow = true;
        stalk.receiveShadow = true;
        culmGroup.add(stalk);

        // Bamboo culm nodal rings every 1.25m
        for (let ny = 1.1; ny < h - 0.5; ny += 1.25) {
          const ring = new THREE.Mesh(nodeGeo, nodeRingMat);
          const s = (rad / 0.115) * (1 - (ny / h) * 0.22);
          ring.scale.setScalar(s);
          ring.position.y = ny;
          culmGroup.add(ring);
        }

        // Crossed alpha-cutout bamboo leaf sprays along upper third
        for (let s = 0; s < 3; s++) {
          const sy = h * (0.64 + s * 0.15);
          const spraySize = 1.65 + hash1(seed + s * 17) * 0.85;
          const spray = new THREE.Mesh(new THREE.PlaneGeometry(spraySize, spraySize * 0.8), leafMat);
          spray.position.set(
            (s % 2 === 0 ? 1 : -1) * (0.35 + hash1(seed + s) * 0.35),
            sy,
            (hash1(seed + s * 7) - 0.5) * 0.4
          );
          spray.rotation.set(-0.22 + hash1(seed + s * 11) * 0.45, s * 1.15, (s % 2 === 0 ? -0.25 : 0.25));
          culmGroup.add(spray);
        }

        this.scene.add(culmGroup);
        this.swayTargets.push({
          obj: culmGroup,
          baseRotZ: tiltZ,
          baseRotX: tiltX,
          phase: seed * 0.37,
          amp: 0.018,
        });
      }
    }

    for (let x = 58.5; x <= 75.5; x += 5.4) {
      this.placeStoneLantern(x, -5.5);
    }

    // Authentic Roadside Stone Jizo Shrine at X = 68.5 with tiled kawara gable roof
    const shrine = new THREE.Group();
    shrine.position.set(68.5, 0, -6.2);

    const pedBase = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.38, 1.55), this.darkStoneMat);
    pedBase.position.y = 0.19;
    pedBase.receiveShadow = true;
    const ped = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.82, 1.24), this.stoneMat);
    ped.position.y = 0.78;
    ped.castShadow = true;
    ped.receiveShadow = true;
    shrine.add(pedBase, ped);

    // Timber corner posts supporting the shrine roof
    for (const px of [-0.74, 0.74]) {
      for (const pz of [-0.46, 0.46]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 1.15, 6), this.darkCedarMat);
        p.position.set(px, 1.75, pz);
        shrine.add(p);
      }
    }

    // Carved stone Jizo figure + crimson votive cloth bib inside the shelter
    const jizoBody = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 0.68, 8), this.stoneMat);
    jizoBody.position.set(0, 1.52, 0);
    const jizoHead = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), this.stoneMat);
    jizoHead.position.set(0, 1.98, 0);
    const jizoBib = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.32, 8), this.vermilionLacquerMat);
    jizoBib.position.set(0, 1.72, 0.05);
    shrine.add(jizoBody, jizoHead, jizoBib);

    // Warm votive candle glow behind Jizo
    const glowMat = createWoodblockMaterial({
      color: 0xfff0cc,
      emissive: 0xff9a38,
      emissiveIntensity: 0.9,
      roughness: 0.4,
    });
    const votive = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.24, 6), glowMat);
    votive.position.set(0.45, 1.32, 0.24);
    shrine.add(votive);
    this.lanternGlows.push(votive);

    // Pitched ceramic Kawara tiled shrine roof
    const kawaraMat = pbrMat(this.roofPBR, {
      color: 0x5c6168,
      normalScale: 1.4,
      roughness: 0.85,
      metalness: 0.14,
      envMapIntensity: 1.1,
    });
    const shRoof = new THREE.Mesh(new THREE.ConeGeometry(1.75, 0.88, 4), kawaraMat);
    shRoof.rotation.y = Math.PI / 4;
    shRoof.position.y = 2.66;
    shRoof.castShadow = true;
    const ridgeCap = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.14, 0.18), this.darkStoneMat);
    ridgeCap.position.y = 3.08;
    shrine.add(shRoof, ridgeCap);
    this.scene.add(shrine);

    this.placeForegroundFraming(62, 8.8, 41);
    this.placeForegroundFraming(74, 8.9, 53);
  }

  private buildZone4CrimsonSteps(): void {
    // Grand ceremonial silk banner avenue & forged cast-iron temple braziers (X = 82..102)
    const bannerTex = createBannerTexture();
    const bannerMat = createWoodblockMaterial({
      color: 0xffffff,
      map: bannerTex,
      normalMap: this.washiDetail.normalMap,
      normalScale: 0.3,
      roughness: 0.65,
      metalness: 0.05,
      side: THREE.DoubleSide,
      envMapIntensity: 0.85,
    });

    for (const bx of [84.5, 90.0, 95.5]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 6.2, 8), this.darkCedarMat);
      pole.position.set(bx, 3.1, -5.65);
      pole.castShadow = true;
      this.scene.add(pole);

      const poleBase = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.45, 8), this.stoneMat);
      poleBase.position.set(bx, 0.22, -5.65);
      this.scene.add(poleBase);

      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), this.agedBronzeMat);
      finial.position.set(bx, 6.25, -5.65);
      this.scene.add(finial);

      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.1, 0.1), this.agedBronzeMat);
      bar.position.set(bx, 5.75, -5.65);
      this.scene.add(bar);

      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 3.15, 3, 8), bannerMat);
      cloth.position.set(bx, 4.12, -5.56);
      cloth.castShadow = true;
      this.scene.add(cloth);
      this.banners.push(cloth);
    }

    // Twin Forged Cast-Iron Temple Fire Braziers (Kagaribi) flanking the road to the Inner Sanctum
    this.placeTempleBrazier(87.2, -5.45);
    this.placeTempleBrazier(96.8, -5.45);

    // Autumn Japanese maples framing the ceremonial banners
    this.placeMapleTree(87.2, -8.0, 1.18, 505);
    this.placeMapleTree(94.2, -8.3, 1.28, 608);

    // Grand Inner Torii Gate opening into Kuro-Oru's Inner Sanctum
    this.placeToriiGate(100.8, -0.2, Math.PI * 0.5, 1.15);
  }

  private buildZone5PagodaSanctum(): void {
    // Grand Multi-Tiered Ceramic Kawara-Roofed Pagoda Temple behind Kuro-Oru (X = 123.8)
    const shojiTex = createShojiTexture();
    const shojiMat = createWoodblockMaterial({
      color: 0xffffff,
      map: shojiTex,
      roughness: 0.78,
      emissive: 0xffaa46,
      emissiveIntensity: 0.82,
    });
    const kawaraMat = pbrMat(this.roofPBR, {
      color: 0x4f555d,
      normalScale: 1.48,
      roughness: 0.82,
      metalness: 0.16,
      envMapIntensity: 1.18,
    });
    const plasterMat = createWoodblockMaterial({
      color: 0xe6dac4,
      normalMap: this.washiDetail.normalMap,
      normalScale: 0.32,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.72,
    });

    const sanctum = new THREE.Group();
    sanctum.position.set(123.8, 0, -5.5);

    // Raised unstretched granite masonry foundation platform + timber entrance stairs
    const pagodaStonePBR = createWeatheredGranitePBR(7, 2);
    const pagodaStoneMat = pbrMat(pagodaStonePBR, { color: 0xb5aa98, normalScale: 1.35, roughness: 0.94 });
    const stoneBase = new THREE.Mesh(new THREE.BoxGeometry(17.2, 1.15, 8.8), pagodaStoneMat);
    stoneBase.position.set(0, 0.57, 0);
    stoneBase.receiveShadow = true;
    stoneBase.castShadow = true;
    sanctum.add(stoneBase);

    const deckTrim = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.22, 8.4), this.darkCedarMat);
    deckTrim.position.set(0, 1.24, 0);
    sanctum.add(deckTrim);

    // Stepped stone stairs facing the courtyard
    for (let s = 0; s < 3; s++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.34, 0.65), this.stoneMat);
      step.position.set(0, 0.17 + s * 0.34, 4.9 - s * 0.45);
      step.receiveShadow = true;
      sanctum.add(step);
    }

    // Recessed plaster wall + warm backlit shoji lattice doors
    const coreWall = new THREE.Mesh(new THREE.BoxGeometry(12.2, 4.9, 5.2), plasterMat);
    coreWall.position.set(0, 3.7, 0);
    coreWall.castShadow = true;
    sanctum.add(coreWall);

    const shojiWall = new THREE.Mesh(new THREE.BoxGeometry(9.8, 4.3, 0.32), shojiMat);
    shojiWall.position.set(0, 3.55, 2.55);
    sanctum.add(shojiWall);

    // Lacquered vermilion colonnade with granite plinths & bronze collars
    for (const px of [-6.2, -2.2, 2.2, 6.2]) {
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 0.48, 8), this.darkStoneMat);
      plinth.position.set(px, 1.54, 3.15);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.33, 4.9, 10), this.vermilionLacquerMat);
      col.position.set(px, 4.15, 3.15);
      col.castShadow = true;
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.34, 0.88), this.darkCedarMat);
      bracket.position.set(px, 6.38, 3.15);
      sanctum.add(plinth, col, bracket);
    }

    // Three sweeping ceramic Kawara-tiled pyramidal pagoda tiers with upturned corners & bronze wind-bells
    const tiers = [
      { y: 6.65, w: 18.6, d: 10.2, h: 1.95, bodyW: 11.4, bodyH: 1.55, bodyD: 6.0 },
      { y: 9.75, w: 13.8, d: 7.8, h: 1.75, bodyW: 7.8, bodyH: 1.35, bodyD: 4.4 },
      { y: 12.55, w: 9.4, d: 5.8, h: 1.70, bodyW: 0, bodyH: 0, bodyD: 0 },
    ];
    for (const t of tiers) {
      // Dark cedar soffit fascia
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(t.w * 0.94, 0.24, t.d * 0.94), this.darkCedarMat);
      fascia.position.set(0, t.y - 0.12, 0.4);
      sanctum.add(fascia);

      // Sloped tiled Kawara pyramidal roof
      const roofGeo = new THREE.ConeGeometry(Math.max(t.w, t.d) * 0.72, t.h, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, kawaraMat);
      roof.scale.set(1.0, 1.0, t.d / t.w);
      roof.position.set(0, t.y + t.h * 0.48, 0.4);
      roof.castShadow = true;
      roof.receiveShadow = true;
      sanctum.add(roof);

      // Hanging aged-bronze wind bells at front eave corners
      for (const side of [-1, 1]) {
        const bell = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.34, 8), this.agedBronzeMat);
        bell.position.set(side * (t.w * 0.46), t.y - 0.38, 0.4 + t.d * 0.45);
        sanctum.add(bell);
      }

      if (t.bodyW > 0) {
        const upperBody = new THREE.Mesh(
          new THREE.BoxGeometry(t.bodyW, t.bodyH, t.bodyD),
          plasterMat
        );
        upperBody.position.set(0, t.y + t.h * 0.82 + t.bodyH * 0.42, 0.4);
        const trimBand = new THREE.Mesh(
          new THREE.BoxGeometry(t.bodyW + 0.24, 0.22, t.bodyD + 0.24),
          this.vermilionLacquerMat
        );
        trimBand.position.set(0, t.y + t.h * 0.82 + t.bodyH * 0.18, 0.4);
        sanctum.add(upperBody, trimBand);
      }
    }

    // Ornate ringed bronze Sorin spire finial atop the Pagoda
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.24, 3.6, 10), this.agedBronzeMat);
    spire.position.set(0, 15.6, 0.4);
    sanctum.add(spire);
    for (let r = 0; r < 5; r++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32 - r * 0.035, 0.045, 6, 12), this.agedBronzeMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 14.35 + r * 0.36, 0.4);
      sanctum.add(ring);
    }

    this.scene.add(sanctum);

    // Flank the boss sanctum with twin flaming braziers, carved Toro lanterns & gnarled maples
    this.placeTempleBrazier(105.2, -5.5);
    this.placeTempleBrazier(114.2, -5.5);
    this.placeStoneLantern(109.8, -5.7);
    this.placeMapleTree(109.5, -8.2, 1.32, 709);
    this.placeMapleTree(129.0, -4.5, 1.25, 811);
  }

  private createFireShaderMaterial(phase: number): THREE.ShaderMaterial {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: phase },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uPhase;
        varying vec2 vUv;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          vec2 uv = vUv;
          float t = uTime * 3.8 + uPhase;
          float sway = sin(uv.y * 5.0 - t * 1.4) * 0.14 * uv.y;
          float x = abs((uv.x - 0.5) * 2.0 + sway);

          float n1 = noise(vec2(uv.x * 4.5, uv.y * 4.0 - t));
          float n2 = noise(vec2(uv.x * 9.0 + 3.1, uv.y * 7.5 - t * 1.55));
          float turb = n1 * 0.65 + n2 * 0.35;

          float width = mix(0.82, 0.04, pow(uv.y, 0.78));
          float shape = smoothstep(width, width * 0.15, x + (turb - 0.5) * 0.42 * uv.y);
          float vFade = smoothstep(0.0, 0.16, uv.y) * smoothstep(1.0, 0.25, uv.y + (turb - 0.5) * 0.35);
          float alpha = shape * vFade;
          if (alpha < 0.02) discard;

          vec3 coreCol = vec3(1.0, 0.96, 0.76);
          vec3 midCol  = vec3(1.0, 0.54, 0.12);
          vec3 tipCol  = vec3(0.86, 0.18, 0.05);
          vec3 col = mix(tipCol, midCol, smoothstep(0.15, 0.62, alpha));
          col = mix(col, coreCol, smoothstep(0.58, 0.95, alpha) * (1.0 - uv.y * 0.65));

          // HDR flame boost for warm selective golden bloom
          gl_FragColor = vec4(col * 1.48, alpha * 0.92);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.fireMaterials.push(mat);
    return mat;
  }

  private placeTempleBrazier(x: number, z: number): void {
    const g = new THREE.Group();
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.56, 0.34, 8), this.stoneMat);
    plinth.position.y = 0.17;
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 1.05, 8), this.forgedIronMat);
    stand.position.y = 0.82;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.28, 0.42, 8), this.forgedIronMat);
    bowl.position.y = 1.48;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.055, 6, 12), this.agedBronzeMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 1.68;

    const emberMat = createWoodblockMaterial({
      color: 0xffa63a,
      emissive: 0xff4512,
      emissiveIntensity: 1.45,
      roughness: 0.4,
    });
    const embers = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), emberMat);
    embers.scale.set(1, 0.36, 1);
    embers.position.y = 1.65;

    // 3 crossed billowing GLSL flame planes (replaces solid yellow cone!)
    const flameMat = this.createFireShaderMaterial(x * 0.73);
    const flameGeo = new THREE.PlaneGeometry(0.95, 1.45);
    for (let i = 0; i < 3; i++) {
      const f = new THREE.Mesh(flameGeo, flameMat);
      f.position.y = 2.22;
      f.rotation.y = (i / 3) * Math.PI;
      g.add(f);
    }

    // Soft warm glow sprite halo around brazier fire
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getSoftWarmGlowTexture(),
        color: 0xff9438,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    glow.position.y = 2.05;
    glow.scale.set(2.4, 2.4, 1);

    g.add(plinth, stand, bowl, rim, embers, glow);
    g.position.set(x, 0, z);
    this.scene.add(g);
    this.lanternGlows.push(embers);
  }

  /** Populate northern earthen slopes with layered ferns/shrubs and a distant Japanese Cedar & Maple treeline */
  private populateWoodlandHillside(x0: number, x1: number): void {
    const shrubMat = createWoodblockMaterial({
      color: 0xffffff,
      map: this.shrubTex,
      roughness: 0.76,
      metalness: 0.02,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      envMapIntensity: 0.65,
    });
    const cedarMat = createWoodblockMaterial({
      color: 0xffffff,
      map: this.cedarTex,
      roughness: 0.78,
      metalness: 0.02,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      envMapIntensity: 0.62,
    });
    const farMapleMat = createWoodblockMaterial({
      color: 0xd99b86,
      map: this.mapleLeafTex,
      roughness: 0.74,
      metalness: 0.02,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      envMapIntensity: 0.65,
    });

    const farCedarMat = createWoodblockMaterial({
      color: 0xaab5a8,
      map: this.cedarTex,
      roughness: 0.86,
      metalness: 0.02,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      envMapIntensity: 0.52,
    });

    // 1. Mid-ground lush woodland ferns & shrubs nestled along the rolling hillside slope (z = -6.2..-17.5)
    const shrubGeo = new THREE.PlaneGeometry(2.2, 1.65);
    for (let sx = x0 + 1.4; sx < x1 - 1.4; sx += 3.0) {
      const seed = sx * 13.7;
      if (sx > 114.5 && sx < 131.5) continue;

      for (let layer = 0; layer < 2; layer++) {
        const bx = sx + (hash1(seed + layer * 19) - 0.5) * 2.1;
        const bz = layer === 0 ? -6.3 - hash1(seed + 5) * 3.4 : -11.2 - hash1(seed + 11) * 5.8;
        const sc = (layer === 0 ? 0.9 : 1.38) + hash1(seed + layer * 7) * 0.58;
        const bush = new THREE.Group();
        const slopeY = sampleNorthHillY(bx, bz);
        bush.position.set(bx, slopeY + 0.54 * sc, bz);

        for (let p = 0; p < 2; p++) {
          const q = new THREE.Mesh(shrubGeo, shrubMat);
          q.rotation.y = p * Math.PI * 0.5 + hash1(seed + p * 3) * 0.6;
          q.rotation.x = -0.12;
          bush.add(q);
        }
        bush.scale.setScalar(sc);
        this.scene.add(bush);
      }
    }

    // 2. Dense 2-Row Staggered Japanese Cedar (Sugi) & Autumn Maple forest wall wrapping the rolling crest!
    const treeRows: Array<{ step: number; zMin: number; zSpan: number; far: boolean }> = [
      { step: 3.6, zMin: -13.2, zSpan: 4.5, far: false },
      { step: 2.9, zMin: -18.2, zSpan: 6.2, far: true },
    ];
    for (let rIdx = 0; rIdx < treeRows.length; rIdx++) {
      const row = treeRows[rIdx];
      for (let tx = x0 + 1.5 + rIdx * 1.4; tx < x1 - 1.2; tx += row.step) {
        if (tx > 115.2 && tx < 131.0) continue;
        const seed = tx * 29.3 + rIdx * 173.1;
        const bx = tx + (hash1(seed) - 0.5) * 2.0;
        const bz = row.zMin - hash1(seed + 7) * row.zSpan;
        const slopeY = sampleNorthHillY(bx, bz) - 0.25;
        const isMaple = hash1(seed + 11) > (row.far ? 0.72 : 0.64);
        const treeH = (isMaple ? 7.2 : row.far ? 11.2 : 9.4) + hash1(seed + 17) * 4.2;

        const tree = new THREE.Group();
        tree.position.set(bx, slopeY, bz);

        const trunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.15, 0.30, treeH * 0.78, 6),
          this.barkMat
        );
        trunk.position.y = treeH * 0.39;
        tree.add(trunk);

        const foliageMat = isMaple ? farMapleMat : row.far ? farCedarMat : cedarMat;
        const tiers = isMaple ? 3 : 5;
        for (let t = 0; t < tiers; t++) {
          const ty = treeH * (0.28 + (t / tiers) * 0.64);
          const tw = (isMaple ? 4.2 : row.far ? 5.2 : 4.5) * (1 - t * 0.14);
          for (let p = 0; p < 2; p++) {
            const bough = new THREE.Mesh(new THREE.PlaneGeometry(tw, tw * 0.80), foliageMat);
            bough.position.set((hash1(seed + t * 5 + p) - 0.5) * 0.65, ty, (p - 0.5) * 0.35);
            bough.rotation.y = p * Math.PI * 0.48 + hash1(seed + t) * 0.7;
            bough.rotation.x = -0.18;
            tree.add(bough);
          }
        }

        this.scene.add(tree);
      }
    }
  }

  private placeToriiGate(x: number, z: number, rotY: number, scale: number): void {
    const g = new THREE.Group();

    // Slightly inward-canted vermilion cedar columns (korobi) + dark granite base plinths (nemaki)
    for (const side of [-3.6, 3.6]) {
      const sign = side < 0 ? 1 : -1;
      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.37, 7.6, 12),
        this.vermilionLacquerMat
      );
      pillar.position.set(side, 3.8, 0);
      pillar.rotation.z = -sign * 0.025;
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      g.add(pillar);

      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.58, 0.96, 10), this.darkStoneMat);
      plinth.position.set(side, 0.48, 0);
      plinth.receiveShadow = true;
      g.add(plinth);

      // Bronze collar sleeve (daiwa) at pillar top
      const daiwa = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.32, 10), this.agedBronzeMat);
      daiwa.position.set(side - sign * 0.08, 7.28, 0);
      g.add(daiwa);
    }

    // Sweeping 3-segment upturned Kasagi lintel & dark slate ridge cap
    const centerBeam = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.50, 0.78), this.vermilionLacquerMat);
    centerBeam.position.set(0, 7.65, 0);
    centerBeam.castShadow = true;
    g.add(centerBeam);

    const centerCap = new THREE.Mesh(new THREE.BoxGeometry(8.0, 0.30, 0.96), this.darkStoneMat);
    centerCap.position.set(0, 8.02, 0);
    g.add(centerCap);

    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.46, 0.74), this.vermilionLacquerMat);
      wing.position.set(side * 4.78, 7.82, 0);
      wing.rotation.z = side * 0.16;
      wing.castShadow = true;
      g.add(wing);

      const wingCap = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.28, 0.92), this.darkStoneMat);
      wingCap.position.set(side * 4.86, 8.18, 0);
      wingCap.rotation.z = side * 0.16;
      g.add(wingCap);
    }

    // Lower Nuki tie beam + wedged dark timber keys (kusabi)
    const subBeam = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.38, 0.46), this.vermilionLacquerMat);
    subBeam.position.set(0, 6.22, 0);
    subBeam.castShadow = true;
    g.add(subBeam);

    for (const side of [-3.55, 3.55]) {
      const wedge = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.52, 0.54), this.darkCedarMat);
      wedge.position.set(side, 6.22, 0);
      g.add(wedge);
    }

    // Center Gakuzuka framed calligraphy name plaque with aged bronze border
    const plaqueFrame = new THREE.Mesh(new THREE.BoxGeometry(1.06, 1.32, 0.26), this.agedBronzeMat);
    plaqueFrame.position.set(0, 6.95, 0);
    const plaqueCore = new THREE.Mesh(new THREE.BoxGeometry(0.84, 1.10, 0.30), this.darkCedarMat);
    plaqueCore.position.set(0, 6.95, 0);
    g.add(plaqueFrame, plaqueCore);

    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.scale.setScalar(scale);
    this.scene.add(g);
  }

  /** Handcrafted Gnarled Japanese Autumn Maple Tree (Momiji) with curved bark branches & alpha-cutout leaf sprays */
  private placeMapleTree(x: number, z: number, scale: number, seed: number): void {
    const g = new THREE.Group();

    // Organic crooked main trunk via CatmullRomCurve3 + TubeGeometry
    const leanX = (hash1(seed) - 0.35) * 0.9;
    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.2, 0),
      new THREE.Vector3(leanX * 0.35, 1.4, 0.12),
      new THREE.Vector3(leanX * 0.78, 3.0, -0.08),
      new THREE.Vector3(leanX * 1.15, 4.75, 0.16),
    ]);
    const trunkGeo = new THREE.TubeGeometry(trunkCurve, 12, 0.32, 8, false);
    // Taper trunk smoothly from gnarled root flare to upper crown
    const tPos = trunkGeo.attributes.position;
    for (let i = 0; i < tPos.count; i++) {
      const py = tPos.getY(i);
      const tNorm = THREE.MathUtils.clamp((py + 0.2) / 5.0, 0, 1);
      const center = trunkCurve.getPoint(tNorm);
      const taper = tNorm < 0.15 ? 1.42 - tNorm * 2.1 : 1.12 - tNorm * 0.52;
      tPos.setXYZ(
        i,
        center.x + (tPos.getX(i) - center.x) * taper,
        py,
        center.z + (tPos.getZ(i) - center.z) * taper
      );
    }
    trunkGeo.computeVertexNormals();
    const trunk = new THREE.Mesh(trunkGeo, this.barkMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    g.add(trunk);

    // Three organic spreading crooked limbs reaching out to hold foliage canopies
    const limbSpecs = [
      {
        pts: [
          new THREE.Vector3(leanX * 0.68, 2.75, 0.02),
          new THREE.Vector3(leanX * 0.68 + 1.15, 3.45, 0.42),
          new THREE.Vector3(leanX * 0.68 + 2.35, 3.85, 0.68),
        ],
        rad: 0.15,
      },
      {
        pts: [
          new THREE.Vector3(leanX * 0.82, 3.35, -0.05),
          new THREE.Vector3(leanX * 0.82 - 1.05, 4.05, 0.35),
          new THREE.Vector3(leanX * 0.82 - 1.95, 4.55, 0.55),
        ],
        rad: 0.14,
      },
      {
        pts: [
          new THREE.Vector3(leanX * 1.0, 4.1, 0.08),
          new THREE.Vector3(leanX * 1.0 + 0.55, 5.05, -0.55),
          new THREE.Vector3(leanX * 1.0 + 1.1, 5.55, -0.85),
        ],
        rad: 0.12,
      },
    ];

    const tipCenters: THREE.Vector3[] = [
      new THREE.Vector3(leanX * 1.15, 5.0, 0.2),
    ];
    for (const limb of limbSpecs) {
      const c = new THREE.CatmullRomCurve3(limb.pts);
      const lGeo = new THREE.TubeGeometry(c, 8, limb.rad, 6, false);
      const mesh = new THREE.Mesh(lGeo, this.barkMat);
      mesh.castShadow = true;
      g.add(mesh);
      tipCenters.push(limb.pts[2].clone());
      tipCenters.push(limb.pts[1].clone().add(new THREE.Vector3(0, 0.55, 0)));
    }

    // Lush multi-plane crossed alpha-cutout Japanese Maple foliage sprays
    const tints = [0xffffff, 0xf2b59c, 0xd8887a, 0xffd0a8];
    const canopyGroup = new THREE.Group();
    for (let ci = 0; ci < tipCenters.length; ci++) {
      const center = tipCenters[ci];
      const tint = tints[(ci + seed) % tints.length];
      const leafMat = createWoodblockMaterial({
        color: tint,
        map: this.mapleLeafTex,
        roughness: 0.72,
        metalness: 0.02,
        alphaTest: 0.32,
        side: THREE.DoubleSide,
        envMapIntensity: 0.78,
        emissive: 0x3b0c06,
        emissiveIntensity: 0.12,
      });

      // 3 crossed angled leaf planes per branch cluster so canopy looks rich from every angle
      for (let p = 0; p < 3; p++) {
        const sz = (2.15 + hash1(seed + ci * 13 + p * 7) * 1.05) * (ci === 0 ? 1.15 : 0.92);
        const geo = new THREE.PlaneGeometry(sz, sz * 0.85, 2, 2);
        // Gentle leaf-spray cup curvature
        const gp = geo.attributes.position;
        for (let k = 0; k < gp.count; k++) {
          const lx = gp.getX(k);
          const ly = gp.getY(k);
          gp.setZ(k, -(lx * lx + ly * ly) * 0.14);
        }
        geo.computeVertexNormals();

        const sprig = new THREE.Mesh(geo, leafMat);
        sprig.position.set(
          center.x + (hash1(seed + ci * 5 + p) - 0.5) * 0.9,
          center.y + (hash1(seed + ci * 9 + p) - 0.35) * 0.75,
          center.z + (hash1(seed + ci * 11 + p) - 0.5) * 0.85
        );
        sprig.rotation.set(
          -0.45 + hash1(seed + p * 19 + ci) * 0.9,
          (p / 3) * Math.PI + hash1(seed + ci) * 0.8,
          (hash1(seed + p * 29 + ci) - 0.5) * 0.5
        );
        sprig.castShadow = true;
        canopyGroup.add(sprig);
      }
    }
    g.add(canopyGroup);

    g.position.set(x, 0, z);
    g.scale.setScalar(scale);
    this.scene.add(g);
    this.swayTargets.push({
      obj: canopyGroup,
      baseRotZ: 0,
      baseRotX: 0,
      phase: seed * 0.5,
      amp: 0.015,
    });
  }

  /** Sculpted Traditional Japanese Carved Granite Toro Lantern with warm flickering oiled-paper firebox */
  private placeStoneLantern(x: number, z: number): void {
    const g = new THREE.Group();

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.62, 0.38, 6), this.darkStoneMat);
    base.position.y = 0.19;
    base.receiveShadow = true;

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.23, 1.38, 8), this.stoneMat);
    shaft.position.y = 1.05;
    shaft.castShadow = true;

    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.14, 8), this.stoneMat);
    ring.position.y = 1.05;

    const chudai = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.26, 0.26, 6), this.stoneMat);
    chudai.position.y = 1.82;

    const glowMat = createWoodblockMaterial({
      color: 0xfff6dc,
      emissive: 0xffa438,
      emissiveIntensity: 1.36,
      roughness: 0.4,
    });
    const fireCore = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.52, 0.44), glowMat);
    fireCore.position.y = 2.22;

    // 4 carved stone corner mullions framing the firebox windows
    for (const mx of [-0.24, 0.24]) {
      for (const mz of [-0.24, 0.24]) {
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.56, 0.08), this.stoneMat);
        mullion.position.set(mx, 2.22, mz);
        g.add(mullion);
      }
    }

    // Overhanging curved hexagonal stone Kasa roof + lotus Hoju finial
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.84, 0.52, 6), this.darkStoneMat);
    roof.position.y = 2.75;
    roof.castShadow = true;
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), this.darkStoneMat);
    finial.scale.set(1, 1.4, 1);
    finial.position.y = 3.08;

    g.add(base, shaft, ring, chudai, fireCore, roof, finial);
    g.position.set(x, 0, z);
    this.scene.add(g);
    this.lanternGlows.push(fireCore);
  }

  private placeForegroundFraming(x: number, z: number, seed: number): void {
    // Realistic weathered mossy river stones & slender autumn pampas grass blades
    const rockGeo = displaceRockGeometry(new THREE.IcosahedronGeometry(0.82, 1), seed, 0.24);
    const rock = new THREE.Mesh(rockGeo, this.darkStoneMat);
    rock.scale.set(1.45, 0.52, 0.85);
    rock.position.set(x, -0.26, z);
    rock.receiveShadow = true;
    this.scene.add(rock);

    const grassMat = createWoodblockMaterial({
      color: 0x4d5133,
      roughness: 0.78,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    for (let i = -2; i <= 2; i++) {
      const bladeH = 0.85 + hash1(seed + i * 7) * 0.65;
      const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.11, bladeH), grassMat);
      blade.position.set(x + i * 0.34, bladeH * 0.35 - 0.22, z - 0.14);
      blade.rotation.z = i * 0.18 + (hash1(seed + i) - 0.5) * 0.14;
      blade.rotation.y = i * 0.32;
      this.scene.add(blade);
    }
  }

  /** Golden-Hour Volumetric Sun Shafts (God Rays) slanting diagonally through shrine gates, maples & pagoda */
  private buildVolumetricSunShafts(): void {
    const shaftSpecs = [
      { x: 1.8, y: 6.4, z: -7.2, w: 5.8, h: 16.5, opacity: 0.14, phase: 0.2 },
      { x: 14.5, y: 6.8, z: -8.5, w: 6.4, h: 17.0, opacity: 0.12, phase: 1.4 },
      { x: 34.5, y: 6.2, z: -9.8, w: 7.4, h: 17.5, opacity: 0.15, phase: 2.3 },
      { x: 48.2, y: 6.4, z: -8.8, w: 6.0, h: 16.5, opacity: 0.14, phase: 3.1 },
      { x: 63.5, y: 6.6, z: -7.6, w: 6.2, h: 16.8, opacity: 0.13, phase: 4.0 },
      { x: 76.0, y: 6.8, z: -8.2, w: 5.8, h: 16.5, opacity: 0.12, phase: 4.9 },
      { x: 92.8, y: 6.8, z: -7.8, w: 6.6, h: 17.2, opacity: 0.14, phase: 5.6 },
      { x: 113.8, y: 7.2, z: -7.0, w: 7.6, h: 18.0, opacity: 0.16, phase: 6.2 },
    ];

    for (const spec of shaftSpecs) {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: spec.phase },
          uOpacity: { value: spec.opacity },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uPhase;
          uniform float uOpacity;
          varying vec2 vUv;

          void main() {
            // Soft multi-beam sun shaft curtain with gentle animated shimmering dust bands
            float x = (vUv.x - 0.5) * 2.0;
            float beamEnv = exp(-x * x * 3.2);
            float subBeams = 0.68
              + 0.22 * sin(vUv.x * 16.0 + uPhase + uTime * 0.28)
              + 0.14 * sin(vUv.x * 29.0 - uPhase * 1.4 - uTime * 0.19);
            float vFade = smoothstep(0.0, 0.32, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
            float a = beamEnv * subBeams * vFade * uOpacity;
            if (a < 0.004) discard;

            vec3 col = mix(vec3(1.0, 0.72, 0.42), vec3(1.12, 0.94, 0.70), vUv.y);
            gl_FragColor = vec4(col, a);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      });
      this.sunShaftMaterials.push(mat);

      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(spec.w, spec.h), mat);
      mesh.position.set(spec.x, spec.y, spec.z);
      mesh.rotation.z = -0.34;
      mesh.rotation.y = 0.12;
      this.scene.add(mesh);
    }
  }

  /** Floating sunlit golden dust motes (Zones 1-3) shifting smoothly to glowing rising brazier embers (Zones 4-5) */
  private buildAtmosphericMotes(): THREE.InstancedMesh {
    const count = 80;
    const geo = new THREE.PlaneGeometry(0.11, 0.11);
    const mat = new THREE.MeshBasicMaterial({
      map: getSoftWarmGlowTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const im = new THREE.InstancedMesh(geo, mat, count);
    im.frustumCulled = false;

    const goldCol = new THREE.Color(1.25, 1.02, 0.62);
    for (let i = 0; i < count; i++) {
      this.motes.push({
        x: (Math.random() - 0.5) * 34,
        y: 0.4 + Math.random() * 6.5,
        z: -6.5 + Math.random() * 11.5,
        vx: -0.22 - Math.random() * 0.35,
        vy: 0.16 + Math.random() * 0.36,
        phase: Math.random() * Math.PI * 2,
        scale: 0.65 + Math.random() * 1.15,
      });
      im.setColorAt(i, goldCol);
    }
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    this.scene.add(im);
    return im;
  }

  private buildEncounterSealGates(): void {
    const makeGate = (targetGroup: THREE.Group) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uAlpha: { value: 0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uAlpha;
          varying vec2 vUv;
          void main() {
            float vertical = (1.0 - smoothstep(0.05, 0.96, vUv.y));
            float shimmer = 0.65 + 0.35 * sin(vUv.x * 26.0 + uTime * 4.0) * sin(vUv.y * 12.0 - uTime * 3.0);
            float baseGlow = exp(-pow(vUv.y / 0.14, 2.0)) * 0.85;
            float a = (vertical * shimmer * 0.34 + baseGlow * 0.55) * uAlpha;
            if (a < 0.008) discard;
            vec3 col = mix(vec3(0.86, 0.18, 0.14), vec3(1.0, 0.94, 0.86), baseGlow * 0.7);
            gl_FragColor = vec4(col, a);
          }
        `,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.gateMaterials.push(mat);

      const curtain = new THREE.Mesh(new THREE.PlaneGeometry(9.2, 3.6), mat);
      curtain.rotation.y = Math.PI / 2;
      curtain.position.y = 1.8;
      targetGroup.add(curtain);

      const paperMat = createWoodblockMaterial({
        color: 0xf4e4c4,
        normalMap: this.washiDetail.normalMap,
        roughness: 0.85,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.94,
      });
      const redSeal = new THREE.MeshBasicMaterial({ color: 0xd92b24, side: THREE.DoubleSide });
      for (const tz of [-3.2, -1.1, 1.1, 3.2]) {
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.78), paperMat);
        strip.rotation.y = Math.PI / 2;
        strip.position.set(0, 2.35 + Math.sin(tz) * 0.18, tz);
        const stamp = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.14), redSeal);
        stamp.position.z = 0.01;
        strip.add(stamp);
        targetGroup.add(strip);
      }

      targetGroup.visible = false;
      this.scene.add(targetGroup);
    };

    makeGate(this.leftGate);
    makeGate(this.rightGate);
  }

  public setEncounterGates(minX: number, maxX: number, active: boolean): void {
    this.leftGate.position.x = minX;
    this.rightGate.position.x = maxX;
    this.gateTargetAlpha = active ? 1 : 0;
  }

  private buildDriftingPetals(): THREE.InstancedMesh {
    const count = 90;
    // Delicate lobed diamond autumn leaf geometry catching warm directional sunlight
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.11);
    shape.lineTo(0.08, 0.02);
    shape.lineTo(0.05, -0.09);
    shape.lineTo(0, -0.05);
    shape.lineTo(-0.05, -0.09);
    shape.lineTo(-0.08, 0.02);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const im = new THREE.InstancedMesh(geo, mat, count);
    im.frustumCulled = false;

    const palette = [
      new THREE.Color(0xc92a1e),
      new THREE.Color(0xdf5426),
      new THREE.Color(0xe69538),
      new THREE.Color(0x9e1f18),
    ];
    for (let i = 0; i < count; i++) {
      this.petals.push({
        x: (Math.random() - 0.5) * 36,
        y: 0.4 + Math.random() * 10,
        z: (Math.random() - 0.5) * 14,
        vx: -1.1 - Math.random() * 1.4,
        vy: -0.42 - Math.random() * 0.52,
        vz: (Math.random() - 0.5) * 0.5,
        rx: Math.random() * 6,
        ry: Math.random() * 6,
        rz: Math.random() * 6,
        vr: 1.4 + Math.random() * 2.4,
        scale: 0.75 + Math.random() * 0.85,
      });
      im.setColorAt(i, palette[i % palette.length]);
    }
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    this.scene.add(im);
    return im;
  }

  public update(dt: number, cameraX: number): void {
    this.elapsed += dt;

    // 1. Multi-layer 2.5D parallax background scrolling
    this.sunGroup.position.x = cameraX * 0.90;
    this.farMountains.position.x = cameraX * 0.62;
    this.midMountains.position.x = cameraX * 0.34;

    if (this.skyMat) {
      this.skyMat.uniforms.uTime.value = this.elapsed;
    }
    for (const mm of this.mistMaterials) {
      mm.uniforms.uTime.value = this.elapsed;
    }
    for (const sm of this.sunShaftMaterials) {
      sm.uniforms.uTime.value = this.elapsed;
    }

    // 2. Animated GLSL reflective river & bobbing Toro Nagashi river lanterns
    if (this.riverMat) {
      this.riverMat.uniforms.uTime.value = this.elapsed;
    }
    for (const l of this.riverLanterns) {
      l.group.position.y = -1.09 + Math.sin(this.elapsed * 2.1 + l.phase) * 0.045;
      l.group.position.x = l.baseX + Math.sin(this.elapsed * 0.65 + l.phase) * 0.22;
      l.group.rotation.y = Math.sin(this.elapsed * 0.85 + l.phase) * 0.16;
      l.glowMat.emissiveIntensity = 1.34 + Math.sin(this.elapsed * 4.8 + l.phase) * 0.20;
    }

    // 3. Gentle wind sway on maple canopies & bamboo culms
    for (const s of this.swayTargets) {
      s.obj.rotation.z = s.baseRotZ + Math.sin(this.elapsed * 1.45 + s.phase) * s.amp;
      s.obj.rotation.x = s.baseRotX + Math.cos(this.elapsed * 1.15 + s.phase) * s.amp * 0.6;
    }

    // 4. Flutter woven crimson shrine banners
    for (let i = 0; i < this.banners.length; i++) {
      const b = this.banners[i];
      b.rotation.x = Math.sin(this.elapsed * 2.6 + i * 1.3) * 0.09;
      b.rotation.z = Math.cos(this.elapsed * 1.9 + i) * 0.04;
    }

    // 5. Warm flickering stone lantern & temple brazier flames (calibrated for HDR selective bloom)
    for (let i = 0; i < this.lanternGlows.length; i++) {
      const mat = this.lanternGlows[i].material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 1.32 + Math.sin(this.elapsed * 5.2 + i * 1.9) * 0.22;
    }
    for (const fm of this.fireMaterials) {
      fm.uniforms.uTime.value = this.elapsed;
    }

    // 6. Smoothly raise/dissolve encounter seal barriers
    this.gateAlpha += (this.gateTargetAlpha - this.gateAlpha) * Math.min(1, dt * 6.5);
    const gateVis = this.gateAlpha > 0.02;
    this.leftGate.visible = gateVis;
    this.rightGate.visible = gateVis;
    for (const gm of this.gateMaterials) {
      gm.uniforms.uTime.value = this.elapsed;
      gm.uniforms.uAlpha.value = this.gateAlpha;
    }

    // 7. Drift autumn maple leaves continuously around the active camera window
    for (let i = 0; i < this.petals.length; i++) {
      const p = this.petals[i];
      p.x += (p.vx + Math.sin(this.elapsed * 1.4 + i) * 0.35) * dt;
      p.y += p.vy * dt;
      p.z += (p.vz + Math.cos(this.elapsed * 1.1 + i) * 0.25) * dt;
      p.rx += p.vr * dt;
      p.ry += p.vr * 0.7 * dt;

      if (p.y < 0.12 || p.x < cameraX - 20) {
        p.x = cameraX + 14 + Math.random() * 12;
        p.y = 7.5 + Math.random() * 4.5;
        p.z = (Math.random() - 0.5) * 14;
      } else if (p.x > cameraX + 28) {
        p.x = cameraX - 14 + Math.random() * 28;
      }

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rx, p.ry, p.rz);
      this.dummy.scale.setScalar(p.scale);
      this.dummy.updateMatrix();
      this.petalMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.petalMesh.instanceMatrix.needsUpdate = true;

    // 8. Drifting sunlit dust motes (Zones 1-3) -> glowing rising brazier embers (Zones 4-5)
    const emberZone = THREE.MathUtils.clamp((cameraX - 78) / 14, 0, 1);
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.x += (m.vx + Math.sin(this.elapsed * 1.1 + m.phase) * 0.28) * dt;
      m.y += m.vy * (1 + emberZone * 1.25) * dt;
      m.z += Math.cos(this.elapsed * 0.9 + m.phase) * 0.14 * dt;

      if (m.y > 7.6 || m.x < cameraX - 18 || m.x > cameraX + 20) {
        m.x = cameraX - 15 + Math.random() * 32;
        m.y = emberZone > 0.35 ? 0.25 + Math.random() * 2.2 : 0.5 + Math.random() * 5.5;
        m.z = -6.2 + Math.random() * 10.8;
      }

      const twinkle = 0.65 + 0.35 * Math.sin(this.elapsed * 3.6 + m.phase);
      this.dummy.position.set(m.x, m.y, m.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(m.scale * twinkle);
      this.dummy.updateMatrix();
      this.moteMesh.setMatrixAt(i, this.dummy.matrix);

      // Warm sunlit pollen gold -> fiery HDR orange-crimson embers near Pagoda & braziers
      this.tmpColor.setRGB(
        1.15 + emberZone * 0.55,
        0.96 - emberZone * 0.42,
        0.58 - emberZone * 0.44
      );
      this.moteMesh.setColorAt(i, this.tmpColor);
    }
    this.moteMesh.instanceMatrix.needsUpdate = true;
    if (this.moteMesh.instanceColor) this.moteMesh.instanceColor.needsUpdate = true;
  }
}
