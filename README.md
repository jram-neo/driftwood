# driftwood
An open-world game.
<div align="center">

# 🌲 Driftwood

**A cozy, browser-native island survival & fishing game.**  
*Firewatch atmosphere meets Valheim exploration — built in pure vanilla ES modules and Three.js.*

![Status](https://img.shields.io/badge/status-in%20development-f59e0b?style=for-the-badge)
![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?style=for-the-badge&logo=three.js&logoColor=white)
![JavaScript](https://img.shields.io/badge/ES%20Modules-no%20bundler-f7df1e?style=for-the-badge&logo=javascript&logoColor=black)
![CI](https://img.shields.io/github/actions/workflow/status/jram-neo/driftwood/check.yml?branch=main&style=for-the-badge&label=syntax%20check)

</div>

---

## ✨ Features

- **Procedural Jungle Island** — Expanded heightmap terrain with rolling hills, alpha-blended shorelines, and `InstancedMesh` foliage for smooth frame rates.
- **Planar Reflection Water** — Real-time water reflections with resolution scaling and a toggleable graphics mode (`High` / `Low`).
- **20-Minute Day / Night Cycle** — 10 real-time minutes of golden-hour daylight and 10 minutes of moonlit night with dynamic fog and ACES filmic tone mapping.
- **First-Person Exploration & Fly Mode** — PointerLock movement, circle-vs-circle solid tree/rock collisions, and a toggleable `F` fly mode for scouting the island.
- **Fishing & Survival Loop** — 4-slot hotbar, animated shaking fishing pole, and placeable flickering torches (capped at 10 for FPS safety).
- **Zero Build Step** — 100% client-side vanilla JavaScript. No `npm install`, no bundler, no external asset dependencies.

---

## 🎮 Controls

| Key / Input | Action |
| :--- | :--- |
| **`WASD`** | Move |
| **`Mouse`** | Look around (PointerLock) |
| **`Space`** | Jump *(or ascend in Fly Mode)* |
| **`Shift` / `C`** | Descend in Fly Mode |
| **`F`** | Toggle **Fly Mode** |
| **`1` – `4` / Scroll** | Switch hotbar slot *(Pole / Torch / Hand / Fish)* |
| **`Left Click` / `E`** | Cast & reel fishing pole / Place torch |
| **`G`** | Toggle Graphics quality (`High` / `Low`) |

---

## 🗂️ Project Structure

```text
driftwood/
├── index.html          # Canvas mount, HUD, hotbar, minimal styling
├── PROJECT.md          # Agent spec & active feature backlog
├── src/
│   ├── main.js         # Renderer, RAF loop, lighting, day/night cycle
│   ├── world.js        # Island heightmap, InstancedMesh foliage, colliders
│   ├── water.js        # Planar reflection water & scaling
│   ├── player.js       # PointerLock, movement, collisions, fly mode, viewmodels
│   ├── fishing.js      # Fishing pole viewmodel, casting, bite/reel shake
│   ├── inventory.js    # Hotbar state, placed torches, item counters
│   └── systems.js      # Shared helpers and state
├── scripts/
│   └── dev.ps1         # Local server, branching, save & rollback helper
└── .github/workflows/
    └── check.yml       # Automated ES module syntax check on push/PR
