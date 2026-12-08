import * as THREE from 'three';
import { Config } from '../core/Config';
import { Q } from '../core/Quality';
import type { RockAssets } from './RockAssets';
import type { TreeAssets } from './TreeAssets';
import { ROCK_KIND_COUNT, TREE_KIND_COUNT, TREE_STRIDE, TreeKind, isGum, treeWidth, type TreeChunkData } from './TreeTypes';

/** Broadleaf kinds that get the full range of real leaf colours (not pine, palms, banana, bamboo, krishnachura with its red flowers, undergrowth). */
const FULL_COLOUR_KINDS = new Set<number>([TreeKind.broadleaf, TreeKind.oak, TreeKind.vase, TreeKind.slender, TreeKind.sal, TreeKind.segun, TreeKind.koroi, TreeKind.bot, TreeKind.shimul, TreeKind.debdaru, TreeKind.gum, TreeKind.gum2]);
/** Colours of a fallen leaf (multiply the green leaf texture): nearly all DRY (brown, tan, rust, straw, dull olive-brown, dark red-brown), only the last one is a fresh green leaf (1 in 10). */
const DRY_LEAF_COLOURS: ReadonlyArray<readonly [number, number, number]> = [
  [2.0, 0.78, 0.8],
  [2.3, 1.05, 0.9],
  [2.6, 0.62, 0.5],
  [2.0, 1.25, 0.7],
  [1.5, 0.95, 0.65],
  [1.9, 0.6, 0.55],
  [2.4, 0.9, 0.7],
  [2.2, 0.7, 0.6],
  [1.7, 0.8, 0.6],
  [0.95, 1.05, 0.8], // fresh green (the only one)
];
/** Leaf colour families: [cumulative chance, r, g, b multipliers of the green leaf texture]. */
const LEAF_FAMILIES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.36, 0.84, 1.0, 0.86], // deep green
  [0.58, 0.76, 0.96, 0.92], // dark blue-green
  [0.74, 0.92, 1.0, 0.8], // medium green
  [0.86, 1.0, 1.04, 0.7], // olive green
  [0.93, 1.12, 1.1, 0.66], // fresh lime (few)
  [0.97, 1.4, 1.05, 0.55], // golden (rare)
  [1.0, 1.5, 0.9, 0.6], // rust (rare)
];

/** HK-10d: colours of the planted loop trees (multiply the green leaf texture): the tint float of such a tree is 3 + family + brightness fraction. Index = family (HK_TREE_FAMILIES = 9). */
const GARDEN_COLOURS: ReadonlyArray<readonly [number, number, number]> = [
  [0.84, 1.0, 0.86], // 0 deep green
  [1.1, 1.12, 0.62], // 1 fresh lime
  [1.5, 1.12, 0.5], // 2 golden yellow
  [1.55, 0.88, 0.5], // 3 orange / rust
  [1.4, 0.62, 0.62], // 4 red-bronze (only 1 in 9 big trees)
  [1.15, 0.6, 1.4], // 5 violet
  [1.5, 0.82, 1.05], // 6 rose pink
  [0.66, 1.0, 1.2], // 7 teal blue-green
  [1.0, 1.06, 0.95], // 8 silver olive
];

const dummy = new THREE.Object3D();

/** The instanced meshes built for a chunk's tree data (index = tree kind), found again through the data array (TreeDestruction). */
export const treeMeshes = new WeakMap<TreeChunkData, (THREE.InstancedMesh | null)[]>();
const color = new THREE.Color();

/** Turns the worker's tree and rock lists into instanced meshes (one per kind), parented to the chunk group (chunk-local coordinates). */
export class TreeChunkBuilder {
  constructor(
    private assets: TreeAssets,
    private rockAssets: RockAssets,
  ) {}

