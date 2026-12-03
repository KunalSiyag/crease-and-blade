---
name: platforming-hazards-parry-and-powers
description: Architecture pattern for adding grounded 2.5D vertical platforming, broken-ground chasms with Wall-Sprint mural walls, rhythmic floor traps (spikes, sliding saws, crumbling tiles), Ink Parry deflection, Ink Spirit powers, and a hard viewport camera tether in Three.js action adventures. Use when adding platforming hazards, defensive parries, special powers, or fixing off-frame camera lag.
disable-model-invocation: true
---

# 2.5D Platforming, Path Hazards, Parry, Spirit Powers & Camera Tether

This skill captures the gameplay, traversal, hazard, and camera systems implemented for **Crease & Blade** to keep fast 2.5D action grounded, legible, and always inside the viewport.

## 1. Grounded Speed & Hard Horizontal Viewport Tether
Fast dashes and lunges can easily outrun a damped side-scrolling camera and carry the player off-frame.

- **Tuned Grounded Pace**: Keep base run speed around `6.0–6.4 u/s`, dash distance around `4.4 u` over `0.195 s`, and melee lunge bursts moderate (`2.8–4.4 u/s`) so movement reads clearly at `FOV 37°`.
- **Responsive Damping + Hard Tether**: Raise horizontal camera damping (`11.5`), reduce aim look-ahead (`±1.0 u`), and clamp `camX` directly against the player every frame:

```ts
this.camX = damp(this.camX, targetX, 11.5, dt);
// Hard viewport tether: guarantees hero stays inside center ~40% of 16:9 viewport
this.camX = clamp(this.camX, this.player.x - 3.6, this.player.x + 3.6);
```

- **Subtle Vertical Tracking**: Lift the camera gently on jumps (`verticalLift = Math.max(0, player.y * 0.25)`) without jarring vertical snaps.
- **Strip Horizontal Root Motion on Tripo/Mixamo GLBs (`stripHorizontalRootMotion`)**: Retargeted `run`/`walk` clips often bake `3–9 m` of forward displacement onto the `Hip` bone in a rotated `BoneRoot` parent frame—causing characters to sprint far ahead of their shadow, scarf, hitbox, and camera viewport before snapping back on loop! In `ModelBank.preloadAll()`, transform every `Hip.position` keyframe by `node.parent.getWorldQuaternion()`, zero `v.x = 0; v.z = 0` (keeping natural vertical stride bounce `v.y`), and rotate back by the inverse quaternion.

## 2. Broken-Ground Chasms & North-Wall Shinobi Wall-Sprint
Real physical breaks in the 2.5D road make platforming visceral without requiring awkward 3D depth jumps.

- **Shared Chasm Manifest (`ROAD_CHASMS`)**: Define `{ id, minX, maxX, safeWestX, safeEastX, wallZ, wallMinX, wallMaxX, label }` in one module consumed by both the world builder (`world25d.ts`) and physics (`hazards.ts` + `player.ts`).
- **World Cutouts**: Slice road/bridge meshes cleanly around every chasm `[minX, maxX]`, adding dark abyss recesses, jagged slab lips, and a tall painted **Wall-Sprint Mural Wall** along the North edge (`wallZ = -4.45`) with bold `>>>` crimson chevrons.
- **Forgiving Wall-Sprint Latch**:
  - Pressing `SPACE` near a chasm's North wall (`z <= wallZ + 2.2`)—or automatically brushing the North wall while airborne across a chasm—latches into `isWallRunning` at `y = 1.55`, gliding horizontally across the gap (`8.4 u/s`) with a `55°` sideways model lean (`tiltZ = ±0.92`) and paper trail sparks.
  - Pressing `SPACE` mid-wall-sprint performs a **Wall-Vault** jump away from the wall and restores an air jump.
- **Safe Recovery**: Falling below `y < -2.6` over an open chasm deducts bounded fall damage (`-12 HP`) and respawns the player at the nearest solid lip (`safeWestX` or `safeEastX`) with brief invulnerability.
- **Shadow Projection Rule**: Keep the character's ground shadow pinned to `y = 0.025`, shrink it smoothly with altitude (`clamp(1 - y * 0.14, 0.42, 1.0)`), and **hide it over chasms** so the gap reads immediately.

## 3. Rhythmic Path Traps (`HazardManager`)
Every hazard obeys a clear telegraph → active → recovery loop so players can read and outplay it with Jump, Dash, or Parry:

1. **Bamboo-Iron Floor Spike Traps**: Cycle through `idle → warning rattle (glowing crimson rim) → erupt`. Jumping (`y > 0.72`) clears them completely, and knocking enemies onto active spikes damages enemies too.
2. **Sliding Ink Saws**: Recessed floor tracks with oscillating spinning razor discs across `Z`. Jumpable (`y > 0.85`), dash-evadable, and **parryable with `[Q]`** for `+18 Spirit` + golden shock ring.
3. **Crumbling Paper-Stone Slabs**: Standing on a slab triggers a `0.65 s` visual tremble (`shaking`) before dropping away (`fallen` for `3.2 s`), creating temporary floor pits that regenerate.

## 4. Expanded Combat Moveset, Ink Parry & Spirit Powers
- **Vertical Combat**: Double-jump somersault flip (`maxAirJumps`), mid-air Fold-Dash (`Shift`), Aerial Cleave (`LMB` mid-air), and **Plunge Slam** (`S + LMB` mid-air dives at `-26 u/s` and bursts an AoE shockwave on touchdown).
- **Ink Parry (`Q`)**: `0.38 s` active parry ring stance (`0.85 s` cooldown, shortened to `0.22 s` on successful deflect). Deflecting melee strikes stuns nearby attackers (`1.15 s`), grants `+22 Spirit` and restores 1 Dash charge; deflecting enemy Ink Orbs reverses them into glowing golden homing counter-bolts (`2.2×` damage).
- **Ink Spirit Gauge (`0..100`)**: Built through katana hits, aerial slams, Sealed Snaps, and Parries (visual 50% threshold notch on HUD):
  - **`[R]` Crane Storm (50 Spirit)**: Unleashes 5 homing crimson origami cranes across nearby foes.
  - **`[F]` Thousand-Fold Flash (100 Spirit)**: Triggers brief cinematic slow-motion (`0.36×` time scale for `0.62 s`), wipes all hostile projectiles, and unleashes 6 layered feathered radial slashes with massive AoE burst.

## 5. Verification Checklist
- Verify `playerPos()` vs `camX` during sustained horizontal runs and dashes: `|player.x - camX| <= 3.6` at every step.
- Visually confirm in headless Chrome: Spike Trap warning/erupt states, Sliding Ink Saw on track, Broken Bridge Chasm with painted `>>>` Mural Wall, mid-Wall-Sprint lean pose, Ink Parry golden ring, Crane Storm homing volley, Thousand-Fold Flash slow-mo bloom, and HUD Spirit bar + 7 skill medallions with zero overlap.
