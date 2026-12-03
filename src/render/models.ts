import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  createWoodblockMaterial,
  setMaterialsHitFlash,
  stylizeCharacterModel,
} from './shaders';
import {
  createBarkPBR,
  createOfudaParchmentTexture,
  getForgedMetalDetailMaps,
  getWashiPaperDetailMaps,
} from './textures';

export type ModelKey = 'ronin' | 'crane' | 'oni' | 'shogun';

interface LoadedTemplate {
  scene: THREE.Object3D;
  clips: Map<string, THREE.AnimationClip>;
}

export interface CharacterVisual {
  root: THREE.Group;
  modelRoot: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  mixer: THREE.AnimationMixer | null;
  actions: Map<string, THREE.AnimationAction>;
  currentAction: string;
  playAnim: (name: string, opts?: { loop?: boolean; fade?: number; speed?: number; force?: boolean }) => void;
  setHitFlash: (amount: number, colorHex?: number) => void;
  update: (dt: number, moveSpeed: number, vx: number, vz: number) => void;
  isTripo: boolean;
}

const MODEL_PATHS: Record<ModelKey, string> = {
  ronin: './models/ronin.glb',
  crane: './models/crane.glb',
  oni: './models/oni.glb',
  shogun: './models/shogun.glb',
};

let cachedOfudaTex: THREE.CanvasTexture | null = null;
function getOfudaTex(): THREE.CanvasTexture {
  if (!cachedOfudaTex) cachedOfudaTex = createOfudaParchmentTexture();
  return cachedOfudaTex;
}

export class ModelBank {
  private loader: GLTFLoader;
  private cache = new Map<ModelKey, LoadedTemplate>();

