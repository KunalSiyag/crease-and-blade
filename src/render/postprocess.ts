import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * Custom linear-HDR filmic grading pass for Crease & Blade:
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
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float radialDist = length(centered);

      // Dynamic radial chromatic aberration only during combat impact pulses (0 at rest!)
      vec3 col;
      if (uImpact > 0.002) {
        vec2 offset = centered * (0.0085 * uImpact * smoothstep(0.12, 0.72, radialDist));
        float r = texture2D(tDiffuse, vUv + offset).r;
        float g = texture2D(tDiffuse, vUv).g;
        float b = texture2D(tDiffuse, vUv - offset).b;
        col = vec3(r, g, b);
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Gentle golden-hour split toning in linear HDR space (cool indigo shadows, warm amber sunlit highs)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.05, 0.42, luma);
      float highMask = smoothstep(0.45, 1.35, luma);

      col += vec3(-0.006, -0.003, 0.012) * shadowMask;
      col *= mix(vec3(1.0), vec3(1.045, 1.012, 0.965), highMask * 0.65);

      // Subtle warm crimson energy surge on major impact pulses
      col += vec3(0.075, 0.018, 0.010) * uImpact * smoothstep(0.25, 0.85, radialDist);

      // Smooth widescreen filmic vignette (preserves full center readability!)
      vec2 vigUv = centered * vec2(1.18, 1.05);
      float vig = smoothstep(0.38, 0.94, length(vigUv));
      col *= 1.0 - vig * uVignette;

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

  public render(dt: number, impactPulse: number): void {
    if (!this.enabled) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.elapsed += dt;
    this.bloomPass.strength = this.baseBloomStrength + impactPulse * 0.18;
    this.gradePass.uniforms.uTime.value = this.elapsed;
    this.gradePass.uniforms.uImpact.value = impactPulse;
    this.composer.render();
  }

  public dispose(): void {
    this.composer.dispose();
  }
}
