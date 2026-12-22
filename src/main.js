import * as THREE from 'three';
import { createWorld } from './world.js';
import { createWater } from './water.js';
import { createPlayer } from './player.js';
import { createFishing } from './fishing.js';
import { createSystems } from './systems.js';
import { createInventory } from './inventory.js';
import { createEntities } from './entities.js';

// -------------------------------------------------------------------------
// Renderer, Scene, Camera
// -------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

const BASE_FOG_DENSITY = 0.0092;
const scene = new THREE.Scene();
const horizonHex = 0xcfdde5;
scene.fog = new THREE.FogExp2(horizonHex, BASE_FOG_DENSITY);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 450);
camera.rotation.order = 'YXZ';

// -------------------------------------------------------------------------
// Modules: World, Water, Player, Systems, Fishing
// -------------------------------------------------------------------------
const world = createWorld(scene, maxAniso);

const water = createWater(scene, {
  maxAniso,
  sunDirection: world.sunDirection,
  terrainHeight: world.getTerrainHeight,
  dockWidth: world.dockWidth,
  dockStartZ: world.dockStartZ,
  dockEndZ: world.dockEndZ,
  pilingPositions: world.pilingPositions,
  setReflectionPass: world.setReflectionPass
});

const player = createPlayer({
  camera,
  domElement: renderer.domElement,
  getTerrainHeight: world.getTerrainHeight,
  dockWidth: world.dockWidth,
  dockStartZ: world.dockStartZ,
  dockEndZ: world.dockEndZ,
  dockY: world.dockY,
  colliders: world.solidColliders
});

const systems = createSystems({
  scene,
  camera,
  getTerrainHeight: world.getTerrainHeight,
  dockWidth: world.dockWidth,
  dockStartZ: world.dockStartZ,
  dockEndZ: world.dockEndZ,
  dockY: world.dockY,
  player,
  spawnSplash: world.spawnSplash
});
player.setSprintAllowed(systems.canSprint);

// Load saved game
systems.loadGame();
inventory.loadInventory();

const inventory = createInventory({
  scene,
  camera,
  domElement: renderer.domElement,
  getTerrainHeight: world.getTerrainHeight,
  isLocked: player.isLocked,
  isFlying: player.isFlying
});

// Wire getActiveSlot after inventory exists
player.setActiveSlotProvider(inventory.getActiveSlot);

// Sync wood/stone between systems and inventory
systems.setWoodStoneCallback((wood, stone) => {
  inventory.setWood(wood);
  inventory.setStone(stone);
});

inventory.onResourceChange((wood, stone) => {
  systems.setWood(wood);
  systems.setStone(stone);
});

const fishing = createFishing({
  scene,
  camera,
  domElement: renderer.domElement,
  terrainHeight: world.getTerrainHeight,
  dockEndZ: world.dockEndZ,
  spawnSplash: world.spawnSplash,
  isLocked: player.isLocked,
  isPoleActive: inventory.isPoleActive,
  isFlying: player.isFlying,
  onCatch: (species) => {
    systems.onFishCaught(species);
    inventory.incrementFishCaught();
  }
});

const entities = createEntities(scene, {
  getTerrainHeight: world.getTerrainHeight,
  highGraphics
});

// -------------------------------------------------------------------------
// Tool Swing & Harvesting (Axe / Pickaxe)
// -------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const camDir = new THREE.Vector3();

domElement.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  if (inventory.isAxeActive()) {
    player.swingTool();
    const hit = tryHarvest('tree');
    if (hit) {
      inventory.addWood(1);
      world.removeHarvestableAt(hit.x, hit.z, 'tree');
    }
  } else if (inventory.isPickaxeActive()) {
    player.swingTool();
    const hit = tryHarvest('rock');
    if (hit) {
      inventory.addStone(1);
      world.removeHarvestableAt(hit.x, hit.z, 'rock');
    }
  }
});

function tryHarvest(type) {
  camera.getWorldDirection(camDir);
  raycaster.set(camera.position, camDir);
  raycaster.far = 5.0;
  const hits = raycaster.intersectObjects(scene.children, true);
  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i];
    const obj = hit.object;
    // Skip camera-attached viewmodels
    let p = obj;
    let isViewmodel = false;
    while (p) {
      if (p === camera) { isViewmodel = true; break; }
      p = p.parent;
    }
    if (isViewmodel) continue;

    let hx, hz;
    if (obj.isInstancedMesh) {
      const instId = hit.instanceId;
      if (instId === null || instId === undefined) continue;
      const m = new THREE.Matrix4();
      obj.getMatrixAt(instId, m);
      hx = m.elements[12];
      hz = m.elements[14];
    } else {
      hx = obj.position.x;
      hz = obj.position.z;
    }

    const h = harvestablesFind(type, hx, hz);
    if (h) return h;
  }
  return null;
}

