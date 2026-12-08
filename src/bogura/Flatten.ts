import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * One mesh per material for a whole object (the rail kit builds trains and stations from many small meshes; merged, a car or a station
 * costs a handful of draw calls). Positions + normals only (the kit uses plain colour materials). The source geometries are disposed.
 * The new geometries are pushed to `keep` (dispose them when done).
 */
export function flattenByMaterial(src: THREE.Object3D, keep: THREE.BufferGeometry[], shadows = true): THREE.Group {
  src.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const tmp = new THREE.Matrix4();
  src.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || !m.visible) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(tmp.multiplyMatrices(inv, m.matrixWorld));
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    let a = byMat.get(m.material);
    if (!a) byMat.set(m.material, (a = []));
    a.push(g);
  });
  const out = new THREE.Group();
  for (const [mat, list] of byMat) {
    const geo = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!geo) continue;
    keep.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  src.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
  return out;
}
