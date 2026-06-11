// entities/npc.js — villager entities: homes, wander, day/night schedule, dialogue facing (owner: npc agent)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import {
  clamp, damp, dampAngle, angleTo, dist2D, resolveCollisions2D, RNG,
} from '../core/utils.js';
import { MODES } from '../core/gameState.js';

const AMBLE_SPEED = 0.85;
const COMMUTE_SPEED = 1.15;
const NPC_RADIUS = 0.38;
const PLATE_DIST2 = 14 * 14;
const RIG_SLEEP_DIST2 = 70 * 70;
const ROUTE_VIA_SQUARE = 30;     // longer walks are routed through the village square
const SQUARE = [0, 0];

const _v1 = new THREE.Vector3();

export function createNPCs(Game) {
  const byId = new Map();   // npcId -> entity
  const list = [];
  let talkingWith = null;   // npcId currently in dialogue
  let built = false;

  const terrainH = (x, z) => Game.world?.terrain?.getHeight?.(x, z) ?? 0;
  const playerEnt = () => Game.entities?.player ?? null;
  const isNight = () => Game.world?.sky?.isNight?.() ?? false;

  // ------------------------------------------------------------ helpers
  function poiPos(id) {
    const pois = Game.data?.WORLD?.pois;
    if (Array.isArray(pois)) {
      for (const p of pois) if (p.id === id) return p.pos;
    }
    return null;
  }

  function fallbackRig(palette) {
    const g = new THREE.Group();
    const cloth = new THREE.MeshStandardMaterial({
      color: palette?.cloth ?? 0x5c6358, roughness: 0.92, flatShading: true,
    });
    const skin = new THREE.MeshStandardMaterial({
      color: palette?.skin ?? 0xc9a07e, roughness: 0.85, flatShading: true,
    });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.8, 3, 8), cloth);
    body.position.y = 0.92; body.castShadow = true;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.3, 0.28), skin);
    head.position.y = 1.56; head.castShadow = true;
    g.add(body, head);
    return {
      group: g, bones: {},
      update() {}, playAnim() {}, setMoveBlend() {}, setTint() {}, equip() {},
      getChestWorld(out) { out = out || _v1; out.copy(g.position); out.y += 1.2; return out; },
      dispose() {},
      _onDialogueEnd() {},
    };
  }

  // gold name + title hover card
  function makePlate(name, title) {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 80;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 256, 80);
    ctx.textAlign = 'center';
    ctx.font = '600 26px Palatino, serif';
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 5;
    ctx.fillStyle = '#c8a24a';
    ctx.fillText(name, 128, 34, 240);
    if (title) {
      ctx.font = 'italic 17px Palatino, serif';
      ctx.fillStyle = '#d8cdb4';
      ctx.fillText(title, 128, 60, 244);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    const spr = new THREE.Sprite(mat);
    spr.scale.set(1.45, 0.45, 1);
    spr.visible = false;
    spr.renderOrder = 4;
    return { spr, mat, tex };
  }

  // ------------------------------------------------------------ build one npc
  function buildNPC(def, rng) {
    const homeP = poiPos(def.home) ?? SQUARE;
    const jx = rng.range(-1.5, 1.5), jz = rng.range(-1.5, 1.5);
    const hx = homeP[0] + jx, hz = homeP[1] + jz;

    const app = def.appearance ?? {};
    let rig = null;
    try {
      rig = Game.factories?.characterMesh?.build?.({
        kind: 'npc',
        name: def.name,
        palette: app.palette,
        hood: !!app.hood,
        apron: !!app.apron,
        scale: def.id === 'npc_mab' ? 0.8 : 1, // the village child
      }) ?? null;
    } catch (err) {
      console.error('[npcs] characterMesh.build failed for', def.id, err);
    }
    if (!rig?.group) rig = fallbackRig(app.palette);

    const group = new THREE.Group();
    group.name = def.id;
    group.add(rig.group);
    group.position.set(hx, terrainH(hx, hz), hz);
    const yaw0 = rng.range(0, Math.PI * 2);
    group.rotation.y = yaw0;

    // night anchor: inn-goers ring the hearth, homebodies stay put
    let nightP = homeP, nightOff = [jx, jz];
    if (def.schedule?.nightPos && def.schedule.nightPos !== 'home') {
      const np = poiPos(def.schedule.nightPos);
      if (np) {
        nightP = np;
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(2.2, 4.2);
        nightOff = [Math.cos(a) * r, Math.sin(a) * r];
      }
    }

    const s = {
      state: 'idle', stateT: 0,
      pauseT: rng.range(0.5, 3),
      thinkAcc: rng.range(0, 0.3),
      homeX: hx, homeZ: hz,
      nightX: nightP[0] + nightOff[0], nightZ: nightP[1] + nightOff[1],
      anchorNight: false,           // which anchor we are currently honoring
      wpX: hx, wpZ: hz,             // current waypoint
      wp2X: null, wp2Z: null,       // optional second leg (route via square)
      wanderR: clamp(def.wanderRadius ?? 6, 2, 15),
      curX: hx, curZ: hz,
      commute: false,
      vx: 0, vz: 0,
      yaw: yaw0, wantYaw: yaw0,
      plateShown: false,
      rng,
    };

    const entity = {
      id: def.id,
      npcId: def.id,
      kind: 'npc',
      faction: 'village',
      name: def.name,
      title: def.title ?? '',
      interactLabel: 'Talk to ' + def.name,
      object3D: group,
      rig,
      radius: NPC_RADIUS,
      alive: true,
      hp: 80, maxHp: 80, level: 1,
      _ai: s,
      update() {}, // driven by the module update
      takeDamage(info) {
        // villagers are essential — they flinch, they do not fall
        if (!entity.alive) return;
        if ((info?.amount ?? 0) > 0 && s.state !== 'talk') rig?.playAnim?.('hit');
      },
      dispose() {
        const i = list.indexOf(entity);
        if (i >= 0) list.splice(i, 1);
        byId.delete(def.id);
        entity.alive = false;
        Game.entities?.remove?.(entity);
        if (entity._plate) {
          entity._plate.mat.dispose?.();
          entity._plate.tex.dispose?.();
          entity._plate = null;
        }
        try { rig?.dispose?.(); } catch { /* factory owned */ }
      },
    };

    entity._plate = makePlate(def.name, def.title);
    if (entity._plate) {
      entity._plate.spr.position.y = (def.id === 'npc_mab' ? 1.75 : 2.1);
      group.add(entity._plate.spr);
    }

    byId.set(def.id, entity);
    list.push(entity);
    Game.entities?.add?.(entity);
    rig.playAnim?.('idle');
    return entity;
  }

  // ------------------------------------------------------------ routing
  function setDestination(s, x, z) {
    const px = s.curX, pz = s.curZ;
    if (dist2D(px, pz, x, z) > ROUTE_VIA_SQUARE) {
      // swing through the village square so walks don't cut through buildings
      s.wpX = SQUARE[0] + s.rng.range(-3, 3);
      s.wpZ = SQUARE[1] + s.rng.range(-3, 3);
      s.wp2X = x; s.wp2Z = z;
    } else {
      s.wpX = x; s.wpZ = z;
      s.wp2X = null; s.wp2Z = null;
    }
    s.state = 'walk'; s.stateT = 0;
  }

  function think(e) {
    const s = e._ai;
    if (s.state === 'talk') return;

    // schedule: head for the inn at dusk, home at dawn
    const wantNight = isNight();
    if (wantNight !== s.anchorNight) {
      s.anchorNight = wantNight;
      const ax = wantNight ? s.nightX : s.homeX;
      const az = wantNight ? s.nightZ : s.homeZ;
      if (dist2D(s.curX, s.curZ, ax, az) > 2.5) {
        setDestination(s, ax, az);
        s.commute = true;
        return;
      }
    }

    if (s.state === 'idle' && s.pauseT <= 0) {
      // amble: small wander around the current anchor
      const ax = s.anchorNight ? s.nightX : s.homeX;
      const az = s.anchorNight ? s.nightZ : s.homeZ;
      const a = s.rng.range(0, Math.PI * 2);
      const r = s.rng.range(1.2, s.wanderR);
      s.commute = false;
      setDestination(s, ax + Math.cos(a) * r, az + Math.sin(a) * r);
    }
  }

  function updateNPC(e, dt, t, player, px, pz) {
    const s = e._ai;
    const pos = e.object3D.position;
    s.curX = pos.x; s.curZ = pos.z;
    s.stateT += dt;

    const dP2 = (pos.x - px) * (pos.x - px) + (pos.z - pz) * (pos.z - pz);

    s.thinkAcc += dt;
    if (s.thinkAcc >= 0.3) { s.thinkAcc = 0; think(e); }

    switch (s.state) {
      case 'idle': {
        s.pauseT -= dt;
        s.vx = damp(s.vx, 0, 10, dt);
        s.vz = damp(s.vz, 0, 10, dt);
        // look around now and then
        if (s.pauseT > 0 && s.rng.chance(dt * 0.25)) {
          s.wantYaw = s.yaw + s.rng.range(-1.1, 1.1);
        }
        break;
      }
      case 'walk': {
        const speed = s.commute ? COMMUTE_SPEED : AMBLE_SPEED;
        const dx = s.wpX - pos.x, dz = s.wpZ - pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.55 || s.stateT > 90) {
          if (s.wp2X !== null) {
            s.wpX = s.wp2X; s.wpZ = s.wp2Z;
            s.wp2X = null; s.wp2Z = null;
            s.stateT = 0;
          } else {
            s.state = 'idle'; s.stateT = 0;
            s.pauseT = s.rng.range(2, 6.5);
            s.vx = 0; s.vz = 0;
          }
        } else {
          s.vx = damp(s.vx, (dx / d) * speed, 7, dt);
          s.vz = damp(s.vz, (dz / d) * speed, 7, dt);
          pos.x += s.vx * dt;
          pos.z += s.vz * dt;
          s.wantYaw = Math.atan2(dx, dz);
        }
        break;
      }
      case 'talk': {
        s.vx = 0; s.vz = 0;
        if (player) {
          s.wantYaw = angleTo(pos.x, pos.z, player.object3D.position.x, player.object3D.position.z);
        }
        break;
      }
      default:
        s.state = 'idle';
        break;
    }

    // ground + colliders + facing
    pos.y = terrainH(pos.x, pos.z);
    if (s.state === 'walk' && Game.world?.colliders) {
      resolveCollisions2D(pos, NPC_RADIUS, Game.world.colliders);
    }
    s.yaw = dampAngle(s.yaw, s.wantYaw, s.state === 'talk' ? 7 : 5, dt);
    e.object3D.rotation.y = s.yaw;

    // locomotion blend + rig tick (sleep when far away)
    const spd = Math.hypot(s.vx, s.vz);
    e.rig?.setMoveBlend?.(clamp(spd / 2.4, 0, 0.55), false);
    if (dP2 < RIG_SLEEP_DIST2) e.rig?.update?.(dt, t);

    // nameplate
    const plate = e._plate;
    if (plate) {
      const show = dP2 < PLATE_DIST2 && Game.state?.mode !== MODES.DIALOGUE;
      if (show !== s.plateShown) { s.plateShown = show; plate.spr.visible = show; }
    }
  }

  // ------------------------------------------------------------ module api
  const api = {
    name: 'npcs',

    get(npcId) { return byId.get(npcId) ?? null; },
    count() { return list.length; },
    get list() { return list; },

    init() {
      if (built) return;
      built = true;
      const NPCS = Game.data?.NPCS ?? {};
      const seed = (Game.state?.seed ?? 20260611) ^ 0x5f3759df;
      let idx = 0;
      for (const id of Object.keys(NPCS)) {
        try { buildNPC(NPCS[id], new RNG(seed + idx * 7919)); }
        catch (err) { console.error('[npcs] failed to build', id, err); }
        idx++;
      }

      bus.on(EVT.DIALOGUE_STARTED, (p) => {
        const e = p?.npcId ? byId.get(p.npcId) : null;
        if (!e) return;
        talkingWith = p.npcId;
        const s = e._ai;
        s.state = 'talk'; s.stateT = 0;
        s.vx = 0; s.vz = 0;
        e.rig?.playAnim?.('talk');
      });
      bus.on(EVT.DIALOGUE_ENDED, (p) => {
        const id = p?.npcId ?? talkingWith;
        const e = id ? byId.get(id) : null;
        talkingWith = null;
        if (!e) return;
        const s = e._ai;
        try { e.rig?._onDialogueEnd?.(); } catch { /* rig owned */ }
        if (s.state === 'talk') {
          s.state = 'idle'; s.stateT = 0;
          s.pauseT = 1 + s.rng.range(0, 1.5);
        }
      });
    },

    update(dt, t) {
      const player = playerEnt();
      let px = 0, pz = 0;
      if (player) { px = player.object3D.position.x; pz = player.object3D.position.z; }
      for (let i = 0; i < list.length; i++) updateNPC(list[i], dt, t, player, px, pz);
    },
  };

  return api;
}
