// entities/characterMesh.js — humanoid rig factory: procedural body + equipment visuals + pose-keyframe animation (owner: characterMesh)
import * as THREE from 'three';
import { clamp, lerp, smoothstep, damp, mulberry32 } from '../core/utils.js';
import { bus, EVT } from '../core/events.js';

// ============================================================ bone channel layout
// Flat float layout: 3 euler floats per bone + 2 specials (_py pelvis y-offset, _pz pelvis z-offset).
const BONES = ['pelvis', 'spine', 'chest', 'neck', 'head', 'jaw',
  'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR',
  'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR'];
const NB = BONES.length;
const NCH = NB * 3 + 2;
const I_PY = NB * 3, I_PZ = NB * 3 + 1;
// upper-body mask = spine..handR — contiguous float range [3, 36)
const UP_A = 3, UP_B = 36;
const PELVIS_Y = 0.98;

// Conventions (character faces +Z, +X is the character's LEFT):
//   hanging bones (arms/legs): rx<0 swings forward, shin rx>0 = knee bend, fore rx<0 = elbow bend
//   upward bones (spine/chest/neck/head): rx>0 leans forward; ry>0 twists toward character's left
const BASE_POSE = {
  armL: [0.06, 0, 0.12], foreL: [-0.16, 0, 0.04],
  armR: [0.06, 0, -0.12], foreR: [-0.16, 0, -0.04],
  legL: [0, 0, 0.03], legR: [0, 0, -0.03],
  shinL: [0.04, 0, 0], shinR: [0.04, 0, 0],
};

// mirror a pose left<->right (swap L/R bones, negate ry/rz everywhere)
function mirrorPose(p) {
  const out = {};
  for (const k in p) {
    if (k === '_py' || k === '_pz') { out[k] = p[k]; continue; }
    let nk = k;
    if (k.endsWith('L')) nk = k.slice(0, -1) + 'R';
    else if (k.endsWith('R')) nk = k.slice(0, -1) + 'L';
    const v = p[k];
    out[nk] = [v[0], -(v[1] || 0), -(v[2] || 0)];
  }
  return out;
}

