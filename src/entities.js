import * as THREE from 'three';
import { clamp, fbm, mulberry32 } from './world.js';

export function createEntities(scene, {
  getTerrainHeight,
  highGraphics = true
}) {
  // -------------------------------------------------------------------------
  // Shared helpers
  // -------------------------------------------------------------------------
  const rand = mulberry32(20240622);
  const tempVec = new THREE.Vector3();
  const tempMat = new THREE.Matrix4();

  // -------------------------------------------------------------------------
  // Swimming Fish (InstancedMesh, near cove/shoreline)
  // -------------------------------------------------------------------------
  const FISH_COUNT = highGraphics ? 20 : 8;
  const FISH_SWIM_AREA = 40;
  const FISH_SPEED = 0.6 + rand() * 0.8;
  const FISH_TAIL_AMP = 0.15;
  const FISH_TAIL_SPEED = 12;

  const fishGeo = new THREE.SphereGeometry(0.12, 8, 6);
  fishGeo.scale(1.0, 0.5, 0.75);
  const fishMat = new THREE.MeshStandardMaterial({
    color: 0x4d7a42,
    roughness: 0.8,
    metalness: 0.1
  });
  const fishMat2 = new THREE.MeshStandardMaterial({
    color: 0x5c8c8a,
    roughness: 0.8,
    metalness: 0.1
  });

  const fishData = [];
  const fishMatrices = [];
  const fishColors = [];
  const fishDummy = new THREE.Object3D();

  for (let i = 0; i < FISH_COUNT; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = 8 + rand() * FISH_SWIM_AREA;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist - 12;
    const h = getTerrainHeight(x, z);
    if (h > -0.05 || h < -2.5) continue;

    const yaw = rand() * Math.PI * 2;
    const pitch = (rand() - 0.5) * 0.3;
    const s = 0.6 + rand() * 0.8;

    fishDummy.position.set(x, h + 0.05, z);
    fishDummy.rotation.set(pitch, yaw, 0);
    fishDummy.scale.set(s, s, s);
    fishDummy.updateMatrix();
    fishMatrices.push(fishDummy.matrix.clone());

    const c = rand() < 0.5 ? fishMat : fishMat2;
    fishColors.push(c.color.clone());

    fishData.push({
      x, z, h, yaw, pitch, s,
      swimTimer: rand() * Math.PI * 2,
      swimDir: 1,
      tailPhase: rand() * Math.PI * 2,
      turnAwayTimer: 0,
      active: true
    });
  }

  const fishInstanced = new THREE.InstancedMesh(fishGeo, fishMat, fishMatrices.length);
  fishInstanced.castShadow = true;
  fishInstanced.receiveShadow = true;
  for (let i = 0; i < fishMatrices.length; i++) {
    fishInstanced.setMatrixAt(i, fishMatrices[i]);
    fishInstanced.setColorAt(i, fishColors[i]);
  }
  fishInstanced.instanceMatrix.needsUpdate = true;
  if (fishInstanced.instanceColor) fishInstanced.instanceColor.needsUpdate = true;
  scene.add(fishInstanced);

  // -------------------------------------------------------------------------
  // Hopping Frogs (InstancedMesh, along damp banks)
  // -------------------------------------------------------------------------
  const FROG_COUNT = highGraphics ? 10 : 4;
  const FROG_HOP_HEIGHT = 0.15;
  const FROG_HOP_DIST = 0.8;
  const FROG_HOP_TIME = 0.5;
  const FROG_PAUSE_MIN = 1.0;
  const FROG_PAUSE_MAX = 3.0;

  const frogGeo = new THREE.SphereGeometry(0.08, 8, 6);
  const frogMat = new THREE.MeshStandardMaterial({
    color: 0x4c6b34,
    roughness: 0.9,
    metalness: 0.0
  });

  const frogData = [];
  const frogMatrices = [];
  const frogColors = [];
  const frogDummy = new THREE.Object3D();

  for (let i = 0; i < FROG_COUNT; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = 18 + rand() * 30;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist - 10;
    const h = getTerrainHeight(x, z);
    if (h < -0.05 || h > 1.5) continue;

    const yaw = rand() * Math.PI * 2;
    const s = 0.7 + rand() * 0.6;

    frogDummy.position.set(x, h + 0.05, z);
    frogDummy.rotation.set(0, yaw, 0);
    frogDummy.scale.set(s, s, s);
    frogDummy.updateMatrix();
    frogMatrices.push(frogDummy.matrix.clone());
    frogColors.push(frogMat.color.clone());

    frogData.push({
      x, z, h, yaw, s,
      hopTimer: 0,
      hopProgress: 0,
      hopYaw: yaw,
      pauseTimer: rand() * (FROG_PAUSE_MAX - FROG_PAUSE_MIN) + FROG_PAUSE_MIN,
      active: true
    });
  }

  const frogInstanced = new THREE.InstancedMesh(frogGeo, frogMat, frogMatrices.length);
  frogInstanced.castShadow = true;
  frogInstanced.receiveShadow = true;
  for (let i = 0; i < frogMatrices.length; i++) {
    frogInstanced.setMatrixAt(i, frogMatrices[i]);
    frogInstanced.setColorAt(i, frogColors[i]);
  }
  frogInstanced.instanceMatrix.needsUpdate = true;
  if (frogInstanced.instanceColor) frogInstanced.instanceColor.needsUpdate = true;
  scene.add(frogInstanced);

  // -------------------------------------------------------------------------
  // Update
  // -------------------------------------------------------------------------
  function updateEntities(dt, t) {
    // Fish swimming
    for (let i = 0; i < fishData.length; i++) {
      const fd = fishData[i];
      if (!fd.active) continue;

      // Turn away from shallow land
      if (fd.turnAwayTimer <= 0) {
        const h = getTerrainHeight(fd.x, fd.z);
        if (h > -0.02) {
          // Too shallow, turn away from land
          const awayX = -Math.cos(fd.yaw) * 2;
          const awayZ = -Math.sin(fd.yaw) * 2;
          const newYaw = Math.atan2(awayZ, awayX) + (rand() - 0.5) * 0.5;
          fd.yaw = newYaw;
          fd.turnAwayTimer = 1.5 + rand() * 1.5;
        } else {
          fd.turnAwayTimer = 2.0 + rand() * 2.0;
        }
      } else {
        fd.turnAwayTimer -= dt;
      }

      // Swim forward with sinusoidal motion
      fd.swimTimer += dt * FISH_TAIL_SPEED * fd.swimDir;
      const swimSpeed = FISH_SPEED * dt * fd.swimDir;
      fd.x += Math.cos(fd.yaw) * swimSpeed;
      fd.z += Math.sin(fd.yaw) * swimSpeed;

      // Clamp to swim area
      const distFromCenter = Math.hypot(fd.x, fd.z + 16);
      if (distFromCenter > FISH_SWIM_AREA) {
        fd.yaw = Math.atan2(-(fd.z + 16), -fd.x) + (rand() - 0.5) * 0.3;
      }

      // Tail wag (visual only via rotation)
      const tailWag = Math.sin(fd.swimTimer) * FISH_TAIL_AMP;

      const h = getTerrainHeight(fd.x, fd.z);
      fd.h = h;
      const y = Math.max(h + 0.05, -2.0);

      tempMat.identity();
      tempMat.makeRotationY(fd.yaw + tailWag);
      tempMat.scale(fd.s, fd.s, fd.s);
      tempMat.setPosition(fd.x, y, fd.z);
      fishInstanced.setMatrixAt(i, tempMat);
    }
    fishInstanced.instanceMatrix.needsUpdate = true;

    // Frog hopping
    for (let i = 0; i < frogData.length; i++) {
      const fr = frogData[i];
      if (!fr.active) continue;

      if (fr.pauseTimer > 0) {
        fr.pauseTimer -= dt;
        continue;
      }

      if (fr.hopProgress < 1.0) {
        fr.hopProgress += dt / FROG_HOP_TIME;
        if (fr.hopProgress > 1.0) fr.hopProgress = 1.0;

        const hopX = fr.x + Math.cos(fr.hopYaw) * FROG_HOP_DIST * fr.hopProgress;
        const hopZ = fr.z + Math.sin(fr.hopYaw) * FROG_HOP_DIST * fr.hopProgress;
        const hopH = getTerrainHeight(hopX, hopZ);
        const hopY = hopH + 0.05 + Math.sin(fr.hopProgress * Math.PI) * FROG_HOP_HEIGHT;

        tempMat.identity();
        tempMat.makeRotationY(fr.hopYaw);
        tempMat.scale(fr.s, fr.s, fr.s);
        tempMat.setPosition(hopX, hopY, hopZ);
        frogInstanced.setMatrixAt(i, tempMat);

        if (fr.hopProgress >= 1.0) {
          fr.x = hopX;
          fr.z = hopZ;
          fr.hopProgress = 0;
          fr.pauseTimer = rand() * (FROG_PAUSE_MAX - FROG_PAUSE_MIN) + FROG_PAUSE_MIN;
          fr.hopYaw = (fr.hopYaw + (rand() - 0.5) * 1.0) % (Math.PI * 2);
        }
      }
    }
    frogInstanced.instanceMatrix.needsUpdate = true;
  }

  return {
    fishInstanced,
    frogInstanced,
    updateEntities
  };
}
