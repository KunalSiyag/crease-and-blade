---
name: woodblock-toon-and-soft-slash-shaders
description: Guide for implementing Japanese woodblock 3-band toon shading, scale-compensated skin-aware sumi-e ink outlines, and custom soft feathered GLSL sword-slash, shockwave, crease, and telegraph shaders in Three.js. Use when styling 3D characters or combat VFX.
disable-model-invocation: true
---

# Woodblock Toon Shading & Soft GLSL Sword-Slash VFX

This skill documents the stylized rendering and combat VFX shaders engineered for **Crease & Blade**.

## 1. Woodblock 3-Band Toon Shading + Skin-Aware Ink Outlines
- Use a `3×1` `THREE.DataTexture` (`NearestFilter`, no mipmaps) as `gradientMap` on `THREE.MeshToonMaterial` for crisp woodblock print shading bands.
- Convert imported GLB `MeshStandardMaterial`s to `MeshToonMaterial`, preserving their albedo `map` and brightening slightly (`color.multiplyScalar(1.1)`).
- **Scale-Compensated Skinned Outlines**:
  - Do NOT scale a `SkinnedMesh` by `1.04` (it drifts off joints). Instead, extrude vertices along `objectNormal` inside `onBeforeCompile` at `#include <begin_vertex>` and bind an outline `SkinnedMesh` to `sk.skeleton` and `sk.bindMatrix`.
  - Divide desired world outline width (`0.019–0.03`) by the mesh's average world scale so outlines stay razor-consistent across differently scaled armatures.

## 2. Soft Feathered Sword Slashes (Replacing Harsh Comic Rings)
Raw `THREE.RingGeometry` + flat `MeshBasicMaterial` produces blunt-ended, sticker-like comic rings. Replace them with a custom tapered ribbon mesh + GLSL `ShaderMaterial`:

1. **Custom Tapered Crescent Geometry**:
   - Build a ribbon strip with explicit parametric UVs: `u = 0..1` along arc sweep, `v = 0..1` radially from inner mist to outer blade edge.
   - Modulate radial width by `Math.pow(Math.sin(u * Math.PI), 0.58)` so both ends taper cleanly to needle points.
2. **Fragment Shader Features**:
   - **Animated Sweep Wave (`uProgress`)**: Leading tip whips quickly across `u`, smoky tail dissolves smoothly behind.
   - **Feathered Radial Gradient**: Soft inner energy mist (`pow(smoothstep(0.0, 0.80, v), 1.65) * smoothstep(1.0, 0.87, v)`) fading completely to `0` alpha — zero hard flat borders.
   - **Luminous Blade Spine**: Narrow Gaussian highlight along `v ≈ 0.83` (`exp(-pow((v - 0.83) / 0.068, 2.0))`) blended into warm parchment-white.
   - **Directional Wind Streaks**: Layered sine streaks flowing along `u` and `v` for painterly motion texture.
   - **Combo Variety**: Flip `mesh.scale.z = -1` on combo step 2 so the arc visibly reverses from forehand to backhand!

## 3. Soft Feathered Shockwaves, Creases & Enemy Telegraphs
- **Shockwaves**: Render on a flat quad with a radial Gaussian wave crest (`exp(-pow((r - crestPos) / softness, 2.0))`) + subtle angular wisps instead of solid `RingGeometry` rings.
- **Floor Creases**: Single quad strip with cross-sectional Gaussian glow (`aura + core`) and tapered end fade (`smoothstep` on `vUv.y`).
- **Enemy Telegraphs**: Soft feathered outer rim + expanding luminous fill crest that warms toward white-hot at `uProgress > 0.82` for readable, painterly danger signaling.
