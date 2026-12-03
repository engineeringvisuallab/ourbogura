import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hitsCollider, type Collider } from '../structures';

/** One deck of the accommodation block, in the ship frame: x = half width limits are +-w/2, ya = floor level, yb = top of the deck. */
export interface ShipTier {
  a: number;
  b: number;
  w: number;
  ya: number;
  yb: number;
}

/** An axis-aligned solid in the ship frame (walls, floors, furniture): the physics colliders are made from these. */
export interface SolidBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

export interface ShipStair {
  /** Joins deck `deck` (low end z0) to deck `deck + 1` (high end z1). The ramp rises towards +Z. */
  deck: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Where the walker stands: feet position in the ship frame and the deck whose colliders apply. */
export interface WalkState {
  x: number;
  y: number;
  z: number;
  deck: number;
}

const WALL = 0.3; // outer wall thickness
const PART = 0.12; // cabin partition thickness
const CABIN = 4.0; // cabin width along the ship
const CAB_D_MAX = 4.4; // cabin depth (shrinks on the narrow upper decks so the atrium keeps room for the stairs)
const COR = 2.0; // corridor width
const STAIR_HW = 1.4; // stair half width
const STAIR_RUN = 7;
const GAP = 1.2; // cabin door gap
const DOOR_H = 2.3;

/**
 * SH-2a: the inside of the accommodation block.
 *  - hollow shell: outer walls, floor slabs (with holes for the stairs), roof;
 *  - deck 0 = lobby (reception, columns, two open gangway doors at the sides);
 *  - upper decks of a wide ship = cabins on both sides (outer cabins with a window, inner cabins), a 2 m corridor each side, a central atrium, cross passages every 6 slots;
 *  - upper decks of a narrow ship (ferry) = open saloon with benches;
 *  - stairs zig-zag: aft stair joins deck 0-1, fore stair 1-2, aft 2-3 ... (a ramp with steps; the hole is in the floor of the upper deck).
 * Walking: 2D colliders per deck (same Collider type as the buildings) + `move()` which also gives the floor height on the stairs.
 */
export class ShipInterior {
  readonly group = new THREE.Group();
  readonly colliders: Collider[][] = [];
  readonly stairs: ShipStair[] = [];
  /** Everything the player can bump into or stand on, except the stair ramps (see ShipPhysics). */
  readonly solids: SolidBox[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private parts = new Map<string, THREE.BufferGeometry[]>();
  private matOf = new Map<string, THREE.Material>();
  private deckH: number;

  constructor(private readonly tiers: readonly ShipTier[], private readonly doorZ: number, house: number, accent: number) {
    this.deckH = tiers[0].yb - tiers[0].ya;
    const lam = (key: string, c: number, extra: Partial<THREE.MeshLambertMaterialParameters> = {}): void => {
      const m = new THREE.MeshLambertMaterial({ color: c, ...extra });
      this.mats.push(m);
      this.matOf.set(key, m);
    };
    lam('wall', house);
    lam('cabin', 0xe6dccb);
    lam('carpet', 0x6b3a3a);
    lam('marble', 0xcfc9bb);
    lam('ceil', 0xf1f1ee);
    lam('steps', 0x8a7a66);
    lam('rail', 0x33383d);
    lam('bed', 0xefe6d2);
    lam('blanket', 0x3d5a80);
    lam('glass', 0x1b2a3a, { emissive: 0x0a1624 });
    lam('desk', accent);
    lam('wood', 0x7a5230);

    const N = tiers.length;
    for (let i = 0; i < N; i++) this.colliders.push([]);
    this.planStairs();
    for (let i = 0; i < N; i++) this.buildDeck(i);
    this.buildRoof();
    this.buildStairs();

    for (const [key, list] of this.parts) {
      if (!list.length) continue;
      const g = mergeGeometries(list, false);
      for (const p of list) p.dispose();
      if (!g) continue;
      this.geos.push(g);
      const mesh = new THREE.Mesh(g, this.matOf.get(key));
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    this.parts.clear();
  }

  /** Rise of one deck (m): the ramps of the stairs use it. */
  get deckRise(): number {
    return this.deckH;
  }

  /** Floor level of deck i. */
  floorY(i: number): number {
    return this.tiers[i].ya;
  }

  // ------------------------------------------------------------------ building blocks

  private box(key: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
    if (x1 - x0 <= 0 || y1 - y0 <= 0 || z1 - z0 <= 0) return;
    if (key !== 'glass' && key !== 'steps' && key !== 'blanket') this.solids.push({ x0, x1, y0, y1, z0, z1 });
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    let l = this.parts.get(key);
    if (!l) this.parts.set(key, (l = []));
    l.push(g);
  }

  private col(deck: number, x0: number, x1: number, z0: number, z1: number): void {
    if (x1 - x0 <= 0 || z1 - z0 <= 0) return;
    this.colliders[deck].push({ kind: 'box', x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, rot: 0 });
  }

  /** A solid wall box (visual + collider) from floor of `deck` to its top. */
  private wall(key: string, deck: number, x0: number, x1: number, z0: number, z1: number): void {
    const t = this.tiers[deck];
    this.box(key, x0, x1, t.ya, t.yb - 0.2, z0, z1);
    this.col(deck, x0, x1, z0, z1);
  }

  /** A wall with a door gap [g0, g1] along z (x-oriented thickness) - lintel above the gap. */
  private wallZGap(key: string, deck: number, x0: number, x1: number, z0: number, z1: number, g0: number, g1: number): void {
    const t = this.tiers[deck];
    this.wall(key, deck, x0, x1, z0, g0);
    this.wall(key, deck, x0, x1, g1, z1);
    this.box(key, x0, x1, t.ya + DOOR_H, t.yb - 0.2, g0, g1);
  }

  /** Floor slab of deck i over the inner rectangle with holes (stairs that arrive from below). */
  private slab(deck: number): void {
    const t = this.tiers[deck];
    const xo = t.w / 2;
    const holes = this.stairs.filter((s) => s.deck + 1 === deck).sort((p, q) => p.z0 - q.z0);
    const key = deck === 0 ? 'marble' : 'carpet';
    const y0 = t.ya - 0.2, y1 = t.ya;
    let z = t.a;
    for (const h of holes) {
      this.box(key, -xo, xo, y0, y1, z, h.z0);
      this.box(key, -xo, h.x0, y0, y1, h.z0, h.z1);
      this.box(key, h.x1, xo, y0, y1, h.z0, h.z1);
      z = h.z1;
    }
    this.box(key, -xo, xo, y0, y1, z, t.b);
  }

  private planStairs(): void {
    const N = this.tiers.length;
    let maxA = -1e9, minB = 1e9;
    for (const t of this.tiers) {
      maxA = Math.max(maxA, t.a);
      minB = Math.min(minB, t.b);
    }
    const aft = maxA + WALL + 4.5;
    const fore = minB - WALL - 4.5 - STAIR_RUN;
    for (let k = 0; k < N - 1; k++) {
      const z0 = k % 2 === 0 ? aft : fore;
      this.stairs.push({ deck: k, x0: -STAIR_HW, x1: STAIR_HW, z0, z1: z0 + STAIR_RUN });
    }
  }

  private buildStairs(): void {
    for (const s of this.stairs) {
      const f0 = this.tiers[s.deck].ya;
      const n = 14;
      const run = (s.z1 - s.z0) / n;
      const rise = this.deckH / n;
      for (let i = 0; i < n; i++) this.box('steps', s.x0, s.x1, f0, f0 + rise * (i + 1), s.z0 + i * run, s.z0 + (i + 1) * run);
      // hand rails along both sides (visual) + side colliders on both decks + end barriers
      for (const sx of [-1, 1]) {
        const x = sx > 0 ? s.x1 : s.x0;
        for (let i = 0; i < n; i++) this.box('rail', x + (sx > 0 ? 0 : -0.06), x + (sx > 0 ? 0.06 : 0), f0 + rise * (i + 1), f0 + rise * (i + 1) + 0.95, s.z0 + i * run, s.z0 + (i + 1) * run);
        for (const d of [s.deck, s.deck + 1]) this.col(d, sx > 0 ? s.x1 : s.x0 - 0.1, sx > 0 ? s.x1 + 0.1 : s.x0, s.z0, s.z1);
      }
      this.col(s.deck + 1, s.x0, s.x1, s.z0 - 0.05, s.z0 + 0.05); // low end of the hole on the upper deck: no falling in
      this.col(s.deck, s.x0, s.x1, s.z1 - 0.05, s.z1 + 0.05); // under the top of the ramp
      // guard rail around the hole on the upper deck (visual)
      const fu = this.tiers[s.deck + 1].ya;
      this.box('rail', s.x0, s.x1, fu, fu + 0.95, s.z0 - 0.03, s.z0 + 0.03);
    }
  }

  private buildRoof(): void {
    const t = this.tiers[this.tiers.length - 1];
    this.box('ceil', -t.w / 2, t.w / 2, t.yb - 0.2, t.yb, t.a, t.b);
  }

  // ------------------------------------------------------------------ one deck
  private buildDeck(i: number): void {
    const t = this.tiers[i];
    const xo = t.w / 2 - WALL; // inner face of the outer wall
    this.slab(i);

    // ---- outer walls ----
    const sideKey = 'wall';
    for (const sx of [-1, 1]) {
      const x0 = sx > 0 ? xo : -xo - WALL;
      const x1 = sx > 0 ? xo + WALL : -xo;
      if (i === 0) this.wallZGap(sideKey, i, x0, x1, t.a, t.b, this.doorZ - 1.2, this.doorZ + 1.2);
      else this.wall(sideKey, i, x0, x1, t.a, t.b);
    }
    this.wall(sideKey, i, -xo - WALL, xo + WALL, t.a, t.a + WALL);
    this.wall(sideKey, i, -xo - WALL, xo + WALL, t.b - WALL, t.b);

    const zA = t.a + WALL;
    const zB = t.b - WALL;
    if (i === 0) {
      this.lobby(i, xo, zA, zB);
      return;
    }
    if (xo >= 11.3) this.cabins(i, xo, zA, zB);
    else this.saloon(i, xo, zA, zB);
  }

  /** Deck 0: reception desk by the doors, columns, benches. */
  private lobby(i: number, xo: number, zA: number, zB: number): void {
    const y = this.tiers[i].ya;
    // reception desk (solid) in front of the aft wall, an info board
    this.box('desk', -2.5, 2.5, y, y + 1.1, zA + 1.2, zA + 2.0);
    this.col(i, -2.5, 2.5, zA + 1.2, zA + 2.0);
    // columns every 12 m on both sides of the central aisle
    for (let z = zA + 14; z < zB - 6; z += 12) {
      for (const sx of [-1, 1]) {
        const x = sx * (xo - 5);
        this.box('wall', x - 0.35, x + 0.35, y, this.tiers[i].yb - 0.2, z - 0.35, z + 0.35);
        this.col(i, x - 0.35, x + 0.35, z - 0.35, z + 0.35);
      }
    }
    // benches along both walls (waiting area)
    for (let z = zA + 12; z < zB - 12; z += 9) {
      if (Math.abs(z + 1.6 - this.doorZ) < 6) continue; // keep the gangway doors clear
      for (const sx of [-1, 1]) {
        const x0 = sx > 0 ? xo - 1.3 : -xo + 0.2;
        this.box('wood', x0, x0 + 1.1, y, y + 0.5, z, z + 3.2);
        this.col(i, x0, x0 + 1.1, z, z + 3.2);
      }
    }
  }

  /** Wide ship: cabins | corridor | cabins | atrium | cabins | corridor | cabins. */
  private cabins(i: number, xo: number, zA: number, zB: number): void {
    const t = this.tiers[i];
    const y = t.ya;
    const zs = zA + 5;
    const slots = Math.floor((zB - 5 - zs) / CABIN);
    const CAB_D = Math.min(CAB_D_MAX, (xo - COR - 3.3) / 2);
    const xOutC = xo - CAB_D; // corridor-side wall of the outer cabins
    const xInC = xo - CAB_D - COR; // corridor-side wall of the inner cabins
    const xBack = xo - 2 * CAB_D - COR; // back of the inner cabins (towards the atrium)
    for (const sx of [-1, 1]) {
      for (let k = 0; k < slots; k++) {
        const z0 = zs + k * CABIN;
        const z1 = z0 + CABIN;
        const zc = (z0 + z1) / 2;
        const passage = k % 6 === 3;
        // partitions between slots (outer and inner rows)
        const px = (a: number, b: number): [number, number] => (sx > 0 ? [a, b] : [-b, -a]);
        const [o0, o1] = px(xOutC, xo);
        const [n0, n1] = px(xBack, xInC);
        this.wall('cabin', i, o0, o1, z0 - PART / 2, z0 + PART / 2);
        this.wall('cabin', i, n0, n1, z0 - PART / 2, z0 + PART / 2);
        // corridor-side walls with a door gap (outer cabins always; inner cabins unless this slot is a cross passage)
        const [c0, c1] = px(xOutC - PART / 2, xOutC + PART / 2);
        this.wallZGap('cabin', i, c0, c1, z0, z1, zc - GAP / 2, zc + GAP / 2);
        if (!passage) {
          const [d0, d1] = px(xInC - PART / 2, xInC + PART / 2);
          this.wallZGap('cabin', i, d0, d1, z0, z1, zc - GAP / 2, zc + GAP / 2);
          const [e0, e1] = px(xBack - PART / 2, xBack + PART / 2);
          this.wall('cabin', i, e0, e1, z0, z1); // inner cabin back wall
          this.bed(sx, xBack + 0.3, xBack + 2.3, zc, y, i);
        }
        // outer cabin: bed against the window wall + a window panel on the outer wall
        this.bed(sx, xo - 2.3, xo - 0.3, zc, y, i);
        const [w0, w1] = px(xo - 0.05, xo);
        this.box('glass', w0, w1, y + 0.9, y + 2.0, zc - 1.2, zc + 1.2);
      }
      // last partition
      const zEnd = zs + slots * CABIN;
      const px2 = (a: number, b: number): [number, number] => (sx > 0 ? [a, b] : [-b, -a]);
      const [q0, q1] = px2(xBack, xo);
      this.wall('cabin', i, q0, q1, zEnd - PART / 2, zEnd + PART / 2);
      // end walls of the cabin block (close the corridor ends visually except a door at the stair side)
    }
    // atrium: potted-plant planters down the centre line between stair holes (solid, small)
    for (let z = zs + 6; z < zs + slots * CABIN - 6; z += 14) {
      if (this.stairs.some((s) => (s.deck === i || s.deck + 1 === i) && z > s.z0 - 3 && z < s.z1 + 3)) continue;
      this.box('wood', -0.5, 0.5, y, y + 0.6, z - 0.5, z + 0.5);
      this.box('rail', -0.2, 0.2, y + 0.6, y + 1.3, z - 0.2, z + 0.2);
      this.col(i, -0.5, 0.5, z - 0.5, z + 0.5);
    }
  }

  private bed(sx: number, xa: number, xb: number, zc: number, y: number, deck: number): void {
    const x0 = Math.min(sx * xa, sx * xb);
    const x1 = Math.max(sx * xa, sx * xb);
    // a bed (2.0 x 1.0) along x against the far wall of the cabin, solid
    const bx0 = sx > 0 ? x0 : x0;
    const bx1 = Math.min(x1, bx0 + 2.0);
    this.box('bed', bx0, bx1, y, y + 0.5, zc + 0.9, zc + 1.9);
    this.box('blanket', bx0 + 0.6, bx1, y + 0.5, y + 0.62, zc + 0.9, zc + 1.9);
    this.col(deck, bx0, bx1, zc + 0.9, zc + 1.9);
  }

  /** Narrow ship: one open saloon with two rows of benches along the sides. */
  private saloon(i: number, xo: number, zA: number, zB: number): void {
    const y = this.tiers[i].ya;
    for (let z = zA + 3; z < zB - 3; z += 4) {
      for (const sx of [-1, 1]) {
        const x0 = sx > 0 ? xo - 1.2 : -xo + 0.1;
        if (this.stairs.some((s) => (s.deck === i || s.deck + 1 === i) && z + 3 > s.z0 - 1 && z < s.z1 + 1 && Math.abs(x0) < STAIR_HW + 3)) continue;
        this.box('wood', x0, x0 + 1.1, y, y + 0.5, z, z + 3);
        this.col(i, x0, x0 + 1.1, z, z + 3);
        this.box('glass', sx > 0 ? xo + 0.0 : -xo - 0.05, sx > 0 ? xo + 0.05 : -xo, y + 0.9, y + 1.9, z + 0.2, z + 2.8);
      }
    }
  }

  // ------------------------------------------------------------------ walking

  /** Start inside the port-side gangway door of deck 0. */
  entry(side: 'port' | 'starboard' = 'port'): WalkState {
    const t = this.tiers[0];
    const x = (side === 'port' ? 1 : -1) * (t.w / 2 - WALL - 1.6);
    return { x, y: t.ya, z: this.doorZ, deck: 0 };
  }

  private blocked(deck: number, x: number, z: number): boolean {
    return hitsCollider(this.colliders[deck], x, z, 0.3);
  }

  /** Move to (nx, nz): axis-by-axis against the colliders of the current deck, then the floor height (ramp on stairs, deck change at the half). */
  move(s: WalkState, nx: number, nz: number): WalkState {
    let x = s.x, z = s.z;
    if (!this.blocked(s.deck, nx, z)) x = nx;
    if (!this.blocked(s.deck, x, nz)) z = nz;
    let deck = s.deck;
    let y = this.tiers[deck].ya;
    for (const st of this.stairs) {
      if (deck !== st.deck && deck !== st.deck + 1) continue;
      if (x > st.x0 - 0.05 && x < st.x1 + 0.05 && z > st.z0 && z < st.z1) {
        const f = (z - st.z0) / (st.z1 - st.z0);
        y = this.tiers[st.deck].ya + this.deckH * f;
        deck = f >= 0.5 ? st.deck + 1 : st.deck;
        break;
      }
    }
    return { x, y, z, deck };
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos = [];
    this.mats = [];
  }
}