  constructor() {
    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  public async preloadAll(onProgress?: (loaded: number, total: number) => void): Promise<void> {
    const keys: ModelKey[] = ['ronin', 'crane', 'oni', 'shogun'];
    let done = 0;
    await Promise.all(
      keys.map(async (k) => {
        try {
          const gltf = await this.loader.loadAsync(MODEL_PATHS[k]);
          const clips = new Map<string, THREE.AnimationClip>();
          for (const clip of gltf.animations || []) {
            const normName = normalizeClipName(clip.name);
            // Strip horizontal (X/Z) root-motion drift from Tripo Hip tracks so characters
            // animate strictly in-place (locked to shadow, scarf, hitbox, and camera!)
            stripHorizontalRootMotion(gltf.scene, clip, normName);
            clips.set(normName, clip);
          }
          // Blender already normalized exact height, +Z facing, and y=0 feet pivot
          this.cache.set(k, { scene: gltf.scene, clips });
        } catch (err) {
          console.warn(`[ModelBank] Fallback origami mesh for ${k}:`, err);
        } finally {
          done++;
          onProgress?.(done, keys.length);
        }
      })
    );
  }

  public hasModel(key: ModelKey): boolean {
    return this.cache.has(key);
  }

  public spawnCharacter(key: ModelKey): CharacterVisual {
    const root = new THREE.Group();
    // Safe wrapper group so spawn/anticipation scaling never clobbers the GLTF scene's internal armature scale
    const modelRoot = new THREE.Group();
    root.add(modelRoot);

    const tpl = this.cache.get(key);

    if (tpl) {
      const cloned = SkeletonUtils.clone(tpl.scene);
      modelRoot.add(cloned);

      // Apply archetype-specific tactile PBR materials (washi paper / glazed paper / forged iron / gilded lacquer)
      const { materials } = stylizeCharacterModel(cloned, { preset: key });

      // Attach forged-steel weapons & woven silk flowing crimson scarf
      let scarfUpdater: ((dt: number, vx: number, vz: number) => void) | null = null;
      if (key === 'ronin') {
        this.attachWeaponToRightHand(cloned, createOrigamiKatana(), new THREE.Vector3(0.45, 1.0, 0.25));
        scarfUpdater = this.attachFlowingScarf(modelRoot, 1.48);
      } else if (key === 'crane') {
        this.attachWeaponToRightHand(cloned, createCraneSpear(), new THREE.Vector3(0.42, 0.95, 0.25));
      } else if (key === 'shogun') {
        this.attachWeaponToRightHand(cloned, createShogunOdachi(), new THREE.Vector3(0.75, 1.55, 0.25));
      }

      const mixer = new THREE.AnimationMixer(cloned);
      const actions = new Map<string, THREE.AnimationAction>();
      for (const [name, clip] of tpl.clips.entries()) {
        actions.set(name, mixer.clipAction(clip));
      }

      let currentAction = '';
      const playAnim: CharacterVisual['playAnim'] = (name, opts = {}) => {
        const resolved = actions.has(name)
          ? name
          : name === 'walk' && actions.has('run')
            ? 'run'
            : name === 'run' && actions.has('walk')
              ? 'walk'
              : actions.has('idle')
                ? 'idle'
                : Array.from(actions.keys())[0] ?? '';
        if (!resolved) return;
        if (!opts.force && currentAction === resolved) return;
        const next = actions.get(resolved)!;
        const prev = currentAction ? actions.get(currentAction) : null;
        next.reset();
        next.setLoop(opts.loop === false ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
        next.clampWhenFinished = opts.loop === false;
        next.timeScale = opts.speed ?? 1;
        next.play();
        if (prev && prev !== next) {
          prev.crossFadeTo(next, opts.fade ?? 0.12, false);
        }
        currentAction = resolved;
      };

      playAnim('idle', { loop: true, fade: 0.01 });

      return {
        root,
        modelRoot,
        materials,
        mixer,
        actions,
        get currentAction() {
          return currentAction;
        },
        set currentAction(v: string) {
          currentAction = v;
        },
        playAnim,
        setHitFlash: (amt, col) => setMaterialsHitFlash(materials, amt, col),
        update: (dt, _moveSpeed, vx, vz) => {
          mixer.update(dt);
          if (scarfUpdater) scarfUpdater(dt, vx, vz);
        },
        isTripo: true,
      };
    }

    return buildFallbackOrigamiVisual(key, root, modelRoot);
  }

  /** Attach weapon cleanly to right-hand bone with world-scale compensation so blade size is exact */
  private attachWeaponToRightHand(
    model: THREE.Object3D,
    weapon: THREE.Object3D,
    fallbackOffset: THREE.Vector3
  ): void {
    model.updateMatrixWorld(true);
    let handBone: THREE.Bone | null = null;
    model.traverse((obj) => {
      if ((obj as THREE.Bone).isBone && !handBone) {
        const n = obj.name.toLowerCase();
        if (n === 'r_hand' || n.includes('r_hand') || (n.includes('right') && n.includes('hand'))) {
          handBone = obj as THREE.Bone;
        }
      }
    });

    if (handBone) {
      const ws = new THREE.Vector3();
      (handBone as THREE.Bone).getWorldScale(ws);
      const invScale = 1 / Math.max(0.1, (ws.x + ws.y + ws.z) / 3);
      weapon.scale.setScalar(invScale);
      weapon.position.set(0, 0.04 * invScale, 0);
      // Align weapon along forward palm grip axis
      weapon.rotation.set(Math.PI * 0.42, 0.15, -Math.PI * 0.48);
      (handBone as THREE.Bone).add(weapon);
    } else {
      weapon.position.copy(fallbackOffset);
      weapon.rotation.set(0.35, 0.1, -0.25);
      model.add(weapon);
    }
  }

  /** Woven crimson silk scarf ribbon trailing smoothly behind the Ronin */
  private attachFlowingScarf(
    modelRoot: THREE.Group,
    neckY: number
  ): (dt: number, vx: number, vz: number) => void {
    const fabricDetail = getWashiPaperDetailMaps();
    const scarfMat = createWoodblockMaterial({
      color: 0xc4251d,
      normalMap: fabricDetail.normalMap,
      normalScale: 0.35,
      roughnessMap: fabricDetail.roughnessMap,
      roughness: 0.56,
      metalness: 0.06,
      envMapIntensity: 0.95,
      emissive: 0x3b0806,
      emissiveIntensity: 0.16,
      side: THREE.DoubleSide,
    });

    const tails: THREE.Mesh[][] = [];
    for (let t = 0; t < 2; t++) {
      const anchor = new THREE.Group();
      anchor.position.set(t === 0 ? -0.06 : 0.1, neckY - t * 0.04, -0.18);
      anchor.rotation.y = t === 0 ? -0.14 : 0.22;
      modelRoot.add(anchor);

      const segs: THREE.Mesh[] = [];
      let parent: THREE.Object3D = anchor;
      const segCount = t === 0 ? 5 : 4;
      for (let i = 0; i < segCount; i++) {
        const w = (t === 0 ? 0.23 : 0.16) * (1 - i * 0.15);
        const len = t === 0 ? 0.28 : 0.24;
        const geo = new THREE.PlaneGeometry(w, len);
        geo.rotateX(Math.PI / 2);
        geo.translate(0, 0, -len * 0.5);
        const mesh = new THREE.Mesh(geo, scarfMat);
        mesh.castShadow = true;

        if (i > 0) mesh.position.set(0, 0, -len * 0.94);
        parent.add(mesh);
        segs.push(mesh);
        parent = mesh;
      }
      tails.push(segs);
    }

    let phase = 0;
    return (dt, vx, vz) => {
      const spd = Math.hypot(vx, vz);
      phase += dt * (6.2 + spd * 1.45);
      const lift = Math.min(0.42, spd * 0.048);
      for (let t = 0; t < tails.length; t++) {
        const segs = tails[t];
        for (let i = 0; i < segs.length; i++) {
          const wave = Math.sin(phase - i * 0.85 + t * 1.3);
          const sway = Math.cos(phase * 0.8 - i * 0.7 + t * 0.9);
          segs[i].rotation.x = (i === 0 ? -0.35 + lift : 0.04) + wave * (0.14 + i * 0.04);
          segs[i].rotation.y = sway * (0.16 + i * 0.055);
        }
      }
    };
  }
}

/**
 * Converts animated Hip/Pelvis translation keyframes into model space via the parent
 * bone's world quaternion, zeros out horizontal X/Z root-motion drift (which otherwise
 * slides Tripo characters 4–9m away from their shadow/hitbox and snaps back on loop),
 * preserves natural vertical stride bounce (Y), and transforms back to parent-local space.
 */
function stripHorizontalRootMotion(
  scene: THREE.Object3D,
  clip: THREE.AnimationClip,
  clipName: string
): void {
  scene.updateMatrixWorld(true);
  const parentWorldQuat = new THREE.Quaternion();
  const invParentQuat = new THREE.Quaternion();
  const v = new THREE.Vector3();

  for (const track of clip.tracks) {
    if (!track.name.endsWith('.position')) continue;
    const nodeName = track.name.slice(0, track.name.lastIndexOf('.'));
    if (!/^(hip|hips|pelvis)$/i.test(nodeName)) continue;

    const node = scene.getObjectByName(nodeName);
    if (!node || !node.parent) continue;

    node.parent.getWorldQuaternion(parentWorldQuat);
    invParentQuat.copy(parentWorldQuat).invert();

    const vals = track.values;
    for (let i = 0; i < vals.length; i += 3) {
      v.set(vals[i], vals[i + 1], vals[i + 2]);
      v.applyQuaternion(parentWorldQuat);
      v.x = 0;
      v.z = 0;
      if (clipName === 'hurt') {
        v.y = Math.max(-0.14, v.y);
      }
      v.applyQuaternion(invParentQuat);
      vals[i] = v.x;
      vals[i + 1] = v.y;
      vals[i + 2] = v.z;
    }
  }
}

function normalizeClipName(raw: string): string {
  const s = raw.toLowerCase();
  if (s.includes('idle') || s.includes('wait') || s.includes('relax')) return 'idle';
  if (s.includes('run')) return 'run';
  if (s.includes('walk')) return 'walk';
  if (s.includes('slash') || s.includes('attack') || s.includes('swing')) return 'slash';
  if (s.includes('hurt') || s.includes('hit')) return 'hurt';
  return s;
}

/** Forged Tamahagane Steel Katana with brass habaki collar, bronze tsuba & wrapped hilt */
export function createOrigamiKatana(): THREE.Group {
  const g = new THREE.Group();
  const metal = getForgedMetalDetailMaps();
  const steelMat = createWoodblockMaterial({
    color: 0xe3e8ee,
    normalMap: metal.normalMap,
    normalScale: 0.25,
    roughnessMap: metal.roughnessMap,
    roughness: 0.18,
    metalness: 0.94,
    envMapIntensity: 1.75,
  });
  const spineMat = createWoodblockMaterial({
    color: 0x626972,
    roughness: 0.36,
    metalness: 0.88,
    envMapIntensity: 1.35,
  });
  const brassMat = createWoodblockMaterial({
    color: 0xd9a845,
    normalMap: metal.normalMap,
    normalScale: 0.3,
    roughness: 0.26,
    metalness: 0.9,
    envMapIntensity: 1.6,
  });
  const guardMat = createWoodblockMaterial({
    color: 0x382820,
    normalMap: metal.normalMap,
    normalScale: 0.45,
    roughness: 0.34,
    metalness: 0.82,
    envMapIntensity: 1.4,
  });
  const hiltMat = createWoodblockMaterial({
    color: 0x1e1815,
    roughness: 0.86,
    metalness: 0.05,
  });
  const wrapAccentMat = createWoodblockMaterial({
    color: 0xb8241d,
    roughness: 0.72,
    metalness: 0.04,
  });

  // Gleaming forged blade + darker spine
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.068, 1.06), steelMat);
  blade.position.set(0, 0, 0.62);
  g.add(blade);

  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.02, 1.04), spineMat);
  spine.position.set(0, -0.026, 0.61);
  g.add(spine);

  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.19, 4), steelMat);
  tip.rotation.x = Math.PI / 2;
  tip.scale.set(0.65, 1.0, 1.0);
  tip.position.set(0, 0.005, 1.24);
  g.add(tip);

  // Brass habaki blade collar
  const habaki = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.084, 0.075), brassMat);
  habaki.position.set(0, 0, 0.095);
  g.add(habaki);

  // Circular bronze/iron tsuba handguard with brass rim
  const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.026, 12), guardMat);
  tsuba.rotation.x = Math.PI / 2;
  tsuba.position.set(0, 0, 0.045);
  g.add(tsuba);

  const tsubaRim = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.012, 6, 12), brassMat);
  tsubaRim.position.set(0, 0, 0.045);
  g.add(tsubaRim);

  // Cord-wrapped Tsuka hilt + brass pommel cap
  const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.056, 0.30), hiltMat);
  hilt.position.set(0, 0, -0.12);
  g.add(hilt);

  for (let i = 0; i < 4; i++) {
    const knot = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.058, 0.024), wrapAccentMat);
    knot.position.set(0, 0, -0.02 - i * 0.068);
    g.add(knot);
  }

  const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.060, 0.036), brassMat);
  pommel.position.set(0, 0, -0.28);
  g.add(pommel);

  return g;
}

