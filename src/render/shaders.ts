import * as THREE from 'three';
import { getForgedMetalDetailMaps, getWashiPaperDetailMaps } from './textures';

export type CharacterMaterialPreset = 'ronin' | 'crane' | 'oni' | 'shogun';
export type SurfaceLightingProfile =
  | 'stone'
  | 'wood'
  | 'lacquer'
  | 'foliage'
  | 'paper'
  | 'metal'
  | 'none';

interface ShrineLightingTuning {
  reliefStrength: number;
  cavityStrength: number;
  wrapStrength: number;
  rimStrength: number;
  rimPower: number;
  sheenStrength: number;
  patinaStrength: number;
  wrapTint: THREE.Color;
  warmRimTint: THREE.Color;
  coolRimTint: THREE.Color;
}

const LIGHTING_TUNING: Record<Exclude<SurfaceLightingProfile, 'none'>, ShrineLightingTuning> = {
  stone: {
    reliefStrength: 0.62,
    cavityStrength: 0.52,
    wrapStrength: 0.14,
    rimStrength: 0.22,
    rimPower: 3.4,
    sheenStrength: 0.18,
    patinaStrength: 0.085,
    wrapTint: new THREE.Color(1.0, 0.78, 0.54),
    warmRimTint: new THREE.Color(1.16, 0.80, 0.44),
    coolRimTint: new THREE.Color(0.42, 0.54, 0.78),
  },
  wood: {
    reliefStrength: 0.58,
    cavityStrength: 0.48,
    wrapStrength: 0.22,
    rimStrength: 0.24,
    rimPower: 3.1,
    sheenStrength: 0.16,
    patinaStrength: 0.065,
    wrapTint: new THREE.Color(1.05, 0.68, 0.36),
    warmRimTint: new THREE.Color(1.20, 0.78, 0.38),
    coolRimTint: new THREE.Color(0.38, 0.48, 0.72),
  },
  lacquer: {
    reliefStrength: 0.44,
    cavityStrength: 0.32,
    wrapStrength: 0.24,
    rimStrength: 0.42,
    rimPower: 2.6,
    sheenStrength: 0.46,
    patinaStrength: 0.04,
    wrapTint: new THREE.Color(1.22, 0.42, 0.24),
    warmRimTint: new THREE.Color(1.32, 0.76, 0.44),
    coolRimTint: new THREE.Color(0.50, 0.56, 0.85),
  },
  foliage: {
    reliefStrength: 0.28,
    cavityStrength: 0.22,
    wrapStrength: 0.56,
    rimStrength: 0.34,
    rimPower: 2.3,
    sheenStrength: 0.12,
    patinaStrength: 0.055,
    wrapTint: new THREE.Color(1.32, 0.64, 0.26),
    warmRimTint: new THREE.Color(1.38, 0.82, 0.36),
    coolRimTint: new THREE.Color(0.45, 0.52, 0.74),
  },
  paper: {
    reliefStrength: 0.74,
    cavityStrength: 0.44,
    wrapStrength: 0.58,
    rimStrength: 0.48,
    rimPower: 2.4,
    sheenStrength: 0.20,
    patinaStrength: 0.0,
    wrapTint: new THREE.Color(1.24, 0.84, 0.52),
    warmRimTint: new THREE.Color(1.38, 0.92, 0.54),
    coolRimTint: new THREE.Color(0.56, 0.68, 0.96),
  },
  metal: {
    reliefStrength: 0.72,
    cavityStrength: 0.56,
    wrapStrength: 0.12,
    rimStrength: 0.54,
    rimPower: 2.5,
    sheenStrength: 0.58,
    patinaStrength: 0.03,
    wrapTint: new THREE.Color(1.08, 0.62, 0.34),
    warmRimTint: new THREE.Color(1.42, 0.94, 0.48),
    coolRimTint: new THREE.Color(0.54, 0.72, 1.05),
  },
};

/**
 * Injects tactile custom GLSL surface-lighting shaders into MeshStandardMaterial via onBeforeCompile:
 * - Normal-map micro-relief edge catchlights & crevice cavity occlusion
 * - Warm golden-hour subsurface wrap lighting (washi paper, autumn foliage, lacquer)
 * - Dual-tone Fresnel grazing rim (golden afternoon sun + cool shrine twilight back-rim)
 * - Anisotropic-feel specular micro-sheen along normal ridges + anti-tiling world patina
 * Fully preserves Three.js shadows, PMREM IBL, normalMap, roughnessMap, skinning, and instancing.
 */
