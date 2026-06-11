// vfx/postfx.js — EffectComposer pipeline + cinematic color grade (tint/desat, vignette, damage flash, grain, death/level-up/fade) (owner: postfx)
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';
import { clamp, lerp, invLerp, smoothstep, damp } from '../core/utils.js';

const BLOOM_STRENGTH = 0.55;
const BLOOM_RADIUS = 0.6;
const BLOOM_THRESHOLD = 0.82;
const VIG_BASE = 0.32;
const VIG_START = 0.52;
const GRAIN_AMT = 0.035;
const BIOME_POLL_S = 0.5; // poll terrain.getBiome at 2 Hz
const DEATH_RAMP_S = 2.0; // desaturate over 2 s when MODE = DEAD
const DEATH_RESTORE_S = 0.7;
const DMG_DECAY_PER_S = 1 / 0.5; // red edge flash fades out over .5 s

const GRADE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Runs on linear HDR values (before OutputPass tonemap), so emissives still bloom-feed correctly.
const GRADE_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uSat;
uniform vec3 uTint;
uniform vec3 uLift;
uniform float uVigAmt;
uniform float uVigStart;
uniform float uDamage;
uniform float uGrain;
uniform float uGold;
uniform float uFade;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 col = texture2D(tDiffuse, vUv).rgb;

  // white-balance tint + shadow lift (lift fades out toward highlights)
  col *= uTint;
  col += uLift * (1.0 - clamp(col, 0.0, 1.0));

  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, uSat);

  // level-up golden lift, weighted toward highlights
  col += uGold * vec3(0.17, 0.12, 0.045) * (0.35 + 0.65 * clamp(luma, 0.0, 1.0));

  // elliptical corner vignette
  vec2 q = (vUv - 0.5) * vec2(1.2, 1.0) * 2.0;
  float d = length(q);
  col *= 1.0 - uVigAmt * smoothstep(uVigStart, 1.62, d);

  // red edge flash (damage / low hp pulse) hugging the vignette band
  float edge = smoothstep(max(uVigStart - 0.28, 0.05), 1.35, d);
  col = mix(col, vec3(0.40, 0.012, 0.012), clamp(uDamage * edge, 0.0, 0.85));

  // animated film grain, luminance-weighted (stronger in shadows)
  float n = hash12(gl_FragCoord.xy + vec2(fract(uTime * 0.731) * 951.3, fract(uTime * 0.367) * 717.7));
  col += (n - 0.5) * uGrain * (1.0 - clamp(luma, 0.0, 1.0) * 0.72);

  // teleport / transition black overlay
  col = mix(col, vec3(0.0), uFade);

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