  /** `lod` 0 = detailed models + shadows, higher = simple models. Returns null when the chunk has no trees or rocks. */
  build(trees: TreeChunkData | null, rocks: TreeChunkData | null, lod: number): THREE.Group | null {
    let group: THREE.Group | null = null;
    const detail = lod === 0 ? 0 : 1;
    if (rocks) {
      for (let k = 0; k < ROCK_KIND_COUNT; k++) {
        const mesh = this.instanced(rocks[k], this.rockAssets.geometries[k][detail], this.rockAssets.material, `rocks kind${k}`, lod, 1, 1, 1);
        if (mesh) (group ??= this.makeGroup()).add(mesh);
      }
    }
    if (trees) {
      const meshes: (THREE.InstancedMesh | null)[] = [];
      const near = lod === 0 && Q.treeNearDist > 0; // PHONE PERF: a near chunk draws the detailed model only near the camera, the far model beyond
      for (let k = 0; k < TREE_KIND_COUNT; k++) {
        const mesh = this.instanced(trees[k], this.assets.geometries[k][detail], this.assets.materialFor(k), `trees kind${k}`, lod, 1, 1.01, 0.96, true, k);
        meshes.push(mesh);
        if (mesh) (group ??= this.makeGroup()).add(mesh);
        if (mesh && near && trees[k] && this.assets.geometries[k][1] !== this.assets.geometries[k][0]) {
          const far = this.instanced(trees[k], this.assets.geometries[k][1], this.assets.materialFor(k), `trees kind${k} far`, 1, 1, 1.01, 0.96, true, k);
          if (far) {
            group!.add(far);
            const st = new TreeLodState(trees[k]!, mesh, far);
            mesh.userData.treeLod = st;
            treeLods.add(st);
          }
        }
      }
      treeMeshes.set(trees, meshes);
    }
    return group;
  }

