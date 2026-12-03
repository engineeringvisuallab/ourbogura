import { Config } from '../core/Config';
import type { TerrainSample } from './Lakes';
import type { RiverNetwork } from './RiverNetwork';

/**
 * BIG WATER (2026-11-30, user: "land is too much, water must be more: big rivers and lakes; keep everything else; only the middle hill may be cut").
 *
 * A LATE terrain layer (applied at the very end of TerrainGenerator.sample(), after every road / rail / pad / building level), so no road, rail, pad, building
 * or river that exists today moves by one centimetre. Two things are added:
 *
 *  1. WIDER RIVERS. Every river node gets a new, bigger half width, limited by (a) the land beside the river: the natural ground must stay close to the water
 *     level (a flood plain, not a valley wall), (b) CLEARANCE: the widened water never gets closer than `bankMargin` m to anything that exists (roads, bridges, rail,
 *     level pads, buildings, farms, engineering areas, power lines, residential zones), (c) a cap. Next to a bridge the river is as narrow as before and
 *     widens smoothly (`taper`) into pools / lakes where there is free land. Same channel shape (flat bed, bank, valley slope) as RiverNetwork.apply().
 *  2. THE MIDDLE HILL LAKE. The big hill in the middle of the map (peak about 360 m near x -400, z -1400) is cut away inside a free outline (the land that no
 *     road touches) and filled with a deep lake; the hill stays as a steep rock wall around it.
 *
 * Everything is a pure function of the world seed (every worker builds the same plan). `Config.terrain.bigWater.enabled = false` -> the old world exactly.
 */

const smoothstep = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};

/** The outline of the middle hill lake (world metres, x east, z south). Made from the free land inside the road loop around the hill (75 m from every road). */
export const HILL_LAKE_POLY: readonly (readonly [number, number])[] = [
  [211, -910], [170, -885], [92, -890], [-50, -978], [-130, -998], [-210, -972], [-330, -867], [-610, -875], [-638, -930], [-642, -1110], [-666, -1190],
  [-855, -1410], [-785, -1690], [-710, -1719], [-450, -1719], [-390, -1701], [-290, -1564], [-89, -1450], [89, -1250], [247, -1170], [255, -1030],
];

/**
 * RIVER STEP R3 (2026-11-30, user: "north paharer vitore water lake thakbe"): the lake INSIDE the north hill (peak 348 m near x -1000, z -3540). Same recipe as the middle hill lake:
 * the hill is cut down inside this outline to the water level (Config.terrain.bigWater.northLake), a deep bowl is dug, a rock wall rises from the shore to the natural hill.
 * Outline (scripts/north-lake-poly.ts): star shape round the peak, every vertex >= 100 m from anything that exists (wall 70 m + 30 m margin) and with the natural rim at least 25 m above the water (a lake INSIDE the hill, no dam).
 */
export const NORTH_LAKE_POLY: readonly (readonly [number, number])[] = [
  [-780, -3540], [-816, -3491], [-835, -3445], [-772, -3312], [-830, -3246], [-928, -3270], [-1000, -3335], [-1040, -3390], [-1035, -3479], [-1078, -3462], [-1104, -3480], [-1121, -3508], [-1160, -3540], [-1237, -3603], [-1281, -3702], [-1239, -3779], [-1125, -3757], [-1047, -3714], [-1000, -3710], [-964, -3675], [-935, -3653], [-887, -3653], [-853, -3625], [-778, -3600],
];

/** Something that exists and must stay dry: roads, rail, pads, buildings ... (answered by TerrainGenerator). */
export type BlockedFn = (x: number, z: number) => boolean;

interface Part {
  ax: number; az: number; bx: number; bz: number; len: number;
  wsA: number; wsB: number; wdA: number; wdB: number; hwA: number; hwB: number;
  /** New half width at both ends (>= the old one). */
  w2A: number; w2B: number;
  ux: number; uz: number;
  slope: number;
  /** Segment index (waterfall steps are read from it). */
  seg: number;
}

const CELL = 25;
const GRID = Math.ceil(10_400 / CELL); // x, z -5200 .. 5200
const GMIN = -5200;

