// world/weather.js — region-biased weather state machine: precip + lightning drivers, ground mist (owner: weather agent)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import { RNG, clamp, smoothstep, damp, dist2D, pickWeighted } from '../core/utils.js';

const TYPES = ['clear', 'overcast', 'fog', 'rain', 'storm'];

// Transition-roll weights per region; regions not listed fall back to meadows.
const REGION_WEIGHTS = {
  village:   { clear: 0.46, overcast: 0.26, fog: 0.10, rain: 0.14, storm: 0.04 },
  meadows:   { clear: 0.36, overcast: 0.25, fog: 0.12, rain: 0.19, storm: 0.08 },
  thornwood: { clear: 0.18, overcast: 0.30, fog: 0.28, rain: 0.16, storm: 0.08 },
  lake:      { clear: 0.34, overcast: 0.24, fog: 0.16, rain: 0.18, storm: 0.08 },
  mirefen:   { clear: 0.07, overcast: 0.19, fog: 0.50, rain: 0.18, storm: 0.06 },
  greyspine: { clear: 0.12, overcast: 0.30, fog: 0.07, rain: 0.21, storm: 0.30 },
  keep:      { clear: 0.12, overcast: 0.36, fog: 0.24, rain: 0.18, storm: 0.10 },
  crypt:     { clear: 0.00, overcast: 0.35, fog: 0.65, rain: 0.00, storm: 0.00 },
};
const WEIGHT_ENTRIES = {};
for (const rid of Object.keys(REGION_WEIGHTS)) {
  WEIGHT_ENTRIES[rid] = TYPES
    .filter((t) => REGION_WEIGHTS[rid][t] > 0)
    .map((t) => ({ w: REGION_WEIGHTS[rid][t], v: t }));
}

const WIND_BASE = { clear: 0.18, overcast: 0.32, fog: 0.10, rain: 0.55, storm: 1.0 };

const MIST_COUNT = 8;
const MIST_WRAP = 42; // recycle a mist plane once it drifts this far from the camera

const PH_STEADY = 0, PH_OUT = 1, PH_IN = 2;

