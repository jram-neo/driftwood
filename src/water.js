import * as THREE from 'three';
import { fbm, clamp, makeCanvas, configureTexture } from './world.js';

export function createWater(scene, {
  maxAniso,
  sunDirection,
  terrainHeight,
  dockWidth,
  dockStartZ,
  dockEndZ,
  pilingPositions,
  setReflectionPass
}) {
  // -------------------------------------------------------------------------
  // Procedural Water Normal Map & Flowmap/Depth Generators
  // -------------------------------------------------------------------------
  function createWaterNormalTexture() {
    const size = 256;
    const c = makeCanvas(size, size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);

    const heights = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const h =
          fbm(u * 8, v * 8, 4, 881, 8, 8) * 0.65 +
          fbm(u * 18 + 2.1, v * 18 + 4.3, 3, 899, 18, 18) * 0.35;
        heights[y * size + x] = h;
      }
    }

    const strength = 3.2;
    for (let y = 0; y < size; y++) {
      const yPrev = (y - 1 + size) % size;
      const yNext = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xPrev = (x - 1 + size) % size;
        const xNext = (x + 1) % size;
        const dx = (heights[y * size + xNext] - heights[y * size + xPrev]) * strength;
        const dy = (heights[yNext * size + x] - heights[yPrev * size + x]) * strength;
        const len = Math.sqrt(dx * dx + dy * dy + 1);
        const nx = -dx / len;
        const ny = -dy / len;
        const nz = 1 / len;

        const idx = (y * size + x) * 4;
        img.data[idx] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
        img.data[idx + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
        img.data[idx + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
        img.data[idx + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    return configureTexture(c, { isColor: false, repeatX: 1, repeatY: 1, maxAniso });
  }

  // -------------------------------------------------------------------------
  // Planar Reflection Setup (0.25x Viewport RenderTarget + Reflected Camera)
  // -------------------------------------------------------------------------
  const reflectionRT = new THREE.WebGLRenderTarget(
    Math.max(2, Math.floor(window.innerWidth * 0.25)),
    Math.max(2, Math.floor(window.innerHeight * 0.25)),
    { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat }
  );
  const reflectionCam = new THREE.PerspectiveCamera();
  const reflectionMatrix = new THREE.Matrix4();
  const reflectionClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.01);
  const camForward = new THREE.Vector3();
  const reflTarget = new THREE.Vector3();
  // Maps clip-space [-1, 1] coordinates into [0, 1] texture UV coordinates
  const biasMatrix = new THREE.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0
  );

  const waterNormalTex = createWaterNormalTexture();
  const flowBounds = new THREE.Vector4(-120, -144, 240, 220);

  // Build procedural 2D flowmap (RG = outward XZ current around dock & shore, B = depth/edge fade)
  function createWaterFlowAndDepthTexture() {
    const size = 512;
    const c = makeCanvas(size, size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const eps = 0.8;

    for (let py = 0; py < size; py++) {
      // CanvasTexture has flipY = true by default, so py = 0 maps to UV y = 1
      const v = 1 - py / (size - 1);
      const wz = flowBounds.y + v * flowBounds.w;

      for (let px = 0; px < size; px++) {
        const u = px / (size - 1);
        const wx = flowBounds.x + u * flowBounds.z;

        const h = terrainHeight(wx, wz);
        const dhdx = (terrainHeight(wx + eps, wz) - terrainHeight(wx - eps, wz)) / (2 * eps);
        const dhdz = (terrainHeight(wx, wz + eps) - terrainHeight(wx, wz - eps)) / (2 * eps);

        // Ambient gentle lake drift
        let fx = 0.14;
        let fz = -0.24;

        // Outward current away from shoreline (downhill terrain gradient)
        const gradLen = Math.hypot(dhdx, dhdz);
        if (gradLen > 0.001 && h > -2.2) {
          const shoreWeight = clamp(1 - (-h) / 2.2, 0, 1);
          fx += (-dhdx / gradLen) * shoreWeight * 0.72;
          fz += (-dhdz / gradLen) * shoreWeight * 0.72;
        }

        // Outward current around dock footprint and vertical pilings
        const dockCx = clamp(wx, -dockWidth * 0.5, dockWidth * 0.5);
        const dockCz = clamp(wz, dockEndZ, dockStartZ);
        const ddx = wx - dockCx;
        const ddz = wz - dockCz;
        const dockDist = Math.hypot(ddx, ddz);
        if (dockDist > 0.001 && dockDist < 3.6) {
          const push = (1 - dockDist / 3.6) * 0.65;
          fx += (ddx / dockDist) * push;
          fz += (ddz / dockDist) * push;
        }

        let minPilingDist = 999;
        for (let i = 0; i < pilingPositions.length; i++) {
          const p = pilingPositions[i].position;
          const pdx = wx - p.x;
          const pdz = wz - p.z;
          const pd = Math.hypot(pdx, pdz);
          if (pd < minPilingDist) minPilingDist = pd;
          if (pd > 0.001 && pd < 1.5) {
            const push = (1 - pd / 1.5) * 0.55;
            fx += (pdx / pd) * push;
            fz += (pdz / pd) * push;
          }
        }

        // Normalize flow vector to [-1, 1]
        const fLen = Math.hypot(fx, fz);
        if (fLen > 1.0) {
          fx /= fLen;
          fz /= fLen;
        }

        // Depth & edge fade packed into B channel (0 at shore/pilings, 1 in deeper water)
        const shoreDepth = clamp(-h / 1.35, 0, 1);
        const pilingFade = clamp((minPilingDist - 0.13) / 0.52, 0, 1);
        const depthVal = shoreDepth * pilingFade;

        const idx = (py * size + px) * 4;
        img.data[idx] = clamp(Math.round((fx * 0.5 + 0.5) * 255), 0, 255);
        img.data[idx + 1] = clamp(Math.round((fz * 0.5 + 0.5) * 255), 0, 255);
        img.data[idx + 2] = clamp(Math.round(depthVal * 255), 0, 255);
        img.data[idx + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    const tex = configureTexture(c, { isColor: false, repeatX: 1, repeatY: 1, maxAniso });
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  // -------------------------------------------------------------------------
  // Custom GLSL Water Surface at y = 0 (Planar Reflection + Flowmap + Depth)
  // -------------------------------------------------------------------------
  const waterGeo = new THREE.PlaneGeometry(360, 360);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uReflectionMap: { value: reflectionRT.texture },
      uNormalMap: { value: waterNormalTex },
      uFlowMap: { value: createWaterFlowAndDepthTexture() },
      uReflectionMatrix: { value: reflectionMatrix },
      uFlowBounds: { value: flowBounds },
      uTime: { value: 0 },
      uSunDir: { value: sunDirection },
      uSunColor: { value: new THREE.Color(0xfff1cf) },
      uFogColor: { value: scene.fog.color },
      uFogDensity: { value: scene.fog.density },
      uReflectionEnabled: { value: 1.0 }
    },
    vertexShader: `
      uniform mat4 uReflectionMatrix;
      varying vec3 vWorldPos;
      varying vec4 vClipPos;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vClipPos = uReflectionMatrix * worldPos;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uReflectionMap;
      uniform sampler2D uNormalMap;
      uniform sampler2D uFlowMap;
      uniform vec4 uFlowBounds;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uReflectionEnabled;

      varying vec3 vWorldPos;
      varying vec4 vClipPos;

      void main() {
        // Sample 2D flow vector (RG) and shoreline/piling depth fade (B)
        vec2 flowUv = clamp((vWorldPos.xz - uFlowBounds.xy) / uFlowBounds.zw, 0.0, 1.0);
        vec4 flowData = texture2D(uFlowMap, flowUv);
        vec2 flow = (flowData.rg * 2.0 - 1.0) * 0.28;
        float depthFactor = flowData.b;

        // Dual-phase time-offset lookup with triangle-wave blend to hide UV reset seams
        float t = uTime * 0.16;
        float phase0 = fract(t);
        float phase1 = fract(t + 0.5);
        float blend = abs(2.0 * phase0 - 1.0);

        vec2 tiledUv = vWorldPos.xz * 0.16;
        vec3 n0 = texture2D(uNormalMap, tiledUv - flow * phase0).xyz * 2.0 - 1.0;
        vec3 n1 = texture2D(uNormalMap, tiledUv - flow * phase1 + vec2(0.37, 0.61)).xyz * 2.0 - 1.0;
        vec3 tNorm = normalize(mix(n0, n1, blend));
        vec3 N = normalize(vec3(tNorm.x * 0.24, 1.0, tNorm.y * 0.24));

        // Clip-space projected reflection UVs distorted by wave normal and flow offset
        vec2 reflUv = vClipPos.xy / max(vClipPos.w, 0.0001);
        vec2 flowDistort = flow * (phase0 - 0.5) * 0.015;
        reflUv = clamp(reflUv + N.xz * 0.12 + flowDistort, vec2(0.002), vec2(0.998));
        vec3 reflColor = mix(uFogColor * 0.85, texture2D(uReflectionMap, reflUv).rgb, uReflectionEnabled);

        // Fresnel blend between water body color and planar reflection
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        fresnel = clamp(0.06 + fresnel * 0.94, 0.0, 1.0);

        vec3 shallowCol = vec3(0.16, 0.36, 0.42);
        vec3 deepCol = vec3(0.05, 0.17, 0.25);
        vec3 waterBase = mix(shallowCol, deepCol, smoothstep(0.0, 0.75, depthFactor));
        vec3 color = mix(waterBase, reflColor, fresnel);

        // Sun specular glint
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 180.0) * 1.15;
        color += uSunColor * spec * smoothstep(0.02, 0.25, depthFactor);

        // Exponential squared fog matching scene.fog
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

        // Softly fade transparency near shoreline and dock pilings
        float edgeAlpha = smoothstep(0.0, 0.20, depthFactor);
        float alpha = mix(0.18, 0.96, edgeAlpha);
        alpha = mix(alpha, 1.0, clamp(fresnel * 0.55 + fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.position.y = 0;
  scene.add(water);

  let reflectionsEnabled = true;

  function resizeWater() {
    reflectionRT.setSize(
      Math.max(2, Math.floor(window.innerWidth * 0.25)),
      Math.max(2, Math.floor(window.innerHeight * 0.25))
    );
  }

  function setReflectionsEnabled(enabled) {
    reflectionsEnabled = enabled;
    waterMat.uniforms.uReflectionEnabled.value = enabled ? 1.0 : 0.0;
  }

  function setFogDensity(density) {
    waterMat.uniforms.uFogDensity.value = density;
  }

  function updateReflectionMatrix(camera, t) {
    waterMat.uniforms.uTime.value = t;
    if (!reflectionsEnabled) return;

    // Update reflected camera across y = 0 and build clip-space UV matrix
    camera.updateMatrixWorld();
    reflectionCam.fov = camera.fov;
    reflectionCam.aspect = camera.aspect;
    reflectionCam.near = camera.near;
    reflectionCam.far = camera.far;
    reflectionCam.updateProjectionMatrix();

    camera.getWorldDirection(camForward);
    reflectionCam.position.set(camera.position.x, -camera.position.y, camera.position.z);
    reflTarget.set(
      reflectionCam.position.x + camForward.x,
      reflectionCam.position.y - camForward.y,
      reflectionCam.position.z + camForward.z
    );
    reflectionCam.up.set(0, 1, 0);
    reflectionCam.lookAt(reflTarget);
    reflectionCam.updateMatrixWorld(true);

    reflectionMatrix.copy(biasMatrix)
      .multiply(reflectionCam.projectionMatrix)
      .multiply(reflectionCam.matrixWorldInverse);
  }

  function renderReflectionPass(renderer) {
    if (!reflectionsEnabled) return;
    // Render mirrored scene above y = 0 into 0.25x resolution reflection target
    water.visible = false;
    if (setReflectionPass) setReflectionPass(true);
    renderer.clippingPlanes = [reflectionClipPlane];
    renderer.setRenderTarget(reflectionRT);
    renderer.render(scene, reflectionCam);
    renderer.setRenderTarget(null);
    renderer.clippingPlanes = [];
    if (setReflectionPass) setReflectionPass(false);
    water.visible = true;
  }

  return {
    water,
    resizeWater,
    setReflectionsEnabled,
    setFogDensity,
    updateReflectionMatrix,
    renderReflectionPass
  };
}