// ============================================================ animation library (authoring)
function buildAnimDefs() {
  const walkContact = {
    legL: [-0.52, 0, 0.03], shinL: [0.10, 0, 0], footL: [0.16, 0, 0],
    legR: [0.42, 0, -0.03], shinR: [0.55, 0, 0], footR: [-0.24, 0, 0],
    armL: [0.35, 0, 0.12], foreL: [-0.12, 0, 0.04],
    armR: [-0.42, 0, -0.12], foreR: [-0.42, 0, -0.04],
    pelvis: [0, -0.07, 0.025], spine: [0.02, 0, 0], chest: [0.045, 0.07, -0.012],
    neck: [0.01, 0, 0], head: [0.015, -0.025, 0], _py: -0.022,
  };
  const walkPass = {
    legL: [0.03, 0, 0.03], shinL: [0.08, 0, 0], footL: [0.02, 0, 0],
    legR: [-0.06, 0, -0.03], shinR: [0.92, 0, 0], footR: [0.32, 0, 0],
    armL: [0.02, 0, 0.12], foreL: [-0.18, 0, 0.04],
    armR: [-0.05, 0, -0.12], foreR: [-0.28, 0, -0.04],
    pelvis: [0, 0, -0.012], chest: [0.03, 0, 0.01], _py: -0.004,
  };
  const runContact = {
    legL: [-0.88, 0, 0.03], shinL: [0.30, 0, 0], footL: [0.25, 0, 0],
    legR: [0.62, 0, -0.03], shinR: [1.05, 0, 0], footR: [-0.40, 0, 0],
    armL: [0.55, 0, 0.14], foreL: [-0.55, 0, 0.05],
    armR: [-0.85, 0, -0.16], foreR: [-1.15, 0, -0.06],
    pelvis: [0, -0.10, 0.030], spine: [0.05, 0.03, 0], chest: [0.14, 0.10, -0.02],
    neck: [-0.03, 0, 0], head: [-0.06, -0.03, 0], _py: -0.045,
  };
  const runPass = {
    legL: [-0.12, 0, 0.03], shinL: [0.55, 0, 0], footL: [0.10, 0, 0],
    legR: [-0.05, 0, -0.03], shinR: [1.50, 0, 0], footR: [0.45, 0, 0],
    armL: [0.10, 0, 0.14], foreL: [-0.70, 0, 0.05],
    armR: [-0.35, 0, -0.16], foreR: [-0.95, 0, -0.06],
    pelvis: [0, 0, -0.015], spine: [0.05, 0, 0], chest: [0.13, 0, 0.012],
    head: [-0.05, 0, 0], _py: -0.012,
  };
  const sprintContact = {
    legL: [-1.05, 0, 0.03], shinL: [0.38, 0, 0], footL: [0.30, 0, 0],
    legR: [0.80, 0, -0.03], shinR: [1.30, 0, 0], footR: [-0.45, 0, 0],
    armL: [0.75, 0, 0.15], foreL: [-0.80, 0, 0.05],
    armR: [-1.05, 0, -0.17], foreR: [-1.35, 0, -0.06],
    pelvis: [0, -0.12, 0.035], spine: [0.08, 0.04, 0], chest: [0.235, 0.11, -0.025],
    neck: [-0.06, 0, 0], head: [-0.115, -0.03, 0], _py: -0.06,
  };
  const sprintPass = {
    legL: [-0.20, 0, 0.03], shinL: [0.70, 0, 0], footL: [0.15, 0, 0],
    legR: [-0.10, 0, -0.03], shinR: [1.75, 0, 0], footR: [0.50, 0, 0],
    armL: [0.18, 0, 0.15], foreL: [-0.95, 0, 0.05],
    armR: [-0.45, 0, -0.17], foreR: [-1.10, 0, -0.06],
    pelvis: [0, 0, -0.018], spine: [0.08, 0, 0], chest: [0.22, 0, 0.014],
    head: [-0.10, 0, 0], _py: -0.022,
  };
  const blockPose = {
    armL: [-0.55, 0, 0.45], foreL: [-1.75, 0, 0.35], handL: [0, 0, 0.30],
    armR: [-0.50, 0, -0.30], foreR: [-1.45, 0, -0.20],
    chest: [0.06, -0.10, 0], spine: [0.02, -0.04, 0], neck: [0.03, 0.06, 0], head: [0.02, 0.06, 0],
  };
  const blockBreath = {
    armL: [-0.51, 0, 0.45], foreL: [-1.72, 0, 0.35], handL: [0, 0, 0.30],
    armR: [-0.46, 0, -0.30], foreR: [-1.42, 0, -0.20],
    chest: [0.085, -0.10, 0], spine: [0.03, -0.04, 0], neck: [0.03, 0.06, 0], head: [0.02, 0.06, 0],
  };
  const drawFull = {
    armL: [-1.52, 0, 0.10], foreL: [-0.06, 0, 0], handL: [1.45, 0, 0],
    armR: [-1.20, 0, -0.85], foreR: [-1.85, 0, -0.10], handR: [0, 0, -0.20],
    chest: [0.03, -0.45, 0], spine: [0.01, -0.12, 0], neck: [0, 0.25, 0], head: [0, 0.35, 0],
  };
  const idleA = {
    chest: [0.015, 0, 0], spine: [0.005, 0, 0], neck: [0.01, 0, 0], head: [0.015, 0, 0.008],
    pelvis: [0, 0.01, 0.006], armL: [0.06, 0, 0.12], armR: [0.06, 0, -0.12],
    foreL: [-0.16, 0, 0.04], foreR: [-0.16, 0, -0.04], _py: 0,
  };
  const idleB = {
    chest: [0.05, 0.012, 0.005], spine: [0.014, 0, 0], neck: [0.026, 0, 0], head: [0.005, 0.015, -0.006],
    pelvis: [0, -0.008, -0.007], armL: [0.085, 0, 0.135], armR: [0.085, 0, -0.135],
    foreL: [-0.20, 0, 0.04], foreR: [-0.20, 0, -0.04], _py: -0.009,
  };

  // def: { dur, loop?, hold?, mask:'full'|'upper', keys:[[t, pose]...] } — keys t in [0,1], first 0 last 1
  return {
    idle: { dur: 3.6, loop: true, mask: 'full', keys: [[0, idleA], [0.5, idleB], [1, idleA]] },
    walk: {
      dur: 1.1, loop: true, mask: 'full',
      keys: [[0, walkContact], [0.25, walkPass], [0.5, mirrorPose(walkContact)], [0.75, mirrorPose(walkPass)], [1, walkContact]],
    },
    run: {
      dur: 0.7, loop: true, mask: 'full',
      keys: [[0, runContact], [0.25, runPass], [0.5, mirrorPose(runContact)], [0.75, mirrorPose(runPass)], [1, runContact]],
    },
    sprint: {
      dur: 0.55, loop: true, mask: 'full',
      keys: [[0, sprintContact], [0.25, sprintPass], [0.5, mirrorPose(sprintContact)], [0.75, mirrorPose(sprintPass)], [1, sprintContact]],
    },

    attack1: { // R→L horizontal slash, anticipation then snap
      dur: 0.45, mask: 'upper',
      keys: [
        [0, { chest: [0.02, -0.50, 0], spine: [0.01, -0.18, 0], armR: [0.35, 0, -0.95], foreR: [-0.85, 0, -0.15], handR: [0, 0, -0.20], armL: [-0.25, 0, 0.30], foreL: [-0.90, 0, 0.10], neck: [0, 0.18, 0], head: [0, 0.30, 0] }],
        [0.30, { chest: [0.03, -0.58, 0], spine: [0.01, -0.20, 0], armR: [0.45, 0, -1.05], foreR: [-0.95, 0, -0.15], handR: [0, 0, -0.20], armL: [-0.25, 0, 0.30], foreL: [-0.90, 0, 0.10], neck: [0, 0.20, 0], head: [0, 0.32, 0] }],
        [0.50, { chest: [0.06, 0.42, 0.02], spine: [0.02, 0.16, 0], armR: [-1.15, 0.10, -0.15], foreR: [-0.25, 0, 0], handR: [0, 0, 0.15], armL: [0.10, 0, 0.35], foreL: [-0.55, 0, 0.10], neck: [0, -0.08, 0], head: [0, -0.10, 0] }],
        [0.72, { chest: [0.08, 0.58, 0.03], spine: [0.03, 0.20, 0], armR: [-1.35, 0.15, 0.35], foreR: [-0.45, 0, 0], handR: [0, 0, 0.15], armL: [0.12, 0, 0.32], foreL: [-0.45, 0, 0.08], neck: [0, -0.12, 0], head: [0, -0.14, 0] }],
        [1, { chest: [0.04, 0.30, 0], spine: [0.02, 0.10, 0], armR: [-0.70, 0, -0.10], foreR: [-0.50, 0, 0], armL: [0.06, 0, 0.20], foreL: [-0.30, 0, 0.06], head: [0, 0, 0] }],
      ],
    },
    attack2: { // backhand return L→R
      dur: 0.4, mask: 'upper',
      keys: [
        [0, { chest: [0.04, 0.50, 0], spine: [0.02, 0.16, 0], armR: [-1.20, 0.10, 0.30], foreR: [-0.50, 0, 0], armL: [0.05, 0, 0.30], foreL: [-0.60, 0, 0.10], head: [0, -0.15, 0] }],
        [0.28, { chest: [0.05, 0.60, 0], spine: [0.02, 0.20, 0], armR: [-1.30, 0.12, 0.42], foreR: [-0.55, 0, 0], armL: [0.05, 0, 0.30], foreL: [-0.60, 0, 0.10], head: [0, -0.18, 0] }],
        [0.52, { chest: [0.03, -0.42, 0], spine: [0.01, -0.15, 0], armR: [-1.00, -0.10, -0.75], foreR: [-0.20, 0, 0], handR: [0, 0, -0.30], armL: [-0.15, 0, 0.40], foreL: [-0.80, 0, 0.10], head: [0, 0.18, 0] }],
        [0.75, { chest: [0.02, -0.55, 0], spine: [0.01, -0.18, 0], armR: [-0.60, 0, -1.00], foreR: [-0.40, 0, 0], handR: [0, 0, -0.30], armL: [-0.15, 0, 0.40], foreL: [-0.80, 0, 0.10], head: [0, 0.22, 0] }],
        [1, { chest: [0.01, -0.28, 0], armR: [-0.30, 0, -0.50], foreR: [-0.40, 0, 0], armL: [0, 0, 0.25], foreL: [-0.45, 0, 0.08] }],
      ],
    },
    attack3: { // overhead chop
      dur: 0.55, mask: 'upper',
      keys: [
        [0, { chest: [-0.10, -0.08, 0], spine: [-0.04, 0, 0], armR: [-2.90, 0, -0.25], foreR: [-0.55, 0, 0], armL: [-0.60, 0, 0.40], foreL: [-0.90, 0, 0.10], head: [-0.08, 0, 0], neck: [-0.04, 0, 0] }],
        [0.33, { chest: [-0.15, -0.10, 0], spine: [-0.05, 0, 0], armR: [-3.30, 0, -0.20], foreR: [-0.70, 0, 0], armL: [-0.70, 0, 0.42], foreL: [-1.00, 0, 0.10], head: [-0.10, 0, 0], neck: [-0.05, 0, 0] }],
        [0.55, { chest: [0.32, 0.02, 0], spine: [0.11, 0, 0], armR: [-0.85, 0, -0.12], foreR: [-0.30, 0, 0], armL: [-0.20, 0, 0.35], foreL: [-0.55, 0, 0.08], head: [0.12, 0, 0], neck: [0.06, 0, 0] }],
        [0.78, { chest: [0.40, 0.02, 0], spine: [0.13, 0, 0], armR: [-0.55, 0, -0.15], foreR: [-0.55, 0, 0], armL: [-0.10, 0, 0.30], foreL: [-0.45, 0, 0.06], head: [0.14, 0, 0] }],
        [1, { chest: [0.18, 0, 0], spine: [0.06, 0, 0], armR: [-0.35, 0, -0.18], foreR: [-0.45, 0, 0], armL: [0, 0, 0.20], foreL: [-0.30, 0, 0.05] }],
      ],
    },
    heavy: { // two-hand long windup smash
      dur: 0.8, mask: 'upper',
      keys: [
        [0, { chest: [-0.05, -0.08, 0], spine: [-0.02, 0, 0], armR: [-2.60, 0, -0.35], armL: [-2.40, 0, 0.35], foreR: [-0.70, 0, 0], foreL: [-0.70, 0, 0], head: [-0.06, 0, 0], neck: [-0.03, 0, 0] }],
        [0.45, { chest: [-0.16, -0.12, 0], spine: [-0.06, 0, 0], armR: [-3.30, 0, -0.30], armL: [-3.10, 0, 0.30], foreR: [-0.85, 0, 0], foreL: [-0.85, 0, 0], head: [-0.10, 0, 0], neck: [-0.05, 0, 0] }],
        [0.62, { chest: [0.42, 0, 0], spine: [0.14, 0, 0], armR: [-0.90, 0, -0.22], armL: [-0.85, 0, 0.22], foreR: [-0.35, 0, 0], foreL: [-0.35, 0, 0], head: [0.15, 0, 0], neck: [0.07, 0, 0] }],
        [0.82, { chest: [0.48, 0, 0], spine: [0.16, 0, 0], armR: [-0.70, 0, -0.25], armL: [-0.65, 0, 0.25], foreR: [-0.50, 0, 0], foreL: [-0.50, 0, 0], head: [0.16, 0, 0] }],
        [1, { chest: [0.22, 0, 0], spine: [0.08, 0, 0], armR: [-0.45, 0, -0.20], armL: [-0.40, 0, 0.22], foreR: [-0.40, 0, 0], foreL: [-0.40, 0, 0] }],
      ],
    },
    block: { dur: 1.8, loop: true, mask: 'upper', keys: [[0, blockPose], [0.5, blockBreath], [1, blockPose]] },
    blockHit: {
      dur: 0.25, mask: 'upper',
      keys: [
        [0, { chest: [-0.10, -0.12, 0], armL: [-0.40, 0, 0.40], foreL: [-1.95, 0, 0.35], armR: [-0.40, 0, -0.28], foreR: [-1.65, 0, -0.20], head: [-0.10, 0, 0], neck: [-0.05, 0, 0] }],
        [0.4, { chest: [-0.16, -0.12, 0], armL: [-0.34, 0, 0.42], foreL: [-2.05, 0, 0.35], armR: [-0.34, 0, -0.30], foreR: [-1.75, 0, -0.20], head: [-0.14, 0, 0], neck: [-0.07, 0, 0] }],
        [1, blockPose],
      ],
    },
    dodge: { // tuck roll
      dur: 0.45, mask: 'full',
      keys: [
        [0, { _py: -0.18, _pz: 0.02, pelvis: [0.20, 0, 0], chest: [0.35, 0, 0], head: [0.15, 0, 0], legL: [-0.50, 0, 0.03], legR: [-0.50, 0, -0.03], shinL: [0.80, 0, 0], shinR: [0.80, 0, 0], armL: [-0.40, 0, 0.30], armR: [-0.40, 0, -0.30], foreL: [-1.10, 0, 0.10], foreR: [-1.10, 0, -0.10] }],
        [0.35, { _py: -0.62, _pz: 0.07, pelvis: [0.95, 0, 0], chest: [0.75, 0, 0], head: [0.35, 0, 0], neck: [0.15, 0, 0], legL: [-1.50, 0, 0.04], legR: [-1.25, 0, -0.04], shinL: [1.90, 0, 0], shinR: [1.65, 0, 0], footL: [0.40, 0, 0], footR: [0.35, 0, 0], armL: [-0.70, 0, 0.45], armR: [-0.70, 0, -0.45], foreL: [-1.75, 0, 0.10], foreR: [-1.75, 0, -0.10] }],
        [0.62, { _py: -0.48, _pz: 0.05, pelvis: [0.38, 0, 0], chest: [0.45, 0, 0], head: [0.12, 0, 0], legL: [-1.00, 0, 0.03], legR: [-0.60, 0, -0.03], shinL: [1.40, 0, 0], shinR: [0.95, 0, 0], armL: [-0.30, 0, 0.25], armR: [-0.30, 0, -0.25], foreL: [-0.80, 0, 0.06], foreR: [-0.80, 0, -0.06] }],
        [1, { _py: -0.03, pelvis: [0.02, 0, 0], chest: [0.08, 0, 0], legL: [-0.08, 0, 0.03], legR: [0.04, 0, -0.03], shinL: [0.15, 0, 0], shinR: [0.10, 0, 0], armL: [0.06, 0, 0.12], armR: [0.06, 0, -0.12] }],
      ],
    },
    hit: {
      dur: 0.25, mask: 'full',
      keys: [
        [0, { chest: [-0.18, 0.06, 0], spine: [-0.06, 0, 0], head: [-0.16, 0.05, 0], neck: [-0.06, 0, 0], armR: [-0.30, 0, -0.35], armL: [-0.20, 0, 0.30], foreR: [-0.60, 0, -0.06], foreL: [-0.50, 0, 0.06], legR: [0.12, 0, -0.03], shinR: [0.20, 0, 0], _py: -0.03 }],
        [0.45, { chest: [-0.24, 0.08, 0], spine: [-0.08, 0, 0], head: [-0.20, 0.06, 0], neck: [-0.08, 0, 0], armR: [-0.34, 0, -0.40], armL: [-0.24, 0, 0.34], foreR: [-0.66, 0, -0.06], foreL: [-0.56, 0, 0.06], legR: [0.14, 0, -0.03], shinR: [0.24, 0, 0], _py: -0.045 }],
        [1, { chest: [-0.02, 0, 0], head: [-0.02, 0, 0] }],
      ],
    },
    death: { // crumple forward, freeze
      dur: 1.1, mask: 'full', hold: true,
      keys: [
        [0, { chest: [-0.15, 0.10, 0], head: [-0.20, 0.08, 0], neck: [-0.08, 0, 0], armR: [-0.20, 0, -0.30], armL: [-0.12, 0, 0.25], _py: -0.05 }],
        [0.3, { _py: -0.45, pelvis: [0.18, 0.02, 0.03], chest: [0.20, 0.10, 0.04], head: [-0.10, 0.10, 0.05], legL: [-0.85, 0, 0.05], legR: [-0.80, 0, -0.06], shinL: [1.70, 0, 0], shinR: [1.60, 0, 0], footL: [0.30, 0, 0], footR: [0.28, 0, 0], armR: [0.20, 0, -0.35], armL: [0.15, 0, 0.30], foreR: [-0.25, 0, -0.05], foreL: [-0.20, 0, 0.05] }],
        [0.62, { _py: -0.78, _pz: 0.06, pelvis: [0.52, 0.05, 0.06], chest: [0.55, 0.10, 0.05], head: [0.35, 0.12, 0.06], neck: [0.12, 0, 0], jaw: [0.10, 0, 0], legL: [-1.15, 0, 0.10], legR: [-1.00, 0, -0.12], shinL: [1.90, 0, 0], shinR: [1.75, 0, 0], armR: [-0.50, 0, -0.45], armL: [-0.40, 0, 0.40], foreR: [-0.20, 0, -0.05], foreL: [-0.18, 0, 0.05] }],
        [1, { _py: -0.98, _pz: 0.12, pelvis: [1.15, 0.08, 0.10], chest: [0.50, 0.12, 0.05], head: [0.30, 0.15, 0.10], neck: [0.10, 0.05, 0], jaw: [0.22, 0, 0], legL: [-1.30, 0, 0.15], legR: [-1.10, 0, -0.20], shinL: [2.00, 0, 0], shinR: [1.80, 0, 0], footL: [0.40, 0, 0], footR: [0.35, 0, 0], armR: [-0.25, 0, -0.55], armL: [-0.15, 0, 0.55], foreR: [-0.15, 0, -0.05], foreL: [-0.12, 0, 0.05], handR: [0, 0, 0.1], handL: [0, 0, -0.1] }],
      ],
    },
    cast: { // gather then thrust
      dur: 0.6, mask: 'upper',
      keys: [
        [0, { chest: [-0.05, -0.18, 0], spine: [-0.02, -0.06, 0], armR: [-0.70, 0, -0.25], foreR: [-0.90, 0, -0.08], armL: [-0.45, 0, 0.25], foreL: [-1.10, 0, 0.10], head: [0, 0.10, 0] }],
        [0.32, { chest: [-0.08, -0.22, 0], spine: [-0.03, -0.07, 0], armR: [-1.30, 0, -0.20], foreR: [-1.10, 0, -0.08], armL: [-1.05, 0, 0.35], foreL: [-1.20, 0, 0.10], head: [-0.05, 0.12, 0], neck: [-0.02, 0.06, 0] }],
        [0.58, { chest: [0.18, 0.15, 0], spine: [0.06, 0.05, 0], armR: [-1.55, 0.10, -0.10], foreR: [-0.15, 0, 0], handR: [-0.30, 0, 0], armL: [-0.35, 0, 0.45], foreL: [-0.60, 0, 0.10], head: [0.06, -0.05, 0] }],
        [0.8, { chest: [0.16, 0.12, 0], spine: [0.05, 0.04, 0], armR: [-1.50, 0.10, -0.12], foreR: [-0.20, 0, 0], handR: [-0.25, 0, 0], armL: [-0.30, 0, 0.40], foreL: [-0.55, 0, 0.10] }],
        [1, { chest: [0.06, 0.04, 0], armR: [-0.80, 0, -0.18], foreR: [-0.45, 0, -0.04], armL: [-0.10, 0, 0.25], foreL: [-0.40, 0, 0.06] }],
      ],
    },
    bowDraw: { // raise + draw to cheek, hold (handL counter-rotates to keep the bow vertical)
      dur: 0.5, mask: 'upper', hold: true,
      keys: [
        [0, { armL: [-1.00, 0, 0.15], foreL: [-0.30, 0, 0], handL: [0.95, 0, 0], armR: [-0.90, 0, -0.30], foreR: [-1.00, 0, -0.08], chest: [0, -0.35, 0], spine: [0, -0.10, 0], neck: [0, 0.20, 0], head: [0, 0.30, 0] }],
        [0.6, { armL: [-1.50, 0, 0.10], foreL: [-0.06, 0, 0], handL: [1.42, 0, 0], armR: [-1.25, 0, -0.55], foreR: [-1.60, 0, -0.10], chest: [0.02, -0.42, 0], spine: [0.01, -0.12, 0], neck: [0, 0.25, 0], head: [0, 0.35, 0] }],
        [1, drawFull],
      ],
    },
    bowRelease: {
      dur: 0.22, mask: 'upper',
      keys: [
        [0, drawFull],
        [0.35, { armL: [-1.48, 0, 0.20], foreL: [-0.10, 0, 0], handL: [1.40, 0, 0], armR: [-1.05, 0, -0.45], foreR: [-0.90, 0, -0.05], handR: [0.20, 0, 0], chest: [0.02, -0.40, 0], neck: [0, 0.24, 0], head: [0, 0.33, 0] }],
        [1, { armL: [-0.80, 0, 0.15], foreL: [-0.25, 0, 0.02], handL: [0.70, 0, 0], armR: [-0.50, 0, -0.30], foreR: [-0.60, 0, -0.05], chest: [0, -0.20, 0], head: [0, 0.15, 0] }],
      ],
    },
    talk: { // gesture loop with jaw flap
      dur: 2.6, loop: true, mask: 'upper',
      keys: [
        [0, { chest: [0.02, 0.05, 0], armR: [-0.35, 0, -0.20], foreR: [-0.70, 0, -0.10], armL: [0.10, 0, 0.14], foreL: [-0.25, 0, 0.05], head: [0.02, -0.04, 0.02], jaw: [0.10, 0, 0] }],
        [0.25, { chest: [0.03, 0.02, 0], armR: [-0.55, 0, -0.35], foreR: [-0.95, 0, -0.10], handR: [0, 0, -0.20], armL: [0.08, 0, 0.14], foreL: [-0.25, 0, 0.05], head: [0.03, 0.05, 0], jaw: [0.03, 0, 0] }],
        [0.5, { chest: [0.02, -0.03, 0], armL: [-0.30, 0, 0.25], foreL: [-0.80, 0, 0.08], armR: [-0.30, 0, -0.15], foreR: [-0.60, 0, -0.08], head: [0.01, 0.03, -0.02], jaw: [0.12, 0, 0] }],
        [0.75, { chest: [0.025, 0.03, 0], armL: [0.00, 0, 0.15], foreL: [-0.30, 0, 0.05], armR: [-0.45, 0, -0.25], foreR: [-0.80, 0, -0.10], head: [0.04, -0.05, 0], jaw: [0.05, 0, 0] }],
        [1, { chest: [0.02, 0.05, 0], armR: [-0.35, 0, -0.20], foreR: [-0.70, 0, -0.10], armL: [0.10, 0, 0.14], foreL: [-0.25, 0, 0.05], head: [0.02, -0.04, 0.02], jaw: [0.10, 0, 0] }],
      ],
    },
    sit: { // bench sit (npc schedules)
      dur: 4.0, loop: true, mask: 'full',
      keys: [
        [0, { _py: -0.42, legL: [-1.50, 0, 0.06], legR: [-1.50, 0, -0.06], shinL: [1.50, 0, 0], shinR: [1.50, 0, 0], chest: [0.06, 0, 0], spine: [0.03, 0, 0], armL: [-0.50, 0, 0.18], armR: [-0.50, 0, -0.18], foreL: [-0.80, 0, 0.05], foreR: [-0.80, 0, -0.05], head: [0.04, 0, 0] }],
        [0.5, { _py: -0.428, legL: [-1.50, 0, 0.06], legR: [-1.50, 0, -0.06], shinL: [1.50, 0, 0], shinR: [1.50, 0, 0], chest: [0.09, 0.01, 0], spine: [0.04, 0, 0], armL: [-0.50, 0, 0.18], armR: [-0.50, 0, -0.18], foreL: [-0.83, 0, 0.05], foreR: [-0.83, 0, -0.05], head: [0.02, 0.02, 0] }],
        [1, { _py: -0.42, legL: [-1.50, 0, 0.06], legR: [-1.50, 0, -0.06], shinL: [1.50, 0, 0], shinR: [1.50, 0, 0], chest: [0.06, 0, 0], spine: [0.03, 0, 0], armL: [-0.50, 0, 0.18], armR: [-0.50, 0, -0.18], foreL: [-0.80, 0, 0.05], foreR: [-0.80, 0, -0.05], head: [0.04, 0, 0] }],
      ],
    },
  };
}

