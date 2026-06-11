// EMBERFALL — boot smoke test (will be replaced by full game boot)
import * as THREE from 'three';

const canvas = document.getElementById('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x8a8f7d, 0.012);
scene.background = new THREE.Color(0x9aa08c);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1200);
camera.position.set(0, 6, 14);
camera.lookAt(0, 2, 0);

// Lighting
const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
sun.position.set(40, 60, 20);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -60; sun.shadow.camera.right = 60;
sun.shadow.camera.top = 60; sun.shadow.camera.bottom = -60;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xb8c4d6, 0x4a4034, 0.7));

// Terrain (simple noise displacement)
const g = new THREE.PlaneGeometry(400, 400, 128, 128);
g.rotateX(-Math.PI / 2);
const pos = g.attributes.position;
for (let i = 0; i < pos.count; i++) {
  const x = pos.getX(i), z = pos.getZ(i);
  const h = Math.sin(x * 0.05) * Math.cos(z * 0.04) * 2.5 + Math.sin(x * 0.13 + 3) * Math.cos(z * 0.11) * 1.2;
  pos.setY(i, h - Math.max(0, (Math.abs(x) - 30)) * 0.0 );
}
g.computeVertexNormals();
const ground = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x4d5a35, roughness: 0.95 }));
ground.receiveShadow = true;
scene.add(ground);

// Test trees (instanced cones)
const treeGeo = new THREE.ConeGeometry(1.4, 4.5, 7);
const treeMat = new THREE.MeshStandardMaterial({ color: 0x2a3d22, roughness: 0.9 });
const trees = new THREE.InstancedMesh(treeGeo, treeMat, 200);
const m = new THREE.Matrix4();
for (let i = 0; i < 200; i++) {
  const x = (Math.random() - 0.5) * 320, z = (Math.random() - 0.5) * 320;
  if (Math.hypot(x, z) < 18) continue;
  const h = Math.sin(x * 0.05) * Math.cos(z * 0.04) * 2.5 + Math.sin(x * 0.13 + 3) * Math.cos(z * 0.11) * 1.2;
  m.makeTranslation(x, h + 2.2, z);
  trees.setMatrixAt(i, m);
}
trees.castShadow = true;
scene.add(trees);

// Test figure (capsule = future player)
const player = new THREE.Mesh(
  new THREE.CapsuleGeometry(0.45, 1.0, 6, 12),
  new THREE.MeshStandardMaterial({ color: 0x6e3b2a, roughness: 0.6 })
);
player.position.set(0, 1.9, 0);
player.castShadow = true;
scene.add(player);

// Boot screen progress
const bar = document.getElementById('boot-bar');
const status = document.getElementById('boot-status');
bar.style.width = '100%';
status.textContent = 'Render pipeline OK';

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

let frames = 0, t0 = performance.now();
renderer.setAnimationLoop((t) => {
  player.position.y = 1.9 + Math.sin(t * 0.002) * 0.15;
  renderer.render(scene, camera);
  frames++;
  if (frames === 120) {
    const fps = 120000 / (performance.now() - t0);
    console.log(`[SMOKE] 120 frames rendered, ~${fps.toFixed(0)} fps`);
    document.getElementById('boot-screen').classList.add('hidden');
  }
});
console.log('[SMOKE] Emberfall boot OK — three r' + THREE.REVISION);
