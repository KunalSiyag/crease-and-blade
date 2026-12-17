---
name: threejs-browser-playtest-qa
description: Playtest and visually verify Three.js web games in headless Chrome using agent-browser and a deterministic debug handle. Use before deploying or after visual/shader/gameplay changes.
disable-model-invocation: true
---

# Three.js Headless Chrome Visual Playtesting & QA

Use this workflow to verify rendering, custom GLSL shaders, animations, UI screens, and gameplay logic end-to-end in a real browser.

## 1. Expose a Lightweight Deterministic Debug Handle
Attach a clean handle on `window.__cb` after bootstrap. It exists in dev builds, and in production builds only when the page is opened with `?qa`:
- Screen navigation (`enterMenu()`, `startChapter(n)`, `skipStory()`)
- Combat triggers (`triggerEncounterNow()`, `dash(dx, dz)`, `spawnDemoSlash(step)`, `spawnDemoTriangle()`, `snap()`, `triggerUpgradeScreen()`)
- Deterministic stepping (`advance(seconds)` stepping fixed `0.02s` slices so mid-slash and impact frames can be captured reliably!)
- Health checks (`modelsLoaded()`, `state()`)

## 2. Automated Verification Checklist
1. Always run `npm run build` (`tsc --noEmit && vite build`) first and verify zero TypeScript or bundler warnings.
2. Serve the production build locally (`npx vite preview --port 4173 --strictPort`) — test the real shipped bundle, not only dev mode.
3. Open in Chrome via `agent-browser --viewport 1280x720 open http://127.0.0.1:4173/?qa` and check:
   - `agent-browser errors` returns zero uncaught exceptions or shader compile errors.
   - Verify `window.__cb.modelsLoaded()` confirms all GLBs loaded cleanly (no silent fallback meshes).
4. Capture and visually inspect screenshots for EVERY major surface:
   - Pre-game Carousel Loader (verify WebP slides load, arrows/dots work, "Enter Shrine" appears).
   - Live-Diorama Entry Menu (verify hero + Torii visible on right, subpanels like Chapter Select & Origami Codex open cleanly).
   - Story Scroll Dialogue Beat & 2.5D Gameplay Zones (Torii, Ink Bridge, Lantern Path, Pagoda Boss Sanctum).
   - **Mid-Slash & Snap Impact Frames**: Step `0.06s` into a slash to verify soft feathered GLSL blade trails (no harsh flat rings or clipped meshes!).
   - Upgrade Picker & Boss Fight HUD.
5. Stop the preview server and clean temporary screenshots when done.