export function createWeather(Game) {
  const { state } = Game;
  const rngWx = new RNG((state.seed ^ 0x57ea11) >>> 0); // weather rolls (deterministic stream)
  const rngFx = new RNG((state.seed ^ 0x3a11f1) >>> 0); // lightning timing + mist recycling jitter

  // ---- state machine ----
  let currentType = TYPES.includes(state.weather.type) ? state.weather.type : 'clear';
  let intensity = clamp(+state.weather.intensity || 0, 0, 1);
  let pendingType = null;
  let phase = PH_IN;
  let blendDur = rngWx.range(8, 15); // seconds for the 0 -> 1 blend
  let outDur = 1;                    // seconds for the pre-switch fade-out
  let rollH = rngWx.range(3, 7);     // in-game hours until the next transition roll
  let lastStamp = -1;                // last (day*24 + hour) seen, for game-hour deltas
  let regionId = 'village';
  let regionT = 10;                  // throttle accumulator (forces a check on first frame)
  let lastT = 0;

  // ---- precip / lightning ----
  let lastPrecip = -1;               // -1 forces an initial setWeatherPrecip push
  let lightningArmed = false;
  let lightningIn = 0;
  let thunderPending = false;
  let thunderIn = 0;
  let thunderVol = 0.8;

  // ---- ground mist ----
  let mistGroup = null;
  const planes = [];
  let mistFactor = 0;
  let mistVisibleCount = MIST_COUNT;
  let colT = 1;
  const _col = new THREE.Color();
  const _white = new THREE.Color(1, 1, 1);

  function switchNow() {
    if (pendingType) currentType = pendingType;
    pendingType = null;
    intensity = 0;
    state.weather.type = currentType;
    state.weather.intensity = 0;
    blendDur = rngWx.range(8, 15);
    phase = PH_IN;
    lightningArmed = false;
    bus.emit(EVT.WEATHER_CHANGED, { type: currentType, intensity: 0 });
  }

  function startTransition(type) {
    if (!TYPES.includes(type)) return false;
    if (type === currentType && !pendingType && phase !== PH_OUT) return true; // already there
    pendingType = type;
    if (intensity <= 0.001) switchNow();
    else {
      phase = PH_OUT;
      outDur = clamp(intensity * 4.5, 0.6, 4.5); // partial weather fades out faster
    }
    return true;
  }

  function doRoll() {
    rollH = rngWx.range(3, 7);
    const entries = WEIGHT_ENTRIES[regionId] || WEIGHT_ENTRIES.meadows;
    const next = pickWeighted(rngWx, entries);
    if (next !== currentType) startTransition(next);
  }

  function updateRegion() {
    let px, pz;
    const ent = Game.entities?.player;
    if (ent?.object3D) {
      px = ent.object3D.position.x;
      pz = ent.object3D.position.z;
    } else {
      const p = state.player.pos;
      px = p[0]; pz = p[2];
    }
    let rid = 'meadows';
    const regions = Game.world.layout?.regions;
    if (regions) {
      for (let i = 0; i < regions.length; i++) {
        const r = regions[i];
        if (dist2D(px, pz, r.center[0], r.center[1]) <= r.radius) { rid = r.id; break; }
      }
    }
    if (rid === regionId) return;
    const prev = regionId;
    regionId = rid;
    const headedCalm = pendingType
      ? (pendingType === 'fog' || pendingType === 'overcast')
      : (currentType === 'fog' || currentType === 'overcast');
    if (rid === 'crypt' && !headedCalm) {
      startTransition('fog'); // the crypt vale is always shrouded
      rollH = rngWx.range(3, 7);
    } else if (prev === 'crypt') {
      rollH = Math.min(rollH, rngWx.range(0.5, 1.5)); // re-roll soon after climbing out
    }
  }

  function fireLightning() {
    lightningIn = rngFx.range(6, 20);
    Game.world.sky?.flashLightning?.();
    thunderPending = true;
    thunderIn = rngFx.range(0.4, 2); // distance delay; nearer strikes are louder
    thunderVol = clamp((0.95 - (thunderIn - 0.4) * 0.28) * (0.55 + 0.45 * intensity), 0.35, 1);
  }

  // ---------------------------------------------------------------- ground mist
  function makeMistTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    const blob = (cx, cy, r, a) => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(0.55, `rgba(255,255,255,${a * 0.42})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
    };
    blob(128, 128, 122, 0.5);  // soft core + offset lobes so spinning planes read as wisps
    blob(86, 104, 72, 0.26);
    blob(172, 152, 80, 0.24);
    blob(142, 84, 56, 0.20);
    return new THREE.CanvasTexture(c);
  }

  function buildMist() {
    mistGroup = new THREE.Group();
    mistGroup.name = 'weather-mist';
    mistGroup.visible = false;
    const tex = makeMistTexture();
    const geo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < MIST_COUNT; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: 0xaab2b8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = 2;
      const ang = rngFx.range(0, Math.PI * 2);
      const dist = rngFx.range(8, 34);
      const driftAng = rngFx.range(0, Math.PI * 2);
      const size = rngFx.range(22, 38) * rngFx.range(0.85, 1.25);
      mesh.scale.set(size, size, 1);
      planes.push({
        mesh, mat,
        x: Math.sin(ang) * dist,
        z: Math.cos(ang) * dist,
        dx: Math.sin(driftAng) * rngFx.range(0.3, 0.9),
        dz: Math.cos(driftAng) * rngFx.range(0.3, 0.9),
        spin: rngFx.range(0, Math.PI * 2),
        spinV: rngFx.range(-0.05, 0.05),
        hover: rngFx.range(0.5, 1.5),
        baseOp: rngFx.range(0.1, 0.2),
      });
      mistGroup.add(mesh);
    }
    Game.engine.scene.add(mistGroup);
  }

  function updateMistColor() {
    let fromSky = false;
    const fc = Game.world.sky?.getFogColor?.();
    if (fc) {
      if (fc.isColor) { _col.copy(fc); fromSky = true; }
      else if (typeof fc === 'number') { _col.setHex(fc); fromSky = true; }
    }
    if (fromSky) {
      _col.lerp(_white, 0.18); // a touch lighter than the fog so the wisps read
    } else {
      const h = state.time.hour;
      const day = smoothstep(4.5, 7.5, h) * (1 - smoothstep(17, 20.5, h));
      _col.setHex(0xaab2b8).multiplyScalar(0.22 + 0.78 * day);
    }
    for (let i = 0; i < planes.length; i++) planes[i].mat.color.copy(_col);
  }

  function updateMist(dt) {
    if (!mistGroup) return;
    const h = state.time.hour;
    let target = 0.6 * smoothstep(4.5, 5.5, h) * (1 - smoothstep(7.5, 8.6, h)); // dawn mist
    if (regionId === 'mirefen' || regionId === 'crypt') target = 1;
    if (currentType === 'fog') target = Math.max(target, 0.45 * intensity);
    mistFactor = damp(mistFactor, target, 1.4, dt);
    const vis = mistFactor > 0.02;
    if (mistGroup.visible !== vis) mistGroup.visible = vis;
    if (!vis) return;

    colT += dt;
    if (colT >= 0.25) { colT = 0; updateMistColor(); }

    const cam = Game.engine.camera.position;
    for (let i = 0; i < MIST_COUNT; i++) {
      const p = planes[i];
      const on = i < mistVisibleCount;
      if (p.mesh.visible !== on) p.mesh.visible = on;
      if (!on) continue;
      p.x += p.dx * dt;
      p.z += p.dz * dt;
      p.spin += p.spinV * dt;
      const ddx = p.x - cam.x, ddz = p.z - cam.z;
      if (ddx * ddx + ddz * ddz > MIST_WRAP * MIST_WRAP) {
        const a = rngFx.range(0, Math.PI * 2);
        const d = rngFx.range(20, 36);
        p.x = cam.x + Math.sin(a) * d;
        p.z = cam.z + Math.cos(a) * d;
      }
      const gy = Game.world.terrain?.getHeight?.(p.x, p.z) ?? (cam.y - 1.7);
      p.mesh.position.set(p.x, gy + p.hover, p.z);
      p.mesh.rotation.z = p.spin;
      const op = p.baseOp * mistFactor;
      if (Math.abs(p.mat.opacity - op) > 0.004) p.mat.opacity = op;
    }
  }

  // ------------------------------------------------------------------- module
  function force(type) {
    const ok = startTransition(type);
    if (ok) rollH = rngWx.range(3, 7);
    return ok;
  }

  const api = {
    name: 'weather',
    alwaysTick: true,

    init() {
      buildMist();
      const applyQ = (q) => { mistVisibleCount = q === 'low' ? 4 : q === 'medium' ? 6 : MIST_COUNT; };
      applyQ(state.settings.quality);
      bus.on(EVT.QUALITY_CHANGED, (p) => applyQ(p?.quality));
      bus.on(EVT.GAME_LOADED, () => {
        // saveload restored state.weather (same object) — adopt it and resync consumers
        currentType = TYPES.includes(state.weather.type) ? state.weather.type : 'clear';
        intensity = clamp(+state.weather.intensity || 0, 0, 1);
        pendingType = null;
        phase = intensity >= 1 ? PH_STEADY : PH_IN;
        blendDur = rngWx.range(8, 15);
        rollH = rngWx.range(3, 7);
        lastStamp = -1;
        lightningArmed = false;
        lastPrecip = -1;
        bus.emit(EVT.WEATHER_CHANGED, { type: currentType, intensity });
      });
    },

    update(dt, t) {
      lastT = t;

      // -- advance the roll clock in in-game hours (falls back to real-time scaling
      //    when the sky module is absent or time just jumped via load/sleep)
      const tt = state.time;
      const stamp = (tt.day || 1) * 24 + (tt.hour || 0);
      let dh = stamp - lastStamp;
      lastStamp = stamp;
      if (!(dh > 0) || dh > 12) dh = dt * (24 / (tt.daySeconds || 600));
      rollH -= dh;

      // -- player region, throttled to 2 Hz
      regionT += dt;
      if (regionT >= 0.5) { regionT = 0; updateRegion(); }

      // -- intensity blending
      if (phase === PH_OUT) {
        intensity -= dt / outDur;
        if (intensity <= 0) switchNow();
      } else if (phase === PH_IN) {
        intensity += dt / blendDur;
        if (intensity >= 1) { intensity = 1; phase = PH_STEADY; }
      }
      intensity = clamp(intensity, 0, 1);
      state.weather.type = currentType;
      state.weather.intensity = intensity;

      if (rollH <= 0) doRoll();

      // -- precipitation (storm rains harder than rain)
      const precip = currentType === 'rain' ? 0.7 * intensity
        : currentType === 'storm' ? intensity : 0;
      if (precip !== lastPrecip &&
          (precip === 0 || precip >= 0.999 || Math.abs(precip - lastPrecip) > 0.015)) {
        Game.vfx.particles?.setWeatherPrecip?.('rain', precip);
        lastPrecip = precip;
      }

      // -- storm lightning + delayed thunder
      if (currentType === 'storm' && intensity > 0.35) {
        if (!lightningArmed) { lightningArmed = true; lightningIn = rngFx.range(6, 20); }
        lightningIn -= dt;
        if (lightningIn <= 0) fireLightning();
      } else {
        lightningArmed = false;
      }
      if (thunderPending) {
        thunderIn -= dt;
        if (thunderIn <= 0) {
          thunderPending = false;
          bus.emit(EVT.SFX, { name: 'thunder', vol: thunderVol });
        }
      }

      updateMist(dt);
    },

    current() { return state.weather; }, // live {type, intensity}
    force,

    // 0..1 wind driver for vegetation sway / particles (slow gusting)
    windStrength() {
      const base = WIND_BASE[currentType] ?? 0.2;
      return clamp(0.08 + base * intensity * (0.85 + 0.15 * Math.sin(lastT * 0.6 + 1.7)), 0, 1);
    },
  };

  if (Game.debug) Game.debug.weather = force;
  return api;
}
