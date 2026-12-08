import * as THREE from 'three';
import { buildAnimal } from '../src/animals/AnimalModel';
import type { Species } from '../src/animals/Species';
import { createBirdGeometry } from '../src/birds/BirdModel';
import { BIRD_NAMES } from '../src/birds/BirdShapes';
import { attachPattern, buildReefFishGeometry, buildReefFishMaterial } from '../src/water/ReefFish';

// Gallery: ?set=animals|birds|fish (&list=cow,goat). One tile per model, each framed by its own camera.
const q = new URLSearchParams(location.search);
const set = q.get('set') ?? 'animals';
const W = 1440, H = 900;
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(W, H);
r.setScissorTest(true);
document.body.appendChild(r.domElement);
const ANIMALS: Species[] = ['cow', 'buffalo', 'goat', 'sheep', 'horse', 'dog', 'cat', 'chicken', 'duck', 'deer', 'boar', 'rabbit', 'elephant', 'tiger', 'fox', 'peacock', 'crocodile', 'dolphin'];
const names = q.get('list')?.split(',') ?? (set === 'animals' ? ANIMALS : set === 'birds' ? BIRD_NAMES : ['0', '1', '2', '3', '4', '5']);
const cols = Math.ceil(Math.sqrt(names.length * (W / H)));
const rows = Math.ceil(names.length / cols);
const tw = Math.floor(W / cols), th = Math.floor(H / rows);
const FISH_COL = [0xc0c8d0, 0xf4d21c, 0xff7a1a, 0x2a6cff, 0xc23a5a, 0x22c0a0];
names.forEach((n, i) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(set === 'fish' ? 0x1d6f8c : 0xa9c9e6);
  scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x5d5140, 1.3));
  const sun = new THREE.DirectionalLight(0xfff2dc, 2.4);
  sun.position.set(4, 8, 6);
  scene.add(sun);
  let obj: THREE.Object3D;
  if (set === 'animals') {
    const rig = buildAnimal(n as Species, 0);
    obj = rig.group;
    if (q.get('hide') === 'legs') for (const l of rig.legs) l.visible = false;
    if (q.get('hide') === 'body') rig.body.visible = false;
  }
  else if (set === 'birds') obj = new THREE.Mesh(createBirdGeometry(n), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  else {
    const g = buildReefFishGeometry(2);
    const pat = attachPattern(g, 1);
    pat.setX(0, Number(n));
    const m = new THREE.InstancedMesh(g, buildReefFishMaterial({ value: 0 }), 1);
    m.setMatrixAt(0, new THREE.Matrix4());
    m.setColorAt(0, new THREE.Color(FISH_COL[Number(n)]));
    obj = m;
  }
  scene.add(obj);
  const box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
  const R = Math.max(sz.x, sz.y, sz.z) || 1;
  const cam = new THREE.PerspectiveCamera(32, tw / th, R * 0.01, R * 50);
  const side = q.get('cam') === 'side' ? new THREE.Vector3(1, 0.15, 0.02) : set === 'birds' ? new THREE.Vector3(0.9, 0.9, 1.2) : new THREE.Vector3(1.5, 0.45, 0.9);
  cam.position.copy(c).add(side.normalize().multiplyScalar(R * 2.1));
  cam.lookAt(c);
  const x = (i % cols) * tw, y = H - (Math.floor(i / cols) + 1) * th;
  r.setViewport(x, y, tw, th);
  r.setScissor(x, y, tw, th);
  r.render(scene, cam);
  const lab = document.createElement('div');
  lab.textContent = n;
  lab.style.cssText = `position:absolute;left:${x + 6}px;top:${H - y - th + 4}px;font:bold 15px sans-serif;color:#fff;text-shadow:0 0 3px #000`;
  document.body.appendChild(lab);
});
(window as unknown as { __done: boolean }).__done = true;
