import * as THREE from 'three';
import { buildHull, type HullResult } from './HullGeometry';
import type { ShipDoor } from './ShipModel';
import type { ShipInterior } from './ShipInterior';
import type { ShipSpec } from './ShipSpec';
import type { ShipLike } from './ShipTypes';

/** One container place on the deck, in the ship frame (centre of the box). The crane work of SH-4b lifts boxes in and out of these. */
export interface CargoSlot {
  bay: number;
  row: number;
  tier: number;
  x: number;
  y: number;
  z: number;
  color: number;
}

const BOX_COLORS = [0xb03a2e, 0x1f618d, 0x1e8449, 0xd68910, 0x7d3c98, 0x2e4053, 0xcb4335, 0x148f77, 0xa04000, 0x5d6d7e, 0xbdc3c7, 0xf4d03f];

/** Small seeded random numbers (same ship every time). */
const rng = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * SH-4a: procedural container ship (300 m, 8000 TEU class). Frame as ShipModel: bow +Z, port +X, y = 0 at the waterline, origin at midship.
 * Bluff hull (HullGeometry, almost no sheer), accommodation block + funnel + mast at the stern, hatch covers, and the cargo: 40-ft containers in bays of 14 rows,
 * 3..7 high, drawn as ONE InstancedMesh (`cargo`); `slots[i]` says where box i is, and `setBox(i, false)` removes it (the cranes unload them in SH-4b).
 */
export class ContainerShipModel implements ShipLike {
  readonly root = new THREE.Group();
  readonly doors: ShipDoor[] = [];
  readonly hull: HullResult;
  interior: ShipInterior | null = null;
  topY = 0;
  readonly slots: CargoSlot[] = [];
  readonly cargo: THREE.InstancedMesh;
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private m4 = new THREE.Matrix4();

