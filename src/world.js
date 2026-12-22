import * as THREE from 'three';

// -------------------------------------------------------------------------
// Deterministic PRNG & 2D Value Noise / fBM helpers
// -------------------------------------------------------------------------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2D(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

export function valueNoise(x, y, seed = 1, periodX = 0, periodY = 0) {
  let x0 = Math.floor(x);
  let y0 = Math.floor(y);
  const fx = smoothstep(x - x0);
  const fy = smoothstep(y - y0);
  let x1 = x0 + 1;
  let y1 = y0 + 1;

  if (periodX > 0) {
    x0 = ((x0 % periodX) + periodX) % periodX;
    x1 = ((x1 % periodX) + periodX) % periodX;
  }
  if (periodY > 0) {
    y0 = ((y0 % periodY) + periodY) % periodY;
    y1 = ((y1 % periodY) + periodY) % periodY;
  }

  const v00 = hash2D(x0, y0, seed);
  const v10 = hash2D(x1, y0, seed);
  const v01 = hash2D(x0, y1, seed);
  const v11 = hash2D(x1, y1, seed);

  const i1 = v00 + (v10 - v00) * fx;
  const i2 = v01 + (v11 - v01) * fx;
  return i1 + (i2 - i1) * fy;
}

export function fbm(x, y, octaves = 4, seed = 1, periodX = 0, periodY = 0) {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise(x * freq, y * freq, seed + i * 19, periodX * freq, periodY * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return value / norm;
}

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function configureTexture(canvas, { isColor = false, repeatX = 1, repeatY = 1, maxAniso = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const solidColliders = [];
export const harvestables = [];

export function removeHarvestableAt(x, z, type) {
  let foundIdx = -1;
  let foundDist = 99999;
  for (let i = 0; i < harvestables.length; i++) {
    const h = harvestables[i];
    if (h.type !== type) continue;
    const d = Math.hypot(h.x - x, h.z - z);
    if (d < foundDist && d < h.radius + 0.5) {
      foundDist = d;
      foundIdx = i;
    }
  }
  if (foundIdx === -1) return false;
  const h = harvestables[foundIdx];

  // Remove mesh from scene
  if (h.mesh) scene.remove(h.mesh);
  if (h.instancedMesh && h.instanceIndex !== undefined) {
    // For instanced meshes, we can't easily remove one instance; mark matrix as zero
    const dummy = new THREE.Object3D();
    dummy.position.set(0, -9999, 0);
    dummy.updateMatrix();
    h.instancedMesh.setMatrixAt(h.instanceIndex, dummy.matrix);
    h.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  // Remove collider
  const colliderIdx = solidColliders.findIndex(c => c.x === h.x && c.z === h.z && c.radius === h.radius);
  if (colliderIdx !== -1) solidColliders.splice(colliderIdx, 1);

  harvestables.splice(foundIdx, 1);
  return true;
}

export function createWorld(scene, maxAniso) {
  solidColliders.length = 0;
  // -------------------------------------------------------------------------
  // Procedural PBR Textures (Diffuse, Roughness, Bump)
  // -------------------------------------------------------------------------

  // 1. Weathered Dock Planks
  function createDockPlankTextures() {
    const size = 512;
    const diffC = makeCanvas(size, size);
    const roughC = makeCanvas(size, size);
    const bumpC = makeCanvas(size, size);

    const dCtx = diffC.getContext('2d');
    const rCtx = roughC.getContext('2d');
    const bCtx = bumpC.getContext('2d');

    const dImg = dCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);

    const planks = 4;
    const plankH = size / planks;
    const rand = mulberry32(101);

    const plankMeta = [];
    for (let i = 0; i < planks; i++) {
      plankMeta.push({
        tone: (rand() - 0.5) * 28,
        warmth: (rand() - 0.5) * 14,
        grainShift: rand() * 50,
        knots: Array.from({ length: Math.floor(rand() * 2) + 1 }, () => ({
          u: rand() * size,
          v: (i + 0.25 + rand() * 0.5) * plankH,
          rx: 12 + rand() * 18,
          ry: 5 + rand() * 7
        }))
      });
    }

    for (let y = 0; y < size; y++) {
      const pIdx = Math.min(planks - 1, Math.floor(y / plankH));
      const localY = y - pIdx * plankH;
      const meta = plankMeta[pIdx];
      const seamDist = Math.min(localY, plankH - 1 - localY);

      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const u = x / size;
        const v = y / size;

        // Elongated horizontal wood grain
        const warp = fbm(u * 6 + meta.grainShift, v * 12, 3, 21, 6, 12) * 0.35;
        const grain = Math.sin((localY * 0.48) + warp * 14.0) * 0.5 + 0.5;
        const fine = fbm(u * 26 + meta.grainShift, v * 110, 3, 47, 26, 0);
        const weather = fbm(u * 4 + pIdx * 3.1, v * 4, 4, 83, 4, 4);

        // Knot distortion
        let knotFactor = 0;
        for (const k of meta.knots) {
          let dx = x - k.u;
          if (dx > size * 0.5) dx -= size;
          if (dx < -size * 0.5) dx += size;
          const dy = y - k.v;
          const d = Math.sqrt((dx / k.rx) ** 2 + (dy / k.ry) ** 2);
          if (d < 1.35) {
            const ring = Math.sin(d * 10.5) * 0.5 + 0.5;
            knotFactor = Math.max(knotFactor, (1 - d / 1.35) * (0.55 + ring * 0.45));
          }
        }

        // Base silver-brown weathered timber
        let r = 114 + meta.tone + meta.warmth;
        let g = 100 + meta.tone * 0.92;
        let b = 85 + meta.tone * 0.85 - meta.warmth * 0.5;

        const fiberMod = (grain - 0.5) * 20 + (fine - 0.5) * 22;
        const sunBleach = (weather - 0.5) * 34;
        r += fiberMod + sunBleach * 0.9;
        g += fiberMod + sunBleach * 0.95;
        b += fiberMod + sunBleach * 1.05;

        // Subtle greenish damp lichen along some plank edges
        const edgeDamp = seamDist < 12 ? (1 - seamDist / 12) * Math.max(0, weather - 0.35) : 0;
        r -= edgeDamp * 34 + knotFactor * 42;
        g -= edgeDamp * 14 + knotFactor * 38;
        b -= edgeDamp * 30 + knotFactor * 32;

        // Plank gap crevice
        let gap = 0;
        if (seamDist < 3) {
          gap = 1 - seamDist / 3;
          r *= (1 - gap * 0.72);
          g *= (1 - gap * 0.72);
          b *= (1 - gap * 0.72);
        }

        dImg.data[idx] = clamp(r, 0, 255);
        dImg.data[idx + 1] = clamp(g, 0, 255);
        dImg.data[idx + 2] = clamp(b, 0, 255);
        dImg.data[idx + 3] = 255;

        // Roughness: weathered wood is matte (175-235), damp seams slightly shinier
        const rough = clamp(188 + (fine - 0.5) * 35 + (weather - 0.5) * 30 - edgeDamp * 65 + knotFactor * 20 + gap * 40, 95, 250);
        rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rough;
        rImg.data[idx + 3] = 255;

        // Bump: grain grooves, knots, deep plank seams
        const bump = clamp(145 + (grain - 0.5) * 42 + (fine - 0.5) * 48 - knotFactor * 55 - gap * 135, 0, 255);
        bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bump;
        bImg.data[idx + 3] = 255;
      }
    }

    dCtx.putImageData(dImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);

    // Subtle rusted nail heads near plank edges
    for (let i = 0; i < planks; i++) {
      const yTop = i * plankH + 16;
      const yBot = (i + 1) * plankH - 16;
      const nailXs = [36, size - 36];
      for (const nx of nailXs) {
        for (const ny of [yTop, yBot]) {
          dCtx.fillStyle = 'rgba(48, 36, 30, 0.85)';
          dCtx.beginPath();
          dCtx.arc(nx, ny, 3.6, 0, Math.PI * 2);
          dCtx.fill();

          dCtx.fillStyle = 'rgba(92, 62, 46, 0.35)';
          dCtx.beginPath();
          dCtx.arc(nx, ny, 6.2, 0, Math.PI * 2);
          dCtx.fill();

          rCtx.fillStyle = 'rgb(130,130,130)';
          rCtx.beginPath();
          rCtx.arc(nx, ny, 3.8, 0, Math.PI * 2);
          rCtx.fill();

          bCtx.fillStyle = 'rgb(60,60,60)';
          bCtx.beginPath();
          bCtx.arc(nx, ny, 4.0, 0, Math.PI * 2);
          bCtx.fill();
        }
      }
    }

    return {
      map: configureTexture(diffC, { isColor: true, repeatX: 1, repeatY: 1, maxAniso }),
      roughnessMap: configureTexture(roughC, { isColor: false, repeatX: 1, repeatY: 1, maxAniso }),
      bumpMap: configureTexture(bumpC, { isColor: false, repeatX: 1, repeatY: 1, maxAniso })
    };
  }

  // 2. Mossy Shoreline Rocks
  function createMossyRockTextures() {
    const size = 512;
    const diffC = makeCanvas(size, size);
    const roughC = makeCanvas(size, size);
    const bumpC = makeCanvas(size, size);

    const dCtx = diffC.getContext('2d');
    const rCtx = roughC.getContext('2d');
    const bCtx = bumpC.getContext('2d');

    const dImg = dCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const u = x / size;
        const v = y / size;

        const base = fbm(u * 5, v * 5, 5, 201, 5, 5);
        const speckle = fbm(u * 24, v * 24, 3, 233, 24, 24);
        const cracksRaw = fbm(u * 7, v * 7, 4, 271, 7, 7);
        const crack = Math.pow(clamp(1 - Math.abs(cracksRaw - 0.5) * 14, 0, 1), 2.2);
        const mossNoise = fbm(u * 6 + 1.7, v * 6 + 3.4, 4, 311, 6, 6);
        const lichenNoise = fbm(u * 10 + 4.1, v * 10, 3, 353, 10, 10);

        // Granite/slate base color
        let r = 88 + base * 56 + (speckle - 0.5) * 32;
        let g = 90 + base * 54 + (speckle - 0.5) * 30;
        let b = 92 + base * 50 + (speckle - 0.5) * 28;

        // Crevice darkening
        r *= (1 - crack * 0.55);
        g *= (1 - crack * 0.55);
        b *= (1 - crack * 0.52);

        // Warm pale lichen flecks
        const lichenMask = clamp((lichenNoise - 0.64) * 4.5, 0, 0.75);
        r = r * (1 - lichenMask) + 148 * lichenMask;
        g = g * (1 - lichenMask) + 150 * lichenMask;
        b = b * (1 - lichenMask) + 124 * lichenMask;

        // Rich olive moss patches
        const mossMask = clamp((mossNoise - 0.48) * 3.8, 0, 1);
        const mr = 58 + speckle * 38;
        const mg = 86 + speckle * 46;
        const mb = 36 + speckle * 20;
        r = r * (1 - mossMask) + mr * mossMask;
        g = g * (1 - mossMask) + mg * mossMask;
        b = b * (1 - mossMask) + mb * mossMask;

        dImg.data[idx] = clamp(r, 0, 255);
        dImg.data[idx + 1] = clamp(g, 0, 255);
        dImg.data[idx + 2] = clamp(b, 0, 255);
        dImg.data[idx + 3] = 255;

        // Moss is very matte, bare rock is medium-rough
        const rough = clamp(150 + mossMask * 85 + crack * 55 + (speckle - 0.5) * 36, 95, 252);
        rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rough;
        rImg.data[idx + 3] = 255;

        // Bump combines rock strata, speckle, cracks, and soft mossy fluff
        const bump = clamp(120 + (base - 0.5) * 115 + (speckle - 0.5) * 58 + mossMask * 26 - crack * 110, 0, 255);
        bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bump;
        bImg.data[idx + 3] = 255;
      }
    }

    dCtx.putImageData(dImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);

    return {
      map: configureTexture(diffC, { isColor: true, repeatX: 2, repeatY: 2, maxAniso }),
      roughnessMap: configureTexture(roughC, { isColor: false, repeatX: 2, repeatY: 2, maxAniso }),
      bumpMap: configureTexture(bumpC, { isColor: false, repeatX: 2, repeatY: 2, maxAniso })
    };
  }

  // 3. Wet Sand / Shoreline Ground
  function createWetSandTextures() {
    const size = 512;
    const diffC = makeCanvas(size, size);
    const roughC = makeCanvas(size, size);
    const bumpC = makeCanvas(size, size);

    const dCtx = diffC.getContext('2d');
    const rCtx = roughC.getContext('2d');
    const bCtx = bumpC.getContext('2d');

    const dImg = dCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const u = x / size;
        const v = y / size;

        const macro = fbm(u * 6, v * 6, 4, 401, 6, 6);
        const grit = fbm(u * 40, v * 40, 3, 439, 40, 40);
        const pebbleNoise = hash2D(x, y, 479);
        const wetPatch = clamp((fbm(u * 5 + 2.3, v * 5 + 1.1, 3, 503, 5, 5) - 0.36) * 2.2, 0, 1);

        // Subtle wave-washed sand ripples
        const rippleWarp = fbm(u * 4, v * 4, 2, 521, 4, 4) * 1.4;
        const ripple = Math.sin((u * 10 + rippleWarp) * Math.PI * 2) * 0.5 + 0.5;

        // Rich damp sand color with tiny quartz/pebble variation
        let r = 132 + (macro - 0.5) * 34 + (grit - 0.5) * 24;
        let g = 114 + (macro - 0.5) * 30 + (grit - 0.5) * 22;
        let b = 88 + (macro - 0.5) * 26 + (grit - 0.5) * 20;

        if (pebbleNoise > 0.985) {
          const pTone = 72 + (pebbleNoise - 0.985) * 5200;
          r = pTone;
          g = pTone * 0.96;
          b = pTone * 0.9;
        }

        // Wet patches darken and saturate the sand
        const darken = 1 - wetPatch * 0.28;
        r *= darken;
        g *= darken * 0.98;
        b *= darken * 0.95;

        // Ripple crest highlight
        r += (ripple - 0.5) * 10;
        g += (ripple - 0.5) * 9;
        b += (ripple - 0.5) * 7;

        dImg.data[idx] = clamp(r, 0, 255);
        dImg.data[idx + 1] = clamp(g, 0, 255);
        dImg.data[idx + 2] = clamp(b, 0, 255);
        dImg.data[idx + 3] = 255;

        // Wet sand has glossy damp sheen (low roughness in wet patches)
        const rough = clamp(210 - wetPatch * 135 + (grit - 0.5) * 30, 52, 238);
        rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rough;
        rImg.data[idx + 3] = 255;

        const bump = clamp(128 + (ripple - 0.5) * 62 + (grit - 0.5) * 45 + (pebbleNoise > 0.985 ? 55 : 0), 0, 255);
        bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bump;
        bImg.data[idx + 3] = 255;
      }
    }

    dCtx.putImageData(dImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);

    return {
      map: configureTexture(diffC, { isColor: true, repeatX: 16, repeatY: 16, maxAniso }),
      roughnessMap: configureTexture(roughC, { isColor: false, repeatX: 16, repeatY: 16, maxAniso }),
      bumpMap: configureTexture(bumpC, { isColor: false, repeatX: 16, repeatY: 16, maxAniso })
    };
  }

  // -------------------------------------------------------------------------
  // Alpha-Masked Foliage RGBA Canvas Textures (alphaTest: 0.5)
  // -------------------------------------------------------------------------

  // 1. Shoreline Reeds / Cattails
  function createReedTexture() {
    const w = 256;
    const h = 512;
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const rand = mulberry32(701);

    // Draw slender arched reed blades
    const bladeCount = 14;
    for (let i = 0; i < bladeCount; i++) {
      const baseX = w * 0.5 + (rand() - 0.5) * 86;
      const height = h * (0.48 + rand() * 0.45);
      const lean = (rand() - 0.5) * 95;
      const width = 6 + rand() * 7;

      const grad = ctx.createLinearGradient(baseX, h, baseX + lean, h - height);
      const gBase = 68 + Math.floor(rand() * 22);
      const gTip = 132 + Math.floor(rand() * 32);
      grad.addColorStop(0, `rgb(42, ${gBase}, 30)`);
      grad.addColorStop(0.55, `rgb(84, ${gBase + 40}, 42)`);
      grad.addColorStop(1, `rgb(142, ${gTip}, 66)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(baseX - width * 0.5, h);
      ctx.quadraticCurveTo(
        baseX + lean * 0.35 - width * 0.3,
        h - height * 0.58,
        baseX + lean,
        h - height
      );
      ctx.quadraticCurveTo(
        baseX + lean * 0.35 + width * 0.45,
        h - height * 0.54,
        baseX + width * 0.5,
        h
      );
      ctx.closePath();
      ctx.fill();
    }

    // Draw 3 cattail stalks with dark brown cylindrical heads
    const cattails = [
      { x: w * 0.34, top: h * 0.16, lean: -22 },
      { x: w * 0.54, top: h * 0.08, lean: 14 },
      { x: w * 0.68, top: h * 0.22, lean: 26 }
    ];
    for (const ct of cattails) {
      const endX = ct.x + ct.lean;
      ctx.strokeStyle = '#5c7238';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ct.x, h);
      ctx.quadraticCurveTo(ct.x + ct.lean * 0.3, h * 0.55, endX, ct.top);
      ctx.stroke();

      // Cattail spike tip
      ctx.strokeStyle = '#b99f68';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(endX, ct.top + 38);
      ctx.lineTo(endX + ct.lean * 0.12, ct.top - 10);
      ctx.stroke();

      // Velvet dark brown head
      ctx.fillStyle = '#4f321e';
      ctx.beginPath();
      ctx.roundRect(endX - 9, ct.top + 28, 18, 66, 8);
      ctx.fill();

      // Subtle highlight edge
      ctx.fillStyle = '#734b2f';
      ctx.beginPath();
      ctx.roundRect(endX - 5, ct.top + 32, 6, 56, 4);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    tex.needsUpdate = true;
    return tex;
  }

  // 2. Tall Shoreline Grass
  function createGrassTexture() {
    const w = 256;
    const h = 256;
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const rand = mulberry32(809);
    const blades = 26;
    for (let i = 0; i < blades; i++) {
      const baseX = w * 0.5 + (rand() - 0.5) * 145;
      const height = h * (0.42 + rand() * 0.54);
      const lean = (baseX - w * 0.5) * 0.55 + (rand() - 0.5) * 58;
      const bw = 6 + rand() * 9;

      const grad = ctx.createLinearGradient(baseX, h, baseX + lean, h - height);
      const warm = rand() > 0.65;
      grad.addColorStop(0, '#2e4522');
      grad.addColorStop(0.5, warm ? '#607a32' : '#4a6b2d');
      grad.addColorStop(1, warm ? '#b4b25c' : '#89a34c');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(baseX - bw * 0.5, h);
      ctx.quadraticCurveTo(baseX + lean * 0.45 - bw * 0.2, h - height * 0.55, baseX + lean, h - height);
      ctx.quadraticCurveTo(baseX + lean * 0.45 + bw * 0.35, h - height * 0.55, baseX + bw * 0.5, h);
      ctx.closePath();
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    tex.needsUpdate = true;
    return tex;
  }

  // 3. Tropical Palm Tree Card (curved ringed trunk + feathered palm fronds)
  function createPalmTexture() {
    const w = 256;
    const h = 512;
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const rand = mulberry32(911);

    // Slightly curved ringed palm trunk
    const baseX = w * 0.5;
    const topX = w * 0.52;
    const topY = h * 0.25;
    ctx.strokeStyle = '#6a5540';
    ctx.lineCap = 'round';
    for (let y = h; y > topY; y -= 6) {
      const t = 1 - (y - topY) / (h - topY);
      const x = baseX + Math.sin(t * 2.2) * 10 + (topX - baseX) * t;
      const rad = 11 - t * 5;
      ctx.fillStyle = (Math.floor(y / 12) % 2 === 0) ? '#6e5741' : '#574432';
      ctx.beginPath();
      ctx.ellipse(x, y, rad, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Radiating feathered palm fronds
    const fronds = 11;
    for (let f = 0; f < fronds; f++) {
      const ang = -Math.PI * 0.96 + (f / (fronds - 1)) * Math.PI * 1.92 + (rand() - 0.5) * 0.15;
      const reach = 72 + rand() * 44;
      const droop = 34 + Math.abs(Math.cos(ang)) * 38 + rand() * 18;
      const tipX = topX + Math.cos(ang) * reach;
      const tipY = topY + Math.sin(ang) * reach * 0.55 + droop;

      // Central frond stem
      ctx.strokeStyle = '#4e732f';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.quadraticCurveTo(topX + Math.cos(ang) * reach * 0.55, topY - 18, tipX, tipY);
      ctx.stroke();

      // Leaflets along frond
      const leaflets = 18;
      for (let l = 2; l < leaflets; l++) {
        const u = l / leaflets;
        const lx = (1 - u) * (1 - u) * topX + 2 * (1 - u) * u * (topX + Math.cos(ang) * reach * 0.55) + u * u * tipX;
        const ly = (1 - u) * (1 - u) * topY + 2 * (1 - u) * u * (topY - 18) + u * u * tipY;
        const lLen = (1 - Math.abs(u - 0.45)) * 28 + 6;
        const g = 88 + Math.floor(rand() * 48 + (1 - u) * 20);
        ctx.fillStyle = `rgb(${44 + Math.floor(rand() * 22)}, ${g}, ${30 + Math.floor(rand() * 16)})`;
        ctx.beginPath();
        ctx.ellipse(lx, ly + lLen * 0.35, 3.6, lLen * 0.52, (Math.cos(ang) >= 0 ? 0.28 : -0.28), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    tex.needsUpdate = true;
    return tex;
  }

  // 4. Broadleaf Tropical Jungle Canopy Tree Card
  function createJungleTreeTexture() {
    const w = 256;
    const h = 512;
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const rand = mulberry32(1031);

    // Buttress trunk + upper limbs
    ctx.fillStyle = '#4f3e2e';
    ctx.beginPath();
    ctx.moveTo(w * 0.5 - 18, h);
    ctx.lineTo(w * 0.5 - 9, h * 0.32);
    ctx.lineTo(w * 0.5 + 9, h * 0.32);
    ctx.lineTo(w * 0.5 + 18, h);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#4f3e2e';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.42);
    ctx.lineTo(w * 0.28, h * 0.24);
    ctx.moveTo(w * 0.5, h * 0.38);
    ctx.lineTo(w * 0.72, h * 0.22);
    ctx.stroke();

    // Layered broadleaf foliage clouds
    for (let i = 0; i < 85; i++) {
      const ang = rand() * Math.PI * 2;
      const rx = Math.pow(rand(), 0.65) * 106;
      const ry = Math.pow(rand(), 0.65) * 92;
      const lx = w * 0.5 + Math.cos(ang) * rx;
      const ly = h * 0.25 + Math.sin(ang) * ry;
      const shade = ly < h * 0.24 ? 18 : 0;
      const g = 74 + shade + Math.floor(rand() * 44);
      ctx.fillStyle = `rgb(${36 + Math.floor(rand() * 24)}, ${g}, ${26 + Math.floor(rand() * 18)})`;
      ctx.beginPath();
      ctx.ellipse(lx, ly, 16 + rand() * 16, 11 + rand() * 12, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    tex.needsUpdate = true;
    return tex;
  }

  // 5. Wide Ground Fern Card
  function createFernTexture() {
    const w = 256;
    const h = 256;
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const rand = mulberry32(1151);
    const fronds = 9;
    for (let i = 0; i < fronds; i++) {
      const spread = ((i / (fronds - 1)) - 0.5) * 2.1;
      const len = h * (0.58 + (1 - Math.abs(spread) * 0.3) * 0.34);
      const tipX = w * 0.5 + spread * 112;
      const tipY = h - len;

      ctx.strokeStyle = '#3d5e28';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h);
      ctx.quadraticCurveTo(w * 0.5 + spread * 46, h - len * 0.65, tipX, tipY);
      ctx.stroke();

      for (let k = 2; k < 14; k++) {
        const u = k / 14;
        const px = (1 - u) * (1 - u) * (w * 0.5) + 2 * (1 - u) * u * (w * 0.5 + spread * 46) + u * u * tipX;
        const py = (1 - u) * (1 - u) * h + 2 * (1 - u) * u * (h - len * 0.65) + u * u * tipY;
        const pw = (1 - u * 0.7) * 18;
        const g = 88 + Math.floor(u * 42 + rand() * 24);
        ctx.fillStyle = `rgb(${44 + Math.floor(u * 20)}, ${g}, 32)`;
        ctx.beginPath();
        ctx.ellipse(px, py, pw, 4.5, spread * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    tex.needsUpdate = true;
    return tex;
  }

  // 6. Hanging Jungle Vine Curtain Card
  function createVineTexture() {
    const w = 128;
    const h = 256;
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const rand = mulberry32(1277);
    for (let s = 0; s < 5; s++) {
      const x0 = 18 + s * 22 + (rand() - 0.5) * 10;
      const len = h * (0.55 + rand() * 0.42);
      ctx.strokeStyle = '#3c5727';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.quadraticCurveTo(x0 + (rand() - 0.5) * 18, len * 0.5, x0 + (rand() - 0.5) * 14, len);
      ctx.stroke();

      for (let y = 12; y < len; y += 14) {
        const g = 82 + Math.floor(rand() * 44);
        ctx.fillStyle = `rgb(${40 + Math.floor(rand() * 22)}, ${g}, 30)`;
        ctx.beginPath();
        ctx.ellipse(x0 + (rand() - 0.5) * 12, y, 7 + rand() * 4, 4 + rand() * 3, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    tex.needsUpdate = true;
    return tex;
  }

  const dockTex = createDockPlankTextures();
  const rockTex = createMossyRockTextures();
  const sandTex = createWetSandTextures();
  const reedTex = createReedTexture();
  const grassTex = createGrassTexture();
  const palmTex = createPalmTexture();
  const jungleTreeTex = createJungleTreeTexture();
  const fernTex = createFernTexture();
  const vineTex = createVineTexture();

  // -------------------------------------------------------------------------
  // Sky Dome Gradient & Procedural Clouds (ShaderMaterial, reflected on water)
  // -------------------------------------------------------------------------
  const sunDirection = new THREE.Vector3(-0.46, 0.38, -0.80).normalize();

  const skyGeo = new THREE.SphereGeometry(320, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(0x3a6ea5) },
      uMidColor: { value: new THREE.Color(0x8bb2d4) },
      uHorizonColor: { value: new THREE.Color(0xdadfd8) },
      uGroundColor: { value: new THREE.Color(0x6b8899) },
      uSunDir: { value: sunDirection },
      uSunColor: { value: new THREE.Color(0xfff0cc) },
      uTime: { value: 0 }
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uTime;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbmCloud(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise2D(p);
          p *= 2.07;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;

        vec3 col;
        if (h >= 0.0) {
          float tMid = smoothstep(0.0, 0.34, h);
          float tTop = smoothstep(0.18, 0.92, h);
          col = mix(uHorizonColor, uMidColor, tMid);
          col = mix(col, uTopColor, tTop);
        } else {
          col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.25, h));
        }

        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float sunGlow = pow(sunDot, 12.0) * 0.25 + pow(sunDot, 120.0) * 0.42;
        float sunDisc = smoothstep(0.9988, 0.9995, sunDot) * 1.35;
        col += uSunColor * (sunGlow + sunDisc);

        // Soft natural cumulus clouds above the horizon
        if (h > 0.015) {
          vec2 cloudUv = dir.xz / (h + 0.16) * 0.65 + vec2(uTime * 0.0045, uTime * 0.0018);
          float cNoise = fbmCloud(cloudUv);
          float cMask = smoothstep(0.49, 0.78, cNoise) * smoothstep(0.015, 0.16, h);
          float sunLit = 0.78 + 0.22 * pow(sunDot, 3.0);
          vec3 cloudCol = mix(vec3(0.80, 0.85, 0.90), vec3(1.0, 0.97, 0.91), sunLit);
          col = mix(col, cloudCol, cMask * 0.72);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  scene.add(new THREE.Mesh(skyGeo, skyMat));

  // -------------------------------------------------------------------------
  // Lighting (Soft Shadows + Natural GI Hemisphere & Warm Dock Bounce)
  // -------------------------------------------------------------------------
  const hemiLight = new THREE.HemisphereLight(0xc2dcf2, 0x5c5340, 0.92);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffebd0, 2.2);
  sunLight.position.copy(sunDirection).multiplyScalar(78);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 180;
  const d = 38;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.035;
  scene.add(sunLight);

  // Subtle cool sky/water bounce from across the lake (GI fill)
  const fillLight = new THREE.DirectionalLight(0x96bad6, 0.45);
  fillLight.position.set(28, 16, 22);
  scene.add(fillLight);

  // Subtle cool moon / night ambient light opposite the sun
  const moonLight = new THREE.DirectionalLight(0x8cbaff, 0.0);
  moonLight.position.set(42, 34, 48);
  scene.add(moonLight);

  // -------------------------------------------------------------------------
  // Procedural Moon Mesh & Cool Atmosphere Glow
  // -------------------------------------------------------------------------
  function createMoonTexture() {
    const size = 256;
    const c = makeCanvas(size, size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n1 = fbm(u * 5.0, v * 5.0, 4, 1337);
        const n2 = fbm(u * 12.0 + 3.2, v * 12.0 + 1.7, 3, 2049);
        const maria = n1 * 0.7 + n2 * 0.3;

        const base = 218 + Math.round(n1 * 32);
        const dark = clamp(Math.round(base - (1.0 - maria) * 60), 148, 255);

        const idx = (y * size + x) * 4;
        img.data[idx] = clamp(dark - 6, 0, 255);
        img.data[idx + 1] = clamp(dark + 6, 0, 255);
        img.data[idx + 2] = clamp(dark + 24, 0, 255);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    const r = mulberry32(777);
    ctx.fillStyle = 'rgba(240, 248, 255, 0.45)';
    for (let i = 0; i < 14; i++) {
      const cx = r() * size;
      const cy = r() * size;
      const rad = 4 + r() * 12;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(160, 190, 225, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 0.72, 0, Math.PI * 2);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function createMoonGlowTexture() {
    const s = 128;
    const c = makeCanvas(s, s);
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(s / 2, s / 2, 8, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(205, 230, 255, 0.75)');
    grad.addColorStop(0.25, 'rgba(150, 200, 255, 0.38)');
    grad.addColorStop(0.6, 'rgba(100, 165, 250, 0.12)');
    grad.addColorStop(1, 'rgba(60, 120, 220, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const moonGroup = new THREE.Group();
  const moonGeo = new THREE.SphereGeometry(9.2, 32, 24);
  const moonMat = new THREE.MeshBasicMaterial({
    map: createMoonTexture(),
    fog: false
  });
  const moonSphere = new THREE.Mesh(moonGeo, moonMat);
  moonGroup.add(moonSphere);

  const moonGlowGeo = new THREE.PlaneGeometry(42, 42);
  const moonGlowMat = new THREE.MeshBasicMaterial({
    map: createMoonGlowTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide
  });
  const moonGlow = new THREE.Mesh(moonGlowGeo, moonGlowMat);
  moonGroup.add(moonGlow);
  scene.add(moonGroup);

  // Warm ground/dock bounce light for natural global illumination feel
  const giBounceLight = new THREE.DirectionalLight(0xd9c2a3, 0.22);
  giBounceLight.position.set(-10, -4, 18);
  scene.add(giBounceLight);

  // -------------------------------------------------------------------------
  // Smooth Day/Night Cycle (20-minute real-time loop: 10m day / 10m night)
  // -------------------------------------------------------------------------
  const DAY_DURATION_SEC = 1200;
  let dayElapsed = (14.5 / 24) * DAY_DURATION_SEC; // Start at DAY 1 — 14:30
  const clockEl = document.getElementById('dayClock');
  let lastClockStr = '';
  let currentFogMult = 1.0;

  const TIME_KEYS = [
    { h: 0.0,  top: 0x0c162b, mid: 0x172844, hor: 0x243652, fog: 0x1f2e46, fogM: 1.25, sun: 0x82a8e8, sunI: 0.0,  moonI: 0.88, hemiS: 0x5a7ba8, hemiG: 0x4a6580, hemiI: 0.92 },
    { h: 5.5,  top: 0x223659, mid: 0x5c688a, hor: 0xd69a7c, fog: 0xc29584, fogM: 1.18, sun: 0xffaa70, sunI: 0.65, moonI: 0.28, hemiS: 0x929ac2, hemiG: 0x524238, hemiI: 0.64 },
    { h: 7.5,  top: 0x3b6ea3, mid: 0x89b0d1, hor: 0xded9cc, fog: 0xcfd6d4, fogM: 1.05, sun: 0xffdfb0, sunI: 1.75, moonI: 0.0,  hemiS: 0xbad6f0, hemiG: 0x695b45, hemiI: 0.90 },
    { h: 12.0, top: 0x356ca8, mid: 0x88b4d8, hor: 0xdce2dc, fog: 0xcfdde5, fogM: 1.00, sun: 0xffe9c6, sunI: 2.35, moonI: 0.0,  hemiS: 0xcae2f7, hemiG: 0x6e5c44, hemiI: 1.02 },
    { h: 16.5, top: 0x3d6796, mid: 0x8ea6be, hor: 0xe3cbb0, fog: 0xd8c8b6, fogM: 1.10, sun: 0xffca85, sunI: 1.95, moonI: 0.0,  hemiS: 0xc9cde0, hemiG: 0x69523c, hemiI: 0.90 },
    { h: 18.2, top: 0x2e456e, mid: 0x7c6f8c, hor: 0xdf9872, fog: 0xc7927e, fogM: 1.22, sun: 0xff985c, sunI: 0.85, moonI: 0.22, hemiS: 0x9987a8, hemiG: 0x4d3a30, hemiI: 0.64 },
    { h: 20.0, top: 0x14203a, mid: 0x263656, hor: 0x3e4964, fog: 0x2e3b52, fogM: 1.24, sun: 0x997aa3, sunI: 0.08, moonI: 0.68, hemiS: 0x5e799f, hemiG: 0x485d7a, hemiI: 0.82 },
    { h: 24.0, top: 0x0c162b, mid: 0x172844, hor: 0x243652, fog: 0x1f2e46, fogM: 1.25, sun: 0x82a8e8, sunI: 0.0,  moonI: 0.88, hemiS: 0x5a7ba8, hemiG: 0x4a6580, hemiI: 0.92 }
  ];

  const cTop = new THREE.Color();
  const cMid = new THREE.Color();
  const cHor = new THREE.Color();
  const cFog = new THREE.Color();
  const cSun = new THREE.Color();
  const cHemiS = new THREE.Color();
  const cHemiG = new THREE.Color();
  const cTmp = new THREE.Color();

  function getDayPhase(hour) {
    if (hour >= 5.0 && hour < 8.0) return 'DAWN';
    if (hour >= 8.0 && hour < 15.5) return 'NOON';
    if (hour >= 15.5 && hour < 18.0) return 'GOLDEN HOUR';
    if (hour >= 18.0 && hour < 20.0) return 'DUSK';
    return 'NIGHT';
  }

  function updateDayNight(dt) {
    dayElapsed += dt;
    const totalHours = (dayElapsed / DAY_DURATION_SEC) * 24;
    const dayNum = Math.floor(totalHours / 24) + 1;
    const hour = totalHours % 24;

    // Locate surrounding keyframes
    let k0 = TIME_KEYS[0];
    let k1 = TIME_KEYS[1];
    for (let i = 0; i < TIME_KEYS.length - 1; i++) {
      if (hour >= TIME_KEYS[i].h && hour <= TIME_KEYS[i + 1].h) {
        k0 = TIME_KEYS[i];
        k1 = TIME_KEYS[i + 1];
        break;
      }
    }
    const f = smoothstep(clamp((hour - k0.h) / Math.max(0.001, k1.h - k0.h), 0, 1));

    // Sun rotates along a smooth 24h arc (rises ~06:00, peaks 12:00, sets ~18:00)
    const sunAngle = ((hour - 6.0) / 24.0) * Math.PI * 2;
    const sy = Math.sin(sunAngle);
    sunDirection.set(
      Math.cos(sunAngle) * 0.72,
      sy,
      -0.54 - Math.cos(sunAngle) * 0.16
    ).normalize();
    sunLight.position.copy(sunDirection).multiplyScalar(78);

    // Moon sits opposite the sun and orbits the sky dome
    const moonDir = new THREE.Vector3().copy(sunDirection).negate().normalize();
    moonGroup.position.copy(moonDir).multiplyScalar(235);
    moonGroup.lookAt(0, 0, 0);
    moonGroup.visible = moonDir.y > -0.12;

    moonLight.position.copy(moonDir).multiplyScalar(82);
    moonLight.position.y = Math.max(20, moonLight.position.y);
    moonLight.color.setHex(0x8cbaff);

    // Interpolate sky dome gradient, fog, and light intensities
    cTop.setHex(k0.top).lerp(cTmp.setHex(k1.top), f);
    cMid.setHex(k0.mid).lerp(cTmp.setHex(k1.mid), f);
    cHor.setHex(k0.hor).lerp(cTmp.setHex(k1.hor), f);
    cFog.setHex(k0.fog).lerp(cTmp.setHex(k1.fog), f);
    cSun.setHex(k0.sun).lerp(cTmp.setHex(k1.sun), f);
    cHemiS.setHex(k0.hemiS).lerp(cTmp.setHex(k1.hemiS), f);
    cHemiG.setHex(k0.hemiG).lerp(cTmp.setHex(k1.hemiG), f);

    skyMat.uniforms.uTopColor.value.copy(cTop);
    skyMat.uniforms.uMidColor.value.copy(cMid);
    skyMat.uniforms.uHorizonColor.value.copy(cHor);
    skyMat.uniforms.uGroundColor.value.copy(cFog).multiplyScalar(0.72);
    skyMat.uniforms.uSunColor.value.copy(cSun);

    if (scene.fog) {
      scene.fog.color.copy(cFog);
    }
    currentFogMult = k0.fogM + (k1.fogM - k0.fogM) * f;

    const sunI = k0.sunI + (k1.sunI - k0.sunI) * f;
    const moonI = k0.moonI + (k1.moonI - k0.moonI) * f;
    const hemiI = k0.hemiI + (k1.hemiI - k0.hemiI) * f;

    sunLight.color.copy(cSun);
    sunLight.intensity = sunI;
    moonLight.intensity = moonI;
    hemiLight.color.copy(cHemiS);
    hemiLight.groundColor.copy(cHemiG);
    hemiLight.intensity = hemiI;
    const moonElev = Math.max(0, -sy);
    fillLight.intensity = 0.16 + Math.max(0, sy) * 0.32 + moonElev * 0.24;
    giBounceLight.intensity = 0.10 + Math.max(0, sy) * 0.16 + moonElev * 0.18;

    if (clockEl) {
      const hh = String(Math.floor(hour)).padStart(2, '0');
      const mm = String(Math.floor((hour % 1) * 60)).padStart(2, '0');
      const str = `DAY ${dayNum} — ${hh}:${mm} · ${getDayPhase(hour)}`;
      if (str !== lastClockStr) {
        clockEl.textContent = str;
        lastClockStr = str;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Lake Terrain & Expanded Jungle Island Cove with Hills & Mountain Peaks
  // -------------------------------------------------------------------------
  function getTerrainHeight(x, z) {
    // Domain warp: offset sampling by noise for an irregular, natural shoreline
    const warp = fbm(x * 0.02 + 100.0, z * 0.02 + 200.0, 3, 5000) * 8.0;
    const wx = x + warp * 0.5;
    const wz = z + warp * 0.5;

    // Distance from the open water center (ellipse centered ahead of the dock)
    const cx = wx * 0.80;
    const cz = (wz + 25) * 0.64;
    const dist = Math.sqrt(cx * cx + cz * cz);

    // Domain-warped shoreline contour noise for a sandy cove & organic bays
    const warp2 = fbm(wx * 0.05 + 50.0, wz * 0.05 + 100.0, 2, 7000) * 4.0;
    const contour =
      (fbm(wx * 0.032 + 5.2, wz * 0.032 + 3.1 + warp2, 3, 601) - 0.5) * 10.5 +
      (fbm(wx * 0.08, wz * 0.08 + warp2, 2, 613) - 0.5) * 2.5;

    const bankRadius = 30 + contour;
    const signed = dist - bankRadius;

    // Gently slope up behind the dock into the expanded jungle island clearing
    const nearShorePush = z > 10.5 ? (z - 10.5) * 0.24 : 0;

    let h;
    if (signed < 0) {
      // Smooth shallow cove floor dropping below y = 0 into the lake
      h = Math.max(-2.6, signed * 0.14);
    } else {
      // Rise smoothly from wet sand beach into a ~1.5x broader jungle island
      h = Math.pow(signed, 1.06) * 0.12 + Math.max(0, signed - 28) * 0.06;
    }

    // Rolling mid-island jungle hills
    if (signed > 3.5) {
      const hills = (fbm(x * 0.018 + 9.4, z * 0.018 + 1.8, 4, 631) - 0.22) * 15.0;
      h += Math.max(0, hills) * clamp((signed - 3.5) / 24, 0, 1);
    }

    // Ring of taller rocky peaks & mountains near the back/outer ridges
    if (dist > 62) {
      const ridgeNoise = fbm(x * 0.016 + 2.7, z * 0.016 + 7.3, 4, 677);
      const ridged = 1.0 - Math.abs(ridgeNoise * 2.0 - 1.0);
      const backWeight = z < -15 ? 1.25 : 0.85;
      const mFactor = clamp((dist - 62) / 38, 0, 1);
      h += Math.pow(ridged, 1.35) * 24.0 * mFactor * backWeight;
    }

    // Ensure near-dock flanking banks rise pleasantly into walkable sandy hills
    if (z > -4 && z < 28 && Math.abs(x) > 5.2) {
      const sideFactor = clamp((Math.abs(x) - 5.2) / 15, 0, 1);
      const zFactor = Math.sin(clamp((z + 4) / 32, 0, 1) * Math.PI);
      h = Math.max(h, sideFactor * sideFactor * zFactor * 2.75 - 0.08);
    }

    h = Math.max(h, nearShorePush - 0.45);

    // Keep water channel directly under the dock end clear
    if (Math.abs(x) < 3.6 && z < 9.5 && z > -20) {
      h = Math.min(h, -0.55);
    }

    return h;
  }

  // Keep alias for internal readability
  const terrainHeight = getTerrainHeight;

  const terrainGeo = new THREE.PlaneGeometry(340, 320, 160, 160);
  terrainGeo.rotateX(-Math.PI / 2);
  const tPos = terrainGeo.attributes.position;
  const tColors = new Float32Array(tPos.count * 3);
  const colorTmp = new THREE.Color();
  const cWetSand = new THREE.Color(0x665a48);
  const cDrySand = new THREE.Color(0xc2b290);
  const cJungleSoil = new THREE.Color(0x4c412e);
  const cMossGrass = new THREE.Color(0x4c6b34);
  const cHighMoss = new THREE.Color(0x3a5429);
  const cRockSlope = new THREE.Color(0x6e685f);
  const slopeEps = 1.4;

  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i) - 42; // Shift so expanded island & mountain ring frame the cove
    const h = terrainHeight(x, z);
    tPos.setZ(i, z);
    tPos.setY(i, h);

    // Compute terrain slope for rocky mountain cliff blending
    const dhdx = (terrainHeight(x + slopeEps, z) - terrainHeight(x - slopeEps, z)) / (2 * slopeEps);
    const dhdz = (terrainHeight(x, z + slopeEps) - terrainHeight(x, z - slopeEps)) / (2 * slopeEps);
    const slope = Math.hypot(dhdx, dhdz);

    // Smoothly blend: wet sand -> dry sand -> dark jungle soil / mossy grass -> rocky mountain slopes
    if (h < 0.08) {
      colorTmp.copy(cWetSand);
    } else if (h < 1.15) {
      colorTmp.copy(cWetSand).lerp(cDrySand, smoothstep(clamp((h - 0.08) / 1.07, 0, 1)));
    } else if (h < 4.5) {
      const soilMix = fbm(x * 0.09, z * 0.09, 2, 709);
      const midCol = cJungleSoil.clone().lerp(cMossGrass, clamp(soilMix * 1.35, 0, 1));
      colorTmp.copy(cDrySand).lerp(midCol, smoothstep(clamp((h - 1.15) / 2.2, 0, 1)));
    } else {
      colorTmp.copy(cMossGrass).lerp(cHighMoss, smoothstep(clamp((h - 4.5) / 7.0, 0, 1)));
    }

    // Blend rocky gray-brown mountain slopes on steep cliffs or high peaks
    const rockMask = clamp(
      Math.max((slope - 0.38) * 2.2, (h - 9.5) / 9.0),
      0,
      1
    );
    if (rockMask > 0.01) {
      colorTmp.lerp(cRockSlope, smoothstep(rockMask));
    }

    tColors[i * 3] = colorTmp.r;
    tColors[i * 3 + 1] = colorTmp.g;
    tColors[i * 3 + 2] = colorTmp.b;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(tColors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    map: sandTex.map,
    roughnessMap: sandTex.roughnessMap,
    bumpMap: sandTex.bumpMap,
    bumpScale: 0.14,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = true;
  terrain.castShadow = true;
  scene.add(terrain);

  // -------------------------------------------------------------------------
  // Wooden Fishing Dock (Weathered Planks, Stringers, Pilings, Rope & Cleat)
  // -------------------------------------------------------------------------
  const dockGroup = new THREE.Group();
  const dockWidth = 2.65;
  const dockStartZ = 15.8;
  const dockEndZ = 3.2;
  const dockY = 0.56;

  const plankMat = new THREE.MeshStandardMaterial({
    map: dockTex.map,
    roughnessMap: dockTex.roughnessMap,
    bumpMap: dockTex.bumpMap,
    bumpScale: 0.045,
    roughness: 0.88,
    metalness: 0.02
  });

  const pilingMat = new THREE.MeshStandardMaterial({
    map: dockTex.map,
    roughnessMap: dockTex.roughnessMap,
    bumpMap: dockTex.bumpMap,
    bumpScale: 0.06,
    color: 0xb7a796,
    roughness: 0.9,
    metalness: 0.02
  });

  // Individual weathered planks with tiny gaps & organic variation
  const dockRand = mulberry32(314);
  const plankDepth = 0.245;
  const plankThickness = 0.058;
  const plankGap = 0.018;
  const basePlankGeo = new THREE.BoxGeometry(dockWidth, plankThickness, plankDepth);

  for (let z = dockEndZ; z <= dockStartZ; z += plankDepth + plankGap) {
    const plank = new THREE.Mesh(basePlankGeo, plankMat);
    plank.position.set(
      (dockRand() - 0.5) * 0.035,
      dockY + (dockRand() - 0.5) * 0.008,
      z
    );
    plank.rotation.y = (dockRand() - 0.5) * 0.006;
    plank.rotation.z = (dockRand() - 0.5) * 0.005;
    plank.castShadow = true;
    plank.receiveShadow = true;
    dockGroup.add(plank);
  }

  // Longitudinal stringer beams under planks
  const dockLen = dockStartZ - dockEndZ + 0.35;
  const stringerGeo = new THREE.BoxGeometry(0.14, 0.19, dockLen);
  for (const sx of [-dockWidth * 0.42, 0, dockWidth * 0.42]) {
    const beam = new THREE.Mesh(stringerGeo, pilingMat);
    beam.position.set(sx, dockY - 0.12, (dockStartZ + dockEndZ) * 0.5);
    beam.castShadow = true;
    beam.receiveShadow = true;
    dockGroup.add(beam);
  }

  // Cross-beams near the front end
  const crossGeo = new THREE.BoxGeometry(dockWidth + 0.18, 0.14, 0.14);
  for (const cz of [dockEndZ + 0.05, dockEndZ + 2.4, dockEndZ + 5.0]) {
    const cross = new THREE.Mesh(crossGeo, pilingMat);
    cross.position.set(0, dockY - 0.18, cz);
    cross.castShadow = true;
    cross.receiveShadow = true;
    dockGroup.add(cross);
  }

  // Side low curb rails
  const curbGeo = new THREE.BoxGeometry(0.1, 0.065, dockLen - 0.25);
  for (const cx of [-dockWidth * 0.5 + 0.08, dockWidth * 0.5 - 0.08]) {
    const curb = new THREE.Mesh(curbGeo, pilingMat);
    curb.position.set(cx, dockY + 0.058, (dockStartZ + dockEndZ) * 0.5);
    curb.castShadow = true;
    curb.receiveShadow = true;
    dockGroup.add(curb);
  }

  // Vertical wooden pilings rising out of the lake
  const pilingGeo = new THREE.CylinderGeometry(0.115, 0.132, 3.05, 14);
  const pilingZs = [dockEndZ + 0.08, dockEndZ + 2.55, dockEndZ + 5.3, dockEndZ + 8.3, dockEndZ + 11.4];
  const pilingPositions = [];

  for (let i = 0; i < pilingZs.length; i++) {
    for (const side of [-1, 1]) {
      const px = side * (dockWidth * 0.5 + 0.05);
      const pz = pilingZs[i];
      const topExtra = i === 0 ? 0.34 : (dockRand() * 0.12 - 0.04);
      const post = new THREE.Mesh(pilingGeo, pilingMat);
      post.position.set(px, dockY - 0.62 + topExtra, pz);
      post.rotation.z = (dockRand() - 0.5) * 0.032;
      post.rotation.x = (dockRand() - 0.5) * 0.025;
      post.castShadow = true;
      post.receiveShadow = true;
      dockGroup.add(post);
      pilingPositions.push(post);

      // Dark wet algae/waterline collar around y = 0
      const wetBandGeo = new THREE.CylinderGeometry(0.134, 0.136, 0.32, 14);
      const wetBandMat = new THREE.MeshStandardMaterial({
        color: 0x3b4232,
        roughness: 0.38,
        metalness: 0.05
      });
      const wetBand = new THREE.Mesh(wetBandGeo, wetBandMat);
      wetBand.position.set(px, 0.06, pz);
      dockGroup.add(wetBand);
    }
  }

  // Iron mooring cleat on front-right edge of the dock
  const cleatMat = new THREE.MeshStandardMaterial({
    color: 0x2c3035,
    roughness: 0.52,
    metalness: 0.72
  });
  const cleatGroup = new THREE.Group();
  const cleatBase = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.028, 0.24), cleatMat);
  const cleatBar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.34, 8), cleatMat);
  cleatBar.rotation.x = Math.PI / 2;
  cleatBar.position.y = 0.068;
  const cleatStem = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.06, 0.12), cleatMat);
  cleatStem.position.y = 0.035;
  cleatGroup.add(cleatBase, cleatStem, cleatBar);
  cleatGroup.position.set(dockWidth * 0.5 - 0.22, dockY + 0.04, dockEndZ + 0.75);
  cleatGroup.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
  dockGroup.add(cleatGroup);

  // Coiled mooring rope resting near the front-left corner piling
  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0x9b8259,
    roughness: 0.94,
    metalness: 0.0
  });
  const ropeGroup = new THREE.Group();
  for (let r = 0; r < 3; r++) {
    const coil = new THREE.Mesh(
      new THREE.TorusGeometry(0.18 + r * 0.036, 0.019, 8, 22),
      ropeMat
    );
    coil.rotation.x = Math.PI / 2;
    coil.position.y = r * 0.024;
    coil.castShadow = true;
    coil.receiveShadow = true;
    ropeGroup.add(coil);
  }
  ropeGroup.position.set(-dockWidth * 0.5 + 0.42, dockY + 0.048, dockEndZ + 0.62);
  dockGroup.add(ropeGroup);

  // Rope wrap around front-left piling
  const wrapGroup = new THREE.Group();
  for (let w = 0; w < 3; w++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.132, 0.016, 7, 18),
      ropeMat
    );
    ring.rotation.x = Math.PI / 2 + 0.06;
    ring.position.y = dockY + 0.28 + w * 0.032;
    ring.castShadow = true;
    wrapGroup.add(ring);
  }
  wrapGroup.position.set(-dockWidth * 0.5 - 0.05, 0, dockEndZ + 0.08);
  dockGroup.add(wrapGroup);

  scene.add(dockGroup);

  // -------------------------------------------------------------------------
  // Mossy Shoreline Rocks (Displaced Organic Boulders)
  // -------------------------------------------------------------------------
  const rockMat = new THREE.MeshStandardMaterial({
    map: rockTex.map,
    roughnessMap: rockTex.roughnessMap,
    bumpMap: rockTex.bumpMap,
    bumpScale: 0.12,
    roughness: 0.85,
    metalness: 0.04
  });

  function createBoulderGeometry(radius, seed) {
    const geo = new THREE.IcosahedronGeometry(radius, 2);
    const pos = geo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = fbm(v.x * 1.15 + seed, v.y * 1.25 + seed * 0.7, 3, seed);
      const squash = 0.62 + 0.22 * (v.y < 0 ? 0.5 : 1);
      const scale = 0.72 + n * 0.56;
      pos.setXYZ(i, v.x * scale, v.y * scale * squash, v.z * scale * 1.08);
    }
    geo.computeVertexNormals();
    return geo;
  }

  const rockRand = mulberry32(555);
  const rockGeos = [
    createBoulderGeometry(0.9, 11),
    createBoulderGeometry(1.15, 29),
    createBoulderGeometry(0.75, 47),
    createBoulderGeometry(1.35, 73)
  ];

  const rockPlacements = [
    // Left near shoreline
    { x: -6.2, z: 3.8, s: 1.05 },
    { x: -7.4, z: 2.2, s: 0.82 },
    { x: -5.3, z: 1.2, s: 0.62 },
    { x: -9.8, z: -2.4, s: 1.25 },
    { x: -11.5, z: -5.1, s: 0.9 },
    { x: -14.2, z: -10.5, s: 1.55 },
    { x: -18.5, z: -18.0, s: 1.35 },
    // Right near shoreline
    { x: 5.8, z: 4.5, s: 0.95 },
    { x: 7.1, z: 2.7, s: 1.18 },
    { x: 5.1, z: 0.4, s: 0.58 },
    { x: 10.2, z: -3.2, s: 1.32 },
    { x: 12.6, z: -6.5, s: 0.85 },
    { x: 15.8, z: -12.8, s: 1.48 },
    { x: 20.5, z: -21.0, s: 1.4 }
  ];

  for (const rp of rockPlacements) {
    const geo = rockGeos[Math.floor(rockRand() * rockGeos.length)];
    const mesh = new THREE.Mesh(geo, rockMat);
    const groundY = terrainHeight(rp.x, rp.z);
    mesh.position.set(rp.x, Math.max(-0.22, groundY - 0.12), rp.z);
    mesh.scale.set(
      rp.s * (0.88 + rockRand() * 0.28),
      rp.s * (0.72 + rockRand() * 0.32),
      rp.s * (0.88 + rockRand() * 0.28)
    );
    mesh.rotation.set(
      (rockRand() - 0.5) * 0.3,
      rockRand() * Math.PI * 2,
      (rockRand() - 0.5) * 0.3
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    solidColliders.push({ x: rp.x, z: rp.z, radius: 0.62 * rp.s });
    harvestables.push({ type: 'rock', x: rp.x, z: rp.z, radius: 0.62 * rp.s, mesh });
  }

  // Extra scattered mossy boulders/rocks around the cove & mountain slopes (InstancedMesh)
  const instRockGeo = rockGeos[0];
  const instRockMatrices = [];
  const instRockColors = [];
  const rockDummy = new THREE.Object3D();
  const rockColorTmp = new THREE.Color();

  for (let i = 0; i < 120; i++) {
    const angle = rockRand() * Math.PI * 2;
    const rad = 25 + rockRand() * 68;
    const x = Math.cos(angle) * rad * 1.15;
    const z = Math.sin(angle) * rad * 1.08 - 16;
    if (Math.abs(x) < 4.5 && z > 1 && z < 20) continue;
    const h = terrainHeight(x, z);
    if (h > -0.6 && h < 16.0) {
      const s = 0.55 + rockRand() * 1.65;
      rockDummy.position.set(x, h - 0.10, z);
      rockDummy.rotation.set((rockRand() - 0.5) * 0.4, rockRand() * Math.PI * 2, (rockRand() - 0.5) * 0.4);
      rockDummy.scale.set(s * (0.85 + rockRand() * 0.3), s * (0.62 + rockRand() * 0.38), s * (0.85 + rockRand() * 0.3));
      rockDummy.updateMatrix();
      instRockMatrices.push(rockDummy.matrix.clone());

      rockColorTmp.setHSL(0.24 + (rockRand() - 0.5) * 0.08, 0.14 + rockRand() * 0.14, 0.72 + rockRand() * 0.24);
      instRockColors.push(rockColorTmp.clone());
      solidColliders.push({ x, z, radius: 0.62 * s });
    }
  }

  const rockInstanced = new THREE.InstancedMesh(instRockGeo, rockMat, instRockMatrices.length);
  rockInstanced.castShadow = true;
  rockInstanced.receiveShadow = true;
  for (let i = 0; i < instRockMatrices.length; i++) {
    rockInstanced.setMatrixAt(i, instRockMatrices[i]);
    rockInstanced.setColorAt(i, instRockColors[i]);
  }
  rockInstanced.instanceMatrix.needsUpdate = true;
  if (rockInstanced.instanceColor) rockInstanced.instanceColor.needsUpdate = true;
  scene.add(rockInstanced);

  // -------------------------------------------------------------------------
  // Alpha-Masked Foliage with Subtle Wind Sway (Reeds, Tall Grass, Pines)
  // -------------------------------------------------------------------------
  const swayItems = [];

  function createCrossedQuadGeometry(width, height, planes = 2) {
    const mergedPositions = [];
    const mergedNormals = [];
    const mergedUvs = [];
    const mergedIndices = [];

    const base = new THREE.PlaneGeometry(width, height, 1, 1);
    base.translate(0, height * 0.5, 0); // Pivot at root!

    for (let i = 0; i < planes; i++) {
      const g = base.clone();
      g.rotateY((i / planes) * Math.PI);
      const pAttr = g.attributes.position;
      const nAttr = g.attributes.normal;
      const uvAttr = g.attributes.uv;
      const offset = mergedPositions.length / 3;

      for (let k = 0; k < pAttr.count; k++) {
        mergedPositions.push(pAttr.getX(k), pAttr.getY(k), pAttr.getZ(k));
        mergedNormals.push(nAttr.getX(k), nAttr.getY(k), nAttr.getZ(k));
        mergedUvs.push(uvAttr.getX(k), uvAttr.getY(k));
      }
      for (let k = 0; k < g.index.count; k++) {
        mergedIndices.push(g.index.getX(k) + offset);
      }
      g.dispose();
    }
    base.dispose();

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(mergedPositions, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(mergedNormals, 3));
    out.setAttribute('uv', new THREE.Float32BufferAttribute(mergedUvs, 2));
    out.setIndex(mergedIndices);
    return out;
  }

  // 1. Shoreline Reeds (InstancedMesh with subtle wind sway & HSL tint variation)
  const reedGeo = createCrossedQuadGeometry(1.15, 2.05, 2);
  const reedMat = new THREE.MeshStandardMaterial({
    map: reedTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0.0
  });

  const foliageRand = mulberry32(999);
  const dummy = new THREE.Object3D();
  const tintTmp = new THREE.Color();

  const reedClusters = [
    // Flanking left shoreline & dock edge
    { x: -3.2, z: 2.2, count: 6, spread: 1.5 },
    { x: -4.6, z: 0.6, count: 10, spread: 2.2 },
    { x: -7.8, z: -1.8, count: 14, spread: 3.2 },
    { x: -11.5, z: -6.8, count: 16, spread: 4.0 },
    { x: -16.8, z: -14.5, count: 18, spread: 4.8 },
    // Flanking right shoreline & dock edge
    { x: 3.4, z: 2.6, count: 6, spread: 1.5 },
    { x: 5.0, z: 0.2, count: 12, spread: 2.4 },
    { x: 8.6, z: -2.6, count: 14, spread: 3.4 },
    { x: 13.0, z: -8.2, count: 16, spread: 4.2 },
    { x: 18.2, z: -16.5, count: 18, spread: 4.8 },
    // Far sandy cove reeds
    { x: -6.0, z: -48.0, count: 18, spread: 9.0 },
    { x: 8.0, z: -50.0, count: 18, spread: 9.0 },
    { x: -24.0, z: -34.0, count: 16, spread: 7.0 },
    { x: 24.0, z: -34.0, count: 16, spread: 7.0 }
  ];

  const reedData = [];
  for (const c of reedClusters) {
    for (let i = 0; i < c.count; i++) {
      const x = c.x + (foliageRand() - 0.5) * c.spread;
      const z = c.z + (foliageRand() - 0.5) * c.spread;
      const h = getTerrainHeight(x, z);
      const y = Math.min(0.18, Math.max(-0.42, h - 0.05));
      const s = 0.72 + foliageRand() * 0.56;
      const sx = s * (0.85 + foliageRand() * 0.3);
      const sz = s * (0.85 + foliageRand() * 0.3);
      const ry = foliageRand() * Math.PI * 2;
      reedData.push({
        x, y, z, sx, sy: s, sz, ry,
        phase: foliageRand() * Math.PI * 2 + x * 0.25 + z * 0.18,
        speed: 1.15 + foliageRand() * 0.55,
        ampZ: 0.042 + foliageRand() * 0.032,
        ampX: 0.022 + foliageRand() * 0.018
      });
    }
  }

  const reedInstanced = new THREE.InstancedMesh(reedGeo, reedMat, reedData.length);
  reedInstanced.castShadow = true;
  reedInstanced.receiveShadow = true;
  for (let i = 0; i < reedData.length; i++) {
    const rd = reedData[i];
    dummy.position.set(rd.x, rd.y, rd.z);
    dummy.rotation.set(0, rd.ry, 0);
    dummy.scale.set(rd.sx, rd.sy, rd.sz);
    dummy.updateMatrix();
    reedInstanced.setMatrixAt(i, dummy.matrix);
    tintTmp.setHSL(0.24 + (foliageRand() - 0.5) * 0.06, 0.26 + foliageRand() * 0.18, 0.85 + (foliageRand() - 0.5) * 0.22);
    reedInstanced.setColorAt(i, tintTmp);
  }
  reedInstanced.instanceMatrix.needsUpdate = true;
  if (reedInstanced.instanceColor) reedInstanced.instanceColor.needsUpdate = true;
  scene.add(reedInstanced);

  // 2. Tall Shoreline Grass
  const grassGeo = createCrossedQuadGeometry(1.1, 0.92, 2);
  const grassMat = new THREE.MeshStandardMaterial({
    map: grassTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.9,
    metalness: 0.0
  });

  for (let i = 0; i < 125; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = -22 + foliageRand() * 34;
    const x = side * (6.2 + Math.max(0, -z * 0.65) + foliageRand() * 14);
    const y = terrainHeight(x, z);
    if (y < 0.08 || y > 3.6) continue;

    const mesh = new THREE.Mesh(grassGeo, grassMat);
    const s = 0.78 + foliageRand() * 0.75;
    mesh.position.set(x, y - 0.08, z);
    mesh.scale.set(s * (0.85 + foliageRand() * 0.4), s, s * (0.85 + foliageRand() * 0.4));
    mesh.rotation.y = foliageRand() * Math.PI * 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);

    swayItems.push({
      mesh,
      phase: foliageRand() * Math.PI * 2 + x * 0.3,
      speed: 1.45 + foliageRand() * 0.7,
      ampZ: 0.055 + foliageRand() * 0.038,
      ampX: 0.025 + foliageRand() * 0.022
    });
  }

  // 2b. Wide Ground Ferns (InstancedMesh carpeting jungle floor)
  const fernGeo = createCrossedQuadGeometry(2.15, 1.15, 2);
  const fernMat = new THREE.MeshStandardMaterial({
    map: fernTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.0
  });

  const fernMatrices = [];
  const fernColors = [];
  for (let i = 0; i < 380; i++) {
    const angle = foliageRand() * Math.PI * 2;
    const dist = 14 + foliageRand() * 78;
    const x = Math.cos(angle) * dist * 1.18;
    const z = Math.sin(angle) * dist * 1.06 - 14;
    if (Math.abs(x) < 4.8 && z > 1 && z < 24) continue;
    const y = getTerrainHeight(x, z);
    if (y < 0.65 || y > 11.5) continue;

    const s = 0.70 + foliageRand() * 0.85;
    dummy.position.set(x, y - 0.12, z);
    dummy.rotation.set((foliageRand() - 0.5) * 0.14, foliageRand() * Math.PI * 2, (foliageRand() - 0.5) * 0.14);
    dummy.scale.set(s * (0.9 + foliageRand() * 0.35), s * (0.8 + foliageRand() * 0.3), s * (0.9 + foliageRand() * 0.35));
    dummy.updateMatrix();
    fernMatrices.push(dummy.matrix.clone());

    tintTmp.setHSL(0.26 + (foliageRand() - 0.5) * 0.07, 0.32 + foliageRand() * 0.20, 0.82 + (foliageRand() - 0.5) * 0.24);
    fernColors.push(tintTmp.clone());
  }

  const fernInstanced = new THREE.InstancedMesh(fernGeo, fernMat, fernMatrices.length);
  fernInstanced.castShadow = true;
  fernInstanced.receiveShadow = true;
  for (let i = 0; i < fernMatrices.length; i++) {
    fernInstanced.setMatrixAt(i, fernMatrices[i]);
    fernInstanced.setColorAt(i, fernColors[i]);
  }
  fernInstanced.instanceMatrix.needsUpdate = true;
  if (fernInstanced.instanceColor) fernInstanced.instanceColor.needsUpdate = true;
  scene.add(fernInstanced);

  // 2c. Island Jungle Bushes (InstancedMesh with alpha-masked shrub texture)
  function createBushTexture() {
    const s = 128;
    const c = makeCanvas(s, s);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, s, s);
    const r = mulberry32(1618);
    for (let i = 0; i < 48; i++) {
      const lx = s * 0.5 + (r() - 0.5) * 92;
      const ly = s * 0.62 + (r() - 0.5) * 62;
      const g = 64 + Math.floor(r() * 48);
      ctx.fillStyle = `rgb(${34 + Math.floor(r() * 24)}, ${g}, ${26 + Math.floor(r() * 18)})`;
      ctx.beginPath();
      ctx.ellipse(lx, ly, 12 + r() * 10, 9 + r() * 8, (r() - 0.5) * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const bushGeo = createCrossedQuadGeometry(1.85, 1.45, 2);
  const bushMat = new THREE.MeshStandardMaterial({
    map: createBushTexture(),
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.90,
    metalness: 0.0
  });

  const bushMatrices = [];
  const bushColors = [];
  for (let i = 0; i < 300; i++) {
    const angle = foliageRand() * Math.PI * 2;
    const dist = 12 + foliageRand() * 82;
    const x = Math.cos(angle) * dist * 1.15;
    const z = Math.sin(angle) * dist * 1.05 - 12;
    if (Math.abs(x) < 4.5 && z > 1 && z < 24) continue;
    const y = getTerrainHeight(x, z);
    if (y < 0.45 || y > 13.5) continue;

    const s = 0.68 + foliageRand() * 0.9;
    dummy.position.set(x, y - 0.14, z);
    dummy.rotation.set(0, foliageRand() * Math.PI * 2, 0);
    dummy.scale.set(s * (0.9 + foliageRand() * 0.3), s * (0.75 + foliageRand() * 0.35), s * (0.9 + foliageRand() * 0.3));
    dummy.updateMatrix();
    bushMatrices.push(dummy.matrix.clone());

    tintTmp.setHSL(0.25 + (foliageRand() - 0.5) * 0.08, 0.28 + foliageRand() * 0.22, 0.84 + (foliageRand() - 0.5) * 0.24);
    bushColors.push(tintTmp.clone());
  }

  const bushInstanced = new THREE.InstancedMesh(bushGeo, bushMat, bushMatrices.length);
  bushInstanced.castShadow = true;
  bushInstanced.receiveShadow = true;
  for (let i = 0; i < bushMatrices.length; i++) {
    bushInstanced.setMatrixAt(i, bushMatrices[i]);
    bushInstanced.setColorAt(i, bushColors[i]);
  }
  bushInstanced.instanceMatrix.needsUpdate = true;
  if (bushInstanced.instanceColor) bushInstanced.instanceColor.needsUpdate = true;
  scene.add(bushInstanced);

  // 3. Tropical Jungle Canopy: Palms + Broadleaf Jungle Trees + Hanging Vines (InstancedMesh)
  const palmGeo = createCrossedQuadGeometry(7.8, 13.8, 2);
  const palmMat = new THREE.MeshStandardMaterial({
    map: palmTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0.0
  });

  const palmMatrices = [];
  const palmColors = [];
  for (let i = 0; i < 240; i++) {
    const angle = foliageRand() * Math.PI * 2;
    const dist = 28 + foliageRand() * 68;
    const x = Math.cos(angle) * dist * 1.18;
    const z = Math.sin(angle) * dist * 1.08 - 16;
    if (Math.abs(x) < 7.0 && z > 2 && z < 26) continue;
    const y = getTerrainHeight(x, z);
    if (y < 0.25 || y > 10.5) continue;

    const s = 0.72 + foliageRand() * 0.82;
    dummy.position.set(x, y - 0.35, z);
    dummy.rotation.set((foliageRand() - 0.5) * 0.08, foliageRand() * Math.PI * 2, (foliageRand() - 0.5) * 0.08);
    dummy.scale.set(s * (0.85 + foliageRand() * 0.25), s * (0.88 + foliageRand() * 0.35), s * (0.85 + foliageRand() * 0.25));
    dummy.updateMatrix();
    palmMatrices.push(dummy.matrix.clone());

    tintTmp.setHSL(0.25 + (foliageRand() - 0.5) * 0.06, 0.24 + foliageRand() * 0.18, 0.88 + (foliageRand() - 0.5) * 0.20);
    palmColors.push(tintTmp.clone());
    solidColliders.push({ x, z, radius: 0.42 * s });
    harvestables.push({ type: 'tree', x, z, radius: 0.42 * s });
  }

  const palmInstanced = new THREE.InstancedMesh(palmGeo, palmMat, palmMatrices.length);
  palmInstanced.castShadow = true;
  palmInstanced.receiveShadow = true;
  for (let i = 0; i < palmMatrices.length; i++) {
    palmInstanced.setMatrixAt(i, palmMatrices[i]);
    palmInstanced.setColorAt(i, palmColors[i]);
  }
  palmInstanced.instanceMatrix.needsUpdate = true;
  if (palmInstanced.instanceColor) palmInstanced.instanceColor.needsUpdate = true;
  scene.add(palmInstanced);

  const jungleGeo = createCrossedQuadGeometry(9.2, 15.2, 2);
  const jungleMat = new THREE.MeshStandardMaterial({
    map: jungleTreeTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.94,
    metalness: 0.0
  });

  const jungleMatrices = [];
  const jungleColors = [];
  const vineMatrices = [];
  const vineColors = [];

  for (let i = 0; i < 320; i++) {
    const angle = foliageRand() * Math.PI * 2;
    const dist = 34 + foliageRand() * 76;
    const x = Math.cos(angle) * dist * 1.18;
    const z = Math.sin(angle) * dist * 1.08 - 18;
    if (Math.abs(x) < 7.5 && z > 2 && z < 28) continue;
    const y = getTerrainHeight(x, z);
    if (y < 0.85 || y > 16.5) continue;

    const s = 0.78 + foliageRand() * 0.98;
    dummy.position.set(x, y - 0.5, z);
    dummy.rotation.set(0, foliageRand() * Math.PI * 2, 0);
    dummy.scale.set(s * (0.85 + foliageRand() * 0.3), s * (0.9 + foliageRand() * 0.38), s * (0.85 + foliageRand() * 0.3));
    dummy.updateMatrix();
    jungleMatrices.push(dummy.matrix.clone());

    tintTmp.setHSL(0.27 + (foliageRand() - 0.5) * 0.08, 0.28 + foliageRand() * 0.22, 0.82 + (foliageRand() - 0.5) * 0.26);
    jungleColors.push(tintTmp.clone());
    solidColliders.push({ x, z, radius: 0.55 * s });
    harvestables.push({ type: 'tree', x, z, radius: 0.55 * s });

    // Hang cluster vines from ~45% of broadleaf canopy trees
    if (foliageRand() < 0.45 && vineMatrices.length < 180) {
      const vx = x + (foliageRand() - 0.5) * 3.5 * s;
      const vz = z + (foliageRand() - 0.5) * 3.5 * s;
      const vy = y + 4.8 * s;
      dummy.position.set(vx, vy, vz);
      dummy.rotation.set(0, foliageRand() * Math.PI * 2, 0);
      const vs = 0.8 + foliageRand() * 0.7;
      dummy.scale.set(vs, vs * (1.0 + foliageRand() * 0.5), vs);
      dummy.updateMatrix();
      vineMatrices.push(dummy.matrix.clone());

      tintTmp.setHSL(0.25 + (foliageRand() - 0.5) * 0.06, 0.30 + foliageRand() * 0.16, 0.85 + (foliageRand() - 0.5) * 0.20);
      vineColors.push(tintTmp.clone());
    }
  }

  const jungleInstanced = new THREE.InstancedMesh(jungleGeo, jungleMat, jungleMatrices.length);
  jungleInstanced.castShadow = true;
  jungleInstanced.receiveShadow = true;
  for (let i = 0; i < jungleMatrices.length; i++) {
    jungleInstanced.setMatrixAt(i, jungleMatrices[i]);
    jungleInstanced.setColorAt(i, jungleColors[i]);
  }
  jungleInstanced.instanceMatrix.needsUpdate = true;
  if (jungleInstanced.instanceColor) jungleInstanced.instanceColor.needsUpdate = true;
  scene.add(jungleInstanced);

  const vineGeo = createCrossedQuadGeometry(2.2, 4.4, 2);
  const vineMat = new THREE.MeshStandardMaterial({
    map: vineTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.0
  });
  const vineInstanced = new THREE.InstancedMesh(vineGeo, vineMat, vineMatrices.length);
  vineInstanced.castShadow = false;
  vineInstanced.receiveShadow = true;
  for (let i = 0; i < vineMatrices.length; i++) {
    vineInstanced.setMatrixAt(i, vineMatrices[i]);
    vineInstanced.setColorAt(i, vineColors[i]);
  }
  vineInstanced.instanceMatrix.needsUpdate = true;
  if (vineInstanced.instanceColor) vineInstanced.instanceColor.needsUpdate = true;
  scene.add(vineInstanced);

  // -------------------------------------------------------------------------
  // 4. Fractal Branching Shoreline Trees (3D Recursive Limbs + Foliage)
  // -------------------------------------------------------------------------
  function createLeafClusterTexture() {
    const s = 128;
    const c = makeCanvas(s, s);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, s, s);
    const r = mulberry32(4321);
    for (let i = 0; i < 36; i++) {
      const ang = r() * Math.PI * 2;
      const dist = Math.sqrt(r()) * 42;
      const lx = s * 0.5 + Math.cos(ang) * dist;
      const ly = s * 0.5 + Math.sin(ang) * dist;
      const g = 72 + Math.floor(r() * 44);
      ctx.fillStyle = `rgb(${38 + Math.floor(r() * 24)}, ${g}, ${30 + Math.floor(r() * 18)})`;
      ctx.beginPath();
      ctx.ellipse(lx, ly, 10 + r() * 8, 6 + r() * 5, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x4b3b2d,
    roughness: 0.94,
    metalness: 0.02
  });
  const leafClusterMat = new THREE.MeshStandardMaterial({
    map: createLeafClusterTexture(),
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.88
  });
  const leafCardGeo = new THREE.PlaneGeometry(2.1, 2.1);

  function buildFractalTree(x, z, seed) {
    const tree = new THREE.Group();
    const rand = mulberry32(seed);
    const baseY = terrainHeight(x, z);
    tree.position.set(x, baseY - 0.15, z);

    function addBranch(parent, length, radius, depth, dir, origin) {
      const end = origin.clone().addScaledVector(dir, length);
      const geo = new THREE.CylinderGeometry(radius * 0.68, radius, length, 6);
      geo.translate(0, length * 0.5, 0);
      const mesh = new THREE.Mesh(geo, barkMat);
      mesh.position.copy(origin);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);

      if (depth <= 0) {
        for (let k = 0; k < 2; k++) {
          const card = new THREE.Mesh(leafCardGeo, leafClusterMat);
          card.position.copy(end);
          card.rotation.set((rand() - 0.5) * 0.6, rand() * Math.PI, (rand() - 0.5) * 0.6);
          card.castShadow = true;
          parent.add(card);
        }
        return;
      }

      const children = depth === 3 ? 3 : 2;
      for (let c = 0; c < children; c++) {
        const yaw = (c / children) * Math.PI * 2 + rand() * 0.9;
        const spread = 0.42 + rand() * 0.25;
        const nextDir = dir.clone()
          .add(new THREE.Vector3(Math.cos(yaw) * spread, 0.25 + rand() * 0.2, Math.sin(yaw) * spread))
          .normalize();
        addBranch(parent, length * (0.68 + rand() * 0.12), radius * 0.66, depth - 1, nextDir, end);
      }
    }

    addBranch(tree, 2.25 + rand() * 0.6, 0.18, 3, new THREE.Vector3((rand() - 0.5) * 0.12, 1, (rand() - 0.5) * 0.12).normalize(), new THREE.Vector3(0, 0, 0));
    scene.add(tree);
    solidColliders.push({ x, z, radius: 0.35 });
    harvestables.push({ type: 'tree', x, z, radius: 0.35, mesh: tree });

  buildFractalTree(-16.5, -13.5, 701);
  buildFractalTree(17.8, -15.2, 709);
  buildFractalTree(-11.8, 1.8, 719);
  buildFractalTree(12.2, 2.4, 727);

  // -------------------------------------------------------------------------
  // 5. Ambient Occlusion Contact Decals & Subtle Dock Edge Wear
  // -------------------------------------------------------------------------
  const aoCanvas = makeCanvas(64, 64);
  const aoCtx = aoCanvas.getContext('2d');
  const aoGrad = aoCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
  aoGrad.addColorStop(0, 'rgba(10, 14, 12, 0.48)');
  aoGrad.addColorStop(1, 'rgba(10, 14, 12, 0.0)');
  aoCtx.fillStyle = aoGrad;
  aoCtx.fillRect(0, 0, 64, 64);
  const aoTex = new THREE.CanvasTexture(aoCanvas);
  const aoMat = new THREE.MeshBasicMaterial({
    map: aoTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });
  const aoGeo = new THREE.PlaneGeometry(0.62, 0.62);
  aoGeo.rotateX(-Math.PI / 2);

  for (const p of pilingPositions) {
    const ao = new THREE.Mesh(aoGeo, aoMat);
    ao.position.set(p.position.x, dockY + 0.032, p.position.z);
    scene.add(ao);
  }

  // -------------------------------------------------------------------------
  // 6. Volumetric Sunbeams (Additive Atmospheric Light Shafts)
  // -------------------------------------------------------------------------
  const beamGeo = new THREE.ConeGeometry(8.5, 44, 16, 1, true);
  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xfff0cf) }
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vViewDot;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vViewDot = abs(dot(n, normalize(-mvPos.xyz)));
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vViewDot;
      void main() {
        float fadeY = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
        float softEdge = pow(vViewDot, 1.6);
        gl_FragColor = vec4(uColor, fadeY * softEdge * 0.036);
      }
    `
  });
  const beamPositions = [
    new THREE.Vector3(-12, 16, -24),
    new THREE.Vector3(-4, 18, -32),
    new THREE.Vector3(8, 17, -28)
  ];
  for (const bp of beamPositions) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.copy(bp);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunDirection.clone().normalize());
    scene.add(beam);
  }

  // -------------------------------------------------------------------------
  // 7. Particle System (Sunlit Pollen Motes + Water Splash Droplets)
  // -------------------------------------------------------------------------
  const moteCount = 90;
  const moteGeo = new THREE.BufferGeometry();
  const motePos = new Float32Array(moteCount * 3);
  const moteSeed = new Float32Array(moteCount);
  const moteRand = mulberry32(2026);
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = (moteRand() - 0.5) * 28;
    motePos[i * 3 + 1] = 0.4 + moteRand() * 4.5;
    motePos[i * 3 + 2] = -22 + moteRand() * 32;
    moteSeed[i] = moteRand() * Math.PI * 2;
  }
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    color: 0xfff5d6,
    size: 0.06,
    transparent: true,
    opacity: 0.55,
    depthWrite: false
  });
  const motePoints = new THREE.Points(moteGeo, moteMat);
  scene.add(motePoints);

  // Dynamic splash droplets pool
  const splashParticles = [];
  const splashGeo = new THREE.SphereGeometry(0.028, 6, 5);
  const splashMat = new THREE.MeshBasicMaterial({ color: 0xeaf6ff, transparent: true, opacity: 0.85 });

  function spawnSplash(x, z, count = 14, power = 1.0) {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(splashGeo, splashMat);
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.7 + Math.random() * 1.4) * power;
      mesh.position.set(x, 0.04, z);
      scene.add(mesh);
      splashParticles.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: (1.6 + Math.random() * 1.8) * power,
        vz: Math.sin(ang) * spd,
        life: 0.65 + Math.random() * 0.25
      });
    }
  }

  function updateWorld(dt, t) {
    // Subtle wind sway on reeds, tall grass, and distant pines
    const gust = Math.sin(t * 0.42) * 0.35 + Math.sin(t * 0.19) * 0.2 + 0.55;
    for (let i = 0; i < swayItems.length; i++) {
      const item = swayItems[i];
      const wave = Math.sin(t * item.speed + item.phase);
      const harmonic = Math.sin(t * (item.speed * 0.53) + item.phase * 1.7) * 0.4;
      item.mesh.rotation.z = (wave + harmonic) * item.ampZ * (0.7 + gust * 0.65);
      item.mesh.rotation.x = Math.cos(t * (item.speed * 0.82) + item.phase) * item.ampX * (0.7 + gust * 0.55);
    }

    // Subtle wind sway on instanced reeds
    for (let i = 0; i < reedData.length; i++) {
      const rd = reedData[i];
      const wave = Math.sin(t * rd.speed + rd.phase);
      const harmonic = Math.sin(t * (rd.speed * 0.53) + rd.phase * 1.7) * 0.4;
      dummy.position.set(rd.x, rd.y, rd.z);
      dummy.rotation.set(
        Math.cos(t * (rd.speed * 0.82) + rd.phase) * rd.ampX * (0.7 + gust * 0.55),
        rd.ry,
        (wave + harmonic) * rd.ampZ * (0.7 + gust * 0.65)
      );
      dummy.scale.set(rd.sx, rd.sy, rd.sz);
      dummy.updateMatrix();
      reedInstanced.setMatrixAt(i, dummy.matrix);
    }
    reedInstanced.instanceMatrix.needsUpdate = true;

    skyMat.uniforms.uTime.value = t;
    updateDayNight(dt);

    // Update drifting sunlit pollen motes
    const mAttr = moteGeo.attributes.position;
    for (let i = 0; i < moteCount; i++) {
      const s = moteSeed[i];
      const mx = mAttr.getX(i) + Math.sin(t * 0.4 + s) * 0.003;
      const my = mAttr.getY(i) + Math.cos(t * 0.55 + s) * 0.002;
      mAttr.setXY(i, mx, my);
    }
    mAttr.needsUpdate = true;

    // Update splash droplets
    for (let i = splashParticles.length - 1; i >= 0; i--) {
      const sp = splashParticles[i];
      sp.vy -= 9.8 * dt;
      sp.mesh.position.x += sp.vx * dt;
      sp.mesh.position.y += sp.vy * dt;
      sp.mesh.position.z += sp.vz * dt;
      sp.life -= dt;
      if (sp.life <= 0 || sp.mesh.position.y < -0.1) {
        scene.remove(sp.mesh);
        splashParticles.splice(i, 1);
      }
    }
  }

  const reflectionHidden = [reedInstanced, bushInstanced, fernInstanced, vineInstanced, motePoints];

  function setReflectionPass(active) {
    for (let i = 0; i < reflectionHidden.length; i++) {
      reflectionHidden[i].visible = !active;
    }
  }

  return {
    sunDirection,
    sunLight,
    solidColliders,
    harvestables,
    removeHarvestableAt,
    getFogMultiplier: () => currentFogMult,
    getTerrainHeight,
    terrainHeight: getTerrainHeight,
    dockWidth,
    dockStartZ,
    dockEndZ,
    dockY,
    pilingPositions,
    spawnSplash,
    setReflectionPass,
    updateWorld
  };
}
