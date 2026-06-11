// world/water.js — Lake Veyl + mirefen pool water rendering (owner: water module)
// Two transparent ShaderMaterial planes (2 draw calls): fresnel deep/shallow color,
// two scrolling procedural wave-normal layers (sin + hash), sun glint, night moon
// streak, storm chop driven by weather intensity. Shore fade baked per-vertex at init.
import * as THREE from 'three';
import { clamp, damp, smoothstep } from '../core/utils.js';

// ----------------------------------------------------------------- plane defs
const LAKE = { center: [430, 80], radius: 250, margin: 30, segs: 96, y: 0.0 };
const MARSH = { center: [390, -470], radius: 310, margin: 10, segs: 64, y: -0.05 };

// chop coefficient per weather type (× weather intensity)
const CHOP = { clear: 0, fog: 0.06, overcast: 0.15, rain: 0.45, storm: 1.0 };
const DETAIL = { low: 0.15, medium: 0.6, high: 1.0, ultra: 1.15 };

// ------------------------------------------------------------------- shaders
const VERT = /* glsl */ `
attribute float shoreFade;
uniform float uTime;
uniform float uChop;
uniform float uWaveSpeed;
varying vec3 vWorldPos;
varying float vShore;
#include <fog_pars_vertex>
void main() {
  vShore = shoreFade;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // gentle vertical bob, grows with storm chop; damped near shore so the
  // surface never lifts off the baked terrain intersection
  float tt = uTime * uWaveSpeed;
  float bob = sin(wp.x * 0.115 + tt * 0.9) * sin(wp.z * 0.131 + tt * 0.73)
            + 0.5 * sin(wp.x * 0.31 - tt * 1.4);
  wp.y += bob * (0.015 + 0.085 * uChop) * shoreFade;
  vWorldPos = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uSunColor;
uniform vec3 uMoonColor;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uTime;
uniform float uChop;
uniform float uNight;
uniform float uDetail;
uniform float uOpacity;
uniform float uSpecStrength;
uniform float uWaveScale;
uniform float uWaveSpeed;
uniform float uWaveAmp;
varying vec3 vWorldPos;
varying float vShore;
#include <fog_pars_fragment>

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
// one wave-normal layer: 3 directional sines + scrolled hash ripple. Returns
// the xz height-field gradient (normal derived from it by the caller).
vec2 waveLayer(vec2 p, float t) {
  vec2 d1 = vec2(0.794, 0.608);
  vec2 d2 = vec2(-0.484, 0.875);
  vec2 d3 = vec2(0.330, -0.944);
  vec2 g = vec2(0.0);
  g += d1 * cos(dot(p, d1) + t * 1.10);
  g += d2 * cos(dot(p, d2) * 1.83 + t * 1.43 + 1.7) * 0.55;
  g += d3 * cos(dot(p, d3) * 3.10 + t * 0.87 + 4.2) * 0.34;
  vec2 rp = p * 2.7 + vec2(t * 0.35, -t * 0.27);
  float e = 0.35;
  g.x += (vnoise(rp + vec2(e, 0.0)) - vnoise(rp - vec2(e, 0.0))) * 1.05;
  g.y += (vnoise(rp + vec2(0.0, e)) - vnoise(rp - vec2(0.0, e))) * 1.05;
  return g;
}
void main() {
  float tt = uTime * uWaveSpeed;
  vec2 wuv = vWorldPos.xz * uWaveScale;
  // two scrolling layers; second fades on low quality (uDetail)
  vec2 g = waveLayer(wuv + vec2(tt * 0.060, tt * 0.034), tt);
  g += waveLayer(wuv * 2.31 + vec2(-tt * 0.075, tt * 0.052) + 7.3, tt * 1.35)
       * (0.12 + 0.5 * uDetail);

  // flatten waves with distance: calmer horizon, less specular shimmer
  float distF = clamp(length(cameraPosition - vWorldPos) / 260.0, 0.0, 1.0);
  float amp = uWaveAmp * (1.0 + 2.2 * uChop) * (1.0 - 0.55 * distF);
  vec3 n = normalize(vec3(-g.x * amp, 1.0, -g.y * amp));

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float ndv = max(dot(n, viewDir), 0.0);
  float fresnel = pow(1.0 - ndv, 3.0);

  // straight down = deep, grazing = shallow green
  vec3 col = mix(uDeepColor, uShallowColor, fresnel);
  // shallows near baked shoreline lighten toward the shallow tint
  col = mix(uShallowColor, col, 0.35 + 0.65 * smoothstep(0.0, 0.85, vShore));
  #ifdef USE_FOG
    col = mix(col, fogColor, fresnel * 0.35); // horizon ties into sky/fog
  #endif
  col *= 1.0 - 0.22 * uChop; // storms darken the surface

  vec3 r = reflect(-viewDir, n);

  // sun glint (dies at night / under storm cloud)
  float sunUp = clamp(uSunDir.y * 3.0, 0.0, 1.0);
  float sDot = max(dot(r, uSunDir), 0.0);
  float sGlint = pow(sDot, 180.0) * 2.4 + pow(sDot, 24.0) * 0.16;
  col += uSunColor * sGlint * sunUp * uSpecStrength * (1.0 - 0.6 * uChop) * (1.0 - uNight);

  // moon streak: damp normal wobble perpendicular to the moon azimuth so the
  // glitter path elongates into a streak toward the viewer
  vec2 mAz = uMoonDir.xz;
  mAz /= max(length(mAz), 1e-4);
  vec2 mPerp = vec2(-mAz.y, mAz.x);
  vec2 nxz = n.xz - mPerp * dot(n.xz, mPerp) * 0.72;
  vec3 nM = normalize(vec3(nxz.x, n.y, nxz.y));
  vec3 rM = reflect(-viewDir, nM);
  float mDot = max(dot(rM, uMoonDir), 0.0);
  float moonUp = clamp(uMoonDir.y * 3.0, 0.0, 1.0);
  float mGlint = pow(mDot, 480.0) * 1.7 + pow(mDot, 64.0) * 0.45;
  col += uMoonColor * mGlint * uNight * moonUp * uSpecStrength * (1.0 - 0.5 * uChop);

  float alpha = uOpacity * vShore * (0.72 + 0.28 * fresnel);

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

export function createWater(Game) {
  const mats = [];
  const meshes = [];
  let timeAcc = 0;
  let chop = 0;
  // fallback rig: morning sun until sky module reports in
  const _sun = new THREE.Vector3(0.35, 0.72, 0.42).normalize();
  const _moon = new THREE.Vector3(-0.35, 0.55, -0.42).normalize();

  function makeMaterial(opts) {
    const uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uChop: { value: 0 },
        uNight: { value: 0 },
        uDetail: { value: DETAIL[Game.state?.settings?.quality] ?? 1.0 },
        uDeepColor: { value: new THREE.Color(opts.deep) },
        uShallowColor: { value: new THREE.Color(opts.shallow) },
        uSunColor: { value: new THREE.Color(0xd9a96a) },
        uMoonColor: { value: new THREE.Color(0x9fb6cc) },
        uSunDir: { value: _sun.clone() },
        uMoonDir: { value: _moon.clone() },
        uOpacity: { value: opts.opacity },
        uSpecStrength: { value: opts.spec },
        uWaveScale: { value: opts.waveScale },
        uWaveSpeed: { value: opts.waveSpeed },
        uWaveAmp: { value: opts.waveAmp },
      },
    ]);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      fog: true, // identical shader code for both meshes -> single compiled program
    });
    mats.push(mat);
    return mat;
  }

  // Bake per-vertex shoreFade ONCE: alpha 0 where terrain meets the water level,
  // 1 at depth. Radial envelope kills the square plane edges no matter what.
  function computeShoreFade(geo, def, fadeDepth) {
    const pos = geo.attributes.position;
    const count = pos.count;
    const arr = new Float32Array(count);
    const half = def.radius + def.margin;
    const fullR = def.radius * 0.94;
    const zeroR = Math.min(half * 0.985, def.radius + def.margin * 0.8);

    const terr = Game.world?.terrain;
    let useTerrain = !!(terr && typeof terr.getHeight === 'function');
    if (useTerrain) {
      try {
        const probe = terr.getHeight(def.center[0], def.center[1]);
        if (!Number.isFinite(probe)) useTerrain = false;
      } catch (_) { useTerrain = false; }
    }

    const fill = (withTerrain) => {
      for (let i = 0; i < count; i++) {
        const lx = pos.getX(i), lz = pos.getZ(i);
        const d = Math.hypot(lx, lz);
        const edge = 1 - smoothstep(fullR, zeroR, d);
        let a;
        if (withTerrain) {
          const depth = def.y - terr.getHeight(def.center[0] + lx, def.center[1] + lz);
          a = smoothstep(0.02, fadeDepth, depth);
        } else {
          a = 1 - smoothstep(def.radius * 0.55, def.radius * 0.96, d);
        }
        arr[i] = a * edge;
      }
    };
    if (useTerrain) {
      try { fill(true); }
      catch (_) { fill(false); } // terrain misbehaved mid-loop: radius fallback
    } else {
      fill(false);
    }
    geo.setAttribute('shoreFade', new THREE.BufferAttribute(arr, 1));
  }

  function buildPlane(def, opts) {
    const half = def.radius + def.margin;
    const geo = new THREE.PlaneGeometry(half * 2, half * 2, def.segs, def.segs);
    geo.rotateX(-Math.PI / 2);
    computeShoreFade(geo, def, opts.fadeDepth);
    const mesh = new THREE.Mesh(geo, makeMaterial(opts));
    mesh.name = opts.name;
    mesh.position.set(def.center[0], def.y, def.center[1]);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    meshes.push(mesh);
    Game.engine?.scene?.add(mesh);
    return mesh;
  }

  function setQuality(q) {
    const d = DETAIL[q];
    if (d === undefined) return;
    for (let i = 0; i < mats.length; i++) mats[i].uniforms.uDetail.value = d;
  }

  return {
    name: 'water',
    alwaysTick: true,

    async init() {
      // Lake Veyl — clear, cold, reflective
      buildPlane(LAKE, {
        name: 'water_lakeVeyl',
        deep: 0x16282e, shallow: 0x2e4a40,
        opacity: 0.88, spec: 1.0,
        waveScale: 0.35, waveSpeed: 1.0, waveAmp: 0.85,
        fadeDepth: 0.55,
      });
      // Mirefen pools — murkier, stiller, only surfaces in terrain dips
      buildPlane(MARSH, {
        name: 'water_mirefenPools',
        deep: 0x121a15, shallow: 0x2b3a26,
        opacity: 0.94, spec: 0.3,
        waveScale: 0.6, waveSpeed: 0.45, waveAmp: 0.38,
        fadeDepth: 0.3,
      });
      Game.bus?.on?.(Game.EVT?.QUALITY_CHANGED ?? 'quality_changed',
        (p) => setQuality(p?.quality));
    },

    update(dt) {
      // storm chop target = type coefficient × weather intensity, smoothed
      const w = Game.state?.weather;
      const target = w ? (CHOP[w.type] ?? 0) * clamp(w.intensity ?? 0, 0, 1) : 0;
      chop = damp(chop, target, 1.3, dt);

      const sky = Game.world?.sky;
      const sd = sky?.getSunDir?.();
      if (sd) {
        if (sd.isVector3) _sun.copy(sd);
        else if (typeof sd.x === 'number') _sun.set(sd.x, sd.y, sd.z);
        if (_sun.lengthSq() > 1e-8) _sun.normalize();
      }
      const md = sky?.getMoonDir?.();
      if (md) {
        if (md.isVector3) _moon.copy(md);
        else if (typeof md.x === 'number') _moon.set(md.x, md.y, md.z);
      } else {
        _moon.copy(_sun).multiplyScalar(-1); // moon mirrors the sun if sky is silent
      }
      if (_moon.lengthSq() > 1e-8) _moon.normalize();

      const night = smoothstep(0.06, -0.1, _sun.y);

      timeAcc += dt * (0.85 + 0.65 * chop); // storms hurry the waves
      for (let i = 0; i < mats.length; i++) {
        const u = mats[i].uniforms;
        u.uTime.value = timeAcc;
        u.uChop.value = chop;
        u.uNight.value = night;
        u.uSunDir.value.copy(_sun);
        u.uMoonDir.value.copy(_moon);
      }
    },

    setQuality,
  };
}