/** Forged Yari Spear with lacquered oak shaft, brass ferrule, steel leaf blade & crimson tassel */
function createCraneSpear(): THREE.Group {
  const g = new THREE.Group();
  const metal = getForgedMetalDetailMaps();
  const bark = createBarkPBR();

  const shaftMat = createWoodblockMaterial({
    color: 0x3b261c,
    normalMap: bark.normalMap,
    normalScale: 0.45,
    roughness: 0.48,
    metalness: 0.06,
    envMapIntensity: 0.95,
  });
  const steelMat = createWoodblockMaterial({
    color: 0xd8dfe8,
    normalMap: metal.normalMap,
    normalScale: 0.3,
    roughnessMap: metal.roughnessMap,
    roughness: 0.2,
    metalness: 0.92,
    envMapIntensity: 1.7,
  });
  const brassMat = createWoodblockMaterial({
    color: 0xcfa042,
    roughness: 0.26,
    metalness: 0.88,
    envMapIntensity: 1.5,
  });
  const tasselMat = createWoodblockMaterial({
    color: 0xc9251e,
    roughness: 0.65,
    metalness: 0.04,
    emissive: 0x450906,
    emissiveIntensity: 0.2,
  });

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 1.52, 8), shaftMat);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.z = 0.42;
  g.add(shaft);

  const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.034, 0.14, 8), brassMat);
  ferrule.rotation.x = Math.PI / 2;
  ferrule.position.z = 1.15;
  g.add(ferrule);

  const tassel = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.22, 7), tasselMat);
  tassel.rotation.x = -Math.PI / 2;
  tassel.position.z = 1.03;
  g.add(tassel);

  const head = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.44, 4), steelMat);
  head.rotation.x = Math.PI / 2;
  head.scale.set(0.6, 1.0, 1.0);
  head.position.z = 1.42;
  g.add(head);

  return g;
}

