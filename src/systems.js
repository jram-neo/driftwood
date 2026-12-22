import * as THREE from 'three';
import { clamp, mulberry32 } from './world.js';

export function createSystems({
  scene,
  camera,
  getTerrainHeight,
  dockWidth,
  dockStartZ,
  dockEndZ,
  dockY,
  player,
  spawnSplash
}) {
  // -------------------------------------------------------------------------
  // Shared Survival & Inventory State
  // -------------------------------------------------------------------------
  const inventory = {
    wood: 0,
    stones: 0,
    rawFish: 0,
    cookedFish: 0
  };

  let onWoodStoneChange = null;

  const stats = {
    stamina: 100,
    hunger: 100
  };

  let isPaused = false;
  let dayElapsed = 0;

  // DOM Elements
  const slotWoodEl = document.getElementById('slotWood');
  const slotStonesEl = document.getElementById('slotStones');
  const slotRawEl = document.getElementById('slotRaw');
  const slotCookedEl = document.getElementById('slotCooked');
  const staminaFillEl = document.getElementById('staminaFill');
  const staminaValEl = document.getElementById('staminaVal');
  const hungerFillEl = document.getElementById('hungerFill');
  const hungerValEl = document.getElementById('hungerVal');
  const interactPromptEl = document.getElementById('interactPrompt');

  function updateInventoryHUD() {
    if (slotWoodEl) slotWoodEl.textContent = inventory.wood;
    if (slotStonesEl) slotStonesEl.textContent = inventory.stones;
    if (slotRawEl) slotRawEl.textContent = inventory.rawFish;
    if (slotCookedEl) slotCookedEl.textContent = inventory.cookedFish;
    if (onWoodStoneChange) onWoodStoneChange(inventory.wood, inventory.stones);
  }

  function updateStatsHUD() {
    if (staminaFillEl) {
      const s = Math.round(stats.stamina);
      staminaFillEl.style.width = `${s}%`;
      staminaFillEl.style.background = s < 22 ? '#e25b45' : '#58c488';
      staminaValEl.textContent = `${s}%`;
    }
    if (hungerFillEl) {
      const h = Math.round(stats.hunger);
      hungerFillEl.style.width = `${h}%`;
      hungerFillEl.style.background = h < 25 ? '#e25b45' : '#e0a243';
      hungerValEl.textContent = `${h}%`;
    }
  }

  updateInventoryHUD();
  updateStatsHUD();

  // -------------------------------------------------------------------------
  // Web Audio API Helpers (Pop, Sizzle, Eat, Campfire Place)
  // -------------------------------------------------------------------------
  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
  }

  function playPopSound(pitch = 520) {
    ensureAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.65, now + 0.06);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  function playSizzleSound() {
    ensureAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const len = Math.floor(audioCtx.sampleRate * 0.38);
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (audioCtx.sampleRate * 0.16));
    }
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(2200, now);
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    src.start(now);
  }

  function playEatSound() {
    ensureAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    [340, 440, 560].forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.07);
      gain.gain.setValueAtTime(0.1, now + idx * 0.07);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.11);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.12);
    });
  }

  // -------------------------------------------------------------------------
  // Procedural Ambient Audio (unlocked on first user gesture)
  // -------------------------------------------------------------------------
  let ambientAudio = null;
  let ambientLastUpdate = 0;
  const ambientBirdChirpTimes = [];

  function startAmbientAudio() {
    if (ambientAudio) return;
    ensureAudio();
    if (!audioCtx) return;

    // Ocean waves: filtered noise with slow amplitude modulation
    const waveLen = Math.floor(audioCtx.sampleRate * 2.0);
    const waveBuf = audioCtx.createBuffer(1, waveLen, audioCtx.sampleRate);
    const waveData = waveBuf.getChannelData(0);
    for (let i = 0; i < waveLen; i++) {
      waveData[i] = (Math.random() * 2 - 1) * Math.exp(-i / (audioCtx.sampleRate * 0.15));
    }
    const waveSource = audioCtx.createBufferSource();
    waveSource.buffer = waveBuf;
    waveSource.loop = true;
    const waveFilter = audioCtx.createBiquadFilter();
    waveFilter.type = 'lowpass';
    waveFilter.frequency.value = 400;
    const waveGain = audioCtx.createGain();
    waveGain.gain.value = 0.06;
    waveSource.connect(waveFilter);
    waveFilter.connect(waveGain);
    waveGain.connect(audioCtx.destination);
    waveSource.start(0);

    // Crickets: periodic high-frequency chirps at night
    const cricketLen = Math.floor(audioCtx.sampleRate * 0.08);
    const cricketBuf = audioCtx.createBuffer(1, cricketLen, audioCtx.sampleRate);
    const cricketData = cricketBuf.getChannelData(0);
    for (let i = 0; i < cricketLen; i++) {
      cricketData[i] = Math.sin((i / cricketLen) * Math.PI * 40) * Math.exp(-i / (audioCtx.sampleRate * 0.03));
    }

    ambientAudio = {
      waveSource, waveGain,
      cricketBuf, cricketData,
      lastChirp: 0,
      chirpInterval: 0
    };
  }

  function updateAmbientAudio(dt, t, isNight, isPaused) {
    if (!ambientAudio || isPaused) return;

    // Slow wave volume swell
    const waveVol = 0.04 + Math.sin(t * 0.35) * 0.02;
    ambientAudio.waveGain.gain.setTargetAtTime(waveVol, audioCtx.currentTime, 0.2);

    // Crickets at night
    if (isNight) {
      ambientAudio.lastChirp += dt;
      if (ambientAudio.lastChirp >= ambientAudio.chirpInterval) {
        ambientAudio.lastChirp = 0;
        ambientAudio.chirpInterval = 0.4 + Math.random() * 1.2;
        const now = audioCtx.currentTime;
        const cs = audioCtx.createBufferSource();
        cs.buffer = ambientAudio.cricketBuf;
        const cg = audioCtx.createGain();
        cg.gain.value = 0.04 + Math.random() * 0.04;
        cs.connect(cg);
        cg.connect(audioCtx.destination);
        cs.start(now);
        cs.stop(now + 0.1);
      }
    }
  }

  function stopAmbientAudio() {
    if (ambientAudio) {
      try { ambientAudio.waveSource.stop(); } catch (_) {}
      ambientAudio = null;
    }
  }
  const collectibles = [];
  const rand = mulberry32(4040);

  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7d6852, roughness: 0.92 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x787c80, roughness: 0.88, metalness: 0.05 });
  const berryBushMat = new THREE.MeshStandardMaterial({ color: 0x35592b, roughness: 0.9 });
  const berryFruitMat = new THREE.MeshStandardMaterial({ color: 0xb8283c, roughness: 0.35 });

  const woodGeo = new THREE.CylinderGeometry(0.032, 0.048, 0.72, 7);
  woodGeo.rotateZ(Math.PI / 2);
  const stoneGeo = new THREE.DodecahedronGeometry(0.16, 0);
  const berryBaseGeo = new THREE.IcosahedronGeometry(0.24, 1);
  const berryDotGeo = new THREE.SphereGeometry(0.048, 6, 5);

  function spawnCollectible(type, x, z) {
    const y = getTerrainHeight(x, z);
    let mesh;
    let label;

    if (type === 'wood') {
      mesh = new THREE.Group();
      const main = new THREE.Mesh(woodGeo, woodMat);
      main.castShadow = true;
      main.receiveShadow = true;
      const twig = new THREE.Mesh(woodGeo, woodMat);
      twig.scale.set(0.45, 0.65, 0.65);
      twig.position.set(0.12, 0.02, 0.06);
      twig.rotation.y = 0.55;
      twig.castShadow = true;
      mesh.add(main, twig);
      mesh.position.set(x, y + 0.05, z);
      mesh.rotation.y = rand() * Math.PI * 2;
      label = 'Driftwood';
    } else if (type === 'stone') {
      mesh = new THREE.Mesh(stoneGeo, stoneMat);
      mesh.scale.set(1.1 + rand() * 0.4, 0.68 + rand() * 0.25, 0.95 + rand() * 0.35);
      mesh.position.set(x, y + 0.07, z);
      mesh.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      label = 'Stone';
    } else {
      mesh = new THREE.Group();
      const bush = new THREE.Mesh(berryBaseGeo, berryBushMat);
      bush.scale.set(1.1, 0.72, 1.1);
      bush.castShadow = true;
      mesh.add(bush);
      for (let b = 0; b < 5; b++) {
        const dot = new THREE.Mesh(berryDotGeo, berryFruitMat);
        const a = (b / 5) * Math.PI * 2;
        dot.position.set(Math.cos(a) * 0.14, 0.08 + (b % 2) * 0.06, Math.sin(a) * 0.14);
        mesh.add(dot);
      }
      mesh.position.set(x, y + 0.1, z);
      label = 'Wild Berries';
    }

    scene.add(mesh);
    collectibles.push({ type, label, mesh, active: true, respawnTimer: 0 });
  }

  // Scatter driftwood & stones along the sandy shoreline & near forest
  for (let i = 0; i < 38; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = 24 + rand() * 34;
    const x = Math.cos(angle) * dist * 1.12;
    const z = Math.sin(angle) * dist * 1.02 - 14;
    if (Math.abs(x) < 3.5 && z > 1 && z < 17) continue;
    const h = getTerrainHeight(x, z);
    if (h < 0.02 || h > 6.5) continue;

    const r = rand();
    const type = r < 0.44 ? 'wood' : (r < 0.80 ? 'stone' : 'berry');
    spawnCollectible(type, x, z);
  }

  // Extra handy driftwood & stones near the base of the dock so players can craft quickly
  const starterItems = [
    { type: 'wood', x: -3.8, z: 13.5 },
    { type: 'wood', x: 4.2, z: 14.2 },
    { type: 'wood', x: -5.5, z: 16.4 },
    { type: 'wood', x: 5.4, z: 17.2 },
    { type: 'stone', x: -4.4, z: 12.2 },
    { type: 'stone', x: 3.9, z: 12.8 },
    { type: 'stone', x: 6.2, z: 15.1 },
    { type: 'berry', x: -6.4, z: 14.8 },
    { type: 'berry', x: 6.8, z: 13.4 }
  ];
  for (const s of starterItems) {
    if (getTerrainHeight(s.x, s.z) >= 0.0) {
      spawnCollectible(s.type, s.x, s.z);
    }
  }

  // -------------------------------------------------------------------------
  // Drivable Wooden Rowboat Moored Near the Dock
  // -------------------------------------------------------------------------
  const boatGroup = new THREE.Group();
  const boatHullMat = new THREE.MeshStandardMaterial({ color: 0x6e4b30, roughness: 0.84 });
  const boatTrimMat = new THREE.MeshStandardMaterial({ color: 0x4b3220, roughness: 0.88 });
  const oarMat = new THREE.MeshStandardMaterial({ color: 0x9c7b53, roughness: 0.82 });

  // Boat hull bottom & sides
  const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.08, 2.75), boatHullMat);
  floorMesh.position.y = 0.06;
  floorMesh.castShadow = true;
  floorMesh.receiveShadow = true;
  boatGroup.add(floorMesh);

  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 2.82), boatHullMat);
    wall.position.set(side * 0.60, 0.25, 0);
    wall.rotation.z = side * 0.14;
    wall.castShadow = true;
    wall.receiveShadow = true;
    boatGroup.add(wall);

    // Oar
    const oar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.85, 7), oarMat);
    oar.rotation.z = Math.PI / 2;
    oar.rotation.y = side * 0.25;
    oar.position.set(side * 0.85, 0.44, -0.15);
    oar.castShadow = true;
    boatGroup.add(oar);
  }

  // Bow & Stern caps + benches
  const stern = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.42, 0.10), boatTrimMat);
  stern.position.set(0, 0.25, 1.38);
  stern.castShadow = true;
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.64, 0.85, 4), boatHullMat);
  bow.rotation.x = -Math.PI / 2;
  bow.rotation.z = Math.PI / 4;
  bow.scale.set(1.0, 1.0, 0.52);
  bow.position.set(0, 0.24, -1.68);
  bow.castShadow = true;
  boatGroup.add(stern, bow);

  for (const bz of [-0.55, 0.48]) {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.06, 0.30), boatTrimMat);
    bench.position.set(0, 0.30, bz);
    bench.castShadow = true;
    bench.receiveShadow = true;
    boatGroup.add(bench);
  }

  const boatState = {
    x: -2.55,
    z: 4.35,
    yaw: 0.18,
    speed: 0,
    inBoat: false,
    rowSplashTimer: 0
  };
  boatGroup.position.set(boatState.x, 0.02, boatState.z);
  boatGroup.rotation.y = boatState.yaw;
  scene.add(boatGroup);

  function isBoatNavigable(x, z) {
    if (Math.abs(x) > 100 || z < -118 || z > 30) return false;
    // Keep clear of dock footprint
    if (Math.abs(x) < dockWidth * 0.5 + 0.85 && z > dockEndZ - 0.9 && z < dockStartZ + 0.8) {
      return false;
    }
    return getTerrainHeight(x, z) < -0.25;
  }

  // -------------------------------------------------------------------------
  // Campfire Building & Cooking
  // -------------------------------------------------------------------------
  const campfires = [];
  const fireStoneGeo = new THREE.DodecahedronGeometry(0.14, 0);
  const fireLogGeo = new THREE.CylinderGeometry(0.055, 0.065, 0.72, 7);
  const flameOuterGeo = new THREE.ConeGeometry(0.18, 0.48, 7);
  const flameInnerGeo = new THREE.ConeGeometry(0.10, 0.32, 6);
  const emberGeo = new THREE.SphereGeometry(0.024, 5, 4);

  const flameOuterMat = new THREE.MeshBasicMaterial({ color: 0xff6a1a, transparent: true, opacity: 0.86 });
  const flameInnerMat = new THREE.MeshBasicMaterial({ color: 0xffe26a, transparent: true, opacity: 0.92 });
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xffa438 });

  function buildCampfire(x, z) {
    const y = getTerrainHeight(x, z);
    const group = new THREE.Group();
    group.position.set(x, y, z);

    // Ring of 8 stones
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const st = new THREE.Mesh(fireStoneGeo, stoneMat);
      st.position.set(Math.cos(a) * 0.42, 0.06, Math.sin(a) * 0.42);
      st.rotation.y = a;
      st.castShadow = true;
      st.receiveShadow = true;
      group.add(st);
    }

    // Crossed logs
    for (let i = 0; i < 3; i++) {
      const lg = new THREE.Mesh(fireLogGeo, woodMat);
      lg.rotation.z = Math.PI / 2 - 0.22;
      lg.rotation.y = (i / 3) * Math.PI;
      lg.position.y = 0.09;
      lg.castShadow = true;
      group.add(lg);
    }

    const outerFlame = new THREE.Mesh(flameOuterGeo, flameOuterMat);
    outerFlame.position.y = 0.28;
    const innerFlame = new THREE.Mesh(flameInnerGeo, flameInnerMat);
    innerFlame.position.y = 0.23;
    group.add(outerFlame, innerFlame);

    // Warm flickering point light visible across the water at night
    const light = new THREE.PointLight(0xff8c38, 3.8, 22, 1.5);
    light.position.set(0, 0.55, 0);
    group.add(light);

    // Rising ember particles
    const embers = [];
    for (let e = 0; e < 12; e++) {
      const em = new THREE.Mesh(emberGeo, emberMat);
      em.position.set((Math.random() - 0.5) * 0.22, 0.15 + Math.random() * 0.8, (Math.random() - 0.5) * 0.22);
      group.add(em);
      embers.push({
        mesh: em,
        speed: 0.55 + Math.random() * 0.55,
        phase: Math.random() * Math.PI * 2
      });
    }

    scene.add(group);
    campfires.push({ group, outerFlame, innerFlame, light, embers, x, z });
  }

  // -------------------------------------------------------------------------
  // Interaction & Survival Input (E: Gather/Cook/Boat, C: Campfire, F: Eat)
  // -------------------------------------------------------------------------
  const camDir = new THREE.Vector3();
  const toItem = new THREE.Vector3();
  let bannerToastTimer = 0;
  const fishBannerEl = document.getElementById('fishBanner');

  function showToast(msg) {
    if (!fishBannerEl) return;
    fishBannerEl.textContent = msg;
    fishBannerEl.classList.add('visible');
    fishBannerEl.classList.remove('bite');
    bannerToastTimer = 2.2;
  }

  function findLookedCollectible() {
    camera.getWorldDirection(camDir);
    let best = null;
    let bestScore = -1;
    for (const item of collectibles) {
      if (!item.active) continue;
      toItem.subVectors(item.mesh.position, camera.position);
      const dist = toItem.length();
      if (dist > 3.6) continue;
      const dot = toItem.normalize().dot(camDir);
      if (dot > 0.72 || dist < 1.8) {
        const score = dot * 2.0 - dist * 0.25;
        if (score > bestScore) {
          bestScore = score;
          best = item;
        }
      }
    }
    return best;
  }

  function findNearbyCampfire() {
    for (const cf of campfires) {
      const d = Math.hypot(camera.position.x - cf.x, camera.position.z - cf.z);
      if (d < 3.6) return cf;
    }
    return null;
  }

  function isNearBoat() {
    return Math.hypot(camera.position.x - boatState.x, camera.position.z - boatState.z) < 4.4;
  }

  function exitBoat() {
    boatState.inBoat = false;
    boatState.speed = 0;
    player.setInBoat(false);

    // Find a nearby walkable dock or shoreline spot to step out onto
    let placed = false;
    for (let r = 1.6; r <= 5.5 && !placed; r += 0.9) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const tx = boatState.x + Math.cos(ang) * r;
        const tz = boatState.z + Math.sin(ang) * r;
        const onDock = Math.abs(tx) <= dockWidth * 0.5 && tz >= dockEndZ && tz <= dockStartZ;
        if (onDock || getTerrainHeight(tx, tz) >= -0.45) {
          camera.position.x = tx;
          camera.position.z = tz;
          camera.position.y = (onDock ? dockY + 0.03 : getTerrainHeight(tx, tz)) + 1.62;
          placed = true;
          break;
        }
      }
    }
    if (!placed) {
      // Fallback: step onto the end of the dock
      player.resetToDock();
    }
    playPopSound(360);
    showToast('Exited Rowboat');
  }

  function handleInteract() {
    if (boatState.inBoat) {
      exitBoat();
      return;
    }

    const col = findLookedCollectible();
    if (col) {
      col.active = false;
      col.mesh.visible = false;
      col.respawnTimer = 45;
      if (col.type === 'wood') {
        inventory.wood += 1;
        playPopSound(480);
        showToast('+1 Driftwood');
      } else if (col.type === 'stone') {
        inventory.stones += 1;
        playPopSound(380);
        showToast('+1 Stone');
      } else {
        stats.hunger = clamp(stats.hunger + 14, 0, 100);
        stats.stamina = clamp(stats.stamina + 12, 0, 100);
        playPopSound(660);
        updateStatsHUD();
        showToast('Ate Wild Berries (+14 Hunger, +12 Stamina)');
      }
      updateInventoryHUD();
      return;
    }

    const cf = findNearbyCampfire();
    if (cf && inventory.rawFish > 0) {
      inventory.rawFish -= 1;
      inventory.cookedFish += 1;
      updateInventoryHUD();
      playSizzleSound();
      showToast('Cooked 1 Fish!');
      return;
    }

    if (isNearBoat()) {
      boatState.inBoat = true;
      player.setInBoat(true);
      playPopSound(420);
      showToast('Rowboat: W/S to Row, A/D to Steer, E to Exit');
    }
  }

  function handleBuildCampfire() {
    if (boatState.inBoat) return;
    if (inventory.wood < 3 || inventory.stones < 2) {
      showToast('Need 3 Wood + 2 Stones to build a Campfire');
      return;
    }
    camera.getWorldDirection(camDir);
    const len = Math.hypot(camDir.x, camDir.z) || 1;
    const fx = camera.position.x + (camDir.x / len) * 2.4;
    const fz = camera.position.z + (camDir.z / len) * 2.4;

    const onDock = Math.abs(fx) <= dockWidth * 0.5 + 0.3 && fz >= dockEndZ - 0.3 && fz <= dockStartZ + 0.3;
    if (onDock || getTerrainHeight(fx, fz) < 0.05) {
      showToast('Find dry ground on the island to place Campfire');
      return;
    }

    inventory.wood -= 3;
    inventory.stones -= 2;
    updateInventoryHUD();
    buildCampfire(fx, fz);
    playSizzleSound();
    showToast('Campfire lit! Press E near it to cook Raw Fish');
  }

  function handleEatFish() {
    if (inventory.cookedFish <= 0) {
      showToast('No Cooked Fish! Cook Raw Fish at a Campfire');
      return;
    }
    inventory.cookedFish -= 1;
    stats.hunger = clamp(stats.hunger + 38, 0, 100);
    stats.stamina = clamp(stats.stamina + 45, 0, 100);
    updateInventoryHUD();
    updateStatsHUD();
    playEatSound();
    showToast('Ate Cooked Fish (+38 Hunger, +45 Stamina)');
  }

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyE') handleInteract();
    else if (e.code === 'KeyF') handleEatFish();
  });

  function onFishCaught() {
    inventory.rawFish += 1;
    updateInventoryHUD();
  }

  // -------------------------------------------------------------------------
  // Per-Frame Update (Stats, Boat Physics, Campfires, Prompt)
  // -------------------------------------------------------------------------
  function updateSystems(dt, t) {
    if (bannerToastTimer > 0) {
      bannerToastTimer -= dt;
      if (bannerToastTimer <= 0 && fishBannerEl && !fishBannerEl.classList.contains('bite')) {
        // Leave fishing banner control back to fishing.js when idle
      }
    }

    // Collectibles respawn timer
    for (const item of collectibles) {
      if (!item.active) {
        item.respawnTimer -= dt;
        if (item.respawnTimer <= 0) {
          item.active = true;
          item.mesh.visible = true;
        }
      }
    }

    // Hunger drains slowly over time
    stats.hunger = clamp(stats.hunger - 0.32 * dt, 0, 100);

    // Rowboat driving or idle bobbing
    const pKeys = player.getKeys();
    if (boatState.inBoat) {
      const throttle = (pKeys.forward ? 1 : 0) - (pKeys.backward ? 1 : 0);
      const steer = (pKeys.left ? 1 : 0) - (pKeys.right ? 1 : 0);

      if (throttle !== 0 && stats.stamina > 1) {
        boatState.speed += throttle * 5.8 * dt;
        stats.stamina = clamp(stats.stamina - 5.5 * dt, 0, 100);
        boatState.rowSplashTimer -= dt;
        if (boatState.rowSplashTimer <= 0) {
          boatState.rowSplashTimer = 0.55;
          spawnSplash(boatState.x, boatState.z, 5, 0.45);
        }
      } else {
        // Gentle stamina recovery when resting in boat
        const regen = stats.hunger > 15 ? 9.0 : 4.0;
        stats.stamina = clamp(stats.stamina + regen * dt, 0, 100);
      }

      boatState.speed *= Math.exp(-dt * 2.2);
      boatState.speed = clamp(boatState.speed, -3.5, 5.4);
      boatState.yaw += steer * (1.45 - Math.abs(boatState.speed) * 0.06) * dt;

      const vx = -Math.sin(boatState.yaw) * boatState.speed * dt;
      const vz = -Math.cos(boatState.yaw) * boatState.speed * dt;
      if (isBoatNavigable(boatState.x + vx, boatState.z)) boatState.x += vx;
      if (isBoatNavigable(boatState.x, boatState.z + vz)) boatState.z += vz;

      camera.position.set(boatState.x, 1.32 + Math.sin(t * 1.9) * 0.035, boatState.z);
    } else {
      // Stamina drain/regen on foot
      if (player.isSprinting()) {
        stats.stamina = clamp(stats.stamina - 14.0 * dt, 0, 100);
      } else {
        const regen = stats.hunger > 15 ? 11.5 : 5.0;
        stats.stamina = clamp(stats.stamina + regen * dt, 0, 100);
      }
    }

    // Gentle boat bobbing on the water surface
    boatGroup.position.set(boatState.x, 0.02 + Math.sin(t * 1.9) * 0.035, boatState.z);
    boatGroup.rotation.y = boatState.yaw;
    boatGroup.rotation.z = Math.sin(t * 1.45) * 0.032;
    boatGroup.rotation.x = Math.cos(t * 1.7) * 0.022;

    // Campfire flicker & rising embers
    for (const cf of campfires) {
      const flick = 0.85 + Math.sin(t * 17.0 + cf.x) * 0.14 + Math.cos(t * 27.0 + cf.z) * 0.10;
      cf.light.intensity = 3.8 * flick;
      cf.outerFlame.scale.set(1.0, 0.88 + flick * 0.28, 1.0);
      cf.innerFlame.scale.set(1.0, 0.85 + flick * 0.34, 1.0);

      for (const em of cf.embers) {
        em.mesh.position.y += em.speed * dt;
        em.mesh.position.x += Math.sin(t * 4.5 + em.phase) * 0.18 * dt;
        if (em.mesh.position.y > 1.35) {
          em.mesh.position.y = 0.16;
          em.mesh.position.x = (Math.random() - 0.5) * 0.22;
          em.mesh.position.z = (Math.random() - 0.5) * 0.22;
        }
      }
    }

    // Contextual interaction prompt
    if (interactPromptEl) {
      let promptText = '';
      if (boatState.inBoat) {
        promptText = '[E] Exit Rowboat';
      } else {
        const col = findLookedCollectible();
        const cf = findNearbyCampfire();
        if (col) {
          promptText = `[E] Pick up ${col.label}`;
        } else if (cf && inventory.rawFish > 0) {
          promptText = `[E] Cook Raw Fish (${inventory.rawFish})`;
        } else if (isNearBoat()) {
          promptText = '[E] Enter Rowboat';
        } else if (inventory.wood >= 3 && inventory.stones >= 2) {
          promptText = 'Build Campfire nearby';
        }
      }
      interactPromptEl.textContent = promptText;
      interactPromptEl.classList.toggle('visible', Boolean(promptText));
    }

    updateStatsHUD();
  }

  // -------------------------------------------------------------------------
  // Pause Toggle
  // -------------------------------------------------------------------------
  function setPaused(paused) {
    isPaused = paused;
    if (paused) {
      stopAmbientAudio();
    } else {
      startAmbientAudio();
    }
  }

  function isPausedState() { return isPaused; }

  // -------------------------------------------------------------------------
  // Save / Load (localStorage)
  // -------------------------------------------------------------------------
  const LS_PREFIX = 'driftwood_';

  function clampVal(v, def, min, max) {
    if (v === null || v === undefined || !Number.isFinite(v)) return def;
    return Math.max(min, Math.min(max, v));
  }

  function saveGame() {
    try {
      const payload = {
        wood: inventory.wood,
        stones: inventory.stones,
        rawFish: inventory.rawFish,
        cookedFish: inventory.cookedFish,
        dayElapsed,
        highGraphics,
        stamina: stats.stamina,
        hunger: stats.hunger
      };
      localStorage.setItem(LS_PREFIX + 'game', JSON.stringify(payload));
    } catch (_) {
      // Ignore quota / privacy errors
    }
  }

  function loadGame() {
    try {
      const raw = localStorage.getItem(LS_PREFIX + 'game');
      if (!raw) return false;
      const payload = JSON.parse(raw);
      inventory.wood = clampVal(payload.wood, 0, 0, 1000);
      inventory.stones = clampVal(payload.stones, 0, 0, 1000);
      inventory.rawFish = clampVal(payload.rawFish, 0, 0, 1000);
      inventory.cookedFish = clampVal(payload.cookedFish, 0, 0, 1000);
      dayElapsed = clampVal(payload.dayElapsed, 0, 0, 999999);
      stats.stamina = clampVal(payload.stamina, 100, 0, 100);
      stats.hunger = clampVal(payload.hunger, 100, 0, 100);
      updateInventoryHUD();
      updateStatsHUD();
      return true;
    } catch (_) {
      return false;
    }
  }

  return {
    onFishCaught,
    canSprint: () => stats.stamina > 8,
    getWood: () => inventory.wood,
    getStone: () => inventory.stones,
    setWood: (v) => { inventory.wood = Math.max(0, Math.floor(v)); updateInventoryHUD(); if (onWoodStoneChange) onWoodStoneChange(inventory.wood, inventory.stones); saveGame(); },
    setStone: (v) => { inventory.stones = Math.max(0, Math.floor(v)); updateInventoryHUD(); if (onWoodStoneChange) onWoodStoneChange(inventory.wood, inventory.stones); saveGame(); },
    setWoodStoneCallback: (fn) => { onWoodStoneChange = fn; },
    setPaused,
    isPaused: isPausedState,
    startAmbientAudio,
    updateAmbientAudio,
    saveGame,
    loadGame,
    updateSystems
  };
}