// ---------- compile poses to flat float arrays (lazy, once) ----------
let COMPILED = null;
let BASEF = null;
function ensureCompiled() {
  if (COMPILED) return;
  BASEF = new Float32Array(NCH);
  for (let i = 0; i < NB; i++) {
    const v = BASE_POSE[BONES[i]];
    if (v) { BASEF[i * 3] = v[0]; BASEF[i * 3 + 1] = v[1]; BASEF[i * 3 + 2] = v[2]; }
  }
  COMPILED = {};
  const defs = buildAnimDefs();
  for (const name in defs) {
    const d = defs[name];
    const keys = d.keys.map(([t, pose]) => {
      const arr = new Float32Array(BASEF);
      for (const k in pose) {
        if (k === '_py') { arr[I_PY] = pose[k]; continue; }
        if (k === '_pz') { arr[I_PZ] = pose[k]; continue; }
        const bi = BONES.indexOf(k);
        if (bi < 0) continue;
        const v = pose[k];
        arr[bi * 3] = v[0]; arr[bi * 3 + 1] = v[1] || 0; arr[bi * 3 + 2] = v[2] || 0;
      }
      return { t, d: arr };
    });
    COMPILED[name] = { name, dur: d.dur, loop: !!d.loop, hold: !!d.hold, mask: d.mask || 'full', keys };
  }
}