export class BigWater {
  readonly enabled: boolean;
  /** Info for the test / debug panel. */
  readonly stats = { nodes: 0, widenedParts: 0, extraAreaM2: 0, lakeAreaM2: 0, northLakeAreaM2: 0 };
  private parts: Part[] = [];
  private cellsIdx = new Map<number, number[]>();
  private readonly GC = 160;
  private hx0 = 0; private hx1 = 0; private hz0 = 0; private hz1 = 0;
  private nx0 = 0; private nx1 = 0; private nz0 = 0; private nz1 = 0;
  private planned = false;

  constructor(private readonly rivers: RiverNetwork) {
    this.enabled = Config.terrain.bigWater.enabled;
    if (this.enabled) {
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const [x, z] of HILL_LAKE_POLY) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      const m = Config.terrain.bigWater.hill.wall + 20;
      this.hx0 = x0 - m; this.hx1 = x1 + m; this.hz0 = z0 - m; this.hz1 = z1 + m;
      if (Config.terrain.bigWater.northLake.enabled) {
        let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
        for (const [x, z] of NORTH_LAKE_POLY) { a0 = Math.min(a0, x); a1 = Math.max(a1, x); b0 = Math.min(b0, z); b1 = Math.max(b1, z); }
        const mn = Config.terrain.bigWater.northLake.wall + 20;
        this.nx0 = a0 - mn; this.nx1 = a1 + mn; this.nz0 = b0 - mn; this.nz1 = b1 + mn;
      }
    }
  }

  get active(): boolean {
    return this.enabled && this.planned;
  }

  /** Same water surface as RiverNetwork.wsAt (with waterfall steps). */
  private wsAt(s: { wsA: number; wsB: number; steps: number; len: number }, t: number): number {
    if (s.steps === 0) return s.wsA + (s.wsB - s.wsA) * t;
    const ns = s.steps;
    const tw = Math.min(0.14, 6 / s.len);
    let acc = 0;
    for (let k = 0; k < ns; k++) acc += smoothstep((k + 0.5) / ns - tw, (k + 0.5) / ns + tw, t);
    return s.wsA - ((s.wsA - s.wsB) * acc) / ns;
  }

  /**
   * Plans the wider rivers. Call once, at the END of the TerrainGenerator constructor (roads, rail and pads must be ready).
   * `base` = natural ground WITHOUT rivers; `blocked` = true where something exists.
   */
  plan(base: (x: number, z: number) => number, blocked: BlockedFn, boost: BlockedFn = () => false): void {
    if (!this.enabled) return;
    const cfg = Config.terrain.bigWater.river;
    const segs = this.rivers.segments;

    // 1. split every river segment into pieces of at most ~40 m, shared nodes by position
    interface Node { boost: boolean; x: number; z: number; ws: number; wd: number; hw: number; locked: boolean; dx: number; dz: number; excess: number; nb: number[]; nbLen: number[] }
    const nodes: Node[] = [];
    const keyOf = new Map<string, number>();
    const nodeAt = (x: number, z: number, ws: number, wd: number, hw: number, locked: boolean): number => {
      const k = `${Math.round(x * 4)},${Math.round(z * 4)}`;
      let i = keyOf.get(k);
      if (i === undefined) {
        i = nodes.length;
        keyOf.set(k, i);
        nodes.push({ boost: boost(x, z), x, z, ws, wd, hw, locked, dx: 0, dz: 0, excess: 0, nb: [], nbLen: [] });
      } else if (locked) nodes[i].locked = true;
      return i;
    };
    const pieces: { a: number; b: number; seg: number; t0: number; t1: number }[] = [];
    segs.forEach((s, si) => {
      const n = Math.max(1, Math.ceil(s.len / 40));
      const lockedSeg = s.steps > 0 || Math.min(s.wsA, s.wsB) < cfg.minWaterLevel || Math.max(s.az, s.bz) > cfg.maxZ;
      let prev = -1;
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const x = s.ax + (s.bx - s.ax) * t;
        const z = s.az + (s.bz - s.az) * t;
        const hw = s.hwA + (s.hwB - s.hwA) * t;
        const i = nodeAt(x, z, this.wsAt(s, t), s.wdA + (s.wdB - s.wdA) * t, hw, lockedSeg);
        if (prev >= 0) pieces.push({ a: prev, b: i, seg: si, t0: (k - 1) / n, t1: t });
        prev = i;
      }
    });
    this.stats.nodes = nodes.length;
    for (const p of pieces) {
      const A = nodes[p.a], B = nodes[p.b];
      const len = Math.hypot(B.x - A.x, B.z - A.z);
      if (len < 0.5) continue;
      A.nb.push(p.b); A.nbLen.push(len);
      B.nb.push(p.a); B.nbLen.push(len);
      A.dx += (B.x - A.x) / len; A.dz += (B.z - A.z) / len;
      B.dx += (B.x - A.x) / len; B.dz += (B.z - A.z) / len;
    }

    // 2. blocked cells near the river (only where it matters) + distance to the nearest blocked cell
    const dist = new Float32Array(GRID * GRID).fill(1e6);
    const need = new Uint8Array(GRID * GRID);
    const R = Math.ceil((cfg.maxHalfWidth + cfg.bankMargin + 60) / CELL);
    for (const n of nodes) {
      if (n.locked) continue;
      const ci = Math.floor((n.x - GMIN) / CELL), cj = Math.floor((n.z - GMIN) / CELL);
      for (let dj = -R; dj <= R; dj++) {
        for (let di = -R; di <= R; di++) {
          const i = ci + di, j = cj + dj;
          if (i < 0 || j < 0 || i >= GRID || j >= GRID || di * di + dj * dj > R * R) continue;
          need[j * GRID + i] = 1;
        }
      }
    }
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const k = j * GRID + i;
        if (need[k] && blocked(GMIN + (i + 0.5) * CELL, GMIN + (j + 0.5) * CELL)) dist[k] = 0;
      }
    }
    const D1 = CELL, D2 = CELL * Math.SQRT2;
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const k = j * GRID + i;
        let v = dist[k];
        if (i > 0) v = Math.min(v, dist[k - 1] + D1);
        if (j > 0) {
          v = Math.min(v, dist[k - GRID] + D1);
          if (i > 0) v = Math.min(v, dist[k - GRID - 1] + D2);
          if (i < GRID - 1) v = Math.min(v, dist[k - GRID + 1] + D2);
        }
        dist[k] = v;
      }
    }
    for (let j = GRID - 1; j >= 0; j--) {
      for (let i = GRID - 1; i >= 0; i--) {
        const k = j * GRID + i;
        let v = dist[k];
        if (i < GRID - 1) v = Math.min(v, dist[k + 1] + D1);
        if (j < GRID - 1) {
          v = Math.min(v, dist[k + GRID] + D1);
          if (i < GRID - 1) v = Math.min(v, dist[k + GRID + 1] + D2);
          if (i > 0) v = Math.min(v, dist[k + GRID - 1] + D2);
        }
        dist[k] = v;
      }
    }
    const clearanceAt = (x: number, z: number): number => {
      const i = Math.floor((x - GMIN) / CELL), j = Math.floor((z - GMIN) / CELL);
      if (i < 0 || j < 0 || i >= GRID || j >= GRID) return 0;
      return dist[j * GRID + i] - CELL * 0.75; // cell centre -> nearest blocked cell centre: take off a cell
    };

    // 3. the wanted half width of every node
    for (const n of nodes) {
      n.excess = 0;
      if (n.locked || n.nb.length === 0) continue;
      const dl = Math.hypot(n.dx, n.dz);
      if (dl < 1e-6) continue;
      const ux = n.dx / dl, uz = n.dz / dl; // river direction
      const px = -uz, pz = ux; // across the river
      const cap = Math.min(cfg.maxHalfWidth, n.hw * cfg.factor + cfg.add);
      const reach = (side: number): number => {
        for (let r = n.hw + 10; r <= cap; r += 10) {
          if (base(n.x + px * side * r, n.z + pz * side * r) > n.ws + cfg.relief) return r - 10;
        }
        return cap;
      };
      const eL = reach(1), eR = reach(-1);
      const lim = Math.min(eL, eR) * 0.6 + 0.5 * (eL + eR) * 0.4;
      const w = Math.min(cap, lim, clearanceAt(n.x, n.z) - (n.boost ? cfg.boostMargin : cfg.bankMargin));
      n.excess = Math.max(0, w - n.hw);
      if (n.excess < cfg.minExcess) n.excess = 0;
    }

    // 4. taper: the excess may change at most `taper` m per metre along the river (so it grows smoothly away from every bridge / building)
    for (let pass = 0; pass < 400; pass++) {
      let changed = false;
      for (const n of nodes) {
        for (let q = 0; q < n.nb.length; q++) {
          const m = nodes[n.nb[q]];
          const lim = m.excess + (n.boost && m.boost ? cfg.boostTaper : cfg.taper) * n.nbLen[q];
          if (n.excess > lim + 1e-6) { n.excess = lim; changed = true; }
        }
      }
      if (!changed) break;
    }
    // light smoothing (never above the tapered value)
    for (let pass = 0; pass < 3; pass++) {
      const next = nodes.map((n) => {
        if (n.nb.length === 0) return n.excess;
        let s = 0;
        for (const j of n.nb) s += nodes[j].excess;
        return Math.min(n.excess, 0.5 * n.excess + 0.5 * (s / n.nb.length));
      });
      nodes.forEach((n, i) => { n.excess = next[i]; });
    }

    // 5. the parts (only those that are really wider than before)
    for (const p of pieces) {
      const A = nodes[p.a], B = nodes[p.b];
      const len = Math.hypot(B.x - A.x, B.z - A.z);
      if (len < 0.5) continue;
      if (A.excess < 2 && B.excess < 2) continue;
      const s = segs[p.seg];
      const wdOld = (t: number): number => s.wdA + (s.wdB - s.wdA) * t;
      const deepen = (e: number): number => Math.min(cfg.maxDeeper, e * cfg.deeper);
      this.parts.push({
        ax: A.x, az: A.z, bx: B.x, bz: B.z, len,
        wsA: A.ws, wsB: B.ws,
        wdA: wdOld(p.t0) + deepen(A.excess), wdB: wdOld(p.t1) + deepen(B.excess),
        hwA: A.hw, hwB: B.hw, w2A: A.hw + A.excess, w2B: B.hw + B.excess,
        ux: (B.x - A.x) / len, uz: (B.z - A.z) / len,
        slope: (A.ws - B.ws) / len,
        seg: p.seg,
      });
      this.stats.extraAreaM2 += len * (A.excess + B.excess); // both banks: 2 x mean excess x len
    }
    this.stats.widenedParts = this.parts.length;
    this.stats.lakeAreaM2 = polyArea(HILL_LAKE_POLY);
    this.stats.northLakeAreaM2 = Config.terrain.bigWater.northLake.enabled ? polyArea(NORTH_LAKE_POLY) : 0;

    // 6. spatial index
    this.parts.forEach((q, idx) => {
      const infl = Math.max(q.w2A, q.w2B) + Config.terrain.bigWater.river.bank + 12;
      const i0 = Math.floor((Math.min(q.ax, q.bx) - infl) / this.GC), i1 = Math.floor((Math.max(q.ax, q.bx) + infl) / this.GC);
      const j0 = Math.floor((Math.min(q.az, q.bz) - infl) / this.GC), j1 = Math.floor((Math.max(q.az, q.bz) + infl) / this.GC);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const key = (i + 200) * 1000 + (j + 200);
          let l = this.cellsIdx.get(key);
          if (!l) this.cellsIdx.set(key, (l = []));
          l.push(idx);
        }
      }
    });
    this.planned = true;
  }

  /** Cheap pre-check: can the layer change the ground at (x, z)? */
  near(x: number, z: number): boolean {
    if (!this.planned) return false;
    if (x > this.hx0 && x < this.hx1 && z > this.hz0 && z < this.hz1) return true;
    if (x > this.nx0 && x < this.nx1 && z > this.nz0 && z < this.nz1) return true;
    return this.cellsIdx.has((Math.floor(x / this.GC) + 200) * 1000 + (Math.floor(z / this.GC) + 200));
  }

  /** Applies the wider rivers and the hill lake. `keep` (0..1) = how much the layer may change the ground (0 on a road / junction pad). */
  apply(x: number, z: number, out: TerrainSample, keep: number): void {
    if (!this.planned || keep <= 0) return;
    this.applyRiver(x, z, out, keep);
    if (x > this.hx0 && x < this.hx1 && z > this.hz0 && z < this.hz1) this.applyHill(x, z, out, keep, HILL_LAKE_POLY, Config.terrain.bigWater.hill);
    if (x > this.nx0 && x < this.nx1 && z > this.nz0 && z < this.nz1) this.applyHill(x, z, out, keep, NORTH_LAKE_POLY, Config.terrain.bigWater.northLake);
  }

  private applyRiver(x: number, z: number, out: TerrainSample, keep: number): void {
    const list = this.cellsIdx.get((Math.floor(x / this.GC) + 200) * 1000 + (Math.floor(z / this.GC) + 200));
    if (!list) return;
    let best = Infinity, bi = -1, bt = 0;
    for (let n = 0; n < list.length; n++) {
      const q = this.parts[list[n]];
      const dx = q.bx - q.ax, dz = q.bz - q.az;
      let t = ((x - q.ax) * dx + (z - q.az) * dz) / (q.len * q.len);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = q.ax + dx * t - x, ez = q.az + dz * t - z;
      const d2 = ex * ex + ez * ez;
      if (d2 < best) { best = d2; bi = list[n]; bt = t; }
    }
    if (bi < 0) return;
    const q = this.parts[bi];
    const d = Math.sqrt(best);
    const hw = q.w2A + (q.w2B - q.w2A) * bt;
    const hwOld = q.hwA + (q.hwB - q.hwA) * bt;
    if (hw <= hwOld + 0.5) return;
    const bank = Config.terrain.bigWater.river.bank + 0.15 * (hw - hwOld);
    if (d >= hw + bank) return;

    const ws = q.wsA + (q.wsB - q.wsA) * bt;
    const wd = q.wdA + (q.wdB - q.wdA) * bt;
    const bed = ws - wd;
    let P: number;
    if (d < hw) P = bed + (ws + 0.4 - bed) * smoothstep(0.5 * hw, hw, d);
    else P = ws + 0.4 + 0.22 * (d - hw);
    const u = smoothstep(hw, hw + bank, d);
    let nh = d < hw ? P : P + (out.h - P) * u;
    if (d >= hw && ws < 1.5 && nh > out.h) nh = out.h;
    // inside the old river the ground is what the old river made (never raised by the bank of the wider channel)
    out.h += (nh - out.h) * keep;
    if (d < hw + 4) {
      out.water = ws;
      const speed = Math.min(5, Math.max(0.6, 0.8 + q.slope * 20));
      out.fx = q.ux * speed;
      out.fz = q.uz * speed;
    }
  }

  private applyHill(x: number, z: number, out: TerrainSample, keep: number, P: readonly (readonly [number, number])[], H: { level: number; depth: number; wall: number }): void {
    // signed distance to the outline: < 0 inside
    let inside = false;
    let dmin = Infinity;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const ax = P[j][0], az = P[j][1], bx = P[i][0], bz = P[i][1];
      if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
      const ex = bx - ax, ez = bz - az;
      let t = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dd = Math.hypot(x - (ax + ex * t), z - (az + ez * t));
      if (dd < dmin) dmin = dd;
    }
    const sd = inside ? -dmin : dmin;
    if (sd > H.wall) return;
    let nh: number;
    if (sd <= 0) {
      nh = H.level - 0.3 - H.depth * smoothstep(0, 90, -sd);
    } else {
      // rock wall: from the shore up to the natural hill over `wall` metres
      const prof = H.level + 0.3 + 0.5 * sd;
      nh = prof + (out.h - prof) * smoothstep(0, H.wall, sd);
    }
    out.h += (nh - out.h) * keep;
    if (sd < 2) {
      out.water = H.level;
      out.fx = 0;
      out.fz = 0;
    }
  }
}

export function polyArea(p: readonly (readonly [number, number])[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return Math.abs(a) / 2;
}
