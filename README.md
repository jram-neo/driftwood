# driftwood
An open-world game.
<div align="center">

<h1>DRIFTWOOD</h1>

<p>Client-side Three.js survival and fishing game.<br/>Procedural terrain, planar water reflections, zero build step.</p>

<p>
  <a href="#overview">Overview</a> &nbsp;·&nbsp;
  <a href="#run">Run</a> &nbsp;·&nbsp;
  <a href="#controls">Controls</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="PROJECT.md">Backlog</a>
</p>

<p>
  <img src="https://img.shields.io/github/actions/workflow/status/jram-neo/driftwood/check.yml?branch=main&style=flat-square&label=syntax" alt="CI syntax check" />
  <img src="https://img.shields.io/badge/Three.js-WebGL-0d1117?style=flat-square" alt="Three.js WebGL" />
  <img src="https://img.shields.io/badge/ES_Modules-no_bundler-0d1117?style=flat-square" alt="Vanilla ES Modules" />
  <img src="https://img.shields.io/badge/deps-0-0d1117?style=flat-square" alt="Zero dependencies" />
</p>

</div>

---

<!-- Drop a real golden-hour frame at docs/preview.png and uncomment: -->
<!-- <p align="center"><img src="docs/preview.png" alt="Driftwood island cove at golden hour" width="100%" /></p> -->

## Overview

`driftwood` runs entirely in the browser off a static HTTP server. No `npm`, no bundler, and no external asset URLs.

| System | Implementation |
| :--- | :--- |
| **Renderer** | Three.js WebGL, ACES Filmic tone mapping, `pixelRatio <= 1.25` |
| **World** | Procedural heightmap, `InstancedMesh` foliage, circle-vs-circle `solidColliders` |
| **Water** | Planar reflection pass (`0.25x` res on `High`, disabled on `Low`) |
| **Cycle** | 20-minute real-time loop (10m day / 10m night) with dynamic `FogExp2` |
| **Player** | PointerLock, WASD, fly mode (`F`), hotbar (`1`–`4`), placeable torches (cap: 10) |
| **State** | `localStorage` with clamped bounds checks |

---

## Run

```bash
git clone [https://github.com/jram-neo/driftwood.git](https://github.com/jram-neo/driftwood.git)
cd driftwood
python -m http.server 8000 --bind 127.0.0.1
