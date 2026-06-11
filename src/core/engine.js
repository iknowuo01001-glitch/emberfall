// core/engine.js — renderer, camera, main loop, system scheduler, quality presets (spine)
import * as THREE from 'three';
import { bus, EVT } from './events.js';
import { clamp } from './utils.js';

export const QUALITY = {
  low:    { pixelRatio: 1.0, shadow: 1024, shadows: true,  grassMult: 0.35, bloom: false, ao: false, far: 700 },
  medium: { pixelRatio: 1.25, shadow: 2048, shadows: true, grassMult: 0.7,  bloom: true,  ao: false, far: 900 },
  high:   { pixelRatio: 1.5, shadow: 2048, shadows: true,  grassMult: 1.0,  bloom: true,  ao: false, far: 1100 },
  ultra:  { pixelRatio: 2.0, shadow: 4096, shadows: true,  grassMult: 1.3,  bloom: true,  ao: true,  far: 1300 },
};

export function createEngine(canvas, state) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.info.autoReset = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 1100);

  const clock = new THREE.Clock();
  const systems = [];
  let renderHook = null;

  // brief slow-motion on heavy hits ("hit stop")
  let hitstopUntil = 0;
  bus.on(EVT.HITSTOP, ({ ms }) => { hitstopUntil = performance.now() + clamp(ms ?? 70, 10, 220); });

  let fpsFrames = 0, fpsTime = 0;

  const engine = {
    name: 'engine',
    renderer, scene, camera, clock,
    fps: 60,
    quality: QUALITY[state.settings.quality] || QUALITY.high,

    addSystem(sys) {
      if (!sys || typeof sys.update !== 'function') return;
      systems.push(sys);
    },
    setRenderHook(fn) { renderHook = fn; },

    applyQuality(name) {
      const q = QUALITY[name];
      if (!q) return;
      state.settings.quality = name;
      engine.quality = q;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio));
      camera.far = q.far;
      camera.updateProjectionMatrix();
      bus.emit(EVT.QUALITY_CHANGED, { quality: name, q });
    },

    start() {
      renderer.setAnimationLoop(loop);
    },
  };

  function loop() {
    let dt = Math.min(clock.getDelta(), 0.05); // clamp tab-switch spikes
    const now = performance.now();
    if (now < hitstopUntil) dt *= 0.06;
    const t = clock.elapsedTime;

    const worldActive = state.worldActive();
    for (const sys of systems) {
      if (!sys.alwaysTick && !worldActive) continue;
      try { sys.update(dt, t); }
      catch (err) {
        if (!sys._errLogged) {
          sys._errLogged = true;
          console.error(`[engine] system "${sys.name}" update error (muted after first):`, err);
        }
      }
    }

    if (worldActive) state.player.playSeconds += dt;

    if (renderHook) renderHook(dt);
    else renderer.render(scene, camera);

    bus.emit(EVT.TICK, { dt, t });

    fpsFrames++; fpsTime += dt;
    if (fpsTime >= 1) {
      engine.fps = Math.round(fpsFrames / fpsTime);
      fpsFrames = 0; fpsTime = 0;
    }
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  engine.applyQuality(state.settings.quality);
  return engine;
}
