import * as THREE from 'three';
import { clamp } from './world.js';

export function createFishing({ scene, camera, domElement, terrainHeight, dockEndZ, spawnSplash, isLocked, isPoleActive, isFlying, onCatch }) {
  // -------------------------------------------------------------------------
  // Playable Fishing Loop (Rod, Bobber, Catenary Line, Ripples, Audio, HUD)
  // -------------------------------------------------------------------------
  const rodGroup = new THREE.Group();
  rodGroup.position.set(0.36, -0.34, -0.52);
  rodGroup.rotation.set(0.18, 0.12, 0.05);
  camera.add(rodGroup);
  scene.add(camera); // Ensure camera children render

  const corkMat = new THREE.MeshStandardMaterial({ color: 0xb78b5c, roughness: 0.88 });
  const graphiteMat = new THREE.MeshStandardMaterial({ color: 0x242a30, roughness: 0.35, metalness: 0.45 });
  const metalReelMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ad, roughness: 0.28, metalness: 0.82 });

  const handleMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.32, 10), corkMat);
  handleMesh.rotation.x = Math.PI / 2;
  handleMesh.position.z = 0.08;
  rodGroup.add(handleMesh);

  const reelBody = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.055, 12), metalReelMat);
  reelBody.rotation.z = Math.PI / 2;
  reelBody.position.set(-0.025, -0.02, -0.02);
  rodGroup.add(reelBody);

  const rodLength = 1.65;
  const shaftGeo = new THREE.CylinderGeometry(0.0045, 0.013, rodLength, 10);
  shaftGeo.rotateX(-Math.PI / 2);
  shaftGeo.translate(0, 0, -rodLength * 0.5);
  const shaftMesh = new THREE.Mesh(shaftGeo, graphiteMat);
  shaftMesh.position.set(0, 0.01, -0.06);
  shaftMesh.rotation.x = 0.22;
  rodGroup.add(shaftMesh);

  const rodTipLocal = new THREE.Vector3(0, 0.01 + Math.sin(0.22) * rodLength, -0.06 - Math.cos(0.22) * rodLength);

  // Glossy red/white bobber
  const bobberGroup = new THREE.Group();
  const bobberTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.085, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    new THREE.MeshStandardMaterial({ color: 0xd92b2b, roughness: 0.14, metalness: 0.08 })
  );
  const bobberBot = new THREE.Mesh(
    new THREE.SphereGeometry(0.085, 16, 12, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
    new THREE.MeshStandardMaterial({ color: 0xf4f5f2, roughness: 0.18, metalness: 0.06 })
  );
  const bobberStem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.012, 0.12, 8),
    new THREE.MeshStandardMaterial({ color: 0xf2d15b, roughness: 0.25 })
  );
  bobberStem.position.y = 0.11;
  bobberGroup.add(bobberTop, bobberBot, bobberStem);
  bobberGroup.castShadow = true;
  scene.add(bobberGroup);

  // Trailing fishing line (THREE.Line with catenary sag)
  const lineSegs = 24;
  const linePositions = new Float32Array((lineSegs + 1) * 3);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  const lineMat = new THREE.LineBasicMaterial({
    color: 0xdce8f2,
    transparent: true,
    opacity: 0.78
  });
  const fishingLine = new THREE.Line(lineGeo, lineMat);
  fishingLine.frustumCulled = false;
  scene.add(fishingLine);

  // Expanding water ripple rings
  const ripples = [];
  const rippleGeo = new THREE.RingGeometry(0.12, 0.16, 28);
  rippleGeo.rotateX(-Math.PI / 2);

  function spawnRipple(x, z, maxScale = 6.0) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xe6f3fc,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(rippleGeo, mat);
    ring.position.set(x, 0.015, z);
    scene.add(ring);
    ripples.push({ mesh: ring, mat, age: 0, maxAge: 1.45, maxScale });
  }

  // Web Audio API Synthesizer (Cast, Plop, Bite Splash, Reel Click, Catch, Snap)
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

  function playSplashSound(intensity = 1.0) {
    ensureAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;

    // Filtered noise burst for splash spray
    const len = Math.floor(audioCtx.sampleRate * 0.32);
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (audioCtx.sampleRate * 0.09));
    }
    const noise = audioCtx.createBufferSource();
    noise.buffer = buf;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(950 * intensity, now);
    filter.frequency.exponentialRampToValueAtTime(320, now + 0.28);
    filter.Q.value = 1.6;

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.28 * intensity, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    noise.start(now);

    // Low resonant water bloop
    const osc = audioCtx.createOscillator();
    const oscGain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210 * intensity, now);
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.16);
    oscGain.gain.setValueAtTime(0.22 * intensity, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(oscGain);
    oscGain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  function playCastWhoosh() {
    ensureAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const len = Math.floor(audioCtx.sampleRate * 0.22);
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / len) * Math.PI);
    }
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.12);
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    src.start(now);
  }

  function playReelTick() {
    ensureAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(680 + Math.random() * 120, now);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  function playCatchChime() {
    ensureAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.12, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.28);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.3);
    });
  }

  function playSnapSound() {
    ensureAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.16);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  // 4 Fish Species with procedural colors, sizes, and weights
  const FISH_SPECIES = [
    { name: 'Largemouth Bass', minW: 1.1, maxW: 4.6, minL: 30, maxL: 56, color: '#4d7a42', accent: '#c9d6a3', fight: 1.0 },
    { name: 'Rainbow Trout', minW: 0.6, maxW: 2.9, minL: 26, maxL: 48, color: '#5c8c8a', accent: '#e2889b', fight: 0.9 },
    { name: 'Northern Pike', minW: 2.1, maxW: 7.4, minL: 46, maxL: 86, color: '#3b613f', accent: '#d9c66c', fight: 1.28 },
    { name: 'Golden Perch', minW: 0.3, maxW: 1.4, minL: 18, maxL: 34, color: '#c49635', accent: '#4a3d23', fight: 0.72 }
  ];

  const fishBanner = document.getElementById('fishBanner');
  const meterPanel = document.getElementById('meterPanel');
  const powerRow = document.getElementById('powerRow');
  const powerFill = document.getElementById('powerFill');
  const powerVal = document.getElementById('powerVal');
  const distRow = document.getElementById('distRow');
  const distFill = document.getElementById('distFill');
  const distVal = document.getElementById('distVal');
  const tensionRow = document.getElementById('tensionRow');
  const tensionFill = document.getElementById('tensionFill');
  const tensionVal = document.getElementById('tensionVal');
  const catchCountEl = document.getElementById('catchCount');
  const catchListEl = document.getElementById('catchList');

  const fishState = {
    phase: 'idle', // idle | charging | casting | waiting | bite | reeling | result
    holdDown: false,
    power: 0,
    powerDir: 1,
    bobberVel: new THREE.Vector3(),
    waitTimer: 0,
    biteTimer: 0,
    biteRippleTimer: 0,
    resultTimer: 0,
    distance: 0,
    maxDistance: 20,
    tension: 0,
    dartTimer: 1.2,
    isDarting: false,
    reelTickTimer: 0,
    activeSpecies: null,
    catches: []
  };

  function setBanner(text, isBite = false) {
    fishBanner.textContent = text;
    fishBanner.classList.toggle('visible', Boolean(text));
    fishBanner.classList.toggle('bite', isBite);
  }

  function updateHUD() {
    const p = fishState.phase;
    if (p === 'charging') {
      meterPanel.classList.add('visible');
      powerRow.style.display = 'flex';
      distRow.style.display = 'none';
      tensionRow.style.display = 'none';
      const pct = Math.round(fishState.power * 100);
      powerFill.style.width = `${pct}%`;
      powerVal.textContent = `${pct}%`;
    } else if (p === 'reeling') {
      meterPanel.classList.add('visible');
      powerRow.style.display = 'none';
      distRow.style.display = 'flex';
      tensionRow.style.display = 'flex';
      const dPct = clamp((fishState.distance / Math.max(1, fishState.maxDistance)) * 100, 0, 100);
      distFill.style.width = `${dPct}%`;
      distVal.textContent = `${fishState.distance.toFixed(1)} m`;

      const tPct = clamp(fishState.tension * 100, 0, 100);
      tensionFill.style.width = `${tPct}%`;
      tensionFill.style.background = tPct > 78 ? '#e24c3b' : (tPct > 52 ? '#e5aa3c' : '#62c97a');
      tensionVal.textContent = `${Math.round(tPct)}%`;
    } else {
      meterPanel.classList.remove('visible');
    }
  }

  function addCatchToLog(species) {
    const ratio = 0.25 + Math.random() * 0.75;
    const weight = (species.minW + (species.maxW - species.minW) * ratio).toFixed(2);
    const length = Math.round(species.minL + (species.maxL - species.minL) * ratio);
    fishState.catches.unshift({ species, weight, length });
    catchCountEl.textContent = `${fishState.catches.length} caught`;

    catchListEl.innerHTML = '';
    for (const item of fishState.catches.slice(0, 5)) {
      const row = document.createElement('div');
      row.className = 'catch-item';
      const swatch = document.createElement('div');
      swatch.className = 'fish-swatch';
      swatch.style.background = `linear-gradient(135deg, ${item.species.color} 55%, ${item.species.accent} 100%)`;
      const info = document.createElement('div');
      info.className = 'catch-info';
      info.innerHTML = `<span class="catch-name">${item.species.name}</span><span class="catch-stats">${item.weight} kg &middot; ${item.length} cm</span>`;
      row.append(swatch, info);
      catchListEl.appendChild(row);
    }
    if (onCatch) onCatch(species);
    setBanner(`Caught ${species.name} (${weight} kg, ${length} cm)!`);
  }

  const rodTipWorld = new THREE.Vector3();
  const castDir = new THREE.Vector3();

  function startCast() {
    fishState.phase = 'casting';
    rodGroup.getWorldPosition(rodTipWorld);
    rodTipLocal.clone().applyMatrix4(rodGroup.matrixWorld);
    const tip = rodTipLocal.clone().applyMatrix4(rodGroup.matrixWorld);
    bobberGroup.position.copy(tip);

    camera.getWorldDirection(castDir);
    const speed = 9.5 + fishState.power * 13.5;
    fishState.bobberVel.set(
      castDir.x * speed,
      3.4 + fishState.power * 4.4 + Math.max(0, castDir.y) * 4.0,
      castDir.z * speed
    );
    playCastWhoosh();
    setBanner('');
    updateHUD();
  }

  function onFishingPress() {
    if (isPoleActive && !isPoleActive()) return;
    if (isFlying && isFlying()) {
      setBanner('Disable Fly Mode (F) to fish');
      return;
    }
    ensureAudio();
    fishState.holdDown = true;
    if (fishState.phase === 'idle') {
      fishState.phase = 'charging';
      fishState.power = 0.08;
      fishState.powerDir = 1;
      setBanner('Charging Cast...');
    } else if (fishState.phase === 'bite') {
      fishState.phase = 'reeling';
      fishState.activeSpecies = FISH_SPECIES[Math.floor(Math.random() * FISH_SPECIES.length)];
      const dNow = Math.hypot(bobberGroup.position.x - camera.position.x, bobberGroup.position.z - camera.position.z);
      fishState.distance = dNow;
      fishState.maxDistance = dNow;
      fishState.tension = 0.28;
      fishState.dartTimer = 0.9 + Math.random() * 1.1;
      fishState.isDarting = false;
      spawnRipple(bobberGroup.position.x, bobberGroup.position.z, 7.5);
      spawnSplash(bobberGroup.position.x, bobberGroup.position.z, 16, 1.1);
      playSplashSound(1.15);
      setBanner(`Hooked ${fishState.activeSpecies.name}! Hold to Reel`);
    } else if (fishState.phase === 'waiting') {
      // Early reel-in reset
      fishState.phase = 'idle';
      setBanner('Hold Click to Cast');
    }
    updateHUD();
  }

  function onFishingRelease() {
    fishState.holdDown = false;
    if (fishState.phase === 'charging') {
      startCast();
    }
  }

  domElement.addEventListener('mousedown', (e) => {
    if (e.button === 0 && (!isLocked || isLocked())) onFishingPress();
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) onFishingRelease();
  });

  setBanner('Click to Look & Hold Click to Cast');

  function updateFishing(dt, t) {
    // Update expanding water ripples
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.age += dt;
      const p = rp.age / rp.maxAge;
      const sc = 1.0 + p * rp.maxScale;
      rp.mesh.scale.set(sc, sc, sc);
      rp.mat.opacity = (1.0 - p) * 0.6;
      if (rp.age >= rp.maxAge) {
        scene.remove(rp.mesh);
        rp.mat.dispose();
        ripples.splice(i, 1);
      }
    }

    // Hide pole & idle tackle when another hotbar slot is active
    const poleActive = !isPoleActive || isPoleActive();
    rodGroup.visible = poleActive;
    if (!poleActive && fishState.phase !== 'idle') {
      fishState.phase = 'idle';
      fishState.holdDown = false;
      updateHUD();
    }
    const showTackle = poleActive || fishState.phase !== 'idle';
    bobberGroup.visible = showTackle;
    fishingLine.visible = showTackle;

    // Fishing Loop State Machine
    rodTipLocal.clone().applyMatrix4(rodGroup.matrixWorld);
    rodTipWorld.copy(rodTipLocal).applyMatrix4(rodGroup.matrixWorld);

    // Rod pose & shaking animation (idle sway, bite bend/shake, reeling vibration)
    let targetRodPitch = 0.18;
    let targetRodRoll = 0.05 + Math.sin(t * 1.3) * 0.015;
    let targetRodYaw = 0.12 + Math.cos(t * 0.9) * 0.012;
    let shakeX = 0;
    let shakeY = Math.sin(t * 1.4) * 0.004;

    if (fishState.phase === 'charging') {
      targetRodPitch = 0.18 + fishState.power * 0.58;
    } else if (fishState.phase === 'bite') {
      targetRodPitch = 0.08 + Math.sin(t * 20) * 0.055;
      targetRodRoll = 0.05 + Math.sin(t * 24) * 0.045;
      shakeX = Math.sin(t * 22) * 0.005;
    } else if (fishState.phase === 'reeling') {
      const vibAmp = 0.028 + fishState.tension * 0.048;
      targetRodPitch = 0.04 - fishState.tension * 0.30 + Math.sin(t * 42) * vibAmp;
      targetRodRoll = 0.05 + Math.cos(t * 48) * (0.024 + fishState.tension * 0.038);
      shakeX = Math.sin(t * 55) * (0.004 + fishState.tension * 0.007);
      shakeY = Math.cos(t * 50) * (0.004 + fishState.tension * 0.006);
    }
    rodGroup.rotation.x += (targetRodPitch - rodGroup.rotation.x) * Math.min(1, dt * 12);
    rodGroup.rotation.z += (targetRodRoll - rodGroup.rotation.z) * Math.min(1, dt * 14);
    rodGroup.rotation.y += (targetRodYaw - rodGroup.rotation.y) * Math.min(1, dt * 10);
    rodGroup.position.x = 0.36 + shakeX;
    rodGroup.position.y = -0.34 + shakeY;

    if (fishState.phase === 'idle') {
      bobberGroup.position.copy(rodTipWorld).add(new THREE.Vector3(0, -0.22, 0));
    } else if (fishState.phase === 'charging') {
      bobberGroup.position.copy(rodTipWorld).add(new THREE.Vector3(0, -0.18, 0));
      fishState.power += fishState.powerDir * dt * 1.05;
      if (fishState.power >= 1) { fishState.power = 1; fishState.powerDir = -1; }
      if (fishState.power <= 0.1) { fishState.power = 0.1; fishState.powerDir = 1; }
      updateHUD();
    } else if (fishState.phase === 'casting') {
      fishState.bobberVel.y -= 13.5 * dt;
      bobberGroup.position.addScaledVector(fishState.bobberVel, dt);
      if (bobberGroup.position.y <= 0) {
        bobberGroup.position.y = 0;
        // Ensure landing is in water; if on land, nudge slightly toward lake
        if (terrainHeight(bobberGroup.position.x, bobberGroup.position.z) > -0.05) {
          bobberGroup.position.z = Math.min(bobberGroup.position.z, -4.5);
          bobberGroup.position.x *= 0.45;
        }
        fishState.phase = 'waiting';
        fishState.waitTimer = 2.4 + Math.random() * 3.8;
        spawnRipple(bobberGroup.position.x, bobberGroup.position.z, 5.5);
        spawnSplash(bobberGroup.position.x, bobberGroup.position.z, 12, 0.85);
        playSplashSound(0.8);
        setBanner('Waiting for a bite...');
      }
    } else if (fishState.phase === 'waiting') {
      bobberGroup.position.y = Math.sin(t * 2.4) * 0.018;
      fishState.waitTimer -= dt;
      if (fishState.waitTimer <= 0) {
        fishState.phase = 'bite';
        fishState.biteTimer = 2.7;
        fishState.biteRippleTimer = 0;
        spawnSplash(bobberGroup.position.x, bobberGroup.position.z, 16, 1.05);
        playSplashSound(1.2);
        setBanner('BITE! Click to Hook!', true);
      }
    } else if (fishState.phase === 'bite') {
      bobberGroup.position.y = -0.11 + Math.sin(t * 22) * 0.045;
      fishState.biteTimer -= dt;
      fishState.biteRippleTimer -= dt;
      if (fishState.biteRippleTimer <= 0) {
        fishState.biteRippleTimer = 0.34;
        spawnRipple(bobberGroup.position.x, bobberGroup.position.z, 6.2);
      }
      if (fishState.biteTimer <= 0) {
        fishState.phase = 'idle';
        setBanner('Got away! Hold Click to Cast');
      }
    } else if (fishState.phase === 'reeling') {
      const fight = fishState.activeSpecies.fight;
      fishState.dartTimer -= dt;
      if (fishState.dartTimer <= 0) {
        fishState.isDarting = !fishState.isDarting;
        fishState.dartTimer = fishState.isDarting ? (0.55 + Math.random() * 0.65) : (0.9 + Math.random() * 1.1);
        if (fishState.isDarting) {
          spawnRipple(bobberGroup.position.x, bobberGroup.position.z, 5.0);
          spawnSplash(bobberGroup.position.x, bobberGroup.position.z, 8, 0.7);
        }
      }

      if (fishState.holdDown) {
        fishState.tension += (0.34 + (fishState.isDarting ? 0.32 * fight : 0)) * dt;
        fishState.distance -= (3.6 / fight) * dt;
        fishState.reelTickTimer -= dt;
        if (fishState.reelTickTimer <= 0) {
          fishState.reelTickTimer = 0.095;
          playReelTick();
        }
      } else {
        fishState.tension -= 0.36 * dt;
        if (fishState.isDarting) {
          fishState.distance = Math.min(fishState.maxDistance + 2.5, fishState.distance + 1.6 * fight * dt);
        }
      }
      fishState.tension = Math.max(0, fishState.tension);

      // Move bobber smoothly toward the player along the water surface (works from dock or shoreline)
      const toCamX = camera.position.x - bobberGroup.position.x;
      const toCamZ = camera.position.z - bobberGroup.position.z;
      const curLen = Math.hypot(toCamX, toCamZ) || 1;
      const desiredDist = Math.max(0.8, fishState.distance);
      bobberGroup.position.x = camera.position.x - (toCamX / curLen) * desiredDist + (fishState.isDarting ? Math.sin(t * 14) * 0.14 : 0);
      bobberGroup.position.z = camera.position.z - (toCamZ / curLen) * desiredDist;
      bobberGroup.position.y = -0.05 + Math.sin(t * 14) * 0.03;

      updateHUD();

      if (fishState.tension >= 1.0) {
        fishState.phase = 'result';
        fishState.resultTimer = 1.8;
        playSnapSound();
        setBanner('Line snapped! Release tension when fish darts.');
        updateHUD();
      } else if (fishState.distance <= 1.2) {
        fishState.phase = 'result';
        fishState.resultTimer = 2.2;
        playCatchChime();
        addCatchToLog(fishState.activeSpecies);
        updateHUD();
      }
    } else if (fishState.phase === 'result') {
      bobberGroup.position.copy(rodTipWorld).add(new THREE.Vector3(0, -0.22, 0));
      fishState.resultTimer -= dt;
      if (fishState.resultTimer <= 0) {
        fishState.phase = 'idle';
        setBanner('Hold Click to Cast');
      }
    }

    // Update fishing line with catenary sag
    const lineAttr = lineGeo.attributes.position;
    const p0 = rodTipWorld;
    const p1 = bobberGroup.position;
    const sag = fishState.phase === 'reeling' ? (1.0 - fishState.tension * 0.85) * 0.28 : (fishState.phase === 'idle' || fishState.phase === 'charging' || fishState.phase === 'result' ? 0.02 : 0.45);
    for (let i = 0; i <= lineSegs; i++) {
      const u = i / lineSegs;
      const lx = p0.x + (p1.x - p0.x) * u;
      const ly = p0.y + (p1.y - p0.y) * u - sag * 4 * u * (1 - u);
      const lz = p0.z + (p1.z - p0.z) * u;
      lineAttr.setXYZ(i, lx, ly, lz);
    }
    lineAttr.needsUpdate = true;
  }

  return { updateFishing };
}