  /** One InstancedMesh for `data` (TREE_STRIDE floats per instance: x y z scale yaw tint). Null when there are none. */
  private instanced(
    data: Float32Array | undefined,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    name: string,
    lod: number,
    tr: number,
    tg: number,
    tb: number,
    hue = false,
    treeKind = -1,
  ): THREE.InstancedMesh | null {
    const count = data ? data.length / TREE_STRIDE : 0;
    if (!data || count === 0) return null;
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    for (let i = 0; i < count; i++) {
      const o = i * TREE_STRIDE;
      dummy.position.set(data[o], data[o + 1], data[o + 2]);
      dummy.rotation.set(0, data[o + 4], 0);
      const sc = data[o + 3];
      const wd = treeWidth(treeKind, sc); // tall jungle bamboo / OUR BOGURA trees: height scale sc, slimmer width
      dummy.scale.set(wd, sc, wd);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const t = data[o + 5];
      if (treeKind === TreeKind.leafLitter) {
        // every fallen leaf its own colour (from its position): nearly all dry. This branch must stay BEFORE `hue` (hue is true for every tree kind: after it the leaves were green)
        const hh = Math.sin(data[o] * 12.9898 + data[o + 2] * 78.233) * 43758.5453;
        const f = DRY_LEAF_COLOURS[Math.floor((hh - Math.floor(hh)) * DRY_LEAF_COLOURS.length)];
        mesh.setColorAt(i, color.setRGB(t * f[0], t * f[1], t * f[2]));
      } else if (hue) {
        const D = Config.vegetation.leafDark;
        if (t >= 3 && treeKind >= 0 && FULL_COLOUR_KINDS.has(treeKind)) {
          // HK-10d: a planted loop tree: the colour family is chosen by the design (tint = 3 + family + fraction), not by the position
          const fam = GARDEN_COLOURS[Math.min(GARDEN_COLOURS.length - 1, Math.floor(t) - 3)], j = 0.93 + 0.14 * (t - Math.floor(t));
          mesh.setColorAt(i, color.setRGB(j * fam[0] * D[0], j * fam[1] * D[1], j * fam[2] * D[2]));
        } else if (treeKind >= 0 && FULL_COLOUR_KINDS.has(treeKind)) {
          // like cars of one model in many paint colours: same tree shape, but each tree its own REAL leaf colour (most green, some yellow-green, olive,
          // blue-green, a few golden / rust / red-bronze). The colour comes from the tree's position, so it never changes. Green stays >= 0.85 (leaf transmission uses it).
          const hh = Math.sin(data[o] * 12.9898 + data[o + 2] * 78.233) * 43758.5453;
          const h1 = hh - Math.floor(hh);
          const h2 = hh * 7.31 - Math.floor(hh * 7.31);
          const f = LEAF_FAMILIES.find((q) => h1 < q[0]) ?? LEAF_FAMILIES[LEAF_FAMILIES.length - 1];
          const j = 0.94 + 0.12 * h2;
          mesh.setColorAt(i, color.setRGB(t * f[1] * j * D[0], t * f[2] * D[1], t * f[3] * (2 - j) * D[2]));
        } else {
          // every tree its own shade: the brighter ones lean yellow-green, the darker ones blue-green
          const u = Math.min(1, Math.max(0, (t - 0.82) / 0.32));
          mesh.setColorAt(i, color.setRGB(t * (0.9 + 0.2 * u) * D[0], t * (1.03 - 0.05 * u) * D[1], t * (0.96 - 0.1 * u) * D[2]));
        }
      } else mesh.setColorAt(i, color.setRGB(t * tr, t * tg, t * tb));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    // Tree shadows follow the sun-shadow level (ShadowManager: only 'high' casts them, see setTreeShadows). Undergrowth, logs and leaf litter never cast.
    const casts = lod === 0 && treeKind >= 0 && (treeKind < TreeKind.fern || isGum(treeKind));
    mesh.userData.treeShadow = casts;
    mesh.castShadow = casts && Config.vegetation.treeShadows;
    mesh.receiveShadow = lod === 0;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  private makeGroup(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'vegetation';
    g.matrixAutoUpdate = false;
    g.updateMatrix();
    return g;
  }

  /** Frees the per-chunk instance buffers. The shared geometries and materials stay. */
  dispose(group: THREE.Group): void {
    for (const c of group.children) {
      const st = c.userData.treeLod as TreeLodState | undefined;
      if (st) treeLods.delete(st);
      (c as THREE.InstancedMesh).dispose();
    }
  }
}

/** Switch the sun shadow of every tree already in the scene (new chunks read Config.vegetation.treeShadows themselves). */
export function setTreeShadows(root: THREE.Object3D, on: boolean): void {
  Config.vegetation.treeShadows = on;
  root.traverse((o) => {
    if (o.userData.treeShadow) o.castShadow = on;
  });
}

/**
 * PHONE / PC PERF (2026-12-08): per-tree detail inside the near (LOD0) chunks. A LOD0 chunk is 500 m wide and its neighbours are LOD0 too, so
 * trees 500+ m away were drawn with the near model (~2000 triangles each: ~2.8 M triangles on a phone). Now every LOD0 chunk keeps two
 * instanced meshes per kind: the near model for the trees within Q.treeNearDist of the camera, the far model (the LOD1 one, ~100 triangles)
 * for the rest. Same trees, same places, same colours; only the far ones use the cheap model. Re-sorted only when the camera moved a few metres.
 * The instance order changes, so a tree is hidden (felled) through hideTreeInstance(), which knows the current slot.
 */
export class TreeLodState {
  /** data index -> slot in near (>= 0) or far (-1 - slot) mesh; NaN = not placed yet */
  readonly slot: Int32Array;
  readonly dead: Uint8Array;
  readonly cols: Float32Array | null;
  readonly mats: Float32Array;
  lastX = Infinity;
  lastZ = Infinity;
  constructor(
    readonly data: Float32Array,
    readonly near: THREE.InstancedMesh,
    readonly far: THREE.InstancedMesh,
  ) {
    const n = data.length / TREE_STRIDE;
    this.slot = new Int32Array(n);
    for (let i = 0; i < n; i++) this.slot[i] = i;
    this.dead = new Uint8Array(n);
    this.mats = near.instanceMatrix.array.slice() as Float32Array; // the original matrix of every tree (by data index)
    this.cols = near.instanceColor ? (near.instanceColor.array.slice() as Float32Array) : null;
    // the near mesh holds all trees until the first sort; the far one none (its bounding sphere stays the full one, computed above)
    far.count = 0;
  }

  /** Camera in chunk-local coordinates. */
  sort(cx: number, cz: number, nearD: number): void {
    const d = this.data, n = d.length / TREE_STRIDE, nd2 = nearD * nearD;
    const nm = this.near.instanceMatrix.array as Float32Array, fm = this.far.instanceMatrix.array as Float32Array;
    const nc = this.near.instanceColor?.array as Float32Array | undefined, fc = this.far.instanceColor?.array as Float32Array | undefined;
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      if (this.dead[i]) { this.slot[i] = -2147483648; continue; }
      const o = i * TREE_STRIDE, dx = d[o] - cx, dz = d[o + 2] - cz;
      // a big tree counts as nearer (its detail shows farther away)
      const sc = Math.max(1, d[o + 3] / 6);
      if (dx * dx + dz * dz < nd2 * sc * sc) {
        nm.set(this.mats.subarray(i * 16, i * 16 + 16), a * 16);
        if (nc && this.cols) nc.set(this.cols.subarray(i * 3, i * 3 + 3), a * 3);
        this.slot[i] = a++;
      } else {
        fm.set(this.mats.subarray(i * 16, i * 16 + 16), b * 16);
        if (fc && this.cols) fc.set(this.cols.subarray(i * 3, i * 3 + 3), b * 3);
        this.slot[i] = -1 - b++;
      }
    }
    this.near.count = a;
    this.far.count = b;
    this.near.instanceMatrix.needsUpdate = true;
    this.far.instanceMatrix.needsUpdate = true;
    if (this.near.instanceColor) this.near.instanceColor.needsUpdate = true;
    if (this.far.instanceColor) this.far.instanceColor.needsUpdate = true;
    this.lastX = cx;
    this.lastZ = cz;
  }

  hide(i: number): void {
    this.dead[i] = 1;
    this.lastX = Infinity; // re-sort at the next update (the gap closes)
    const s = this.slot[i];
    if (s === -2147483648) return;
    const m = s >= 0 ? this.near : this.far, k = s >= 0 ? s : -1 - s;
    m.setMatrixAt(k, ZERO);
    m.instanceMatrix.needsUpdate = true;
  }
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const treeLods = new Set<TreeLodState>();
const tmpV = new THREE.Vector3();
let lodTick = 0;

/** A felled tree disappears (TreeDestruction): works for both the plain and the near / far split meshes. */
export function hideTreeInstance(mesh: THREE.InstancedMesh, i: number, zero: THREE.Matrix4): void {
  const st = mesh.userData.treeLod as TreeLodState | undefined;
  if (st) { st.hide(i); return; }
  mesh.setMatrixAt(i, zero);
  mesh.instanceMatrix.needsUpdate = true;
}

/** Once per frame (cheap): re-sorts the near / far trees of the chunks the camera moved in (a few chunks per frame at most). */
export function updateTreeLod(camera: THREE.Vector3): void {
  if (Q.treeNearDist <= 0 || treeLods.size === 0) return;
  const step = Math.max(6, Q.treeNearDist * 0.08);
  let budget = 3; // at most 3 chunks re-sorted in one frame (no hitch)
  lodTick++;
  for (const st of treeLods) {
    const g = st.near.parent;
    if (!g) continue;
    g.getWorldPosition(tmpV);
    const cx = camera.x - tmpV.x, cz = camera.z - tmpV.z;
    if (Math.abs(cx - st.lastX) < step && Math.abs(cz - st.lastZ) < step) continue;
    st.sort(cx, cz, Q.treeNearDist);
    if (--budget <= 0) break;
  }
  // round robin: the chunks checked first this frame go to the back
  if (lodTick % 2 === 0 && treeLods.size > 1) {
    const first = treeLods.values().next().value as TreeLodState;
    treeLods.delete(first);
    treeLods.add(first);
  }
}
