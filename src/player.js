import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { clamp, solidColliders } from './world.js';

export function createPlayer({
  camera,
  domElement,
  getTerrainHeight,
  dockWidth,
  dockStartZ,
  dockEndZ,
  dockY,
  colliders = solidColliders
}) {
  const controls = new PointerLockControls(camera, domElement);
  const SENS_STORAGE_KEY = 'lakeside_sensitivity';
  const savedSens = parseFloat(localStorage.getItem(SENS_STORAGE_KEY));
  let sensitivity = Number.isFinite(savedSens) ? clamp(savedSens, 0.2, 2.0) : 1.0;
  controls.pointerSpeed = sensitivity;

  function setSensitivity(val) {
    sensitivity = clamp(val, 0.2, 2.0);
    controls.pointerSpeed = sensitivity;
    try {
      localStorage.setItem(SENS_STORAGE_KEY, sensitivity.toFixed(2));
    } catch (_) {
      // Ignore storage quota / privacy mode errors
    }
    return sensitivity;
  }
  const EYE_HEIGHT = 1.62;
  const WALK_SPEED = 4.4;
  const SPRINT_SPEED = 7.8;
  const FLY_SPEED = 18.0;
  const FLY_VERT_SPEED = 12.0;
  const PLAYER_RADIUS = 0.42;
  const JUMP_VEL = 6.2;
  const GRAVITY = 18.0;
  const DEEP_WATER_Y = -0.5;

  const keys = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    sprint: false,
    ascend: false,
    descend: false
  };

  let vy = 0;
  let grounded = true;
  let bobPhase = 0;
  let inBoat = false;
  let flyMode = false;
  let sprintAllowed = () => true;
  const flyBadgeEl = document.getElementById('flyIndicator');
  const flyForward = new THREE.Vector3();
  const flyRight = new THREE.Vector3();

  // Starting position at the end of the wooden dock facing the lake (-Z)
  function resetToDock() {
    camera.position.set(0, dockY + 0.03 + EYE_HEIGHT, 5.15);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(-0.11, 0, 0);
    vy = 0;
    grounded = true;
  }

  resetToDock();

  function isOnDock(x, z) {
    return (
      Math.abs(x) <= dockWidth * 0.5 + 0.08 &&
      z >= dockEndZ - 0.08 &&
      z <= dockStartZ + 0.25
    );
  }

  function getWalkSurfaceY(x, z) {
    const th = getTerrainHeight(x, z);
    if (isOnDock(x, z)) {
      return Math.max(th, dockY + 0.03);
    }
    return th;
  }

  function isWalkable(x, z) {
    if (Math.abs(x) > 158 || z < -188 || z > 108) return false;
    if (isOnDock(x, z)) return true;
    return getTerrainHeight(x, z) >= DEEP_WATER_Y;
  }

  // Click canvas to enter Pointer Lock (subsequent clicks drive fishing)
  domElement.addEventListener('click', () => {
    if (!controls.isLocked) {
      controls.lock();
    }
  });

  window.addEventListener('keydown', (e) => {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.forward = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        keys.backward = true;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        keys.left = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        keys.right = true;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.sprint = true;
        keys.descend = true;
        break;
      case 'ControlLeft':
      case 'ControlRight':
      case 'KeyC':
        keys.descend = true;
        break;
      case 'Space':
        keys.ascend = true;
        if (!inBoat && !flyMode && grounded) {
          vy = JUMP_VEL;
          grounded = false;
        }
        e.preventDefault();
        break;
      case 'KeyF':
        if (!e.repeat && !inBoat) {
          flyMode = !flyMode;
          vy = 0;
          grounded = false;
          if (flyBadgeEl) {
            flyBadgeEl.style.display = flyMode ? 'inline-block' : 'none';
          }
        }
        break;
      case 'KeyR':
        if (!inBoat) resetToDock();
        break;
    }
  });

  window.addEventListener('keyup', (e) => {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        keys.backward = false;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        keys.left = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        keys.right = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.sprint = false;
        keys.descend = false;
        break;
      case 'ControlLeft':
      case 'ControlRight':
      case 'KeyC':
        keys.descend = false;
        break;
      case 'Space':
        keys.ascend = false;
        break;
    }
  });

  function resolveSolidColliders() {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = camera.position.x - c.x;
      const dz = camera.position.z - c.z;
      const minDist = PLAYER_RADIUS + c.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-5 ? dx / dist : 1;
        const nz = dist > 1e-5 ? dz / dist : 0;
        const pushX = c.x + nx * minDist;
        const pushZ = c.z + nz * minDist;
        if (isWalkable(pushX, pushZ)) {
          camera.position.x = pushX;
          camera.position.z = pushZ;
        }
      }
    }
  }

  function updatePlayer(dt, t) {
    // Gentle pitch clamp when pointer locked so player doesn't flip upside down
    camera.rotation.x = clamp(camera.rotation.x, -1.35, 1.35);
    if (inBoat) return;

    const moveF = (keys.forward ? 1 : 0) - (keys.backward ? 1 : 0);
    const moveR = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    const isMoving = moveF !== 0 || moveR !== 0;

    if (flyMode) {
      if (isMoving) {
        const len = Math.hypot(moveF, moveR);
        const nf = moveF / len;
        const nr = moveR / len;
        camera.getWorldDirection(flyForward).normalize();
        flyRight.crossVectors(flyForward, camera.up).normalize();
        camera.position.addScaledVector(flyForward, nf * FLY_SPEED * dt);
        camera.position.addScaledVector(flyRight, nr * FLY_SPEED * dt);
      }
      const moveY = (keys.ascend ? 1 : 0) - (keys.descend ? 1 : 0);
      if (moveY !== 0) {
        camera.position.y += moveY * FLY_VERT_SPEED * dt;
      }
      camera.position.x = clamp(camera.position.x, -165, 165);
      camera.position.z = clamp(camera.position.z, -195, 115);
      const minFlyY = Math.max(0.45, getWalkSurfaceY(camera.position.x, camera.position.z) + 0.65);
      if (camera.position.y < minFlyY) camera.position.y = minFlyY;
      return;
    }

    const sprinting = isMoving && keys.sprint && sprintAllowed();

    if (isMoving) {
      const speed = sprinting ? SPRINT_SPEED : WALK_SPEED;
      const len = Math.hypot(moveF, moveR);
      const nf = moveF / len;
      const nr = moveR / len;

      // Compute horizontal forward & right from camera yaw
      const prevX = camera.position.x;
      const prevZ = camera.position.z;

      const sinY = Math.sin(camera.rotation.y);
      const cosY = Math.cos(camera.rotation.y);

      const dx = (-sinY * nf + cosY * nr) * speed * dt;
      const dz = (-cosY * nf - sinY * nr) * speed * dt;

      // Axis-separated sliding collision against deep water & island bounds
      const tryX = prevX + dx;
      const tryZ = prevZ + dz;
      if (isWalkable(tryX, prevZ)) {
        camera.position.x = tryX;
      }
      if (isWalkable(camera.position.x, tryZ)) {
        camera.position.z = tryZ;
      }

      // Circle-vs-circle push-out collision against trees & boulders
      resolveSolidColliders();

      if (grounded) {
        bobPhase += dt * (sprinting ? 11.5 : 7.8);
      }
    }

    // Ground following + jump gravity
    const groundY = getWalkSurfaceY(camera.position.x, camera.position.z);
    const targetFootY = groundY;
    let currentFootY = camera.position.y - EYE_HEIGHT;

    if (!grounded || currentFootY > targetFootY + 0.05) {
      vy -= GRAVITY * dt;
      currentFootY += vy * dt;
      if (currentFootY <= targetFootY) {
        currentFootY = targetFootY;
        vy = 0;
        grounded = true;
      }
    } else {
      // Smoothly follow slopes and dock deck step
      const stepAlpha = 1 - Math.exp(-dt * 16);
      currentFootY += (targetFootY - currentFootY) * stepAlpha;
      vy = 0;
      grounded = true;
    }

    const headBob = grounded
      ? (isMoving ? Math.sin(bobPhase) * (sprinting ? 0.045 : 0.028) : Math.sin(t * 0.85) * 0.006)
      : 0;

    camera.position.y = currentFootY + EYE_HEIGHT + headBob;
  }

  return {
    controls,
    isLocked: () => controls.isLocked,
    isSprinting: () => !inBoat && !flyMode && keys.sprint && (keys.forward || keys.backward || keys.left || keys.right) && sprintAllowed(),
    isFlying: () => flyMode,
    getKeys: () => keys,
    setInBoat: (val) => { inBoat = val; },
    setSprintAllowed: (fn) => { sprintAllowed = fn; },
    getSensitivity: () => sensitivity,
    setSensitivity,
    updatePlayer,
    resetToDock
  };
}
