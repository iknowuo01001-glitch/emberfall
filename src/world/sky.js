// world/sky.js — time-of-day clock, celestial sky-dome shader, full lighting rig + fog (owner: sky)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import { clamp, lerp, smoothstep, damp } from '../core/utils.js';

// module-scope reusable temps (zero per-frame allocations)
const _v = new THREE.Vector3();
const _sunDir = new THREE.Vector3(0, 1, 0);
const _moonDir = new THREE.Vector3(0, -1, 0);
const _c = new THREE.Color();

const SKY_RADIUS = 880;
const SUN_DIST = 150;
const FLASH_DUR = 0.12; // 120 ms lightning pulse

// weather → sun dim multiplier (spec: overcast/rain ×0.4)
const SUN_DIM = { clear: 1.0, overcast: 0.4, rain: 0.4, storm: 0.3, fog: 0.55 };
// weather → fog density multiplier
const FOG_W = { clear: 1.0, overcast: 1.25, rain: 1.7, storm: 2.0, fog: 2.8 };
// weather → cloud cover/darkness targets + sky desaturation ("gloom")
const CLOUD_DENS = { clear: 0.32, overcast: 0.8, rain: 0.9, storm: 1.0, fog: 0.55 };
const CLOUD_DARK = { clear: 0.12, overcast: 0.45, rain: 0.6, storm: 0.8, fog: 0.3 };
const GLOOM = { clear: 0.0, overcast: 0.55, rain: 0.7, storm: 0.85, fog: 0.45 };
// biome → fog density multiplier (terrain.getBiome at camera)
const BIOME_FOG = { marsh: 2.0, crypt: 2.6, highlands: 0.75 };

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  clip.z = clip.w * 0.9999; // pin to far plane: dome never clips, always behind everything
  gl_Position = clip;
}`;

const FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGoldColor;
uniform float uGold;
uniform float uStarFade;
uniform float uCloudDensity;
uniform float uCloudDarkness;
uniform float uCloudLum;
uniform float uMoonLum;
uniform float uTime;
uniform float uFlash;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;

  // zenith -> horizon gradient (below horizon stays horizon color == fog color, seamless)
  float grad = pow(max(h, 0.0), 0.62);
  vec3 col = mix(uHorizon, uZenith, grad);

  // golden-hour warm band hugging the horizon near the sun azimuth
  vec2 dxz = normalize(dir.xz + vec2(1e-4, 0.0));
  vec2 sxz = normalize(uSunDir.xz + vec2(1e-4, 0.0));
  float az = max(dot(dxz, sxz), 0.0);
  float band = exp(-h * h * 38.0) * pow(az, 3.0);
  col = mix(col, uGoldColor, uGold * band * 0.85);

  // sun disc + glow
  float sd = dot(dir, uSunDir);
  vec3 sunCol = mix(vec3(1.0, 0.86, 0.62), vec3(1.0, 0.62, 0.32), uGold);
  float sunUpGate = smoothstep(-0.06, 0.04, uSunDir.y);
  float sunGlow = (pow(max(sd, 0.0), 110.0) * 0.5 + pow(max(sd, 0.0), 700.0) * 1.6);
  col += sunCol * sunGlow * sunUpGate * (1.0 - uCloudDarkness * 0.5);
  col += sunCol * smoothstep(0.99960, 0.99985, sd) * 2.2 * smoothstep(-0.03, 0.02, uSunDir.y);

  // moon disc (offset orbit) — pale, faint halo, simple shadowed limb away from sun
  float md = dot(dir, uMoonDir);
  float moonDisc = smoothstep(0.99950, 0.99982, md);
  float limb = 0.55 + 0.45 * clamp(dot(normalize(uMoonDir - dir * md + 1e-5), uSunDir) + 0.6, 0.0, 1.0);
  float moonGlow = pow(max(md, 0.0), 350.0) * 0.5;
  col += vec3(0.82, 0.87, 0.95) * (moonDisc * 1.6 * limb + moonGlow) * uMoonLum;

  // stars: hashed cell sparkle, twinkle, fade by sun + altitude
  vec3 sp = dir * 230.0;
  vec3 cell = floor(sp);
  vec3 cf = fract(sp) - 0.5;
  float hs = hash13(cell);
  float star = (1.0 - smoothstep(0.05, 0.30, length(cf))) * step(0.9930, hs);
  float tw = 0.55 + 0.45 * sin(uTime * (1.5 + 5.0 * fract(hs * 9.7)) + hs * 41.0);
  float starA = star * tw * uStarFade * smoothstep(0.02, 0.16, h);

  // drifting 2-octave cloud layer (planar projection)
  float horizFade = smoothstep(0.02, 0.16, h);
  vec2 cuv = dir.xz / max(h, 0.08) * 0.62 + vec2(uTime * 0.0075, uTime * 0.0028);
  float n = vnoise(cuv * 1.35) * 0.62 + vnoise(cuv * 3.1 + vec2(19.7, 7.3) + uTime * 0.002) * 0.38;
  float cl = smoothstep(1.02 - uCloudDensity, 1.30 - uCloudDensity, n) * horizFade;
  vec3 cloudBright = mix(uHorizon, vec3(1.0), 0.35) * uCloudLum;
  vec3 cloudCol = mix(cloudBright, vec3(0.205, 0.215, 0.235) * max(uCloudLum, 0.12), uCloudDarkness);
  cloudCol += sunCol * pow(max(sd, 0.0), 5.0) * (1.0 - uCloudDarkness * 0.8) * 0.4 * uCloudLum * sunUpGate;

  col += vec3(0.78, 0.84, 0.95) * starA * (1.0 - cl); // stars occluded by cloud
  col = mix(col, cloudCol, cl * 0.92);

  // lightning sky flash
  col += vec3(0.62, 0.72, 1.0) * uFlash;

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSky(Game) {
  const { state, engine } = Game;

  // ---- palettes (constructed once; THREE.Color converts sRGB hex -> working space)
  const DAY_ZEN = new THREE.Color(0x87a7c4);
  const DAY_HOR = new THREE.Color(0xcfd8c9);
  const NIGHT_ZEN = new THREE.Color(0x0a1018);
  const NIGHT_HOR = new THREE.Color(0x1c2638);
  const GOLD = new THREE.Color(0xe8a85c);
  const GREY_ZEN = new THREE.Color(0x5d6670);
  const GREY_HOR = new THREE.Color(0x8d9499);
  const SUN_NOON = new THREE.Color(0xfff2dd);
  const SUN_LOW = new THREE.Color(0xffb36b);
  const FLASH_COL = new THREE.Color(0xcfe0ff);
  const MOON_COL = new THREE.Color(0x8fa3c8);
  const HEMI_SKY_DAY = new THREE.Color(0x9db4c6);
  const HEMI_SKY_NIGHT = new THREE.Color(0x232c3d);
  const HEMI_GND_DAY = new THREE.Color(0x4a4536);
  const HEMI_GND_NIGHT = new THREE.Color(0x14171e);
  const FLASH_DIR = new THREE.Vector3(0.32, 0.88, 0.28).normalize();

  // live (damped) colors — shared by reference with shader uniforms
  const zenithCur = new THREE.Color().copy(DAY_ZEN);
  const horizonCur = new THREE.Color().copy(DAY_HOR);
  const zenTarget = new THREE.Color();
  const horTarget = new THREE.Color();
  const sunColTarget = new THREE.Color().copy(SUN_NOON);

  // ---- scene objects (built in init)
  let dome = null, domeMat = null;
  let sun = null, moon = null, hemi = null, amb = null;
  let fog = null;
  let inited = false;

  const uniforms = {
    uSunDir: { value: _sunDir.clone() },
    uMoonDir: { value: _moonDir.clone() },
    uZenith: { value: zenithCur },
    uHorizon: { value: horizonCur },
    uGoldColor: { value: GOLD },
    uGold: { value: 0 },
    uStarFade: { value: 0 },
    uCloudDensity: { value: CLOUD_DENS.clear },
    uCloudDarkness: { value: CLOUD_DARK.clear },
    uCloudLum: { value: 1 },
    uMoonLum: { value: 0 },
    uTime: { value: 0 },
    uFlash: { value: 0 },
  };

  // ---- weather-driven damped state
  let wType = state.weather?.type ?? 'clear';
  let wI = state.weather?.intensity ?? 0;
  let dimCur = 1;            // sun/moon intensity multiplier
  let gloomCur = 0;          // sky desaturation
  let fogWeatherCur = 1;     // fog density multiplier
  let cloudDensCur = CLOUD_DENS.clear;
  let cloudDarkCur = CLOUD_DARK.clear;

  // ---- fog / biome
  let biomeMultTarget = 1, biomeMultCur = 1, biomeTimer = 0;

  // ---- time bookkeeping
  let lastTenth = -1;        // forces a TIME_OF_DAY emit on first update
  let sunElev = 0, moonElev = 0, dayAmt = 1;
  let flashT = 0;
  let snapNext = true;       // snap all damped values on first frame / debug.setHour

  function computeCelestial(hour) {
    // 0 at 06:00 sunrise (east, +X), PI/2 at noon, PI at 18:00 sunset (west, -X); arcs south (+Z)
    const ang = ((hour - 6) / 24) * Math.PI * 2;
    const s = Math.sin(ang), c = Math.cos(ang);
    _sunDir.set(c, s * 0.95, 0.18 + s * 0.32).normalize();
    // moon: offset (not antipodal) orbit, flatter and less southerly
    const mang = ang + Math.PI * 1.08;
    const ms = Math.sin(mang), mc = Math.cos(mang);
    _moonDir.set(mc, ms * 0.82, 0.12 + ms * 0.26).normalize();
    sunElev = _sunDir.y;
    moonElev = _moonDir.y;
    dayAmt = smoothstep(-0.14, 0.10, sunElev);
  }
  computeCelestial(state.time.hour); // valid API answers before first update

  function biomeFogMult(x, z) {
    const b = Game.world?.terrain?.getBiome?.(x, z);
    if (!b) return 1;
    if (b.weights) {
      let sum = 0, wsum = 0;
      for (const k in b.weights) {
        const w = b.weights[k];
        sum += w * (BIOME_FOG[k] ?? 1);
        wsum += w;
      }
      if (wsum > 0) return sum / wsum;
    }
    return BIOME_FOG[b.id] ?? 1;
  }

  function applyShadowQuality() {
    if (!sun) return;
    const q = engine.quality;
    sun.castShadow = !!q.shadows;
    const size = q.shadow || 2048;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
  }

  function update(dt, t) {
    if (!inited) return;

    // 1 ---- advance clock (only while the world simulates)
    if (state.worldActive()) {
      state.time.hour += (24 / state.time.daySeconds) * dt;
      if (state.time.hour >= 24) {
        state.time.hour -= 24;
        state.time.day += 1;
      }
    }
    const hour = state.time.hour;
    computeCelestial(hour);

    // 2 ---- TIME_OF_DAY each 0.1h
    const tenth = Math.floor(hour * 10);
    if (tenth !== lastTenth) {
      lastTenth = tenth;
      bus.emit(EVT.TIME_OF_DAY, { hour, day: state.time.day, sunUp: sunElev > 0 });
    }

    // 3 ---- damp weather-driven scalars toward current targets
    const snap = snapNext;
    snapNext = false;
    const dimT = lerp(1, SUN_DIM[wType] ?? 1, wI);
    const gloomT = (GLOOM[wType] ?? 0) * wI;
    const fogWT = lerp(1, FOG_W[wType] ?? 1, wI);
    const cDensT = lerp(CLOUD_DENS.clear, CLOUD_DENS[wType] ?? CLOUD_DENS.clear, wI);
    const cDarkT = lerp(CLOUD_DARK.clear, CLOUD_DARK[wType] ?? CLOUD_DARK.clear, wI);
    if (snap) {
      dimCur = dimT; gloomCur = gloomT; fogWeatherCur = fogWT;
      cloudDensCur = cDensT; cloudDarkCur = cDarkT;
    } else {
      dimCur = damp(dimCur, dimT, 1.5, dt);
      gloomCur = damp(gloomCur, gloomT, 1.5, dt);
      fogWeatherCur = damp(fogWeatherCur, fogWT, 0.8, dt);
      cloudDensCur = damp(cloudDensCur, cDensT, 0.6, dt);
      cloudDarkCur = damp(cloudDarkCur, cDarkT, 0.6, dt);
    }

    // 4 ---- sky palette targets (day/night blend, golden tint, weather gloom) + damp
    const warmth = 1 - smoothstep(0.06, 0.42, sunElev);
    const gold = smoothstep(-0.10, -0.005, sunElev) * (1 - smoothstep(0.16, 0.34, sunElev)) * (1 - gloomCur * 0.85);
    zenTarget.copy(NIGHT_ZEN).lerp(DAY_ZEN, dayAmt);
    horTarget.copy(NIGHT_HOR).lerp(DAY_HOR, dayAmt);
    horTarget.lerp(GOLD, gold * 0.30);
    const gloomLum = 0.15 + 0.85 * dayAmt;
    _c.copy(GREY_ZEN).multiplyScalar(gloomLum);
    zenTarget.lerp(_c, gloomCur);
    _c.copy(GREY_HOR).multiplyScalar(gloomLum);
    horTarget.lerp(_c, gloomCur);
    const kc = snap ? 1 : 1 - Math.exp(-2.5 * dt);
    zenithCur.lerp(zenTarget, kc);
    horizonCur.lerp(horTarget, kc);

    // 5 ---- dome uniforms
    uniforms.uSunDir.value.copy(_sunDir);
    uniforms.uMoonDir.value.copy(_moonDir);
    uniforms.uTime.value = t;
    uniforms.uGold.value = gold;
    uniforms.uStarFade.value = 1 - smoothstep(-0.14, -0.02, sunElev);
    uniforms.uCloudDensity.value = cloudDensCur;
    uniforms.uCloudDarkness.value = cloudDarkCur;
    uniforms.uCloudLum.value = 0.08 + 0.92 * dayAmt;
    uniforms.uMoonLum.value = (1 - dayAmt * 0.9) * smoothstep(0.02, 0.12, moonElev);

    // 6 ---- lightning pulse (transient VFX — unseeded jitter acceptable)
    let flashPulse = 0;
    if (flashT > 0) {
      flashT = Math.max(0, flashT - dt);
      const k = flashT / FLASH_DUR;
      flashPulse = k * k * (0.55 + 0.45 * Math.sin(k * 26.0));
      uniforms.uFlash.value = flashPulse;
    } else if (uniforms.uFlash.value !== 0) {
      uniforms.uFlash.value = 0;
    }

    // 7 ---- lighting rig follows the player (camera fallback during partial boots)
    const anchor = Game.entities?.player?.object3D?.position ?? engine.camera.position;
    const ramp = smoothstep(-0.02, 0.14, sunElev);
    let sunI = lerp(2.8, 2.2, warmth) * ramp * dimCur;
    sunColTarget.copy(SUN_NOON).lerp(SUN_LOW, warmth);
    sun.color.lerp(sunColTarget, kc);
    _v.copy(anchor).addScaledVector(_sunDir, SUN_DIST);
    if (flashPulse > 0.001) {
      sunI += 3.4 * flashPulse;
      sun.color.lerp(FLASH_COL, Math.min(1, flashPulse * 1.4));
      if (sunElev < 0.06) _v.copy(anchor).addScaledVector(FLASH_DIR, SUN_DIST); // bolt lights from above at night
    }
    sun.intensity = sunI;
    sun.visible = sunI > 0.002;
    sun.position.copy(_v);
    sun.target.position.copy(anchor);
    sun.target.updateMatrixWorld();

    moon.intensity = 0.42 * smoothstep(0.02, 0.14, moonElev) * (1 - dayAmt * 0.92) * lerp(1, 0.45, gloomCur) * lerp(1, dimCur, 0.6);
    moon.visible = moon.intensity > 0.004;
    if (moon.visible) {
      _v.copy(anchor).addScaledVector(_moonDir, SUN_DIST);
      moon.position.copy(_v);
      moon.target.position.copy(anchor);
      moon.target.updateMatrixWorld();
    }

    hemi.color.copy(HEMI_SKY_NIGHT).lerp(HEMI_SKY_DAY, dayAmt).lerp(GREY_ZEN, gloomCur * 0.5);
    hemi.groundColor.copy(HEMI_GND_NIGHT).lerp(HEMI_GND_DAY, dayAmt);
    hemi.intensity = lerp(0.28, 0.55, dayAmt) * lerp(1, 0.7, gloomCur);
    amb.intensity = lerp(0.21, 0.10, dayAmt);

    // 8 ---- fog: color = horizon, density = base × night × weather × biome (all damped)
    biomeTimer -= dt;
    if (biomeTimer <= 0) {
      biomeTimer = 0.15;
      biomeMultTarget = biomeFogMult(engine.camera.position.x, engine.camera.position.z);
    }
    biomeMultCur = snap ? biomeMultTarget : damp(biomeMultCur, biomeMultTarget, 1.5, dt);
    fog.color.copy(horizonCur);
    const fogTarget = 0.00125 * lerp(1.5, 1.0, dayAmt) * fogWeatherCur * biomeMultCur;
    fog.density = snap ? fogTarget : damp(fog.density, fogTarget, 1.4, dt);

    // 9 ---- exposure: 1.0 day -> 0.75 night
    const expTarget = lerp(0.75, 1.0, dayAmt);
    engine.renderer.toneMappingExposure = snap
      ? expTarget
      : damp(engine.renderer.toneMappingExposure, expTarget, 1.5, dt);

    // 10 ---- dome tracks the camera on xz (and y, so the horizon stays put)
    dome.position.copy(engine.camera.position);
  }

  const api = {
    name: 'sky',
    alwaysTick: true,

    init() {
      const scene = engine.scene;

      domeMat = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      });
      dome = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 32, 16), domeMat);
      dome.renderOrder = -1;
      dome.frustumCulled = false;
      dome.matrixAutoUpdate = true;
      scene.add(dome);

      // sun — the single shadow caster
      sun = new THREE.DirectionalLight(SUN_NOON, 2.8);
      sun.castShadow = true;
      sun.shadow.camera.left = -90;
      sun.shadow.camera.right = 90;
      sun.shadow.camera.top = 90;
      sun.shadow.camera.bottom = -90;
      sun.shadow.camera.near = 20;
      sun.shadow.camera.far = 340;
      sun.shadow.bias = -0.0005;
      sun.shadow.normalBias = 0.02;
      sun.shadow.camera.updateProjectionMatrix();
      sun.position.set(0, SUN_DIST, 0);
      scene.add(sun);
      scene.add(sun.target);
      applyShadowQuality();

      // moon — cool fill, never casts
      moon = new THREE.DirectionalLight(MOON_COL, 0);
      moon.castShadow = false;
      moon.position.set(0, SUN_DIST, 0);
      scene.add(moon);
      scene.add(moon.target);

      hemi = new THREE.HemisphereLight(HEMI_SKY_DAY, HEMI_GND_DAY, 0.55);
      scene.add(hemi);
      amb = new THREE.AmbientLight(0x262b33, 0.12);
      scene.add(amb);

      fog = new THREE.FogExp2(horizonCur.getHex(), 0.0016);
      fog.color.copy(horizonCur);
      scene.fog = fog;

      bus.on(EVT.WEATHER_CHANGED, ({ type, intensity }) => {
        wType = type ?? 'clear';
        wI = clamp(intensity ?? 0, 0, 1);
      });
      bus.on(EVT.QUALITY_CHANGED, applyShadowQuality);

      Game.debug.setHour = (h) => {
        state.time.hour = ((Number(h) % 24) + 24) % 24;
        computeCelestial(state.time.hour);
        snapNext = true; // jump damped values next frame
      };

      inited = true;
      snapNext = true;
    },

    update,

    // normalized direction pointing TOWARD the sun; pass `out` or treat result as read-only
    getSunDir(out) {
      return out ? out.copy(_sunDir) : _sunDir;
    },

    // normalized direction toward the moon (read-only unless `out` is passed)
    getMoonDir(out) {
      return out ? out.copy(_moonDir) : _moonDir;
    },

    isNight() {
      return sunElev < -0.03;
    },

    // live THREE.Color — always equals the sky horizon (fog) color
    getFogColor() {
      return fog ? fog.color : horizonCur;
    },

    flashLightning() {
      flashT = FLASH_DUR;
    },
  };

  return api;
}
