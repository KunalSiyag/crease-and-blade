# CREASE & BLADE

A 2.5D origami samurai action-adventure built with **Three.js**, **Vite**, **TypeScript**, and **Tripo Studio**, featuring procedural PBR materials, selective HDR bloom, GLSL water/fire/mist shaders, persistent sumi-e ink decals, and 5 handcrafted shrine acts culminating in a duel against **Kuro-Oru, Origami Shogun**.

**Play Live:** https://kunalsiyag.github.io/crease-and-blade/

## Controls
- **WASD / Arrow Keys**: 2.5D movement along the Eastern Shrine Road
- **Left Click / J**: 3-hit Katana combo (`S + LMB` in mid-air for Origami Plunge Slam)
- **Space**: Jump, double-jump, and **Wall-Sprint** across broken chasms along painted red mural walls
- **Shift / K (Fold-Dash)**: Dash with i-frames that etches glowing crimson crease lines onto flagstones
- **Right Click / E (Snap)**: Snaps active creases taut; seal enemies inside a crimson polygon for massive **Critical Fold** executions
- **Q (Ink Parry)**: Deflect enemy strikes and reflect cursed Ofuda ink orbs back at foes
- **R (Crane Storm · 50 Spirit)**: Unleash 5 homing origami cranes
- **F (Thousand-Fold Flash · 100 Spirit)**: Slow-motion crimson Enso ultimate storm

## Local Development
```bash
npm install
npm run dev
```

## Production Build
```bash
npm run build
npm run preview
```

## Deployment
Pushes to `main` automatically build `dist/` and publish to GitHub Pages via `.github/workflows/deploy.yml`.