/** Kuro-Oru's Massive Tempered Steel Odachi Greatsword with gilded bronze guard & glowing crimson hamon */
function createShogunOdachi(): THREE.Group {
  const g = new THREE.Group();
  const metal = getForgedMetalDetailMaps();
  const steelMat = createWoodblockMaterial({
    color: 0xd5dce4,
    normalMap: metal.normalMap,
    normalScale: 0.35,
    roughnessMap: metal.roughnessMap,
    roughness: 0.16,
    metalness: 0.95,
    envMapIntensity: 1.85,
  });
  const hamonEdgeMat = createWoodblockMaterial({
    color: 0xe63529,
    emissive: 0xd9251c,
    emissiveIntensity: 0.85,
    roughness: 0.25,
    metalness: 0.65,
  });
  const goldMat = createWoodblockMaterial({
    color: 0xe0ae45,
    normalMap: metal.normalMap,
    normalScale: 0.35,
    roughness: 0.24,
    metalness: 0.92,
    envMapIntensity: 1.68,
  });
  const hiltMat = createWoodblockMaterial({
    color: 0x221614,
    roughness: 0.82,
    metalness: 0.08,
  });

  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.132, 2.02), steelMat);
  blade.position.z = 1.08;
  g.add(blade);

  const hamon = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.022, 1.98), hamonEdgeMat);
  hamon.position.set(0, 0.062, 1.08);
  g.add(hamon);

  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.32, 4), steelMat);
  tip.rotation.x = Math.PI / 2;
  tip.scale.set(0.55, 1.0, 1.0);
  tip.position.z = 2.24;
  g.add(tip);

  const habaki = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.155, 0.12), goldMat);
  habaki.position.z = 0.10;
  g.add(habaki);

  const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.055, 8), goldMat);
  guard.rotation.x = Math.PI / 2;
  guard.position.z = 0.03;
  g.add(guard);

  const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.088, 0.56), hiltMat);
  hilt.position.z = -0.26;
  g.add(hilt);

  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), goldMat);
  pommel.position.z = -0.56;
  g.add(pommel);

  return g;
}

