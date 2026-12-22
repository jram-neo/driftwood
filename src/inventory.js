import * as THREE from 'three';

export function createInventory({
  scene,
  camera,
  domElement,
  getTerrainHeight,
  isLocked,
  isFlying
}) {
  // -------------------------------------------------------------------------
  // Hotbar State (0: Fishing Pole, 1: Torch, 2: Empty/Hand, 3: Fish Caught, 4: Stone Axe, 5: Stone Pickaxe)
  // -------------------------------------------------------------------------
  let activeSlot = 0;
  let fishCaughtCount = 0;
  let woodCount = 0;
  let stoneCount = 0;
  let hasStoneAxe = false;
  let hasStonePickaxe = false;
  let craftOpen = false;

  const slotEls = [
    document.getElementById('hotbarSlot0'),
    document.getElementById('hotbarSlot1'),
    document.getElementById('hotbarSlot2'),
    document.getElementById('hotbarSlot3'),
    document.getElementById('hotbarSlot4'),
    document.getElementById('hotbarSlot5')
  ];
  const fishCountEl = document.getElementById('slotFishCount');
  const craftPanelEl = document.getElementById('craftPanel');
  const craftMsgEl = document.getElementById('craftMsg');
  let onResourceChange = null;

  function updateHotbarUI() {
    for (let i = 0; i < slotEls.length; i++) {
      if (slotEls[i]) {
        const isActive = i === activeSlot;
        const isLocked = (i === 4 && !hasStoneAxe) || (i === 5 && !hasStonePickaxe);
        slotEls[i].classList.toggle('active', isActive && !isLocked);
        slotEls[i].classList.toggle('locked', isLocked && !isActive);
        slotEls[i].classList.remove('active', isLocked && isActive);
        if (isLocked && isActive) setActiveSlot(0);
      }
    }
    if (fishCountEl) {
      fishCountEl.textContent = String(fishCaughtCount);
    }
  }

  function setActiveSlot(idx) {
    activeSlot = ((idx % 6) + 6) % 6;
    updateHotbarUI();
  }

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Digit1') setActiveSlot(0);
    else if (e.code === 'Digit2') setActiveSlot(1);
    else if (e.code === 'Digit3') setActiveSlot(2);
    else if (e.code === 'Digit4') setActiveSlot(3);
    else if (e.code === 'Digit5') setActiveSlot(4);
    else if (e.code === 'Digit6') setActiveSlot(5);
    else if (e.code === 'KeyC') {
      craftOpen = !craftOpen;
      if (craftPanelEl) craftPanelEl.classList.toggle('visible', craftOpen);
    }
  });

  window.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) < 4) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    setActiveSlot(activeSlot + dir);
  }, { passive: true });

  for (let i = 0; i < slotEls.length; i++) {
    if (slotEls[i]) {
      slotEls[i].addEventListener('click', (e) => {
        e.stopPropagation();
        setActiveSlot(i);
      });
    }
  }

  updateHotbarUI();

  // -------------------------------------------------------------------------
  // Shared Torch Materials & Geometries
  // -------------------------------------------------------------------------
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5a3e28, roughness: 0.92, metalness: 0.02 });
  const charMat = new THREE.MeshStandardMaterial({ color: 0x241d18, roughness: 0.95 });
  const flameOuterMat = new THREE.MeshBasicMaterial({ color: 0xff7b22, transparent: true, opacity: 0.88 });
  const flameInnerMat = new THREE.MeshBasicMaterial({ color: 0xffe478, transparent: true, opacity: 0.95 });
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xffaa3b });

  const emberGeo = new THREE.SphereGeometry(0.014, 5, 4);
  const handShaftGeo = new THREE.CylinderGeometry(0.022, 0.017, 0.48, 8);
  const handHeadGeo = new THREE.CylinderGeometry(0.028, 0.023, 0.09, 8);
  const flameOuterGeo = new THREE.ConeGeometry(0.048, 0.14, 8);
  const flameInnerGeo = new THREE.ConeGeometry(0.026, 0.09, 7);

  // -------------------------------------------------------------------------
  // Handheld Torch Viewmodel (Slot 2)
  // -------------------------------------------------------------------------
  const handTorchGroup = new THREE.Group();
  handTorchGroup.position.set(0.32, -0.28, -0.46);
  handTorchGroup.rotation.set(0.18, -0.1, -0.08);
  camera.add(handTorchGroup);

  const handShaft = new THREE.Mesh(handShaftGeo, woodMat);
  const handHead = new THREE.Mesh(handHeadGeo, charMat);
  handHead.position.y = 0.24;

  const handFlameOuter = new THREE.Mesh(flameOuterGeo, flameOuterMat);
  handFlameOuter.position.y = 0.34;
  const handFlameInner = new THREE.Mesh(flameInnerGeo, flameInnerMat);
  handFlameInner.position.y = 0.32;

  const handTorchLight = new THREE.PointLight(0xff8c32, 0, 16, 1.5);
  handTorchLight.position.set(0, 0.38, 0);

  const handEmbers = [];
  for (let i = 0; i < 6; i++) {
    const em = new THREE.Mesh(emberGeo, emberMat);
    em.position.set((Math.random() - 0.5) * 0.06, 0.32 + Math.random() * 0.24, (Math.random() - 0.5) * 0.06);
    handTorchGroup.add(em);
    handEmbers.push({
      mesh: em,
      speed: 0.28 + Math.random() * 0.25,
      phase: Math.random() * Math.PI * 2
    });
  }

  handTorchGroup.add(handShaft, handHead, handFlameOuter, handFlameInner, handTorchLight);
  handTorchGroup.visible = false;

  // -------------------------------------------------------------------------
  // Placed World Torches (Max 10, recycling oldest)
  // -------------------------------------------------------------------------
  const MAX_PLACED_TORCHES = 10;
  const placedTorches = [];
  const worldShaftGeo = new THREE.CylinderGeometry(0.032, 0.025, 0.92, 8);
  const worldHeadGeo = new THREE.CylinderGeometry(0.042, 0.034, 0.12, 8);
  const worldFlameOuterGeo = new THREE.ConeGeometry(0.07, 0.21, 8);
  const worldFlameInnerGeo = new THREE.ConeGeometry(0.038, 0.13, 7);

  let audioCtx = null;
  function playTorchPlaceSound() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.07);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  const raycaster = new THREE.Raycaster();
  const downDir = new THREE.Vector3(0, -1, 0);
  const camDir = new THREE.Vector3();
  const rayOrigin = new THREE.Vector3();

  function findPlacementGround(tx, tz) {
    // Raycast down from above player/ground to catch terrain, rocks, or dock
    const startY = Math.max(camera.position.y + 1.0, getTerrainHeight(tx, tz) + 12.0);
    rayOrigin.set(tx, startY, tz);
    raycaster.set(rayOrigin, downDir);
    raycaster.far = startY + 25.0;

    const hits = raycaster.intersectObjects(scene.children, true);
    for (let i = 0; i < hits.length; i++) {
      const obj = hits[i].object;
      if (!obj.visible) continue;
      // Ignore sky dome (BackSide), points, lines, or water plane at y=0
      if (obj.isPoints || obj.isLine) continue;
      if (obj.material && obj.material.side === THREE.BackSide) continue;
      if (Math.abs(hits[i].point.y) < 0.004 && obj.geometry && obj.geometry.type === 'PlaneGeometry') continue;
      // Ignore camera-attached viewmodels
      let p = obj;
      let isViewmodel = false;
      while (p) {
        if (p === camera) { isViewmodel = true; break; }
        p = p.parent;
      }
      if (isViewmodel) continue;

      return hits[i].point.y;
    }

    return getTerrainHeight(tx, tz);
  }

  function placeTorchInFront() {
    camera.getWorldDirection(camDir);
    const horizLen = Math.hypot(camDir.x, camDir.z) || 1;
    const dist = isFlying && isFlying() ? 3.2 : 2.1;
    const tx = camera.position.x + (camDir.x / horizLen) * dist;
    const tz = camera.position.z + (camDir.z / horizLen) * dist;

    const groundY = findPlacementGround(tx, tz);
    // Avoid placing torches submerged in deep water
    if (groundY < -0.05) return;

    if (placedTorches.length >= MAX_PLACED_TORCHES) {
      const oldest = placedTorches.shift();
      scene.remove(oldest.group);
    }

    const group = new THREE.Group();
    group.position.set(tx, groundY, tz);

    const shaft = new THREE.Mesh(worldShaftGeo, woodMat);
    shaft.position.y = 0.40;
    shaft.castShadow = true;

    const head = new THREE.Mesh(worldHeadGeo, charMat);
    head.position.y = 0.86;

    const outerFlame = new THREE.Mesh(worldFlameOuterGeo, flameOuterMat);
    outerFlame.position.y = 1.00;
    const innerFlame = new THREE.Mesh(worldFlameInnerGeo, flameInnerMat);
    innerFlame.position.y = 0.97;

    const light = new THREE.PointLight(0xff8a2b, 2.8, 18, 1.5);
    light.position.set(0, 1.08, 0);

    const embers = [];
    for (let i = 0; i < 5; i++) {
      const em = new THREE.Mesh(emberGeo, emberMat);
      em.position.set((Math.random() - 0.5) * 0.12, 0.95 + Math.random() * 0.5, (Math.random() - 0.5) * 0.12);
      group.add(em);
      embers.push({
        mesh: em,
        speed: 0.42 + Math.random() * 0.35,
        phase: Math.random() * Math.PI * 2
      });
    }

    group.add(shaft, head, outerFlame, innerFlame, light);
    scene.add(group);
    placedTorches.push({ group, outerFlame, innerFlame, light, embers, seed: tx * 0.7 + tz * 1.3 });
    playTorchPlaceSound();
    saveInventory();
  }

  domElement.addEventListener('mousedown', (e) => {
    if (e.button === 0 && activeSlot === 1 && (!isLocked || isLocked())) {
      placeTorchInFront();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (!e.repeat && e.code === 'KeyE' && activeSlot === 1 && (!isLocked || isLocked())) {
      placeTorchInFront();
    }
  });

  function incrementFishCaught() {
    fishCaughtCount += 1;
    updateHotbarUI();
    saveInventory();
  }

  // -------------------------------------------------------------------------
  // Resources & Crafting
  // -------------------------------------------------------------------------
  function setWood(count) {
    woodCount = Math.max(0, Math.floor(count));
    updateHotbarUI();
    if (onResourceChange) onResourceChange(woodCount, stoneCount);
  }

  function setStone(count) {
    stoneCount = Math.max(0, Math.floor(count));
    updateHotbarUI();
    if (onResourceChange) onResourceChange(woodCount, stoneCount);
  }

  function addWood(amount) {
    woodCount = Math.max(0, woodCount + amount);
    updateHotbarUI();
    if (onResourceChange) onResourceChange(woodCount, stoneCount);
  }

  function addStone(amount) {
    stoneCount = Math.max(0, stoneCount + amount);
    updateHotbarUI();
    if (onResourceChange) onResourceChange(woodCount, stoneCount);
  }

  function getWood() { return woodCount; }
  function getStone() { return stoneCount; }
  function hasAxe() { return hasStoneAxe; }
  function hasPickaxe() { return hasStonePickaxe; }

  function craftMsg(text) {
    if (craftMsgEl) {
      craftMsgEl.textContent = text;
      craftMsgEl.style.opacity = '1';
      setTimeout(() => { craftMsgEl.style.opacity = '0'; }, 2000);
    }
  }

  function tryCraft(tool) {
    if (craftPanelEl) craftPanelEl.classList.remove('visible');
    craftOpen = false;

    if (tool === 'axe') {
      if (hasStoneAxe) { craftMsg('Stone Axe already crafted'); return; }
      if (woodCount >= 1 && stoneCount >= 1) {
        woodCount -= 1;
        stoneCount -= 1;
        hasStoneAxe = true;
        updateHotbarUI();
        if (onResourceChange) onResourceChange(woodCount, stoneCount);
        saveInventory();
        craftMsg('Crafted Stone Axe');
      } else {
        craftMsg('Need 1 Wood + 1 Stone');
      }
    } else if (tool === 'pickaxe') {
      if (hasStonePickaxe) { craftMsg('Stone Pickaxe already crafted'); return; }
      if (stoneCount >= 2) {
        stoneCount -= 2;
        hasStonePickaxe = true;
        updateHotbarUI();
        if (onResourceChange) onResourceChange(woodCount, stoneCount);
        saveInventory();
        craftMsg('Crafted Stone Pickaxe');
      } else {
        craftMsg('Need 2 Stone');
      }
    }
  }

  // Craft button clicks
  if (craftPanelEl) {
    craftPanelEl.addEventListener('click', (e) => {
      if (e.target.classList.contains('craft-btn')) {
        tryCraft(e.target.dataset.tool);
      }
    });
  }

  function updateInventory(dt, t) {
    const torchActive = activeSlot === 1;
    handTorchGroup.visible = torchActive;

    if (torchActive) {
      const flick = 0.86 + Math.sin(t * 19.0) * 0.12 + Math.cos(t * 31.0) * 0.08;
      handTorchLight.intensity = 2.2 * flick;
      handFlameOuter.scale.set(1.0, 0.88 + flick * 0.26, 1.0);
      handFlameInner.scale.set(1.0, 0.85 + flick * 0.30, 1.0);
      handTorchGroup.position.y = -0.28 + Math.sin(t * 1.8) * 0.004;

      for (const em of handEmbers) {
        em.mesh.position.y += em.speed * dt;
        em.mesh.position.x += Math.sin(t * 6.0 + em.phase) * 0.04 * dt;
        if (em.mesh.position.y > 0.62) {
          em.mesh.position.y = 0.32;
          em.mesh.position.x = (Math.random() - 0.5) * 0.06;
          em.mesh.position.z = (Math.random() - 0.5) * 0.06;
        }
      }
    } else {
      handTorchLight.intensity = 0;
    }

    for (const pt of placedTorches) {
      const flick = 0.85 + Math.sin(t * 18.0 + pt.seed) * 0.14 + Math.cos(t * 29.0 + pt.seed) * 0.09;
      pt.light.intensity = 2.8 * flick;
      pt.outerFlame.scale.set(1.0, 0.88 + flick * 0.28, 1.0);
      pt.innerFlame.scale.set(1.0, 0.86 + flick * 0.32, 1.0);

      for (const em of pt.embers) {
        em.mesh.position.y += em.speed * dt;
        em.mesh.position.x += Math.sin(t * 5.0 + em.phase) * 0.10 * dt;
        if (em.mesh.position.y > 1.65) {
          em.mesh.position.y = 0.95;
          em.mesh.position.x = (Math.random() - 0.5) * 0.12;
          em.mesh.position.z = (Math.random() - 0.5) * 0.12;
        }
      }
    }
  }

  return {
    getActiveSlot: () => activeSlot,
    isPoleActive: () => activeSlot === 0,
    isTorchActive: () => activeSlot === 1,
    isHandActive: () => activeSlot === 2,
    isAxeActive: () => activeSlot === 4 && hasStoneAxe,
    isPickaxeActive: () => activeSlot === 5 && hasStonePickaxe,
    incrementFishCaught,
    setWood,
    setStone,
    addWood,
    addStone,
    getWood,
    getStone,
    hasAxe,
    hasPickaxe,
    onResourceChange: (fn) => { onResourceChange = fn; },
    updateInventory,
    saveInventory,
    loadInventory
  };

  // -------------------------------------------------------------------------
  // Inventory Save / Load
  // -------------------------------------------------------------------------
  const INV_LS_PREFIX = 'driftwood_inv_';

  function clampVal2(v, def, min, max) {
    if (v === null || v === undefined || !Number.isFinite(v)) return def;
    return Math.max(min, Math.min(max, v));
  }

  function saveInventory() {
    try {
      const payload = {
        fishCaughtCount,
        hasStoneAxe,
        hasStonePickaxe,
        placedTorches: placedTorches.map(pt => ({ x: pt.group.position.x, z: pt.group.position.z }))
      };
      localStorage.setItem(INV_LS_PREFIX + 'state', JSON.stringify(payload));
    } catch (_) {}
  }

  function loadInventory() {
    try {
      const raw = localStorage.getItem(INV_LS_PREFIX + 'state');
      if (!raw) return false;
      const payload = JSON.parse(raw);
      fishCaughtCount = clampVal2(payload.fishCaughtCount, 0, 0, 10000);
      hasStoneAxe = Boolean(payload.hasStoneAxe);
      hasStonePickaxe = Boolean(payload.hasStonePickaxe);
      updateHotbarUI();
      return true;
    } catch (_) {
      return false;
    }
  }
}