export function createPostFX(Game) {
  const engine = Game.engine;
  const state = Game.state;

  let composer = null;
  let renderPass = null;
  let gtaoPass = null;
  let bloomPass = null;
  let gradePass = null;
  let fxaaPass = null;
  let outputPass = null;
  let u = null; // grade uniforms shortcut
  let enabled = true;

  // damped grade state (zero per-frame allocations — reusable temps below)
  const tintCur = new THREE.Color(1, 1, 1);
  const liftCur = new THREE.Color(0, 0, 0);
  let satCur = 1;
  const _tintT = new THREE.Color();
  const _liftT = new THREE.Color();
  const _c = new THREE.Color();
  const _size = new THREE.Vector2();

  let biomeTimer = 0;
  let biomeTarget = 0;
  let biomeCur = 0;
  let dmgFlash = 0; // transient red edge pulse 0..1
  let deathW = 0; // death desaturation ramp 0..1
  let goldAge = 99; // seconds since LEVEL_UP (>1 = inactive)
  let fadeCur = 0;
  let fadeTarget = 0;
  let fadeMs = 600;
  let fadeResolve = null;

  const renderHook = (dt) => composer.render(dt);

  function ensureGTAO() {
    if (gtaoPass || !composer) return;
    engine.renderer.getDrawingBufferSize(_size);
    gtaoPass = new GTAOPass(engine.scene, engine.camera, Math.max(1, _size.x | 0), Math.max(1, _size.y | 0));
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = 0.9;
    composer.insertPass(gtaoPass, 1); // directly after RenderPass
  }

  function applyQuality() {
    if (!composer) return;
    const q = engine.quality;
    composer.setPixelRatio(engine.renderer.getPixelRatio());
    composer.setSize(window.innerWidth, window.innerHeight);
    if (q.ao) ensureGTAO(); // built lazily — low/medium/high never pay for its render targets
    if (gtaoPass) gtaoPass.enabled = !!q.ao;
    if (bloomPass) bloomPass.enabled = q.bloom !== false;
  }

  function onResize() {
    composer?.setSize(window.innerWidth, window.innerHeight);
  }

  function onPlayerDamaged(payload) {
    const amount = payload?.amount ?? 0;
    const maxHp = state.player.derived?.maxHp ?? 100;
    flashDamage(0.3 + (amount / Math.max(1, maxHp)) * 2.6);
  }

  function flashDamage(strength = 0.5) {
    dmgFlash = clamp(Math.max(dmgFlash, strength), 0, 1);
  }

  function fade(out = true, ms = 600) {
    fadeTarget = out ? 1 : 0;
    fadeMs = Math.max(1, ms ?? 600);
    if (fadeResolve) { fadeResolve(); fadeResolve = null; } // never leave an older caller hanging
    if (Math.abs(fadeCur - fadeTarget) < 1e-4) {
      fadeCur = fadeTarget;
      return Promise.resolve();
    }
    return new Promise((resolve) => { fadeResolve = resolve; });
  }

  function setEnabled(v) {
    enabled = !!v;
    if (composer) engine.setRenderHook(enabled ? renderHook : null);
  }

  return {
    name: 'postfx',
    alwaysTick: true,
    fade,
    setEnabled,
    flashDamage,

    init() {
      const renderer = engine.renderer;
      composer = new EffectComposer(renderer);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(window.innerWidth, window.innerHeight);

      renderPass = new RenderPass(engine.scene, engine.camera);
      composer.addPass(renderPass);

      engine.renderer.getDrawingBufferSize(_size);
      bloomPass = new UnrealBloomPass(new THREE.Vector2(_size.x, _size.y), BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
      composer.addPass(bloomPass);

      gradePass = new ShaderPass({
        name: 'EmberGradeShader',
        uniforms: {
          tDiffuse: { value: null },
          uTime: { value: 0 },
          uSat: { value: 1 },
          uTint: { value: new THREE.Color(1, 1, 1) },
          uLift: { value: new THREE.Color(0, 0, 0) },
          uVigAmt: { value: VIG_BASE },
          uVigStart: { value: VIG_START },
          uDamage: { value: 0 },
          uGrain: { value: GRAIN_AMT },
          uGold: { value: 0 },
          uFade: { value: 0 },
        },
        vertexShader: GRADE_VERT,
        fragmentShader: GRADE_FRAG,
      });
      composer.addPass(gradePass);
      u = gradePass.uniforms;

      fxaaPass = new FXAAPass();
      composer.addPass(fxaaPass);

      outputPass = new OutputPass();
      composer.addPass(outputPass);

      applyQuality();
      if (enabled) engine.setRenderHook(renderHook);

      window.addEventListener('resize', onResize);
      bus.on(EVT.QUALITY_CHANGED, applyQuality);
      bus.on(EVT.PLAYER_DAMAGED, onPlayerDamaged);
      bus.on(EVT.LEVEL_UP, () => { goldAge = 0; });
      bus.on(EVT.PLAYER_RESPAWN, () => { dmgFlash = 0; });
      bus.on(EVT.GAME_LOADED, () => { dmgFlash = 0; goldAge = 99; });
    },

    update(dt, t) {
      if (!u) return;

      // 1 ---- time-of-day grade weights from the world clock
      const hour = state.time.hour;
      const nightW = hour < 12 ? 1 - smoothstep(4.8, 7.2, hour) : smoothstep(19.0, 21.2, hour);
      const dawnW = smoothstep(2.0, 0.55, Math.abs(hour - 6.6));
      const duskW = smoothstep(2.2, 0.7, Math.abs(hour - 19.1));
      const warm = Math.max(dawnW, duskW) * (1 - nightW * 0.85);

      // 2 ---- crypt/marsh cold-green desat — biome polled at 2 Hz, guarded (terrain may be absent)
      biomeTimer -= dt;
      if (biomeTimer <= 0) {
        biomeTimer = BIOME_POLL_S;
        const cam = engine.camera.position;
        const b = Game.world.terrain?.getBiome?.(cam.x, cam.z);
        if (b) {
          const w = b.weights;
          biomeTarget = w
            ? clamp((w.crypt ?? 0) + (w.marsh ?? 0), 0, 1)
            : (b.id === 'crypt' || b.id === 'marsh' ? 1 : 0);
        } else {
          biomeTarget = 0;
        }
      }
      biomeCur = damp(biomeCur, biomeTarget, 1.6, dt);

      // 3 ---- compose grade targets: neutral day -> warm dawn/dusk -> cool night -> biome gloom
      _tintT.setRGB(1, 1, 1);
      _liftT.setRGB(0, 0, 0);
      let satT = 1;
      if (warm > 0.001) {
        _c.setRGB(1.075, 1.0, 0.915);
        _tintT.lerp(_c, warm * 0.85);
        _c.setRGB(0.035, 0.016, 0.001);
        _liftT.lerp(_c, warm);
      }
      if (nightW > 0.001) {
        satT = lerp(satT, 0.82, nightW);
        _c.setRGB(0.905, 0.962, 1.085);
        _tintT.lerp(_c, nightW);
        _c.setRGB(0.0, 0.011, 0.034);
        _liftT.lerp(_c, nightW);
      }
      if (biomeCur > 0.004) {
        satT *= lerp(1, 0.74, biomeCur);
        _c.setRGB(0.9, 1.012, 0.935);
        _tintT.lerp(_c, biomeCur * 0.72);
        _c.setRGB(0.004, 0.014, 0.009);
        _liftT.lerp(_c, biomeCur * 0.5);
      }
      const k = 1 - Math.exp(-2.6 * dt);
      tintCur.lerp(_tintT, k);
      liftCur.lerp(_liftT, k);
      satCur = damp(satCur, satT, 2.6, dt);

      // 4 ---- death desaturation ramp (MODE DEAD), restores on respawn/mode change
      const dead = state.mode === MODES.DEAD;
      deathW = dead
        ? Math.min(1, deathW + dt / DEATH_RAMP_S)
        : Math.max(0, deathW - dt / DEATH_RESTORE_S);
      const deathE = smoothstep(0, 1, deathW);

      // 5 ---- damage flash decay + persistent low-hp pulse (<25%)
      dmgFlash = Math.max(0, dmgFlash - dt * DMG_DECAY_PER_S);
      let pulse = dmgFlash;
      if (!dead && state.worldActive()) {
        const p = state.player;
        const ratio = p.hp / Math.max(1, p.derived?.maxHp ?? 100);
        if (p.hp > 0 && ratio < 0.25) {
          const w = invLerp(0.25, 0.06, ratio);
          pulse = Math.max(pulse, w * (0.32 + 0.2 * Math.sin(t * 5.2)));
        }
      }

      // 6 ---- level-up golden lift: fast attack, ~1 s release
      let gold = 0;
      if (goldAge < 1) {
        goldAge += dt;
        gold = smoothstep(0, 0.12, goldAge) * (1 - smoothstep(0.3, 1, goldAge));
      }

      // 7 ---- fade-to-black stepping, resolve waiter on arrival
      if (fadeCur !== fadeTarget) {
        const step = (dt * 1000) / fadeMs;
        fadeCur = fadeCur < fadeTarget
          ? Math.min(fadeTarget, fadeCur + step)
          : Math.max(fadeTarget, fadeCur - step);
        if (fadeCur === fadeTarget && fadeResolve) { fadeResolve(); fadeResolve = null; }
      }

      // 8 ---- write uniforms (uniform writes are cheap; no DOM involved)
      u.uTime.value = t % 64; // keep grain hash in float-precision range
      u.uSat.value = lerp(satCur, 0.1, deathE);
      u.uTint.value.copy(tintCur);
      u.uLift.value.copy(liftCur);
      u.uVigAmt.value = lerp(VIG_BASE + pulse * 0.24, 0.82, deathE);
      u.uVigStart.value = lerp(VIG_START, 0.1, deathE);
      u.uDamage.value = clamp(pulse, 0, 1);
      u.uGold.value = gold;
      u.uFade.value = fadeCur;
    },
  };
}