// eased segment lerp into out
function sampleInto(def, phase, out) {
  const keys = def.keys;
  let i = 0;
  while (i < keys.length - 2 && phase > keys[i + 1].t) i++;
  const k0 = keys[i], k1 = keys[i + 1];
  const span = (k1.t - k0.t) || 1;
  let u = (phase - k0.t) / span;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  u = u * u * (3 - 2 * u);
  const a = k0.d, b = k1.d;
  for (let j = 0; j < NCH; j++) out[j] = a[j] + (b[j] - a[j]) * u;
}

// ============================================================ shared resource caches
const _geoCache = new Map();
const _matCache = new Map();
const _weaponTmpl = new Map();
const REGISTRY = new Set();
let _listenersBound = false;
let _buildCount = 0;
const _warned = new Set();

// module-scope per-frame temps (rig updates are sequential — safe to share)
const _tmp = new Float32Array(NCH);
const _tmpB = new Float32Array(NCH);
const _loco = new Float32Array(NCH);
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _col = new THREE.Color();

function geoKeyed(key, make) {
  let g = _geoCache.get(key);
  if (!g) { g = make(); _geoCache.set(key, g); }
  return g;
}
const boxGeo = (w, h, d) => geoKeyed(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const cylGeo = (rt, rb, h, s, open) => geoKeyed(`c${rt},${rb},${h},${s},${open ? 1 : 0}`,
  () => new THREE.CylinderGeometry(rt, rb, h, s, 1, !!open));
const sphGeo = (r, ws, hs, tl) => geoKeyed(`s${r},${ws},${hs},${tl ?? ''}`,
  () => new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, 0, tl ?? Math.PI));
const octGeo = (r) => geoKeyed(`o${r}`, () => new THREE.OctahedronGeometry(r));
const planeGeo = (w, h) => geoKeyed(`p${w},${h}`, () => {
  const g = new THREE.PlaneGeometry(w, h, 1, 2);
  g.translate(0, -h / 2, 0); // pivot at top edge
  return g;
});

function getMat({ c, r = 0.9, m = 0, e = 0, ei = 1, ds = false }) {
  const cc = (c.isColor ? c : _col.set(c)).getHex();
  const ce = e ? (e.isColor ? e.getHex() : new THREE.Color(e).getHex()) : 0;
  const key = `${cc}|${r}|${m}|${ce}|${ei}|${ds ? 1 : 0}`;
  let mat = _matCache.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color: cc, roughness: r, metalness: m, flatShading: true,
      side: ds ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (ce) { mat.emissive.setHex(ce); mat.emissiveIntensity = ei; }
    _matCache.set(key, mat);
  }
  return mat;
}

// ---------- tier styling ----------
const TIER_FALLBACK = { common: '#9aa0a6', fine: '#6fbf73', rare: '#5a8fd6', epic: '#a96fd6', legendary: '#d6932f' };
const METAL_BY_TIER = {
  common: 0x8f9296, fine: 0xa3a9ad, rare: 0x97aabf, epic: 0xa496b3, legendary: 0xc4a25c,
};
const ARMOR_BY_TIER = {
  common: { c: 0x6b6354, r: 0.95, m: 0 },
  fine: { c: 0x6e5440, r: 0.9, m: 0.05 },
  rare: { c: 0x73767c, r: 0.5, m: 0.7 },
  epic: { c: 0x4f4a47, r: 0.45, m: 0.8 },
  legendary: { c: 0x2e3138, r: 0.4, m: 0.85 },
};
const TIER_RANK = { common: 0, fine: 1, rare: 2, epic: 3, legendary: 4 };

function inferWtype(id, item) {
  if (item?.wtype) return item.wtype;
  const s = String(id || '');
  if (/great|_gs_|emberbrand/i.test(s)) return 'greatsword';
  if (/axe|cleav|claw/i.test(s)) return 'axe';
  if (/dagger|knife|kris|dirk|thorn/i.test(s)) return 'dagger';
  if (/bow/i.test(s)) return 'bow';
  if (/staff|sceptre|scepter|crozier|rod/i.test(s)) return 'staff';
  return 'sword';
}

