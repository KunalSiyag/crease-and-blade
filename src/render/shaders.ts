import * as THREE from 'three';
import { getForgedMetalDetailMaps, getWashiPaperDetailMaps } from './textures';

export type CharacterMaterialPreset = 'ronin' | 'crane' | 'oni' | 'shogun';

/**
 * Generates a warm golden-hour autumn shrine environment map via PMREMGenerator
 * so metallic blades, lacquered armor, wet cobblestones, and water reflect rich sky & sunset light.
 */
export function createShrineEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();

  // Procedural sky dome with warm sunset horizon + slate-indigo zenith + warm ground bounce
  const skyGeo = new THREE.SphereGeometry(50, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vPos = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vPos;
      void main() {
        float h = vPos.y;
        vec3 zenith = vec3(0.32, 0.42, 0.56);
        vec3 horizon = vec3(0.95, 0.80, 0.62);
        vec3 ground = vec3(0.24, 0.20, 0.16);
        vec3 col = h >= 0.0
          ? mix(horizon, zenith, pow(clamp(h, 0.0, 1.0), 0.55))
          : mix(horizon * 0.65, ground, pow(clamp(-h, 0.0, 1.0), 0.45));

        // Glowing golden-vermilion sun disc in the sky for crisp metallic specular glints
        vec3 sunDir = normalize(vec3(0.45, 0.48, 0.42));
        float sunDot = max(dot(normalize(vPos), sunDir), 0.0);
        col += vec3(2.8, 1.9, 1.1) * pow(sunDot, 28.0);
        col += vec3(0.9, 0.45, 0.25) * pow(sunDot, 4.0) * 0.35;

        // Secondary warm lantern bounce glow from temple lanterns
        vec3 warmDir = normalize(vec3(-0.6, 0.18, -0.5));
        col += vec3(1.1, 0.62, 0.28) * pow(max(dot(normalize(vPos), warmDir), 0.0), 8.0) * 0.45;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  return rt.texture;
}

/**
 * Create a physically-based realistic material (replaces flat cartoon MeshToonMaterial).
 * Retains the `createWoodblockMaterial` name for seamless drop-in compatibility across modules.
 */
export function createWoodblockMaterial(params: {
  color: number | string;
  map?: THREE.Texture;
  normalMap?: THREE.Texture;
  normalScale?: number;
  roughnessMap?: THREE.Texture;
  roughness?: number;
  metalness?: number;
  envMapIntensity?: number;
  emissive?: number;
  emissiveIntensity?: number;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  alphaTest?: number;
}): THREE.MeshStandardMaterial {
  const ns = params.normalScale ?? 1.0;
  const matParams: THREE.MeshStandardMaterialParameters = {
    color: params.color,
    roughness: params.roughness ?? (params.roughnessMap ? 1.0 : 0.78),
    metalness: params.metalness ?? 0.04,
    envMapIntensity: params.envMapIntensity ?? 0.85,
    emissive: params.emissive !== undefined ? new THREE.Color(params.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: params.emissiveIntensity ?? 0,
    side: params.side ?? THREE.FrontSide,
    transparent: params.transparent ?? false,
    opacity: params.opacity ?? 1,
    alphaTest: params.alphaTest ?? 0,
  };
  if (params.map) matParams.map = params.map;
  if (params.normalMap) {
    matParams.normalMap = params.normalMap;
    matParams.normalScale = new THREE.Vector2(ns, ns);
  }
  if (params.roughnessMap) matParams.roughnessMap = params.roughnessMap;
  return new THREE.MeshStandardMaterial(matParams);
}

/**
 * Realistic materials no longer wrap static props in heavy cartoon black outline shells.
 * Kept as a clean no-op helper so existing callers stay tidy and silhouette shading comes from real PBR lighting.
 */
export function addStaticInkOutline(_mesh: THREE.Mesh, _thickness = 0.032): THREE.Mesh | null {
  return null;
}

/**
 * Upgrades imported Tripo GLB character meshes into rich, tactile PBR materials
 * tailored to each archetype (handmade washi paper, lacquered iron armor, gilded bronze),
 * disables frustum culling on SkinnedMeshes, and preserves native albedo maps.
 */
export function stylizeCharacterModel(
  root: THREE.Object3D,
  options: { outlineWorldWidth?: number; tint?: number; preset?: CharacterMaterialPreset } = {}
): { materials: THREE.MeshStandardMaterial[] } {
  const pbrMaterials: THREE.MeshStandardMaterial[] = [];
  const preset = options.preset ?? 'ronin';
  const targets: THREE.Mesh[] = [];

  const washiDetail = getWashiPaperDetailMaps();
  const metalDetail = getForgedMetalDetailMaps();

  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh && !obj.userData.isOutline) {
      targets.push(obj as THREE.Mesh);
    }
  });

  // Archetype-specific tactile PBR tuning
  const presetTuning: Record<
    CharacterMaterialPreset,
    {
      roughness: number;
      metalness: number;
      envMapIntensity: number;
      detail: 'washi' | 'metal';
      normalScale: number;
      emissiveHex: number;
      emissiveInt: number;
      colorBoost: number;
    }
  > = {
    ronin: {
      roughness: 0.72,
      metalness: 0.06,
      envMapIntensity: 0.85,
      detail: 'washi',
      normalScale: 0.28,
      emissiveHex: 0x1a120d,
      emissiveInt: 0.08,
      colorBoost: 1.06,
    },
    crane: {
      roughness: 0.56,
      metalness: 0.14,
      envMapIntensity: 1.05,
      detail: 'washi',
      normalScale: 0.36,
      emissiveHex: 0x2a1410,
      emissiveInt: 0.1,
      colorBoost: 1.05,
    },
    oni: {
      roughness: 0.44,
      metalness: 0.46,
      envMapIntensity: 1.3,
      detail: 'metal',
      normalScale: 0.52,
      emissiveHex: 0x45120a,
      emissiveInt: 0.22,
      colorBoost: 1.08,
    },
    shogun: {
      roughness: 0.32,
      metalness: 0.56,
      envMapIntensity: 1.45,
      detail: 'metal',
      normalScale: 0.42,
      emissiveHex: 0x4a0e0a,
      emissiveInt: 0.24,
      colorBoost: 1.12,
    },
  };

  const tune = presetTuning[preset];
  const detailMaps = tune.detail === 'metal' ? metalDetail : washiDetail;

  for (const mesh of targets) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Critical for SkinnedMeshes so animated characters NEVER vanish near camera edges!
    mesh.frustumCulled = false;

    const convertOne = (mat: THREE.Material): THREE.MeshStandardMaterial => {
      const src = mat as THREE.MeshStandardMaterial;
      const pbr = new THREE.MeshStandardMaterial({
        color:
          options.tint !== undefined
            ? new THREE.Color(options.tint)
            : src.color
              ? src.color.clone()
              : new THREE.Color(0xffffff),
        map: src.map ?? null,
        normalMap: src.normalMap ?? detailMaps.normalMap,
        normalScale: new THREE.Vector2(tune.normalScale, tune.normalScale),
        roughnessMap: src.roughnessMap ?? detailMaps.roughnessMap,
        roughness: tune.roughness,
        metalness: tune.metalness,
        envMapIntensity: tune.envMapIntensity,
        emissive: new THREE.Color(tune.emissiveHex),
        emissiveIntensity: tune.emissiveInt,
        side: src.side ?? THREE.FrontSide,
      });
      if (pbr.map) {
        pbr.color.multiplyScalar(tune.colorBoost);
      }
      pbr.userData.baseEmissiveHex = tune.emissiveHex;
      pbr.userData.baseEmissiveInt = tune.emissiveInt;
      pbrMaterials.push(pbr);
      return pbr;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertOne);
    } else if (mesh.material) {
      mesh.material = convertOne(mesh.material);
    }
  }

  return { materials: pbrMaterials };
}

/** Temporarily tints character materials with a bright emissive hit flash while preserving base glow */
export function setMaterialsHitFlash(
  materials: Array<THREE.MeshStandardMaterial | THREE.MeshToonMaterial>,
  amount: number,
  colorHex = 0xff4c3b
): void {
  for (const m of materials) {
    if (amount > 0.01) {
      m.emissive.setHex(colorHex);
      m.emissiveIntensity = amount * 1.1;
    } else {
      const baseHex = (m.userData.baseEmissiveHex as number | undefined) ?? 0x000000;
      const baseInt = (m.userData.baseEmissiveInt as number | undefined) ?? 0;
      m.emissive.setHex(baseHex);
      m.emissiveIntensity = baseInt;
    }
  }
}
