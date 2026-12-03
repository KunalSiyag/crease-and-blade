import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export interface KineticBlurState {
  /** Directional screen-space blur vector in UV units (e.g. -0.025..0.025) */
  dirX: number;
  dirY: number;
  /** Radial zoom-smear intensity (0..1) centered on focusUv for plunges, finishers, kicks, ultimates */
  radial: number;
  /** Screen UV of the player focus anchor (0..1) so hero silhouette stays crisp while background & trail smear */
  focusU: number;
  focusV: number;
}

/**
 * Custom linear-HDR filmic grading + directional kinetic motion-blur pass for Crease & Blade:
 * - Focal-protected 9-tap directional + radial kinetic motion blur on slides, dashes, sword strikes, kicks & parkour
 * - Restrained warm golden-hour highlight / cool twilight-indigo shadow split-toning
 * - Soft widescreen vignette framing the 2.5D shrine road
 * - Dynamic radial chromatic aberration impact pulse (Parries, Snaps, Plunges, Ultimates)
 * - Ultra-subtle animated film grain to keep sunset sky gradients band-free
 */
const CinematicShrineGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uImpact: { value: 0 },
    uVignette: { value: 0.24 },
    uBlurDir: { value: new THREE.Vector2(0, 0) },
    uBlurRadial: { value: 0 },
    uFocusUv: { value: new THREE.Vector2(0.5, 0.45) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uImpact;
    uniform float uVignette;
    uniform vec2 uBlurDir;
    uniform float uBlurRadial;
    uniform vec2 uFocusUv;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    // Interleaved gradient noise (Jorge Jimenez) eliminates banding across directional motion-blur taps
    float ign(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    vec3 sampleScene(vec2 uv) {
      return texture2D(tDiffuse, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float radialDist = length(centered);

      // Focal-protected directional + radial kinetic motion blur (slides, slashes, kicks, wall-kicks, dashes)
      vec2 fromFocus = vUv - uFocusUv;
      float focusDist = length(fromFocus * vec2(1.22, 1.0));
      // Keep the Ronin's silhouette crisp (0.18x blur at hero core) while periphery & trails streak smoothly
      float focalWeight = mix(0.18, 1.02, smoothstep(0.08, 0.36, focusDist));

      vec2 radialVec = fromFocus * (uBlurRadial * 0.024 * smoothstep(0.08, 0.68, focusDist));
      vec2 totalBlurVec = uBlurDir * focalWeight + radialVec;
      float rawLen = length(totalBlurVec);
      if (rawLen > 0.020) {
        totalBlurVec *= (0.020 / rawLen);
      }
      float blurLen = length(totalBlurVec);

      vec3 col;
      if (blurLen > 0.0005) {
        // 13-tap Gaussian-weighted directional/radial smear with IGN sub-step jitter (zero ghosting/banding)
        float jitter = (ign(gl_FragCoord.xy + fract(uTime * 13.37) * 64.0) - 0.5) * 0.85;
        vec3 acc = vec3(0.0);
        float wSum = 0.0;
        for (int i = -6; i <= 6; i++) {
          float t = (float(i) + jitter) / 6.0;
          float w = exp(-t * t * 1.85);
          vec2 tapUv = vUv + totalBlurVec * t;
          acc += sampleScene(tapUv) * w;
          wSum += w;
        }
        col = acc / wSum;

        // Subtle, refined kinetic edge fringe at peak speed (outer screen only)
        float fringe = clamp((blurLen - 0.008) * 24.0, 0.0, 1.0) * 0.0012 * smoothstep(0.20, 0.72, focusDist);
        if (fringe > 0.00015) {
          vec2 fOff = normalize(totalBlurVec) * fringe;
          col.r = mix(col.r, sampleScene(vUv + fOff).r, 0.26);
          col.b = mix(col.b, sampleScene(vUv - fOff).b, 0.26);
        }
      } else if (uImpact > 0.002) {
        vec2 offset = centered * (0.0085 * uImpact * smoothstep(0.12, 0.72, radialDist));
        float r = sampleScene(vUv + offset).r;
        float g = sampleScene(vUv).g;
        float b = sampleScene(vUv - offset).b;
        col = vec3(r, g, b);
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Dynamic radial chromatic aberration during combat impact pulses even when blur is active
      if (uImpact > 0.01 && blurLen > 0.00055) {
        vec2 offset = centered * (0.0065 * uImpact * smoothstep(0.14, 0.75, radialDist));
        col.r = mix(col.r, sampleScene(vUv + offset).r, 0.55);
        col.b = mix(col.b, sampleScene(vUv - offset).b, 0.55);
      }

      // Gentle golden-hour split toning in linear HDR space (cool indigo shadows, warm amber sunlit highs)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.05, 0.42, luma);
      float highMask = smoothstep(0.45, 1.35, luma);

      col += vec3(-0.006, -0.003, 0.012) * shadowMask;
      col *= mix(vec3(1.0), vec3(1.045, 1.012, 0.965), highMask * 0.65);

      // Subtle warm crimson energy surge on major impact pulses
      col += vec3(0.075, 0.018, 0.010) * uImpact * smoothstep(0.25, 0.85, radialDist);

      // Smooth widescreen filmic vignette (slight dynamic squeeze at high kinetic speed)
      float speedVig = min(0.08, blurLen * 2.4);
      vec2 vigUv = centered * vec2(1.18, 1.05);
      float vig = smoothstep(0.38, 0.94, length(vigUv));
      col *= 1.0 - vig * (uVignette + speedVig);

      // Ultra-subtle filmic grain (prevents 8-bit gradient banding across sunset sky & mist)
      float grain = (hash12(vUv * 1024.0 + fract(uTime * 17.3)) - 0.5) * 0.009;
      col = max(vec3(0.0), col + grain);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class CinematicPostPipeline {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private gradePass: ShaderPass;
  private enabled = true;
  private baseBloomStrength = 0.34;
  private elapsed = 0;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const isWebGL2 = renderer.capabilities.isWebGL2;
    const renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, width),
      Math.max(1, height),
      {
        type: THREE.HalfFloatType,
        samples: isWebGL2 ? 4 : 0,
      }
    );

    this.composer = new EffectComposer(renderer, renderTarget);
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    // Selective HDR Bloom: threshold 0.92 keeps sunlit flagstones & white washi crisp
    // while glowing braziers, lanterns, shoji, creases, Parry halos & Ultimates radiate warmly.
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
      this.baseBloomStrength,
      0.56,
      0.92
    );
    this.composer.addPass(this.bloomPass);

    this.gradePass = new ShaderPass(CinematicShrineGradeShader);
    this.composer.addPass(this.gradePass);

    // Official Three.js OutputPass performs ACESFilmicToneMapping + linear->sRGB cleanly once
    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(Math.max(1, width), Math.max(1, height));
    this.bloomPass.resolution.set(Math.max(1, width), Math.max(1, height));
  }

  public render(dt: number, impactPulse: number, kinetic?: KineticBlurState): void {
    if (!this.enabled) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.elapsed += dt;
    this.bloomPass.strength = this.baseBloomStrength + impactPulse * 0.18;
    this.gradePass.uniforms.uTime.value = this.elapsed;
    this.gradePass.uniforms.uImpact.value = impactPulse;
    if (kinetic) {
      this.gradePass.uniforms.uBlurDir.value.set(kinetic.dirX, kinetic.dirY);
      this.gradePass.uniforms.uBlurRadial.value = kinetic.radial;
      this.gradePass.uniforms.uFocusUv.value.set(kinetic.focusU, kinetic.focusV);
    } else {
      this.gradePass.uniforms.uBlurDir.value.set(0, 0);
      this.gradePass.uniforms.uBlurRadial.value = 0;
    }
    this.composer.render();
  }

  public dispose(): void {
    this.composer.dispose();
  }
}
