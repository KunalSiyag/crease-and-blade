---
name: adventure-25d-carousel-and-diorama-ui
description: Architecture pattern for building a 2.5D horizontal side-scrolling Three.js story adventure with multi-layer parallax vistas, encounter seal gates, illustrated pre-game carousel loaders, and live-diorama entry menus. Use when designing story-driven 2.5D web games.
disable-model-invocation: true
---

# 2.5D Story Adventure, Carousel Loader & Live-Diorama UI

This skill captures the world, camera, progression, and menu architecture built for **Crease & Blade**.

## 1. 2.5D Belt-Scroll World & Camera Architecture
- **Playable Corridor**: Continuous West-to-East road (`X = -7.5 .. 124.5`) with bounded depth lane (`Z = -4.35 .. +4.35`) so movement feels grounded (`D/→` = `+X`, `A/←` = `-X`, `W/↑` = `-Z`, `S/↓` = `+Z`).
- **Camera Framing**: Side-angled `PerspectiveCamera` (`FOV 34°`) at `(camX, 7.65, 15.6 + camZ)` looking at `(camX, 1.35, -0.35 + camZ * 0.55)`. Keep the shadow-casting directional light anchored to `camX` so shadows stay crisp across the entire 130-unit world.
- **Multi-Layer Parallax**: Track `cameraX` at staggered ratios (`sunGroup * 0.88`, `farMountains * 0.62`, `midMountains * 0.34`) to deliver rich hand-painted ukiyo-e depth at near-zero draw-call cost.
- **Visual Zone Transitions**: Break long roads into distinct landmarks (Torii Gate → Wooden Bridge over animated Ink River with bobbing lanterns → Bamboo Lantern Path → Banner Steps → Multi-Tiered Pagoda Enso Sanctum).

## 2. Chapter Encounter Flow & Seal Gates
- Each chapter defines `startX`, `triggerX`, `arenaMinX`, `arenaMaxX`, `storyBeat`, and timed East/West enemy `groups`.
- Walking past `triggerX` triggers a bottom-anchored **Story Scroll Beat** (keeping the upper 65% of the 3D scene visible), then raises translucent shader **Crimson Seal Gates** at `arenaMinX` and `arenaMaxX`.
- Clearing all foes shatters the East gate with paper shards, offers 3 **Origami Scroll** upgrades, and displays a pulsing **`ADVANCE EAST →`** badge.

## 3. Illustrated Pre-Game Carousel Loader
- Generate 4 cohesive widescreen (`16:9`) story illustrations in `public/art/` compressed to WebP (`1024×576`, ~200KB each).
- Start the Three.js render loop immediately behind the loader while models stream in via `ModelBank.preloadAll(onProgress)`.
- Update only the progress bar container during asset load (never rebuild the whole carousel DOM) so slide transitions & images never flicker.
- Keep the user in control once `assetsReady === true` by swapping the progress bar into a pulsing **`Enter Shrine →`** CTA button.

## 4. Live-Diorama Entry Menu
- Position the hero beneath the Act I Torii Gate with a low cinematic camera (`(0.2, 3.05, 9.6)` looking at `(0.75, 1.55, -0.6)`), framing the 3D world on the **right 60%** while docking a translucent woodblock scroll sidebar on the **left 40%** (`Begin Journey`, `Chapter Select`, `Origami Codex`, `Settings`).
