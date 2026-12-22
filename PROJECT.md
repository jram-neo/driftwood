# Driftwood

A first-person 3D lakeside island survival and fishing game built with Three.js and vanilla ES modules.

## Architecture

- [`index.html`](index.html): Entry point, HUD layout, styles, and Three.js CDN import map (`type="module"` loading `./src/main.js`).
- [`src/main.js`](src/main.js): WebGLRenderer setup (`ACESFilmicToneMapping`, shadow map cadence, pixel ratio cap), `FogExp2`, performance/graphics toggles, and main `animate()` loop.
- [`src/world.js`](src/world.js): Procedural island terrain (`getTerrainHeight`), vertex-colored biome slopes, sky dome shader with clouds, 20-minute day/night cycle, lighting (`HemisphereLight`, `DirectionalLight` sun/moon), instanced jungle foliage & boulders, and exported `solidColliders`.
- [`src/water.js`](src/water.js): Custom GLSL `ShaderMaterial` water surface at `y = 0` with `0.25x` planar reflection `WebGLRenderTarget`, procedural 2D flowmap distortion, Fresnel blending, and shoreline/piling edge fade.
- [`src/player.js`](src/player.js): `PointerLockControls` first-person movement, sprint, jump, circle-vs-circle collision against `solidColliders`, and toggleable fly mode (`F`).
- [`src/fishing.js`](src/fishing.js): Playable fishing loop (cast charge, parabolic bobber, catenary line, bite ripples + Web Audio splash, tension reeling mini-game, catch log, and animated 3D pole viewmodel).
- [`src/inventory.js`](src/inventory.js): 4-slot hotbar (`1`–`4` / scroll wheel) for Fishing Pole, Torch, Empty/Hand, and Fish Caught counter, plus handheld and placeable lit torches (max 10).
- [`src/systems.js`](src/systems.js): Gathering (driftwood, stones, berries), drivable rowboat, campfire building/cooking, and Stamina/Hunger survival stats.

## Agent Rules

- **Vanilla ES modules only**: No build step, no bundler, no npm dependencies.
- **No external asset URLs**: All textures, geometries, and audio must be procedural (except the Three.js CDN import map in `index.html`).
- **One-pass edits**: Edit only the needed files in a single pass.
- **No automated verification loops**: Do not run automated browser test loops.
- **Safety & Performance**: Keep `localStorage` values clamped and keep rendering FPS-safe (instancing, capped pixel ratio, bounded particle/torch counts).

## Backlog

- [x] Moon mesh + cool-blue moon light + readable night hemisphere floor.
- [x] Natural warped lake basin + fix white/opaque water blowout (`src/water.js`).
- [x] Visible first-person hand viewmodel on empty hotbar slot.
- [x] Wood/Stone resources, `C` craft menu, Stone Axe & Pickaxe harvesting + collider removal.
- [x] Pooled/instanced fish (shore/cove) and hopping frogs (wet banks).
- [x] Procedural Web Audio ambience + `Esc` pause/controls + `localStorage` save.
