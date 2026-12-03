---
name: tripo-blender-threejs-characters
description: End-to-end pipeline for generating, rigging, animating, trimming, optimizing, and loading Tripo Studio 3D characters via headless Blender 5.x into Three.js WebGL games. Use when adding or updating 3D animated characters from Tripo Studio.
disable-model-invocation: true
---

# Tripo Studio → Blender 5.x → Three.js Character Pipeline

This skill captures the exact, battle-tested pipeline used in **Crease & Blade** to convert Tripo Studio 3D characters and retargeted animations into crisp, lightweight, instant-response `.glb` assets for Three.js.

## 1. Tripo Studio Generation & Retargeting
1. Generate character mesh via `tripo_text_to_model` (or `tripo_image_to_model`) with `texture: true`, `delight: true` so toon/cel shading works cleanly without baked directional highlights.
2. Rig with `tripo_rig_model` (`topology: "biped"`, `spec: "tripo"`).
3. Apply motion presets via `tripo_retarget_model` (`motion_source: "preset"`), such as:
   - `preset:biped:idle`
   - `preset:biped:run` (or `preset:biped:walk` for heavy brutes)
   - `preset:biped:slash`
   - `preset:biped:hurt`
4. Download signed delivery URLs safely without leaking tokens into shell logs by piping the URL on stdin via `curl --http2`:
   ```bash
   printf 'url = "%s"\n' "$SIGNED_URL" | curl --http2 -fsSL --config - -o assets/raw/char_idle.glb
   ```

## 2. Critical Blender 5.x Import & Optimization Pitfalls

### Pitfall A: Orphan `Icosphere` Bone-Display Mesh
Blender's glTF importer creates an unparented `Icosphere` helper mesh (`len(obj.vertex_groups) == 0`, bounds `[-1..1]`) used as a custom bone shape. If left in the scene, height normalization measures the helper instead of the character and outputs tiny or giant models.
- **Fix**: Clear `b.custom_shape = None` on all pose bones and remove any mesh whose name starts with `Icosphere` or has `parent is None and len(vertex_groups) == 0`.

### Pitfall B: Tripo `+X` Facing & `QUATERNION` Rotation Mode
Tripo biped rigs face `+X` in Blender and import with `rotation_mode = 'QUATERNION'`. Setting `rotation_euler.z` while in quaternion mode is silently ignored!
- **Fix**: Explicitly set `root.rotation_mode = 'XYZ'` before applying `root.rotation_euler.z += math.radians(-90.0)` so the exported character faces `+Z` in Three.js.

### Pitfall C: Dead Lead-In & Tail Frames in Tripo Motion Presets
Raw Tripo retarget clips are very long and often start with dead standing frames:
- `slash` (`0..158` @ 24fps): frames `0..25` are nearly stationary; peak weapon arc is **`26..66`**; frames `67..158` are idle recovery.
- `hurt` (`0..332`): crisp recoil is **`0..42`**; `43..332` is dead tail.
- `idle` (`0..368`): **`0..112`** loops cleanly while cutting ~70% of keyframe bloat.
- **Fix**: Trim actions in Blender 5.x (supporting both layered `action.layers -> strips -> channelbags -> fcurves` and legacy `action.fcurves`), insert exact boundary keyframes, shift keys to frame `0`, and pack into `NLA_TRACKS`.

### Pitfall D: WebGL File Size Optimization
- Keep only `Base Color` image texture (unlink roughness/metallic/normal maps when using stylized cel/toon shading), resize to `512px`, export `WEBP` (`quality=82`), decimate to `5,400–7,000` tris with flat polygon normals (`p.use_smooth = False`) for crisp faceted origami silhouettes.

## 3. Running the Included Optimizer Script
```bash
blender -b --python tools/prep_tripo_character.py -- \
  --base assets/raw/ronin_rigged.glb \
  --out public/models/ronin.glb \
  --height 1.95 --tris 6200 --tex 512 \
  --anim idle=assets/raw/ronin_idle.glb \
  --anim run=assets/raw/ronin_run.glb \
  --anim slash=assets/raw/ronin_slash.glb \
  --anim hurt=assets/raw/ronin_hurt.glb
```

## 4. Three.js Runtime Integration Rules
- Clone rigged characters using `SkeletonUtils.clone(gltf.scene)` — never `gltf.scene.clone()`.
- Wrap the cloned scene in an outer `modelRoot` `THREE.Group` so gameplay squash/stretch, lean, or 360° attack spins never overwrite the armature's internal scale.
- Set `mesh.frustumCulled = false` on every `SkinnedMesh` and outline clone so animated limbs never pop out near screen edges.
- Attach handheld weapons to the `R_Hand` bone with inverse world-scale compensation:
  ```ts
  const ws = new THREE.Vector3();
  handBone.getWorldScale(ws);
  weapon.scale.setScalar(1 / Math.max(0.1, (ws.x + ws.y + ws.z) / 3));
  ```