  constructor(readonly spec: ShipSpec, seed = 0x5415) {
    const { L, B, draft, freeboard: F } = spec;
    const lam = (c: number, extra: Partial<THREE.MeshLambertMaterialParameters> = {}): THREE.MeshLambertMaterial => {
      const m = new THREE.MeshLambertMaterial({ color: c, ...extra });
      this.mats.push(m);
      return m;
    };
    const mLower = lam(spec.color.lower), mUpper = lam(spec.color.upper, { side: THREE.DoubleSide }), mDeck = lam(0x6f7377);
    const mHouse = lam(spec.color.house), mAccent = lam(spec.color.accent), mGlass = lam(0x1b2a3a, { emissive: 0x0a1624 });
    const mSteel = lam(0x6e7378), mDark = lam(0x202326), mHatch = lam(0x4a5560);
    const add = (g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh => {
      this.geos.push(g);
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.root.add(mesh);
      return mesh;
    };
    const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m: THREE.Material): void => {
      const mesh = add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), m);
      mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    };

    this.hull = buildHull({ L, B, draft, freeboard: F, bowStart: 0.84, sheerK: 0.004 });
    add(this.hull.lower, mLower);
    add(this.hull.upper, mUpper);
    add(this.hull.deck, mDeck);
    for (let z = -L * 0.44; z < L * 0.36; z += L * 0.1) { // boot-top stripe
      const hb = this.hull.halfBeamAt(z + L * 0.05);
      for (const sx of [-1, 1]) box(sx * hb - 0.06, sx * hb + 0.06, 0, 0.9, z, z + L * 0.1 + 0.05, mDark);
    }

    // ---- accommodation block, funnel, mast at the stern ----
    const hz0 = -L * 0.425, hz1 = -L * 0.33, hw = 13;
    box(-hw, hw, F, F + 28, hz0, hz1, mHouse);
    for (let f = 0; f < 6; f++) {
      const y0 = F + 3 + f * 4.4;
      box(-hw + 1, hw - 1, y0, y0 + 1.5, hz1, hz1 + 0.12, mGlass); // front window band
      for (const sx of [-1, 1]) box(sx * hw - 0.06, sx * hw + 0.06, y0, y0 + 1.5, hz0 + 2, hz1 - 2, mGlass); // side bands
    }
    box(-hw - 2, hw + 2, F + 24, F + 27, hz1 - 5, hz1 + 0.5, mHouse); // bridge wings
    box(-hw - 1.5, hw + 1.5, F + 25, F + 26.4, hz1 + 0.4, hz1 + 0.55, mGlass);
    box(-7, 7, F + 28, F + 40, hz0 + 4, hz0 + 17, mHouse); // funnel
    box(-7.05, 7.05, F + 33, F + 37, hz0 + 4, hz0 + 17, mAccent);
    box(-7.1, 7.1, F + 39, F + 40.5, hz0 + 4, hz0 + 17, mDark);
    this.topY = F + 40.5;
    const mast = add(new THREE.CylinderGeometry(0.25, 0.4, 14, 8), mSteel);
    mast.position.set(0, F + 28 + 7, hz1 - 3);
    box(-2.4, 2.4, F + 28 + 11, F + 28 + 11.5, hz1 - 3.3, hz1 - 2.7, mSteel);
    this.topY = Math.max(this.topY, F + 28 + 14);

    // ---- hatch covers + cargo bays ----
    const bayL = 12.9, rows = 14, rowP = 2.6;
    const zA = hz1 + 6; // first bay starts a little forward of the house
    const nBays = Math.floor((L * 0.36 - zA) / bayL);
    box(-rows * rowP / 2 - 0.3, rows * rowP / 2 + 0.3, F, F + 0.6, zA - 0.2, zA + nBays * bayL, mHatch);
    const r = rng(seed);
    const heights: number[] = [];
    for (let b = 0; b < nBays; b++) for (let k = 0; k < rows; k++) heights.push(Math.max(2, Math.min(7, Math.round(4.6 + (r() - 0.5) * 3 - Math.abs(k - rows / 2) * 0.12 + (b < 3 ? -1.2 : 0)))));
    let hi = 0;
    for (let b = 0; b < nBays; b++) {
      for (let k = 0; k < rows; k++) {
        const tiers = heights[hi++];
        const base = BOX_COLORS[Math.floor(r() * BOX_COLORS.length)];
        for (let t = 0; t < tiers; t++) {
          this.slots.push({
            bay: b, row: k, tier: t,
            x: -rows * rowP / 2 + rowP * (k + 0.5),
            y: F + 0.6 + 1.3 + t * 2.6,
            z: zA + bayL * (b + 0.5),
            color: r() < 0.25 ? BOX_COLORS[Math.floor(r() * BOX_COLORS.length)] : base,
          });
        }
      }
    }
    const bg = new THREE.BoxGeometry(2.44, 2.5, 12.2);
    this.geos.push(bg);
    const bm = lam(0xffffff);
    this.cargo = new THREE.InstancedMesh(bg, bm, this.slots.length);
    this.cargo.castShadow = true;
    this.cargo.receiveShadow = true;
    const col = new THREE.Color();
    this.slots.forEach((s, i) => {
      this.m4.makeTranslation(s.x, s.y, s.z);
      this.cargo.setMatrixAt(i, this.m4);
      this.cargo.setColorAt(i, col.setHex(s.color));
    });
    this.cargo.instanceMatrix.needsUpdate = true;
    if (this.cargo.instanceColor) this.cargo.instanceColor.needsUpdate = true;
    this.root.add(this.cargo);
    this.topY = Math.max(this.topY, F + 0.6 + 7 * 2.6);
    this.root.userData.ship = spec.id;
  }

  /** Show / hide container `i` (hidden = it has been lifted off). */
  setBox(i: number, on: boolean): void {
    const s = this.slots[i];
    if (on) this.m4.makeTranslation(s.x, s.y, s.z);
    else this.m4.makeScale(0, 0, 0);
    this.cargo.setMatrixAt(i, this.m4);
    this.cargo.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.cargo.dispose();
    this.geos = [];
    this.mats = [];
  }
}