function harvestablesFind(type, x, z) {
  for (const h of world.harvestables) {
    if (h.type !== type) continue;
    const d = Math.hypot(h.x - x, h.z - z);
    if (d < h.radius + 0.6) return h;
  }
  return null;
}

// -------------------------------------------------------------------------
// Performance HUD: FPS Counter, Graphics Toggle (High/Low), Sensitivity
// -------------------------------------------------------------------------
const fpsCounterEl = document.getElementById('fpsCounter');
const gfxToggleBtn = document.getElementById('gfxToggleBtn');
const sensSlider = document.getElementById('sensSlider');
const sensValEl = document.getElementById('sensVal');
const perfPanelEl = document.getElementById('perfPanel');

if (perfPanelEl) {
  perfPanelEl.addEventListener('mousedown', (e) => e.stopPropagation());
  perfPanelEl.addEventListener('click', (e) => e.stopPropagation());
}

let highGraphics = true;

let audioStarted = false;
function ensureAudioStarted() {
  if (!audioStarted) {
    systems.startAmbientAudio();
    audioStarted = true;
  }
}

window.addEventListener('mousedown', ensureAudioStarted);
window.addEventListener('keydown', ensureAudioStarted);

function applyGraphicsMode(isHigh) {
  highGraphics = isHigh;
  water.setReflectionsEnabled(isHigh);
  renderer.shadowMap.enabled = isHigh;
  world.sunLight.castShadow = isHigh;
  if (isHigh) {
    renderer.shadowMap.needsUpdate = true;
  }

  const fogDensity = (isHigh ? BASE_FOG_DENSITY : BASE_FOG_DENSITY * 2.0) * world.getFogMultiplier();
  scene.fog.density = fogDensity;
  water.setFogDensity(fogDensity);

  if (gfxToggleBtn) {
    gfxToggleBtn.textContent = `Graphics: ${isHigh ? 'High' : 'Low'}`;
    gfxToggleBtn.classList.toggle('low', !isHigh);
  }
}

if (gfxToggleBtn) {
  gfxToggleBtn.addEventListener('click', () => applyGraphicsMode(!highGraphics));
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyG' && !e.repeat) {
    applyGraphicsMode(!highGraphics);
  }
  if (e.code === 'Escape' && !e.repeat) {
    const paused = systems.isPaused();
    systems.setPaused(!paused);
    const overlay = document.getElementById('pauseOverlay');
    if (overlay) overlay.classList.toggle('visible', !paused);
  }
});

if (sensSlider && sensValEl) {
  const initSens = player.getSensitivity();
  sensSlider.value = initSens.toFixed(2);
  sensValEl.textContent = `${initSens.toFixed(2)}x`;
  sensSlider.addEventListener('input', (e) => {
    const val = player.setSensitivity(parseFloat(e.target.value));
    sensValEl.textContent = `${val.toFixed(2)}x`;
  });
}

// Resize handling
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  water.resizeWater();
});

// -------------------------------------------------------------------------
// Animation Loop (Player + Systems + Planar Reflection + World + Fishing)
// -------------------------------------------------------------------------
const clock = new THREE.Clock();
let frameCount = 0;
let fpsFrames = 0;
let fpsTimer = 0;

function animate() {
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  frameCount++;

  // Update FPS counter every 0.4s
  fpsFrames++;
  fpsTimer += dt;
  if (fpsTimer >= 0.4) {
    if (fpsCounterEl) {
      fpsCounterEl.textContent = `${Math.round(fpsFrames / fpsTimer)} FPS`;
    }
    fpsFrames = 0;
    fpsTimer = 0;
  }

  player.updatePlayer(dt, t);
  systems.updateSystems(dt, t);
  inventory.updateInventory(dt, t);

  // Update ambient audio
  const isNight = world.getFogMultiplier() > 1.2;
  systems.updateAmbientAudio(dt, t, isNight, systems.isPaused());

  // Skip game update when paused
  if (!systems.isPaused()) {
    player.updatePlayer(dt, t);
    systems.updateSystems(dt, t);
    inventory.updateInventory(dt, t);

    // Hand viewmodel visible on empty/hand hotbar slot (slot 2)
    player.setHandVisible(inventory.getActiveSlot() === 2);

    // Ambient entities (fish & frogs)
    entities.updateEntities(dt, t);
  }

  // Update reflected camera and wind/particles/sky
  water.updateReflectionMatrix(camera, t);
  world.updateWorld(dt, t);
  const fogDensity = (highGraphics ? BASE_FOG_DENSITY : BASE_FOG_DENSITY * 2.0) * world.getFogMultiplier();
  scene.fog.density = fogDensity;
  water.setFogDensity(fogDensity);
  fishing.updateFishing(dt, t);

  // Update directional shadow map every 3 frames in High graphics mode
  if (highGraphics && frameCount % 3 === 0) {
    renderer.shadowMap.needsUpdate = true;
  }

  // Render planar reflection pass, then main scene
  water.renderReflectionPass(renderer);
  renderer.render(scene, camera);
}

animate();
