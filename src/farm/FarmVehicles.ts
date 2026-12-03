// Farm vehicles: the tractor and the crop-spraying drone (procedural models).
import * as THREE from 'three';
import { stdMat } from '../mall/ProductModels';

const dark = stdMat(0x1f2937, 0.3, 0.6);

export function makeTractor(): THREE.Group {
  const g = new THREE.Group(), body = stdMat(0xf97316, 0.5, 0.4), tyre = stdMat(0x111111, 0, 0.95);
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z = 0, rx = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.x = rx; g.add(o); };
  add(new THREE.BoxGeometry(2.2, 0.7, 1.0), body, 0, 0.95);
  add(new THREE.BoxGeometry(1.0, 0.9, 0.9), stdMat(0x142233, 0.9, 0.1), -0.45, 1.7);
  add(new THREE.BoxGeometry(1.1, 0.06, 1.0), body, -0.45, 2.18);
  add(new THREE.BoxGeometry(1.5, 0.22, 0.7), stdMat(0x22d3ee, 0, 0.3, 0x22d3ee), 0.1, 0.5);
  for (const z of [-0.72, 0.72]) {
    add(new THREE.CylinderGeometry(0.62, 0.62, 0.35, 24), tyre, -0.7, 0.62, z, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.38, 0.38, 0.25, 20), tyre, 0.85, 0.38, z * 0.85, Math.PI / 2);
  }
  add(new THREE.BoxGeometry(0.05, 0.14, 0.7), stdMat(0xffffff, 0, 0.3, 0xffffff), 1.12, 1.0);
  return g;
}
export function makeDrone(): THREE.Group {
  const g = new THREE.Group(), add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z = 0, ry = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.y = ry; g.add(o); };
  add(new THREE.BoxGeometry(0.5, 0.16, 0.5), stdMat(0xf1f5f9, 0.3, 0.4), 0, 0.55);
  add(new THREE.BoxGeometry(1.8, 0.05, 0.07), dark, 0, 0.55, 0, Math.PI / 4);
  add(new THREE.BoxGeometry(1.8, 0.05, 0.07), dark, 0, 0.55, 0, -Math.PI / 4);
  for (const x of [-0.64, 0.64]) for (const z of [-0.64, 0.64]) add(new THREE.CylinderGeometry(0.38, 0.38, 0.02, 20), new THREE.MeshStandardMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.45 }), x, 0.62, z);
  add(new THREE.SphereGeometry(0.1, 10, 8), stdMat(0x22d3ee, 0, 0.2, 0x22d3ee), 0, 0.42);
  return g;
}