/**
 * Handcrafted Procedural Cursed Shrine Ofuda Talisman Spirit:
 * Octagonal aged-wood & bronze shrine reliquary lantern housing a pulsing crimson-amber spirit flame,
 * ringed by a tilted bronze prayer halo, 6 curved calligraphic Ofuda parchment scrolls, and orbiting spirit embers.
 */
export function createTalismanCasterVisual(): CharacterVisual {
  const root = new THREE.Group();
  const modelRoot = new THREE.Group();
  root.add(modelRoot);

  const metal = getForgedMetalDetailMaps();
  const washi = getWashiPaperDetailMaps();
  const ofudaTex = getOfudaTex();

  const parchmentMat = createWoodblockMaterial({
    color: 0xffffff,
    map: ofudaTex,
    normalMap: washi.normalMap,
    normalScale: 0.45,
    roughnessMap: washi.roughnessMap,
    roughness: 0.84,
    metalness: 0.04,
    envMapIntensity: 0.85,
    side: THREE.DoubleSide,
  });
  const woodMat = createWoodblockMaterial({
    color: 0x2c2019,
    normalMap: metal.normalMap,
    normalScale: 0.4,
    roughness: 0.72,
    metalness: 0.12,
    envMapIntensity: 0.85,
  });
  const bronzeMat = createWoodblockMaterial({
    color: 0xc99640,
    normalMap: metal.normalMap,
    normalScale: 0.4,
    roughnessMap: metal.roughnessMap,
    roughness: 0.28,
    metalness: 0.88,
    envMapIntensity: 1.6,
  });
  const coreFlameMat = createWoodblockMaterial({
    color: 0xffd6a0,
    emissive: 0xff3b22,
    emissiveIntensity: 1.55,
    roughness: 0.2,
    metalness: 0.1,
  });
  coreFlameMat.userData.baseEmissiveHex = 0xff3b22;
  coreFlameMat.userData.baseEmissiveInt = 1.55;

  const emberMat = createWoodblockMaterial({
    color: 0xffb85c,
    emissive: 0xff5224,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });
  emberMat.userData.baseEmissiveHex = 0xff5224;
  emberMat.userData.baseEmissiveInt = 1.4;

  const materials = [parchmentMat, woodMat, bronzeMat, coreFlameMat, emberMat];

  // Central Floating Carved Reliquary Lantern Core
  const coreGroup = new THREE.Group();
  coreGroup.position.y = 1.68;

  const baseCap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.26, 0.24, 8), woodMat);
  baseCap.position.y = -0.48;
  baseCap.castShadow = true;
  const topRoof = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.36, 8), woodMat);
  topRoof.position.y = 0.56;
  topRoof.castShadow = true;
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), bronzeMat);
  finial.scale.set(1, 1.45, 1);
  finial.position.y = 0.82;

  const upperBand = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.036, 6, 12), bronzeMat);
  upperBand.rotation.x = Math.PI / 2;
  upperBand.position.y = 0.36;
  const lowerBand = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.036, 6, 12), bronzeMat);
  lowerBand.rotation.x = Math.PI / 2;
  lowerBand.position.y = -0.34;

  // 4 slender bronze lantern frame ribs around the inner spirit flame
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.76, 6), bronzeMat);
    rib.position.set(Math.cos(a) * 0.36, 0.01, Math.sin(a) * 0.36);
    coreGroup.add(rib);
  }

  // Pulsing cursed spirit flame crystal inside the cage
  const flameOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 1), coreFlameMat);
  flameOrb.scale.set(0.85, 1.35, 0.85);
  coreGroup.add(baseCap, topRoof, finial, upperBand, lowerBand, flameOrb);
  modelRoot.add(coreGroup);

  // Tilted rotating tarnished-bronze sacred halo ring
  const prayerRing = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.028, 8, 24), bronzeMat);
  prayerRing.position.y = 1.68;
  prayerRing.rotation.x = 1.18;
  modelRoot.add(prayerRing);

  // 6 gently curved billowing calligraphic Ofuda parchment scrolls orbiting the lantern
  const curvedStripGeo = new THREE.PlaneGeometry(0.32, 0.98, 2, 8);
  const sPos = curvedStripGeo.attributes.position;
  for (let k = 0; k < sPos.count; k++) {
    const py = sPos.getY(k);
    // Natural wind-billowed S-curve along scroll height
    sPos.setZ(k, Math.sin(py * 3.8) * 0.065);
  }
  curvedStripGeo.computeVertexNormals();

  const stripsGroup = new THREE.Group();
  stripsGroup.position.y = 1.68;
  const scrollMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const scroll = new THREE.Mesh(curvedStripGeo, parchmentMat);
    scroll.position.set(Math.cos(ang) * 0.94, (i % 2 === 0 ? 0.1 : -0.1), Math.sin(ang) * 0.94);
    scroll.rotation.y = -ang + Math.PI / 2;
    scroll.rotation.z = 0.16;
    scroll.castShadow = true;
    stripsGroup.add(scroll);
    scrollMeshes.push(scroll);
  }
  modelRoot.add(stripsGroup);

  // 6 floating spirit ember motes circling gently
  const emberGroup = new THREE.Group();
  emberGroup.position.y = 1.68;
  const emberMeshes: THREE.Mesh[] = [];
  const emberGeo = new THREE.SphereGeometry(0.055, 6, 6);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const m = new THREE.Mesh(emberGeo, emberMat);
    m.position.set(Math.cos(a) * 0.68, (i % 3 - 1) * 0.25, Math.sin(a) * 0.68);
    emberGroup.add(m);
    emberMeshes.push(m);
  }
  modelRoot.add(emberGroup);

  let t = Math.random() * 6;
  return {
    root,
    modelRoot,
    materials,
    mixer: null,
    actions: new Map(),
    currentAction: 'idle',
    playAnim: () => {},
    setHitFlash: (amt, col) => setMaterialsHitFlash(materials, amt, col),
    update: (dt) => {
      t += dt;
      modelRoot.position.y = Math.sin(t * 3.2) * 0.16;
      stripsGroup.rotation.y += dt * 1.45;
      emberGroup.rotation.y -= dt * 2.1;
      prayerRing.rotation.z += dt * 1.2;
      prayerRing.rotation.y = Math.sin(t * 1.4) * 0.45;
      coreGroup.rotation.y = Math.sin(t * 1.3) * 0.28;
      const flamePulse = 1.0 + Math.sin(t * 7.5) * 0.12;
      flameOrb.scale.set(0.85 * flamePulse, 1.35 * flamePulse, 0.85 * flamePulse);
      for (let i = 0; i < scrollMeshes.length; i++) {
        scrollMeshes[i].rotation.x = Math.sin(t * 3.8 + i * 1.1) * 0.14;
      }
      for (let i = 0; i < emberMeshes.length; i++) {
        emberMeshes[i].position.y = Math.sin(t * 4.2 + i * 1.3) * 0.36;
      }
    },
    isTripo: false,
  };
}