// ============================================================ factory
export function createCharacterMeshFactory(Game) {

  const tierColor = (tier) => {
    const hex = Game?.data?.BALANCE?.tierColor?.[tier] ?? TIER_FALLBACK[tier] ?? '#9aa0a6';
    return new THREE.Color(hex);
  };

  function pruneRegistry() {
    for (const r of REGISTRY) if (r._parented && !r.group.parent) REGISTRY.delete(r);
  }

  if (!_listenersBound) {
    _listenersBound = true;
    // player fires arrows without telling the rig — infer the release from its SFX
    bus?.on?.(EVT.SFX, (p) => {
      if (p?.name !== 'bow_release') return;
      pruneRegistry();
      for (const r of REGISTRY) r._onBowRelease(p.pos);
    });
    bus?.on?.(EVT.DIALOGUE_ENDED, () => {
      pruneRegistry();
      for (const r of REGISTRY) r._onDialogueEnd();
    });
  }

  // ---------- procedural weapon templates (cloned per rig; geo/mat shared) ----------
  function weaponTemplate(wtype, tier) {
    const key = `${wtype}|${tier}`;
    let tmpl = _weaponTmpl.get(key);
    if (tmpl) return tmpl;
    const rank = TIER_RANK[tier] ?? 0;
    const tc = tierColor(tier);
    const glow = rank >= 3 ? { e: tc, ei: tier === 'legendary' ? 0.55 : 0.4 } : {};
    const metal = getMat({ c: METAL_BY_TIER[tier] ?? 0x8f9296, r: 0.35, m: 0.85, ...glow });
    const darkMetal = getMat({ c: 0x55585e, r: 0.5, m: 0.7 });
    const wood = getMat({ c: 0x5e4c36, r: 0.9 });
    const grip = getMat({ c: 0x4a3e31, r: 0.92 });
    const g = new THREE.Group();
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const mm = new THREE.Mesh(geo, mat);
      mm.position.set(x, y, z); mm.rotation.set(rx, ry, rz);
      mm.castShadow = true;
      g.add(mm); return mm;
    };
    switch (wtype) {
      case 'sword':
        add(cylGeo(0.017, 0.019, 0.15, 6), grip, 0, 0, 0);
        add(boxGeo(0.17, 0.028, 0.05), darkMetal, 0, 0.09, 0);
        add(boxGeo(0.052, 0.62, 0.015), metal, 0, 0.415, 0);
        add(cylGeo(0.001, 0.037, 0.09, 4), metal, 0, 0.765, 0, 0, Math.PI / 4, 0);
        add(sphGeo(0.032, 5, 4), darkMetal, 0, -0.10, 0);
        break;
      case 'greatsword':
        add(cylGeo(0.019, 0.022, 0.28, 6), grip, 0, -0.04, 0);
        add(boxGeo(0.24, 0.035, 0.06), darkMetal, 0, 0.13, 0);
        add(boxGeo(0.072, 1.05, 0.02), metal, 0, 0.675, 0);
        add(cylGeo(0.001, 0.05, 0.13, 4), metal, 0, 1.265, 0, 0, Math.PI / 4, 0);
        add(sphGeo(0.04, 5, 4), darkMetal, 0, -0.20, 0);
        break;
      case 'axe':
        add(cylGeo(0.019, 0.023, 0.62, 6), wood, 0, 0.13, 0);
        add(boxGeo(0.045, 0.15, 0.17), metal, 0, 0.38, 0.075);
        add(boxGeo(0.04, 0.07, 0.07), darkMetal, 0, 0.38, -0.05);
        add(cylGeo(0.022, 0.024, 0.05, 6), darkMetal, 0, 0.41, 0);
        break;
      case 'dagger':
        add(cylGeo(0.014, 0.016, 0.09, 6), grip, 0, 0, 0);
        add(boxGeo(0.09, 0.02, 0.035), darkMetal, 0, 0.055, 0);
        add(boxGeo(0.035, 0.27, 0.011), metal, 0, 0.20, 0);
        add(cylGeo(0.001, 0.024, 0.05, 4), metal, 0, 0.36, 0, 0, Math.PI / 4, 0);
        add(sphGeo(0.02, 5, 4), darkMetal, 0, -0.06, 0);
        break;
      case 'bow': {
        const arc = geoKeyed(`bowarc${tier}`, () => {
          const t = new THREE.TorusGeometry(0.55, 0.014, 5, 12, 2.3);
          t.rotateZ(-1.15);
          t.translate(-0.54, 0, 0);
          return t;
        });
        add(arc, wood, 0, 0, 0);
        add(boxGeo(0.045, 0.16, 0.055), grip, 0, 0, 0);
        add(cylGeo(0.0035, 0.0035, 1.0, 4), getMat({ c: 0xd8cdb4, r: 0.85 }), -0.316, 0, 0);
        if (rank >= 3) add(boxGeo(0.05, 0.04, 0.06), metal, 0, 0.11, 0);
        break;
      }
      case 'staff': {
        add(cylGeo(0.02, 0.027, 1.5, 6), wood, 0, 0.2, 0);
        add(cylGeo(0.024, 0.026, 0.06, 6), darkMetal, 0, 0.82, 0);
        const crystal = add(octGeo(0.062),
          getMat({ c: tc, r: 0.3, m: 0.1, e: tc, ei: 2.2 }), 0, 1.02, 0);
        crystal.userData.noTint = true;
        add(boxGeo(0.016, 0.09, 0.016), darkMetal, 0.034, 0.95, 0, 0, 0, -0.3);
        add(boxGeo(0.016, 0.09, 0.016), darkMetal, -0.034, 0.95, 0, 0, 0, 0.3);
        add(boxGeo(0.016, 0.09, 0.016), darkMetal, 0, 0.95, 0.034, 0.3, 0, 0);
        break;
      }
      default:
        add(boxGeo(0.05, 0.5, 0.02), metal, 0, 0.3, 0);
    }
    tmpl = g;
    _weaponTmpl.set(key, tmpl);
    return tmpl;
  }

  // weapon carry orientation in the hand mount
  function orientWeapon(node, wtype) {
    node.rotation.set(0, 0, 0);
    node.position.set(0, 0, 0);
    if (wtype === 'greatsword') { node.rotation.set(-0.45, 0, 0.15); node.position.set(0, 0.01, -0.02); }
    else if (wtype === 'bow') { node.rotation.set(0, -Math.PI / 2, 0); }
    else if (wtype === 'staff') { node.rotation.set(0.06, 0, 0.04); }
    else { node.rotation.set(Math.PI - 0.25, 0, 0.06); } // sword/axe/dagger: blade down, tip slightly forward
  }

  // ============================================================ build one rig
  function build(opts = {}) {
    ensureCompiled();
    pruneRegistry();
    _buildCount++;

    const scale = opts.scale ?? 1;
    // deterministic-enough per-instance jitter (boot order is deterministic)
    let h = 2166136261 >>> 0;
    const seedStr = `${opts.name ?? ''}|${opts.clazz ?? ''}|${JSON.stringify(opts.palette ?? 0)}|${_buildCount}`;
    for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
    const rng = mulberry32(h >>> 0);

    // ---------- palette ----------
    const colOf = (v, fb) => {
      const c = new THREE.Color();
      try { c.set(v ?? fb); } catch { c.set(fb); }
      return c;
    };
    const p = opts.palette ?? {};
    const skinC = colOf(p.skin, 0xc9a07e).offsetHSL(0, 0, (rng() - 0.5) * 0.04);
    const hairC = colOf(p.hair, 0x4a3b28).offsetHSL(0, 0, (rng() - 0.5) * 0.07);
    const clothC = colOf(p.cloth, 0x5c6358).offsetHSL(0, (rng() - 0.5) * 0.03, (rng() - 0.5) * 0.07);
    const leatherC = colOf(p.leather, 0x6e5340).offsetHSL(0, 0, (rng() - 0.5) * 0.06);
    const trimC = colOf(p.trim, clothC.clone().offsetHSL(0, -0.06, -0.14).getHex());
    const clothDarkC = clothC.clone().offsetHSL(0, -0.03, -0.10);
    const apronC = clothC.clone().offsetHSL(0.02, -0.05, 0.12);

    const skinM = getMat({ c: skinC, r: 0.85 });
    const hairM = getMat({ c: hairC, r: 0.95 });
    const beardM = getMat({ c: hairC.clone().offsetHSL(0, 0, -0.04), r: 0.95 });
    const clothM = getMat({ c: clothC, r: 0.95 });
    const clothDarkM = getMat({ c: clothDarkC, r: 0.95 });
    const leatherM = getMat({ c: leatherC, r: 0.9 });
    const trimM = getMat({ c: trimC, r: 0.9 });
    const buckleM = getMat({ c: 0x8a8d92, r: 0.5, m: 0.5 });
    const cloakM = getMat({ c: clothDarkC.clone().offsetHSL(0, -0.02, -0.04), r: 0.97, ds: true });
    const apronM = getMat({ c: apronC, r: 0.95, ds: true });

    const hooded = !!opts.hood;
    const hasCloak = opts.cloak ?? (opts.kind === 'player'); // the wanderer gets a cloak by default
    const hairStyle = clamp(Math.floor(opts.hairStyle ?? Math.floor(rng() * 4)), 0, 3);
    const bearded = opts.beard ?? (rng() < 0.28);

    // ---------- skeleton + meshes ----------
    const group = new THREE.Group();
    group.name = 'characterRig';
    group.scale.setScalar(scale);
    const bones = {};
    const boneAt = (name, parent, x, y, z) => {
      const b = new THREE.Group();
      b.name = name;
      b.position.set(x, y, z);
      parent.add(b);
      bones[name] = b;
      return b;
    };
    const put = (parent, geo, mat, x, y, z, o = {}) => {
      const mm = new THREE.Mesh(geo, mat);
      mm.position.set(x, y, z);
      if (o.rx || o.ry || o.rz) mm.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0);
      mm.castShadow = o.cast !== false;
      mm.receiveShadow = !!o.recv;
      parent.add(mm);
      return mm;
    };

    const pelvis = boneAt('pelvis', group, 0, PELVIS_Y, 0);
    put(pelvis, boxGeo(0.30, 0.17, 0.19), clothM, 0, -0.025, 0, { recv: true });
    put(pelvis, cylGeo(0.185, 0.25, 0.24, 6, true), getMat({ c: clothDarkC, r: 0.95, ds: true }),
      0, -0.165, 0, { recv: true });
    put(pelvis, boxGeo(0.32, 0.05, 0.21), trimM, 0, 0.075, 0);
    put(pelvis, boxGeo(0.05, 0.06, 0.022), buckleM, 0, 0.075, 0.106);

    const spine = boneAt('spine', pelvis, 0, 0.07, 0);
    const spineMesh = put(spine, boxGeo(0.27, 0.16, 0.18), clothM, 0, 0.07, 0, { recv: true });
    const chest = boneAt('chest', spine, 0, 0.16, 0);
    const chestMesh = put(chest, boxGeo(0.34, 0.30, 0.21), clothM, 0, 0.15, 0, { recv: true });
    const chestAnchor = new THREE.Group();
    chestAnchor.position.set(0, 0.15, 0.02);
    chest.add(chestAnchor);

    const neck = boneAt('neck', chest, 0, 0.30, 0);
    put(neck, cylGeo(0.05, 0.055, 0.085, 6), skinM, 0, 0.04, 0);
    const head = boneAt('head', neck, 0, 0.075, 0);
    put(head, boxGeo(0.21, 0.23, 0.23), skinM, 0, 0.115, 0.005, { recv: true });
    put(head, boxGeo(0.045, 0.06, 0.05), skinM, 0, 0.095, 0.117);
    const jaw = boneAt('jaw', head, 0, 0.045, 0.03);
    put(jaw, boxGeo(0.17, 0.075, 0.16), skinM, 0, -0.02, 0.018);
    let beard = null;
    if (bearded) beard = put(jaw, boxGeo(0.155, 0.10, 0.135), beardM, 0, -0.065, 0.035);

    // hair variants (0 crop, 1 swept back, 2 ponytail, 3 long)
    const hair = new THREE.Group();
    head.add(hair);
    put(hair, boxGeo(0.225, 0.085, 0.245), hairM, 0, 0.225, -0.005);
    if (hairStyle === 1) put(hair, boxGeo(0.20, 0.16, 0.07), hairM, 0, 0.16, -0.135);
    else if (hairStyle === 2) {
      put(hair, sphGeo(0.05, 5, 4), hairM, 0, 0.20, -0.135);
      put(hair, boxGeo(0.06, 0.22, 0.06), hairM, 0, 0.085, -0.16, { rx: 0.22 });
    } else if (hairStyle === 3) {
      put(hair, boxGeo(0.05, 0.20, 0.18), hairM, 0.115, 0.10, -0.04);
      put(hair, boxGeo(0.05, 0.20, 0.18), hairM, -0.115, 0.10, -0.04);
      put(hair, boxGeo(0.20, 0.24, 0.06), hairM, 0, 0.07, -0.13);
    }
    let hood = null;
    if (hooded) {
      hood = new THREE.Group();
      head.add(hood);
      put(hood, cylGeo(0.032, 0.19, 0.34, 7, true), cloakM, 0, 0.17, -0.015, { rx: -0.16 });
      put(hood, boxGeo(0.20, 0.18, 0.06), cloakM, 0, -0.01, -0.125);
      hair.visible = false;
    }

    // arms — chunky forearms per style bible
    const shoulderL = boneAt('shoulderL', chest, 0.225, 0.265, 0);
    const shoulderR = boneAt('shoulderR', chest, -0.225, 0.265, 0);
    const armL = boneAt('armL', chest, 0.235, 0.255, 0);
    const armR = boneAt('armR', chest, -0.235, 0.255, 0);
    put(armL, boxGeo(0.105, 0.34, 0.115), clothM, 0, -0.16, 0);
    put(armR, boxGeo(0.105, 0.34, 0.115), clothM, 0, -0.16, 0);
    const foreL = boneAt('foreL', armL, 0, -0.335, 0);
    const foreR = boneAt('foreR', armR, 0, -0.335, 0);
    put(foreL, boxGeo(0.115, 0.30, 0.125), clothDarkM, 0, -0.14, 0);
    put(foreR, boxGeo(0.115, 0.30, 0.125), clothDarkM, 0, -0.14, 0);
    put(foreL, boxGeo(0.138, 0.13, 0.148), leatherM, 0, -0.095, 0);
    put(foreR, boxGeo(0.138, 0.13, 0.148), leatherM, 0, -0.095, 0);
    const handL = boneAt('handL', foreL, 0, -0.295, 0);
    const handR = boneAt('handR', foreR, 0, -0.295, 0);
    put(handL, boxGeo(0.085, 0.15, 0.105), skinM, 0, -0.055, 0);
    put(handR, boxGeo(0.085, 0.15, 0.105), skinM, 0, -0.055, 0);
    const mountL = new THREE.Group(); mountL.position.set(0, -0.09, 0.012); handL.add(mountL);
    const mountR = new THREE.Group(); mountR.position.set(0, -0.09, 0.012); handR.add(mountR);

    // legs
    const legL = boneAt('legL', pelvis, 0.11, -0.06, 0);
    const legR = boneAt('legR', pelvis, -0.11, -0.06, 0);
    const thighLM = put(legL, boxGeo(0.155, 0.43, 0.165), clothM, 0, -0.205, 0, { recv: true });
    const thighRM = put(legR, boxGeo(0.155, 0.43, 0.165), clothM, 0, -0.205, 0, { recv: true });
    const shinL = boneAt('shinL', legL, 0, -0.43, 0);
    const shinR = boneAt('shinR', legR, 0, -0.43, 0);
    const shinLM = put(shinL, boxGeo(0.125, 0.41, 0.135), clothDarkM, 0, -0.195, 0);
    const shinRM = put(shinR, boxGeo(0.125, 0.41, 0.135), clothDarkM, 0, -0.195, 0);
    const footL = boneAt('footL', shinL, 0, -0.41, 0);
    const footR = boneAt('footR', shinR, 0, -0.41, 0);
    put(footL, boxGeo(0.135, 0.10, 0.27), leatherM, 0, -0.032, 0.048);
    put(footR, boxGeo(0.135, 0.10, 0.27), leatherM, 0, -0.032, 0.048);

    // cloak — 3-segment lagged chain
    let cloakA = null, cloakB = null, cloakC = null;
    if (hasCloak) {
      cloakA = boneAt('cloakA', chest, 0, 0.28, -0.125);
      put(cloakA, planeGeo(0.46, 0.34), cloakM, 0, 0, 0, { cast: true });
      cloakB = boneAt('cloakB', cloakA, 0, -0.33, 0);
      put(cloakB, planeGeo(0.52, 0.34), cloakM, 0, 0, 0);
      cloakC = boneAt('cloakC', cloakB, 0, -0.33, 0);
      put(cloakC, planeGeo(0.56, 0.40), cloakM, 0, 0, 0);
      cloakA.rotation.x = 0.10; cloakB.rotation.x = 0.05; cloakC.rotation.x = 0.03;
    }
    let apron = null;
    if (opts.apron) {
      apron = boneAt('apron', pelvis, 0, 0.05, 0.105);
      put(apron, planeGeo(0.27, 0.48), apronM, 0, 0, 0);
      apron.rotation.x = -0.08;
    }

    // ---------- channels & per-rig anim buffers ----------
    const mkChannel = () => ({
      active: false, def: null, name: '', t: 0, speed: 1, fadeIn: 0.15,
      once: true, hold: false, onDone: null, doneFired: false,
      dying: false, dieT: 0, snap: new Float32Array(NCH),
    });
    const baseCh = mkChannel();
    const ovCh = mkChannel();
    const applied = new Float32Array(BASEF);

    let moveTarget = 0, locoBlend = 0;
    let sprintTarget = false, sprintW = 0;
    let stridePhase = rng(), idlePhase = rng();
    let stanceW = 0, twoHand = false;
    let time = rng() * 10;
    const flutterPhase = rng() * Math.PI * 2;
    let owner = null, ownerScanT = 0;
    let tintHex = null;
    const tintClones = new Map();
    let meshes = [];
    const prevPos = new THREE.Vector3();
    let hasPrev = false, worldSpeed = 0;

    const equipState = { weapon: null, head: null, chest: null, legs: null };
    let helmGroup = null, weaponNode = null;
    const origTorsoMat = clothM, origTorsoDarkM = clothDarkM;

    function collectMeshes() {
      meshes.length = 0;
      group.traverse((o) => { if (o.isMesh) meshes.push(o); });
    }
    collectMeshes();

    function applyTint(hex) {
      tintHex = hex;
      for (let i = 0; i < meshes.length; i++) {
        const msh = meshes[i];
        if (msh.userData.noTint) continue;
        if (hex == null) {
          if (msh.userData._origMat) { msh.material = msh.userData._origMat; msh.userData._origMat = null; }
        } else {
          const orig = msh.userData._origMat ?? msh.material;
          msh.userData._origMat = orig;
          let cl = tintClones.get(orig);
          if (!cl) { cl = orig.clone(); tintClones.set(orig, cl); }
          cl.emissive.set(hex);
          cl.emissiveIntensity = 0.85;
          msh.material = cl;
        }
      }
    }

    // ---------- channel runtime ----------
    function startChannel(ch, def, o) {
      ch.active = true; ch.def = def; ch.name = def.name;
      ch.t = 0; ch.speed = o?.speed || 1;
      ch.fadeIn = Math.max(o?.fade ?? 0.15, 0.001);
      ch.once = o?.once ?? !def.loop;
      ch.hold = !!def.hold;
      ch.onDone = o?.onDone || null;
      ch.doneFired = false;
      ch.dying = false; ch.dieT = 0;
      ch.snap.set(applied);
    }
    function releaseChannel(ch) {
      if (ch.active && !ch.dying) { ch.dying = true; ch.dieT = 0; }
    }
    // samples channel into `out`; returns blend weight 0..1 (0 = inactive)
    function runChannel(ch, dt, out) {
      if (!ch.active) return 0;
      if (!ch.dying) ch.t += dt * ch.speed;
      else ch.dieT += dt;
      const dur = ch.def.dur;
      let phase;
      if (ch.once) {
        phase = Math.min(ch.t / dur, 1);
        if (phase >= 1) {
          if (!ch.doneFired) { ch.doneFired = true; try { ch.onDone?.(); } catch { /* listener error */ } }
          if (!ch.hold && !ch.dying) { ch.dying = true; ch.dieT = 0; }
        }
      } else {
        phase = (ch.t / dur) % 1;
      }
      let w = 1;
      if (ch.dying) {
        w = 1 - smoothstep(0, 0.18, ch.dieT);
        if (w <= 0.001) { ch.active = false; return 0; }
      }
      sampleInto(ch.def, phase, _tmp);
      const fin = smoothstep(0, ch.fadeIn, ch.t);
      const snap = ch.snap;
      for (let j = 0; j < NCH; j++) out[j] = snap[j] + (_tmp[j] - snap[j]) * fin;
      return w;
    }

    // ---------- public api ----------
    const LOCO = { idle: 0, walk: 0.4, run: 1, sprint: 1 };

    function playAnim(name, o) {
      if (name in LOCO) {
        moveTarget = LOCO[name];
        sprintTarget = name === 'sprint';
        releaseChannel(baseCh);
        releaseChannel(ovCh);
        return;
      }
      const def = COMPILED[name];
      if (!def) {
        if (!_warned.has(name)) { _warned.add(name); console.warn(`[characterMesh] unknown anim "${name}"`); }
        return;
      }
      if (def.mask === 'upper') startChannel(ovCh, def, o);
      else {
        startChannel(baseCh, def, o);
        if (name === 'death') releaseChannel(ovCh);
      }
    }

    function setMoveBlend(v, sprinting) {
      moveTarget = clamp(v ?? 0, 0, 1);
      if (sprinting !== undefined) sprintTarget = !!sprinting;
    }

    function equip(slot, id) {
      const ITEMS = Game?.data?.ITEMS;
      const item = id ? ITEMS?.[id] : null;
      const tier = item?.tier && TIER_RANK[item.tier] !== undefined ? item.tier : 'common';
      const rank = TIER_RANK[tier];
      if (slot === 'weapon') {
        if (weaponNode) { mountL.remove(weaponNode); mountR.remove(weaponNode); weaponNode = null; }
        twoHand = false;
        equipState.weapon = id || null;
        if (id) {
          const wtype = inferWtype(id, item);
          weaponNode = weaponTemplate(wtype, tier).clone();
          orientWeapon(weaponNode, wtype);
          (wtype === 'bow' ? mountL : mountR).add(weaponNode);
          twoHand = wtype === 'greatsword';
        }
      } else if (slot === 'head') {
        if (helmGroup) { head.remove(helmGroup); helmGroup = null; }
        equipState.head = id || null;
        hair.visible = !hooded;
        if (hood) hood.visible = true;
        if (id) {
          helmGroup = new THREE.Group();
          head.add(helmGroup);
          const name = item?.name ?? '';
          const tc = tierColor(tier);
          if (/hood|cowl/i.test(name)) {
            const hm = getMat({ c: ARMOR_BY_TIER[tier].c, r: 0.95, ds: true });
            const hc = put(helmGroup, cylGeo(0.032, 0.19, 0.34, 7, true), hm, 0, 0.17, -0.015, { rx: -0.16 });
            hc.material.side = THREE.DoubleSide;
            put(helmGroup, boxGeo(0.20, 0.18, 0.06), hm, 0, -0.01, -0.125);
          } else if (rank <= 1) { // leather cap
            put(helmGroup, sphGeo(0.150, 7, 5, 1.35), leatherM, 0, 0.185, 0);
            put(helmGroup, boxGeo(0.235, 0.05, 0.255), trimM, 0, 0.150, 0);
          } else if (rank === 2) { // iron + nose guard
            const im = getMat({ c: ARMOR_BY_TIER.rare.c, r: 0.45, m: 0.75 });
            put(helmGroup, sphGeo(0.155, 7, 5, 1.45), im, 0, 0.185, 0);
            put(helmGroup, boxGeo(0.035, 0.13, 0.03), im, 0, 0.10, 0.122);
            put(helmGroup, boxGeo(0.03, 0.10, 0.10), im, 0.106, 0.09, 0.035);
            put(helmGroup, boxGeo(0.03, 0.10, 0.10), im, -0.106, 0.09, 0.035);
          } else { // emberplate crest
            const am = ARMOR_BY_TIER[tier];
            const im = getMat({ c: am.c, r: am.r, m: am.m });
            put(helmGroup, sphGeo(0.158, 7, 5, 1.5), im, 0, 0.185, 0);
            put(helmGroup, boxGeo(0.026, 0.10, 0.27), im, 0, 0.27, -0.01);
            put(helmGroup, boxGeo(0.20, 0.06, 0.05), im, 0, 0.05, -0.118);
            const trim = put(helmGroup, boxGeo(0.215, 0.02, 0.25),
              getMat({ c: tc, r: 0.4, m: 0.3, e: tc, ei: 1.6 }), 0, 0.118, 0);
            trim.userData.noTint = true;
          }
          hair.visible = false;
          if (hood) hood.visible = false;
        }
      } else if (slot === 'chest') {
        equipState.chest = id || null;
        // remove old pauldrons (children array mutates as we remove — iterate backwards)
        for (const sh of [shoulderL, shoulderR]) {
          for (let i = sh.children.length - 1; i >= 0; i--) {
            if (sh.children[i].userData.pauldron) sh.remove(sh.children[i]);
          }
        }
        if (!id) {
          chestMesh.material = origTorsoMat;
          spineMesh.material = origTorsoDarkM;
        } else {
          const am = ARMOR_BY_TIER[tier];
          const tc = tierColor(tier);
          const glow = rank >= 3 ? { e: tc, ei: 0.35 } : {};
          const armorM = getMat({ c: am.c, r: am.r, m: am.m, ...glow });
          chestMesh.material = armorM;
          spineMesh.material = getMat({ c: _col.set(am.c).offsetHSL(0, 0, -0.05).getHex(), r: am.r, m: am.m });
          if (rank >= 2) {
            const big = rank >= 3;
            const pg = boxGeo(big ? 0.19 : 0.165, big ? 0.11 : 0.09, big ? 0.21 : 0.185);
            for (const [sh, sx] of [[shoulderL, 1], [shoulderR, -1]]) {
              const pa = put(sh, pg, armorM, sx * 0.045, 0.045, 0, { rz: sx * -0.12 });
              pa.userData.pauldron = true;
              if (rank >= 3) {
                const strip = put(sh, boxGeo(big ? 0.20 : 0.17, 0.015, big ? 0.22 : 0.19),
                  getMat({ c: tc, r: 0.4, m: 0.3, e: tc, ei: 1.4 }), sx * 0.045, 0.0, 0, { rz: sx * -0.12 });
                strip.userData.pauldron = true;
                strip.userData.noTint = true;
              }
            }
          }
        }
      } else if (slot === 'legs') {
        equipState.legs = id || null;
        if (!id) {
          thighLM.material = origTorsoMat; thighRM.material = origTorsoMat;
          shinLM.material = origTorsoDarkM; shinRM.material = origTorsoDarkM;
        } else {
          const am = ARMOR_BY_TIER[tier];
          const legM = getMat({ c: am.c, r: am.r, m: am.m });
          const legDarkM = getMat({ c: _col.set(am.c).offsetHSL(0, 0, -0.06).getHex(), r: am.r, m: am.m });
          thighLM.material = legM; thighRM.material = legM;
          shinLM.material = legDarkM; shinRM.material = legDarkM;
        }
      } else {
        return; // trinket etc — no visual
      }
      collectMeshes();
      if (tintHex != null) applyTint(tintHex);
    }

    function getChestWorld(out) {
      out = out || new THREE.Vector3();
      return chestAnchor.getWorldPosition(out);
    }

    function setPose(pose) { // immediate-mode helper (previews); overwritten by update()
      if (!pose) return;
      for (const k in pose) {
        const b = bones[k];
        const v = pose[k];
        if (b && v) b.rotation.set(v[0] || 0, v[1] || 0, v[2] || 0);
      }
    }

    // ---------- per-frame ----------
    function update(dt) {
      dt = clamp(dt || 0, 0, 0.1);
      time += dt;

      // locomotion blend
      locoBlend = damp(locoBlend, moveTarget, 12, dt);
      sprintW = damp(sprintW, sprintTarget ? 1 : 0, 10, dt);
      let wI, wW, wR;
      if (locoBlend < 0.45) {
        wR = 0;
        wW = smoothstep(0.04, 0.45, locoBlend);
        wI = 1 - wW;
      } else {
        wI = 0;
        wR = smoothstep(0.45, 1, locoBlend);
        wW = 1 - wR;
      }
      idlePhase = (idlePhase + dt / COMPILED.idle.dur) % 1;
      const moveW = wW + wR;
      if (moveW > 0.001) {
        const runDur = lerp(COMPILED.run.dur, COMPILED.sprint.dur, sprintW);
        const freq = (wW * (1 / COMPILED.walk.dur) + wR * (1 / runDur)) / moveW;
        stridePhase = (stridePhase + dt * freq) % 1;
      }

      // base = blended locomotion
      if (wI > 0.001) {
        sampleInto(COMPILED.idle, idlePhase, _tmp);
        for (let j = 0; j < NCH; j++) _loco[j] = _tmp[j] * wI;
      } else {
        _loco.fill(0);
      }
      if (wW > 0.001) {
        sampleInto(COMPILED.walk, stridePhase, _tmp);
        for (let j = 0; j < NCH; j++) _loco[j] += _tmp[j] * wW;
      }
      if (wR > 0.001) {
        if (sprintW < 0.999) {
          sampleInto(COMPILED.run, stridePhase, _tmp);
          const w0 = wR * (1 - sprintW);
          for (let j = 0; j < NCH; j++) _loco[j] += _tmp[j] * w0;
        }
        if (sprintW > 0.001) {
          sampleInto(COMPILED.sprint, stridePhase, _tmp);
          const w1 = wR * sprintW;
          for (let j = 0; j < NCH; j++) _loco[j] += _tmp[j] * w1;
        }
      }

      // full-body action channel over locomotion
      const bw = runChannel(baseCh, dt, _tmpB);
      if (bw > 0) {
        for (let j = 0; j < NCH; j++) applied[j] = _loco[j] + (_tmpB[j] - _loco[j]) * bw;
      } else {
        applied.set(_loco);
      }
      // upper-body overlay
      const ow = runChannel(ovCh, dt, _tmpB);
      if (ow > 0) {
        for (let j = UP_A; j < UP_B; j++) applied[j] = applied[j] + (_tmpB[j] - applied[j]) * ow;
      }

      // two-hand stance widening (additive)
      stanceW = damp(stanceW, twoHand ? 1 : 0, 8, dt);
      if (stanceW > 0.001) {
        const s = stanceW;
        applied[12 * 3 + 2] += 0.09 * s;  // legL rz out
        applied[15 * 3 + 2] -= 0.09 * s;  // legR rz out
        applied[14 * 3 + 1] += 0.15 * s;  // footL ry toes out
        applied[17 * 3 + 1] -= 0.15 * s;  // footR ry
        applied[6 * 3 + 2] += 0.05 * s;   // armL slightly out
        applied[9 * 3 + 2] -= 0.05 * s;   // armR
      }

      // apply to bones
      for (let i = 0; i < NB; i++) {
        const b = bones[BONES[i]];
        b.rotation.set(applied[i * 3], applied[i * 3 + 1], applied[i * 3 + 2]);
      }
      pelvis.position.y = PELVIS_Y + applied[I_PY];
      pelvis.position.z = applied[I_PZ];

      // world speed estimate (drives cloak/apron lag)
      if (group.parent) rig._parented = true;
      _vA.setFromMatrixPosition(group.matrixWorld);
      if (hasPrev && dt > 0.0001) {
        _vB.subVectors(_vA, prevPos);
        const sp = _vB.length() / dt;
        worldSpeed = damp(worldSpeed, clamp(sp, 0, 9), 8, dt);
      }
      prevPos.copy(_vA);
      hasPrev = true;

      if (cloakA) {
        const lift = clamp(worldSpeed * 0.14, 0, 1.05);
        const fl = Math.sin(time * 1.9 + flutterPhase) * 0.045 * (1 + worldSpeed * 0.25);
        cloakA.rotation.x = damp(cloakA.rotation.x, 0.12 + lift * 0.55 + fl, 6, dt);
        cloakB.rotation.x = damp(cloakB.rotation.x, 0.04 + lift * 0.40 - fl * 0.7, 5, dt);
        cloakC.rotation.x = damp(cloakC.rotation.x, 0.02 + lift * 0.30 + fl * 0.5, 4, dt);
        cloakA.rotation.z = damp(cloakA.rotation.z, Math.sin(time * 2.3 + flutterPhase) * 0.05 * (0.4 + lift), 5, dt);
      }
      if (apron) {
        const sw = clamp(worldSpeed * 0.12, 0, 0.7);
        apron.rotation.x = damp(apron.rotation.x, -0.08 + sw + Math.sin(time * 2.1 + flutterPhase) * 0.03, 6, dt);
      }

      // ---- defensive holds: infer releases the owner never sends ----
      ownerScanT -= dt;
      if (ownerScanT <= 0) {
        ownerScanT = 0.6;
        if (!owner) owner = findOwner();
        if (ovCh.active && !ovCh.dying) {
          if (ovCh.name === 'block' && owner && ('blocking' in owner) && !owner.blocking && ovCh.t > 0.15) {
            releaseChannel(ovCh);
          }
        }
      }
      if (ovCh.active && !ovCh.dying && ovCh.name === 'bowDraw' && ovCh.t > 6) releaseChannel(ovCh); // safety valve
    }

    function findOwner() {
      const list = Game?.entities?.list;
      if (!list) return null;
      let node = group;
      for (let d = 0; d < 5 && node; d++, node = node.parent) {
        for (let i = 0; i < list.length; i++) if (list[i].object3D === node) return list[i];
      }
      return null;
    }

    const rig = {
      group, bones,
      update, playAnim, setMoveBlend, equip, getChestWorld, setPose,
      setTint(hex) { applyTint(hex ?? null); },
      get currentAnim() {
        if (ovCh.active && !ovCh.dying) return ovCh.name;
        if (baseCh.active && !baseCh.dying) return baseCh.name;
        return locoBlend < 0.2 ? 'idle' : locoBlend < 0.55 ? 'walk' : sprintTarget ? 'sprint' : 'run';
      },
      dispose() { REGISTRY.delete(rig); },
      _parented: false,
      _onBowRelease(pos) {
        if (!(ovCh.active && !ovCh.dying && ovCh.name === 'bowDraw')) return;
        if (pos && pos.isVector3) {
          _vA.setFromMatrixPosition(group.matrixWorld);
          if (_vA.distanceToSquared(pos) > 9) return;
        }
        playAnim('bowRelease');
      },
      _onDialogueEnd() {
        if (ovCh.active && !ovCh.dying && ovCh.name === 'talk') releaseChannel(ovCh);
      },
    };

    // initial equipment + settle into idle pose
    if (opts.equipment) {
      for (const slot of ['weapon', 'head', 'chest', 'legs']) {
        if (opts.equipment[slot]) { try { equip(slot, opts.equipment[slot]); } catch { /* visual only */ } }
      }
    }
    update(0.016);

    REGISTRY.add(rig);
    return rig;
  }

  return { name: 'characterMesh', build };
}
