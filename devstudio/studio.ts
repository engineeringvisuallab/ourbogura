import { createAirplaneModel } from '../src/airplane/AirplaneModel';
import { HelicopterModel } from '../src/aircraft/HelicopterModel';
import * as THREE from 'three';
import { VehicleModel } from '../src/vehicles/VehicleModel';
import { SPECS, groundY } from '../src/vehicles/VehicleSpec';
import { ARMY_LOOK, PersonModel, randomAppearance } from '../src/people/PersonModel';

const q = new URLSearchParams(location.search);
const r = new THREE.WebGLRenderer({ antialias: true });
r.setSize(1280, 720);
r.shadowMap.enabled = true;
if (q.get('tm') === '1') { r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0; }
document.body.appendChild(r.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc4ee);
scene.add(new THREE.HemisphereLight(0xbcd6ff, 0x6b5d45, 1.15));
const sun = new THREE.DirectionalLight(0xfff4e0, 2.6);
sun.position.set(8, 14, 6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshLambertMaterial({ color: 0x5a5a5c }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const cam = new THREE.PerspectiveCamera(40, 1280 / 720, 0.1, 500);
const what = q.get('v') ?? 'sedan';
let obj: THREE.Object3D;
if (what === 'people') {
  const g = new THREE.Group();
  let s = Number(q.get('seed') ?? 1);
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const mode = (q.get('mode') ?? 'idle') as 'idle' | 'walk' | 'run';
  const speed = mode === 'walk' ? 1.4 : mode === 'run' ? 4.5 : 0;
  for (let i = 0; i < 6; i++) { const ap = randomAppearance(rnd); if (q.get('vest') === '1') ap.vest = true; if (q.get('outfit')) ap.outfit = q.get('outfit') as any; if (q.get('army') === '1') Object.assign(ap, ARMY_LOOK, { skin: ap.skin }); const p = new PersonModel(ap); p.root.position.x = (i - 2.5) * 0.9; g.add(p.root); for (let k = 0; k < 120 + i * 7; k++) p.update(1 / 60, speed, mode); }
  if (q.get('side') === '1') g.rotation.y = Math.PI / 2;
  obj = g;
  cam.position.set(Number(q.get('cx') ?? 0), Number(q.get('cy') ?? 1.4), Number(q.get('cz') ?? 5.2)); cam.lookAt(Number(q.get('lx') ?? 0), Number(q.get('ly') ?? 0.95), 0);
} else if (what === 'fighter' || what === 'airliner') {
  const m = createAirplaneModel(what);
  m.place(0, 0, 0, Number(q.get('hd') ?? 0), 0, 0); m.setGear(true);
  obj = m.group;
  const a = Number(q.get('a') ?? 0.7), d = Number(q.get('d') ?? 22);
  cam.position.set(Math.sin(a) * d, Number(q.get('h') ?? 5), Math.cos(a) * d); cam.lookAt(0, Number(q.get('ly') ?? 1.5), 0);
  cam.far = 2000; cam.updateProjectionMatrix();
} else if (what === 'heli') {
  const m = new HelicopterModel();
  if (q.get('door')) { m.setDoor(-1, Number(q.get('door'))); m.setDoor(1, Number(q.get('door'))); }
  if (q.get('drv') === '1') m.setPilot(true);
  obj = m.root; m.root.position.y = -HelicopterModel.GROUND_Y;
  const a = Number(q.get('a') ?? 0.7), d = Number(q.get('d') ?? 8);
  cam.position.set(Math.sin(a) * d, Number(q.get('h') ?? 2.2), Math.cos(a) * d); cam.lookAt(0, 1.2, 0);
} else {
  const m = new VehicleModel((SPECS as any)[what]);
  if (q.get('drv') === '1') { const sp = (SPECS as any)[what]; for (const st of [sp.seat, ...(sp.seats ?? [])]) { const pm = new PersonModel(randomAppearance(Math.random)); pm.setSeated(true); pm.root.position.set(st.x, st.y, st.z); pm.root.scale.setScalar(st.scale); m.root.add(pm.root); } }
  if (q.get('door')) { m.setDoor(Number(q.get('door'))); m.setDoor(Number(q.get('door')), 1); }
  obj = m.root; m.root.position.y = -groundY((SPECS as any)[what]);
  const a = Number(q.get('a') ?? 0.7), d = Number(q.get('d') ?? 8);
  cam.position.set(Math.sin(a) * d, Number(q.get('h') ?? 2.2), Math.cos(a) * d); cam.lookAt(0, 0.7, 0);
}
obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
scene.add(obj);
r.render(scene, cam);
(window as any).__done = true;