function buildFallbackOrigamiVisual(
  key: ModelKey,
  root: THREE.Group,
  modelRoot: THREE.Group
): CharacterVisual {
  const washi = getWashiPaperDetailMaps();
  const metal = getForgedMetalDetailMaps();
  const paperMat = createWoodblockMaterial({
    color: 0xf1e6d2,
    normalMap: washi.normalMap,
    roughnessMap: washi.roughnessMap,
    roughness: 0.78,
  });
  const inkMat = createWoodblockMaterial({
    color: 0x26201c,
    normalMap: metal.normalMap,
    roughnessMap: metal.roughnessMap,
    roughness: 0.42,
    metalness: 0.55,
  });
  const crimsonMat = createWoodblockMaterial({
    color: 0xc9251e,
    roughness: 0.38,
    metalness: 0.15,
    emissive: 0x440806,
    emissiveIntensity: 0.2,
  });
  const materials = [paperMat, inkMat, crimsonMat];

  if (key === 'ronin') {
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.58, 1.35, 6), paperMat);
    body.position.y = 0.72;
    body.castShadow = true;
    modelRoot.add(body);
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.78, 0.36, 8), paperMat);
    hat.position.y = 1.62;
    hat.castShadow = true;
    modelRoot.add(hat);
    modelRoot.add(createOrigamiKatana());
  } else if (key === 'crane') {
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.35, 5), paperMat);
    body.position.y = 0.85;
    body.castShadow = true;
    modelRoot.add(body);
  } else {
    const scale = key === 'shogun' ? 1.3 : 1.05;
    const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(0.88 * scale, 0), inkMat);
    torso.position.y = 1.4 * scale;
    torso.castShadow = true;
    modelRoot.add(torso);
    const mask = new THREE.Mesh(new THREE.OctahedronGeometry(0.45 * scale, 0), crimsonMat);
    mask.position.set(0, 1.75 * scale, 0.55 * scale);
    modelRoot.add(mask);
  }

  let phase = Math.random() * 5;
  return {
    root,
    modelRoot,
    materials,
    mixer: null,
    actions: new Map(),
    currentAction: 'idle',
    playAnim: () => {},
    setHitFlash: (amt, col) => setMaterialsHitFlash(materials, amt, col),
    update: (dt, moveSpeed) => {
      phase += dt * (moveSpeed > 0.3 ? 12 : 3.5);
      modelRoot.position.y = Math.abs(Math.sin(phase)) * (moveSpeed > 0.3 ? 0.14 : 0.03);
    },
    isTripo: false,
  };
}