export function enhanceMaterialWithShrineLighting(
  material: THREE.MeshStandardMaterial,
  profile: SurfaceLightingProfile
): THREE.MeshStandardMaterial {
  if (profile === 'none') return material;
  const tune = LIGHTING_TUNING[profile];
  material.customProgramCacheKey = () => `shrine_pbr_lit_${profile}`;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uShrineRelief = { value: tune.reliefStrength };
    shader.uniforms.uShrineCavity = { value: tune.cavityStrength };
    shader.uniforms.uShrineWrap = { value: tune.wrapStrength };
    shader.uniforms.uShrineRim = { value: tune.rimStrength };
    shader.uniforms.uShrineRimPow = { value: tune.rimPower };
    shader.uniforms.uShrineSheen = { value: tune.sheenStrength };
    shader.uniforms.uShrinePatina = { value: tune.patinaStrength };
    shader.uniforms.uShrineWrapTint = { value: tune.wrapTint };
    shader.uniforms.uShrineWarmRim = { value: tune.warmRimTint };
    shader.uniforms.uShrineCoolRim = { value: tune.coolRimTint };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vShrineWorldPos;
varying vec3 vShrineViewSun;
varying vec3 vShrineWorldUp;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 shrineWp = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  shrineWp = batchingMatrix * shrineWp;
#endif
#ifdef USE_INSTANCING
  shrineWp = instanceMatrix * shrineWp;
#endif
shrineWp = modelMatrix * shrineWp;
vShrineWorldPos = shrineWp.xyz;
vShrineViewSun = normalize( ( viewMatrix * vec4( 0.56, 0.72, 0.40, 0.0 ) ).xyz );
vShrineWorldUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uShrineRelief;
uniform float uShrineCavity;
uniform float uShrineWrap;
uniform float uShrineRim;
uniform float uShrineRimPow;
uniform float uShrineSheen;
uniform float uShrinePatina;
uniform vec3 uShrineWrapTint;
uniform vec3 uShrineWarmRim;
uniform vec3 uShrineCoolRim;
varying vec3 vShrineWorldPos;
varying vec3 vShrineViewSun;
varying vec3 vShrineWorldUp;

float shrineHash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float shrineMicroGrain(vec3 wp) {
  float a = sin(wp.x * 2.15 + sin(wp.z * 1.75)) * cos(wp.z * 2.45 - wp.y * 1.35);
  float b = sin(wp.x * 6.8 + wp.y * 5.2 + wp.z * 6.1) * 0.5;
  float c = sin(wp.x * 16.4 - wp.z * 14.9 + wp.y * 11.2) * 0.25;
  return (a + b + c) / 1.75;
}`
      )
      .replace(
        '#include <opaque_fragment>',
        `{
  vec3 sViewDir = normalize( vViewPosition );
  vec3 sSunDir = normalize( vShrineViewSun );
  vec3 sUpDir = normalize( vShrineWorldUp );

  // 1. Normal-map micro-relief & crevice cavity contrast
  vec3 sNormalDelta = normal - nonPerturbedNormal;
  float sReliefMag = length( sNormalDelta );
  float sSunSlope = dot( sNormalDelta, sSunDir );
  float sCavity = 1.0 - clamp( max(0.0, -sSunSlope) * 0.62 + sReliefMag * 0.16, 0.0, 0.30 ) * uShrineCavity;
  outgoingLight *= sCavity;

  // Grazing sunlit micro-ridge highlight (brings out stone mortar lips, wood grain, paper folds)
  float sSunFacing = smoothstep( -0.18, 0.65, dot( normal, sSunDir ) );
  float sRidgeLight = max( 0.0, sSunSlope ) * ( 0.38 + 0.62 * ( 1.0 - material.roughness ) ) * uShrineRelief * sSunFacing;
  outgoingLight += diffuseColor.rgb * vec3( 1.24, 0.92, 0.64 ) * sRidgeLight * 0.68;

  // 2. Anti-tiling world-space weathered patina & subtle upward sky-warmth bounce (static world surfaces)
  #ifndef USE_SKINNING
  if ( uShrinePatina > 0.001 ) {
    float sGrain = shrineMicroGrain( vShrineWorldPos );
    float sUpMask = smoothstep( 0.25, 0.92, dot( normal, sUpDir ) );
    outgoingLight *= ( 1.0 + sGrain * uShrinePatina );
    // Subtle sun-warmed dust / autumn bounce along upward-facing stone & wood ledges
    outgoingLight += diffuseColor.rgb * vec3( 0.12, 0.085, 0.055 ) * sUpMask * ( 0.5 + 0.5 * sGrain ) * ( uShrinePatina * 4.5 );
  }
  #endif

  // 3. Warm golden-hour subsurface wrap lighting across shadow terminators (washi paper, foliage, lacquer)
  if ( uShrineWrap > 0.001 ) {
    float sNdotL = dot( normal, sSunDir );
    float sWrapTerm = clamp( ( sNdotL + 0.52 ) / 1.52, 0.0, 1.0 );
    float sTerminator = sWrapTerm * ( 1.0 - smoothstep( 0.02, 0.58, sNdotL ) );
    outgoingLight += diffuseColor.rgb * uShrineWrapTint * sTerminator * uShrineWrap * 0.42;
  }

  // 4. Dual-tone grazing Fresnel rim (warm golden sun-side edge + cool shrine twilight back-edge)
  float sNdotV = clamp( dot( normal, sViewDir ), 0.0, 1.0 );
  float sFresnel = pow( 1.0 - sNdotV, uShrineRimPow );
  float sRimWarmMask = smoothstep( -0.22, 0.72, dot( normal, sSunDir ) );
  float sRimUpBoost = 0.58 + 0.42 * smoothstep( -0.25, 0.75, dot( normal, sUpDir ) );
  vec3 sRimCol = mix( uShrineCoolRim * 0.46, uShrineWarmRim, sRimWarmMask );
  outgoingLight += sRimCol * sFresnel * sRimUpBoost * uShrineRim * ( 0.32 + 0.68 * ( 1.0 - material.roughness * 0.55 ) );

  // 5. Crisp micro-specular grazing glint along normal-perturbed edges
  if ( uShrineSheen > 0.001 ) {
    vec3 sHalf = normalize( sSunDir + sViewDir );
    float sSpecPow = mix( 18.0, 58.0, 1.0 - material.roughness );
    float sMicroGlint = pow( max( dot( normal, sHalf ), 0.0 ), sSpecPow );
    outgoingLight += vec3( 1.25, 0.96, 0.68 ) * sMicroGlint * ( 0.25 + sReliefMag * 1.45 ) * uShrineSheen * 0.34;
  }
}
#include <opaque_fragment>`
      );
  };

  return material;
}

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
 * Create a physically-based realistic material enhanced with tactile golden-hour shrine lighting shaders.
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
  lightingProfile?: SurfaceLightingProfile;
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

  const mat = new THREE.MeshStandardMaterial(matParams);

  // Auto-select appropriate surface lighting profile unless explicitly overridden
  let profile = params.lightingProfile;
  if (!profile) {
    if ((params.emissiveIntensity ?? 0) > 0.55 || params.transparent) {
      profile = 'none';
    } else if ((params.alphaTest ?? 0) > 0.05) {
      profile = 'foliage';
    } else if ((params.metalness ?? 0) >= 0.45) {
      profile = 'metal';
    } else if ((params.roughness ?? 0.78) <= 0.36 && (params.metalness ?? 0) < 0.25) {
      profile = 'lacquer';
    } else {
      profile = 'stone';
    }
  }

  return enhanceMaterialWithShrineLighting(mat, profile);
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
 * injects our warm subsurface wrap + Fresnel rim lighting shader,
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
      lightingProfile: SurfaceLightingProfile;
      normalScale: number;
      emissiveHex: number;
      emissiveInt: number;
      colorBoost: number;
    }
  > = {
    ronin: {
      roughness: 0.70,
      metalness: 0.08,
      envMapIntensity: 0.92,
      detail: 'washi',
      lightingProfile: 'paper',
      normalScale: 0.34,
      emissiveHex: 0x1a120d,
      emissiveInt: 0.08,
      colorBoost: 1.07,
    },
    crane: {
      roughness: 0.54,
      metalness: 0.16,
      envMapIntensity: 1.08,
      detail: 'washi',
      lightingProfile: 'paper',
      normalScale: 0.42,
      emissiveHex: 0x2a1410,
      emissiveInt: 0.1,
      colorBoost: 1.06,
    },
    oni: {
      roughness: 0.42,
      metalness: 0.48,
      envMapIntensity: 1.35,
      detail: 'metal',
      lightingProfile: 'metal',
      normalScale: 0.58,
      emissiveHex: 0x45120a,
      emissiveInt: 0.22,
      colorBoost: 1.09,
    },
    shogun: {
      roughness: 0.30,
      metalness: 0.58,
      envMapIntensity: 1.50,
      detail: 'metal',
      lightingProfile: 'metal',
      normalScale: 0.48,
      emissiveHex: 0x4a0e0a,
      emissiveInt: 0.24,
      colorBoost: 1.13,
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
      enhanceMaterialWithShrineLighting(pbr, tune.lightingProfile);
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
