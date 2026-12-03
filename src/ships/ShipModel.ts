import * as THREE from 'three';
import { buildHull, type HullResult } from './HullGeometry';
import type { ShipSpec } from './ShipSpec';
import { ShipInterior, type ShipTier } from './ShipInterior';
import type { ShipLike } from './ShipTypes';

/** A doorway in the ship's side (the gangway lands here): position in the ship frame, side = 'port' (+X) or 'starboard' (-X). */
export interface ShipDoor {
  side: 'port' | 'starboard';
  x: number;
  y: number;
  z: number;
}

/**
 * SH-1: procedural passenger ship (ferry and cruise ship share this builder, only the numbers differ).
 * Lofted hull (HullGeometry) + stacked decks with window bands and balconies + bridge with wings + funnel + mast + lifeboats + pool deck.
 * Frame: bow +Z, port +X, y = 0 at the waterline, origin at midship. The decks are still solid boxes: SH-2 hollows them out for the interior.
 */
export class ShipModel implements ShipLike {
  readonly root = new THREE.Group();
  readonly doors: ShipDoor[] = [];
  readonly hull: HullResult;
  /** Top of the highest deck (m above the waterline) and the main deck level. */
  topY = 0;
  /** SH-2: the inside (only when built with `hollow`). */
  interior: ShipInterior | null = null;
  readonly tiers: ShipTier[] = [];
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];

  constructor(readonly spec: ShipSpec, opts: { hollow?: boolean } = {}) {
    const hollow = opts.hollow === true;
    const { L, B, draft, freeboard: F, decks: N } = spec;
    const cruise = L > 150;
    const lam = (c: number, extra: Partial<THREE.MeshLambertMaterialParameters> = {}): THREE.MeshLambertMaterial => {
      const m = new THREE.MeshLambertMaterial({ color: c, ...extra });
      this.mats.push(m);
      return m;
    };
    const mLower = lam(spec.color.lower);
    const mUpper = lam(spec.color.upper, { side: THREE.DoubleSide });
    const mDeck = lam(0x8d8f91);
    const mHouse = lam(spec.color.house);
    const mAccent = lam(spec.color.accent);
    const mGlass = lam(0x1b2a3a, { emissive: 0x0a1624 });
    const mLedge = lam(0xcfd0cc);
    const mOrange = lam(0xe8761c);
    const mSteel = lam(0x6e7378);
    const mDark = lam(0x202326);
    const mWater = lam(0x2e8fd0, { emissive: 0x0a3050 });

    const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = this.root): THREE.Mesh => {
      this.geos.push(g);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    /** Box from (x0,y0,z0) to (x1,y1,z1). */
    const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m: THREE.Material): THREE.Mesh =>
      add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), m, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);

    // ---- hull ----
    this.hull = buildHull({ L, B, draft, freeboard: F, bowStart: cruise ? 0.64 : 0.6 });
    add(this.hull.lower, mLower);
    add(this.hull.upper, mUpper);
    add(this.hull.deck, mDeck);
    // boot-top stripe at the waterline (a thin dark band on both sides, from the hull half breadth)
    for (let z = -L * 0.42; z < L * 0.3; z += L * 0.1) {
      const hb = this.hull.halfBeamAt(z + L * 0.05);
      for (const sx of [-1, 1]) box(sx * hb - 0.06, sx * hb + 0.06, 0.0, 0.7, z, z + L * 0.1 + 0.05, mDark);
    }

    // ---- accommodation block ----
    const dh = cruise ? 3.1 : 2.7;
    const houseA = L * (cruise ? -0.38 : -0.32);
    const houseB = L * (cruise ? 0.17 : 0.22);
    const y0 = F + (hollow ? 0.03 : 0); // hollow: the interior floor sits a hair above the hull deck (no z-fighting)
    const tierW = (i: number): number => B * (cruise ? 0.9 - 0.022 * i : 0.88 - 0.05 * i);
    const tierA = (i: number): number => houseA + Math.max(0, i - 2) * L * (cruise ? 0.035 : 0.05);
    const tierB = (i: number): number => houseB - Math.max(0, i - 3) * L * (cruise ? 0.022 : 0.04);

    const winGeo = new THREE.BoxGeometry(0.12, dh * 0.38, 1.5);
    this.geos.push(winGeo);
    const winCount = Math.ceil((N * 2 * (houseB - houseA)) / 2.4) + 40;
    const wins = new THREE.InstancedMesh(winGeo, mGlass, winCount);
    let wi = 0;
    const m4 = new THREE.Matrix4();

    for (let i = 0; i < N; i++) {
      const a = tierA(i), b = tierB(i), w = tierW(i), ya = y0 + i * dh, yb = ya + dh;
      if (hollow) {
        // the shell, floors and rooms come from ShipInterior; here only the balcony lip around the outside
        this.tiers.push({ a, b, w, ya, yb });
        box(-w / 2 - 0.45, -w / 2, yb - 0.12, yb, a - 0.3, b + 0.3, mLedge);
        box(w / 2, w / 2 + 0.45, yb - 0.12, yb, a - 0.3, b + 0.3, mLedge);
        box(-w / 2, w / 2, yb - 0.12, yb, a - 0.3, a, mLedge);
        box(-w / 2, w / 2, yb - 0.12, yb, b, b + 0.3, mLedge);
      } else {
        box(-w / 2, w / 2, ya, yb - 0.12, a, b, mHouse);
        box(-w / 2 - 0.45, w / 2 + 0.45, yb - 0.12, yb, a - 0.3, b + 0.3, mLedge); // floor slab / balcony ledge
      }
      // side window bands (a window every 2.4 m)
      if (i > 0 || !cruise) {
        for (let z = a + 1.6; z < b - 1.2; z += 2.4) {
          for (const sx of [-1, 1]) {
            if (wi >= winCount) break;
            m4.makeTranslation(sx * (w / 2 + 0.05), ya + dh * 0.55, z);
            wins.setMatrixAt(wi++, m4);
          }
        }
      }
      // front window band + aft wall stripe
      box(-w / 2 + 1, w / 2 - 1, ya + dh * 0.35, ya + dh * 0.75, b + 0.02, b + 0.1, mGlass);
      if (i === 0 || i === 1) box(-w / 2, w / 2, ya + dh * 0.1, ya + dh * 0.22, a - 0.08, a, mAccent);
    }
    wins.count = wi;
    wins.instanceMatrix.needsUpdate = true;
    this.root.add(wins);
    const topI = N;
    const yTop = y0 + topI * dh;

    // ---- bridge with wings ----
    {
      const bz1 = tierB(N - 1) - 1.5;
      const bz0 = bz1 - (cruise ? 9 : 5.5);
      box(-B * 0.2, B * 0.2, yTop, yTop + dh * 0.95, bz0, bz1, mHouse);
      box(-B * 0.2 + 0.8, B * 0.2 - 0.8, yTop + dh * 0.3, yTop + dh * 0.75, bz1 + 0.02, bz1 + 0.14, mGlass);
      box(-B * 0.5 + 1.5, B * 0.5 - 1.5, yTop + dh * 0.2, yTop + dh * 0.9, bz1 - 3.2, bz1 - 0.2, mHouse); // wings
      box(-B * 0.5 + 1.5, B * 0.5 - 1.5, yTop + dh * 0.3, yTop + dh * 0.75, bz1 + 0.0, bz1 + 0.12, mGlass);
      box(-B * 0.2, B * 0.2, yTop + dh * 0.95, yTop + dh * 1.05, bz0 - 0.2, bz1 + 0.2, mLedge);
      // mast + radar
      add(new THREE.CylinderGeometry(0.18, 0.3, cruise ? 11 : 6, 8), mSteel, 0, yTop + dh * 1.05 + (cruise ? 5.5 : 3), bz0 + 3);
      box(-2.2, 2.2, yTop + dh * 1.05 + (cruise ? 9 : 4.6), yTop + dh * 1.05 + (cruise ? 9.4 : 5), bz0 + 2.8, bz0 + 3.2, mSteel);
      this.topY = yTop + dh * 1.05 + (cruise ? 11 : 6);
    }

    // ---- funnel ----
    {
      const fz = houseA + (houseB - houseA) * (cruise ? 0.46 : 0.3);
      const fh = cruise ? 10 : 5.5, fr = cruise ? 3.0 : 1.7;
      const f = add(new THREE.CylinderGeometry(fr * 0.85, fr, fh, 20), mHouse, 0, yTop + fh / 2, fz);
      f.scale.set(1, 1, 1.9);
      const band = add(new THREE.CylinderGeometry(fr * 0.87, fr * 0.88, fh * 0.3, 20), mAccent, 0, yTop + fh * 0.7, fz);
      band.scale.set(1, 1, 1.9);
      const top = add(new THREE.CylinderGeometry(fr * 0.86, fr * 0.86, fh * 0.12, 20), mDark, 0, yTop + fh * 0.94, fz);
      top.scale.set(1, 1, 1.9);
    }

    // ---- lifeboats: orange boats on both sides at the second deck, with their davits ----
    {
      const n = cruise ? 8 : 3;
      const span = (houseB - houseA) * (cruise ? 0.8 : 0.7);
      const zs = houseA + (houseB - houseA) * 0.12;
      const yb = y0 + dh * 1;
      const w = tierW(1);
      const lbL = cruise ? 8.5 : 6;
      for (let k = 0; k < n; k++) {
        const z = zs + (k / Math.max(1, n - 1)) * (span - lbL) + lbL / 2;
        for (const sx of [-1, 1]) {
          const x = sx * (w / 2 + 0.55 + 1.3);
          box(x - 1.2, x + 1.2, yb + 0.7, yb + 2.5, z - lbL / 2, z + lbL / 2, mOrange);
          box(x - 1.0, x + 1.0, yb + 2.5, yb + 2.8, z - lbL / 2 + 0.6, z + lbL / 2 - 0.6, mLedge);
          box(sx * (w / 2 + 0.55) - 0.1, sx * (w / 2 + 0.55) + 0.1, yb + 0.1, yb + 2.9, z - 0.1, z + 0.1, mSteel);
        }
      }
    }

    // ---- pool deck on the aft roof of tier 3 (cruise ship only) ----
    if (cruise && N >= 5) {
      const a3 = tierA(3), a4 = tierA(4);
      const py = y0 + 4 * dh;
      const w = tierW(3) * 0.5;
      box(-w / 2, w / 2, py, py + 0.12, a3 + 2, a4 - 2, mWater);
      box(-w / 2 - 0.3, w / 2 + 0.3, py - 0.02, py + 0.35, a3 + 1.7, a3 + 2, mLedge);
      box(-w / 2 - 0.3, w / 2 + 0.3, py - 0.02, py + 0.35, a4 - 2, a4 - 1.7, mLedge);
    }

    // ---- bow: mooring deck with windlasses, bollards on the rails ----
    {
      const zb = houseB + 8;
      for (const sx of [-1, 1]) {
        add(new THREE.CylinderGeometry(0.9, 0.9, 1.4, 12), mSteel, sx * 2.2, this.hull.deckY(zb) + 0.7, zb);
        add(new THREE.CylinderGeometry(0.35, 0.45, 1.0, 8), mDark, sx * this.hull.halfBeamAt(zb + 6) * 0.82, this.hull.deckY(zb + 6) + 0.5, zb + 6);
      }
      box(-3.5, 3.5, this.hull.deckY(zb + 4), this.hull.deckY(zb + 4) + 0.35, zb - 6, zb - 3, mSteel); // anchor-gear house base
    }

    // ---- gangway doors: dark openings in both sides of the main deck, mid house ----
    for (const side of ['port', 'starboard'] as const) {
      const sx = side === 'port' ? 1 : -1;
      const z = houseA + (houseB - houseA) * 0.35;
      const x = sx * tierW(0) / 2;
      if (!hollow) box(x - 0.15, x + 0.15, y0 + 0.1, y0 + 2.6, z - 1.1, z + 1.1, mDark);
      this.doors.push({ side, x: sx * (tierW(0) / 2 + 0.2), y: y0, z });
    }

    if (hollow) {
      const doorZ = houseA + (houseB - houseA) * 0.35;
      this.interior = new ShipInterior(this.tiers, doorZ, spec.color.house, spec.color.accent);
      this.root.add(this.interior.group);
    }

    this.root.userData.ship = spec.id;
  }

  dispose(): void {
    this.interior?.dispose();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos = [];
    this.mats = [];
  }
}
