/**
 * OUR BOGURA REAL ROADS (stage 1, Roktim 2026-12-04): the numbered roads of BoguraRoadData (tools/make_bogura_roads.py) as EVCity roads.
 * The asphalt is the EVCity road ribbon + road shader (roads/RoadMesh.ts, RoadMaterial.ts), built per terrain chunk in the worker and laid
 * on the chunk's own height lattice, so it lies exactly on the ground. The ground itself (embankments, smooth road top, junction ramps) comes
 * from RoadLift.ts, which reads the same smooth lines from the OSM tiles ('r': 1 lines).
 * Worker-safe (no three.js, no DOM): the same object is built in every worker and in the main thread.
 */
import { Config } from '../../core/Config';
import { chunkKey, worldToChunkCoord } from '../../world/WorldGrid';
import type { PadSpec, RoadKind, RoadSpec, RoadTier } from '../../roads/RoadTypes';
import { BOGURA_PADS, BOGURA_ROADS, type BoguraPad, type BoguraRoad } from './BoguraRoadData';
import { overpassRaise } from './OverpassShape';
import { CITY_ROADS, townAt } from '../BoguraAdmin';

/** Longest ribbon segment (m): long straight pieces are split so every chunk builds its own part. */
const MAX_SEG = 20;
/** Gravel shoulder (m) of a highway on an overpass ramp: the walls (OsmRoadLayer.approachWalls) stand 2.6 m outside the carriageway edge. */
const OV_SHOULDER = 2.3;
/** Footpath width (m): the shoulder of a city road IS its footpath (OsmRoads.FOOT_W; copied here to keep this file free of OsmRoads). */
const FOOT_SHOULDER = 2.05;
const CELL = 32;
/** Gravel shoulder (m) outside the asphalt, by class (Roktim 2026-12-06: 3 m, village road 1 - 1.5 m; the embankment slope starts outside it). */
const SHOULDER: Record<BoguraRoad['cls'], number> = { hwy: 3.0, sl: 2.0, zila: 3.0, town: 3.0, village: 1.25 };
/** Ribbon lift (m) above the ground by class: a smaller road lies a hair above a bigger one, so its mouth covers the bigger road's shoulder. */
const LIFT: Record<BoguraRoad['cls'], number> = { hwy: 0, sl: 0.012, zila: 0.018, town: 0.024, village: 0.03 };
const KIND: Record<BoguraRoad['cls'], { kind: RoadKind; tier: RoadTier; kmh: number }> = {
  hwy: { kind: 'highway', tier: 1, kmh: 80 },
  sl: { kind: 'collector', tier: 3, kmh: 30 },
  zila: { kind: 'arterial', tier: 2, kmh: 60 },
  town: { kind: 'collector', tier: 3, kmh: 40 },
  village: { kind: 'collector', tier: 3, kmh: 30 },
};

/** Asphalt half width of a piece at segment i, t (a widening has halfAt). */
function halfOf(r: RoadSpec, i: number, t: number): number {
  return r.halfAt ? r.halfAt[i] + (r.halfAt[i + 1] - r.halfAt[i]) * t : r.halfWidth;
}

/** A city road in town: its shoulder is the footpath (same rule as OsmRoads.hasFootpath: a highway keeps its gravel shoulder, the CITY_ROADS and the town streets have footpaths). */
function footRoad(d: BoguraRoad, xs: Float64Array, zs: Float64Array): boolean {
  if (d.cls === 'sl') return false;
  if (d.cls === 'hwy' && !(d.name !== null && CITY_ROADS.has(d.name))) return false;
  const m = xs.length >> 1;
  return townAt(xs[m], zs[m]);
}

/** One drawn piece of a numbered road. */
export interface BoguraPiece extends RoadSpec {
  no: string;
  cls: BoguraRoad['cls'];
  lift: number;
}

export class BoguraRoadNet {
  readonly roads: BoguraPiece[] = [];
  /** road number -> name (OSM name, or '' when it has none) */
  readonly names = new Map<string, string>();
  private segRoad: Int32Array;
  private segPt: Int32Array;
  private readonly cells = new Map<number, number[]>();
  private readonly chunkSegs = new Map<string, number[]>();
  /** Junction pads (asphalt polygons where road ends meet), by owning chunk and by cell. */
  readonly pads: PadSpec[] = [];
  private readonly chunkPads = new Map<string, PadSpec[]>();
  private readonly padCells = new Map<number, PadSpec[]>();

  constructor(data: readonly BoguraRoad[] = BOGURA_ROADS, padData: readonly BoguraPad[] = BOGURA_PADS) {
    for (const d of padData) this.addPad(d);
    for (const d of data) {
      this.names.set(d.no, d.name ?? '');
      for (const flat of d.p) this.addPiece(d, flat);
    }
    let total = 0;
    for (const r of this.roads) total += r.xs.length - 1;
    this.segRoad = new Int32Array(total);
    this.segPt = new Int32Array(total);
    let s = 0;
    for (const r of this.roads) {
      for (let i = 0; i + 1 < r.xs.length; i++, s++) {
        this.segRoad[s] = r.id;
        this.segPt[s] = i;
        const ax = r.xs[i], az = r.zs[i], bx = r.xs[i + 1], bz = r.zs[i + 1];
        const reach = r.halfWidth + r.shoulder + 1;
        for (let cz = Math.floor((Math.min(az, bz) - reach) / CELL); cz <= Math.floor((Math.max(az, bz) + reach) / CELL); cz++) {
          for (let cx = Math.floor((Math.min(ax, bx) - reach) / CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / CELL); cx++) {
            const k = (cx + 8192) * 16384 + (cz + 8192);
            let a = this.cells.get(k);
            if (!a) this.cells.set(k, (a = []));
            a.push(s);
          }
        }
        const { cx, cz } = worldToChunkCoord((ax + bx) / 2, (az + bz) / 2);
        const ck = chunkKey(cx, cz);
        let l = this.chunkSegs.get(ck);
        if (!l) this.chunkSegs.set(ck, (l = []));
        l.push(s);
      }
    }
  }

  private addPad(d: BoguraPad): void {
    let r = 0;
    for (let k = 0; k < d.o.length; k += 2) r = Math.max(r, Math.hypot(d.o[k] - d.x, d.o[k + 1] - d.z));
    const pad: PadSpec = {
      id: this.pads.length, x: d.x, z: d.z, y: 0, a: 0, b: 0, rCore: r, emb: 0,
      outline: Float32Array.from(d.o), gravel: Float32Array.from(d.g), marks: new Float32Array(0),
      arms: [], kind: d.n > 3 ? 'multi' : d.n === 3 ? 'T' : 'bend',
    };
    this.pads.push(pad);
    const { cx, cz } = worldToChunkCoord(d.x, d.z);
    const ck = chunkKey(cx, cz);
    let l = this.chunkPads.get(ck);
    if (!l) this.chunkPads.set(ck, (l = []));
    l.push(pad);
    for (let gz = Math.floor((d.z - r - 2) / CELL); gz <= Math.floor((d.z + r + 2) / CELL); gz++) {
      for (let gx = Math.floor((d.x - r - 2) / CELL); gx <= Math.floor((d.x + r + 2) / CELL); gx++) {
        const k = (gx + 8192) * 16384 + (gz + 8192);
        let a = this.padCells.get(k);
        if (!a) this.padCells.set(k, (a = []));
        a.push(pad);
      }
    }
  }

  /** The junction pad whose asphalt covers (x, z) (+ margin m, roughly), or null. */
  padAt(x: number, z: number, margin = 0): PadSpec | null {
    const list = this.padCells.get((Math.floor(x / CELL) + 8192) * 16384 + (Math.floor(z / CELL) + 8192));
    if (!list) return null;
    for (const p of list) {
      const o = margin > 0 ? p.gravel : p.outline;
      let ins = false;
      for (let i = 0, j = o.length / 2 - 1; i < o.length / 2; j = i++) {
        const xi = o[i * 2], zi = o[i * 2 + 1], xj = o[j * 2], zj = o[j * 2 + 1];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins;
      }
      if (ins) return p;
    }
    return null;
  }

  private addPiece(d: BoguraRoad, flat: number[]): void {
    // densify: no segment longer than MAX_SEG
    const px: number[] = [], pz: number[] = [];
    for (let k = 0; k + 1 < flat.length; k += 2) {
      const x = flat[k], z = flat[k + 1];
      if (k > 0) {
        const x0 = px[px.length - 1], z0 = pz[pz.length - 1];
        const len = Math.hypot(x - x0, z - z0);
        if (len < 0.05) continue;
        const n = Math.ceil(len / MAX_SEG);
        for (let s = 1; s < n; s++) { px.push(x0 + ((x - x0) * s) / n); pz.push(z0 + ((z - z0) * s) / n); }
      }
      px.push(x);
      pz.push(z);
    }
    const n = px.length;
    if (n < 2) return;
    const xs = Float64Array.from(px), zs = Float64Array.from(pz);
    const cum = new Float64Array(n);
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
    const nx = new Float32Array(n), nz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      let tx = xs[b] - xs[a], tz = zs[b] - zs[a];
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      nx[i] = tz;
      nz[i] = -tx;
    }
    const [halfWidth, medianHalf, laneW, shyOuter, lanesPerDir] = d.sec;
    // a widening (Naogaon road bus stands): the asphalt half width goes linearly from tp[0] to tp[1] along the piece
    let halfAt: Float32Array | undefined;
    if (d.tp) {
      halfAt = new Float32Array(n);
      for (let i = 0; i < n; i++) halfAt[i] = d.tp[0] + ((d.tp[1] - d.tp[0]) * cum[i]) / (cum[n - 1] || 1);
    }
    const K = KIND[d.cls];
    // KACHA (mati) ROAD (Roktim 2026-12-07: "mati r asphalt road"): a narrow village track is earth, and about a third of the other
    // village roads (picked by a hash of the first point, so the same road is always earth)
    const h = Math.abs(Math.sin(xs[0] * 12.9898 + zs[0] * 78.233) * 43758.5453) % 1;
    const earth = d.cls === 'village' && !d.tp && !footRoad(d, xs, zs) && (d.sec[0] <= 1.5 || (d.sec[0] <= 1.85 && h < 0.33));
    const piece: BoguraPiece = {
      id: this.roads.length,
      tier: K.tier,
      kind: K.kind,
      name: d.no,
      closed: false,
      step: MAX_SEG,
      halfWidth,
      medianHalf,
      laneW,
      shyOuter,
      planHalfWidth: halfWidth,
      earth,
      shoulder: earth ? 0.6 : footRoad(d, xs, zs) ? FOOT_SHOULDER : d.sh ?? SHOULDER[d.cls],
      lanes: lanesPerDir * 2,
      speedKmh: K.kmh,
      maxGrade: 0.06,
      xs,
      zs,
      ys: new Float64Array(n),
      hNat: new Float32Array(n),
      nx,
      nz,
      cum,
      length: cum[n - 1],
      bridgeOf: new Int16Array(n).fill(-1),
      halfAt,
      no: d.no,
      cls: d.cls,
      lift: LIFT[d.cls],
    };
    this.roads.push(piece);
  }

  // ---- what RoadMesh needs (the same names as RoadNetwork) ----
  ownedSegments(cx: number, cz: number): number[] {
    return this.chunkSegs.get(chunkKey(cx, cz)) ?? [];
  }
  ownedPads(cx: number, cz: number): PadSpec[] {
    return this.chunkPads.get(chunkKey(cx, cz)) ?? [];
  }
  deckPending(_s: number): boolean {
    return false;
  }
  segmentRoad(s: number): BoguraPiece {
    return this.roads[this.segRoad[s]];
  }
  segmentPoint(s: number): number {
    return this.segPt[s];
  }
  segmentHalf(s: number): number {
    const r = this.roads[this.segRoad[s]];
    // on an overpass ramp the retaining walls stand 2.6 m outside the carriageway edge: the shoulder stops 0.3 m before them
    if (r.cls === 'hwy' && r.shoulder > OV_SHOULDER && overpassRaise((r.xs[this.segPt[s]] + r.xs[this.segPt[s] + 1]) / 2, (r.zs[this.segPt[s]] + r.zs[this.segPt[s] + 1]) / 2) > 0.3) return r.halfWidth + OV_SHOULDER;
    return r.halfWidth + r.shoulder;
  }
  /**
   * Extra height (m) of the ribbon at (x, z) of segment s. The terrain mesh stays on the ground under an overpass ramp (RoadLift mesh mode: the
   * ramp is a walled structure), so the main lanes of the highway add the raise of the overpass here and lie on top of the ramp, not inside it.
   * 0.3 m of the raise is the ground level the mesh already has there.
   */
  pointRaise(s: number, x: number, z: number): number {
    const r = this.roads[this.segRoad[s]];
    if (r.cls !== 'hwy') return 0;
    const h = overpassRaise(x, z) - 0.3;
    return h > 0 ? h : 0;
  }
  segmentCity(_s: number): boolean {
    return false;
  }
  segmentLift(s: number): number {
    return this.roads[this.segRoad[s]].lift;
  }

  /** Distance (m) from (x, z) to the nearest centre line within `reach`, with that piece, or null. */
  nearest(x: number, z: number, reach = 30): { r: BoguraPiece; d: number; i: number; t: number } | null {
    let best: { r: BoguraPiece; d: number; i: number; t: number } | null = null;
    for (let cz = Math.floor((z - reach) / CELL); cz <= Math.floor((z + reach) / CELL); cz++) {
      for (let cx = Math.floor((x - reach) / CELL); cx <= Math.floor((x + reach) / CELL); cx++) {
        const list = this.cells.get((cx + 8192) * 16384 + (cz + 8192));
        if (!list) continue;
        for (const s of list) {
          const r = this.roads[this.segRoad[s]], i = this.segPt[s];
          const ax = r.xs[i], az = r.zs[i], dx = r.xs[i + 1] - ax, dz = r.zs[i + 1] - az;
          const l2 = dx * dx + dz * dz || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
          const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
          if (d <= reach && (!best || d < best.d)) best = { r, d, i, t };
        }
      }
    }
    return best;
  }

  /**
   * True when a highway or a service lane (raised 3 - 7 m, with a long 1:2 embankment slope) passes within `margin` m of the box.
   * The chunk loader builds such chunks finer (Roktim 2026-12-06: "smoot hoy nai slope. triangle barate hobe"): the 4 m terrain cells
   * cut the crest and the toe of the slope into facets.
   */
  bigRoadNearBox(x0: number, z0: number, x1: number, z1: number, margin = 40): boolean {
    const c0 = Math.floor((x0 - margin) / CELL), c1 = Math.floor((x1 + margin) / CELL);
    const g0 = Math.floor((z0 - margin) / CELL), g1 = Math.floor((z1 + margin) / CELL);
    for (let cz = g0; cz <= g1; cz++) {
      for (let cx = c0; cx <= c1; cx++) {
        const a = this.cells.get((cx + 8192) * 16384 + (cz + 8192));
        if (!a) continue;
        for (const s of a) {
          const cls = this.roads[this.segRoad[s]].cls;
          if (cls === 'hwy' || cls === 'sl') return true;
        }
      }
    }
    return false;
  }

  /** (x, z) is on the asphalt (+ margin m) of a numbered road. interior: not beside the very end of a piece (a road going on from there). */
  onAsphalt(x: number, z: number, margin = 0, interior = false): boolean {
    if (this.padAt(x, z, margin)) return true;
    const list = this.cells.get((Math.floor(x / CELL) + 8192) * 16384 + (Math.floor(z / CELL) + 8192));
    if (!list) return false;
    for (const s of list) {
      const r = this.roads[this.segRoad[s]], i = this.segPt[s];
      const ax = r.xs[i], az = r.zs[i], dx = r.xs[i + 1] - ax, dz = r.zs[i + 1] - az;
      const l2 = dx * dx + dz * dz || 1e-9;
      const t0 = ((x - ax) * dx + (z - az) * dz) / l2;
      if (interior && ((i === 0 && t0 <= 0) || (i === r.xs.length - 2 && t0 >= 1))) continue;
      const t = Math.max(0, Math.min(1, t0));
      if (Math.hypot(ax + dx * t - x, az + dz * t - z) < halfOf(r, i, t) + margin) return true;
    }
    return false;
  }

  /** Terrain colouring of the far chunks (same meaning as RoadNetwork.maskAt): out[0] = asphalt, out[1] = asphalt + shoulder (0..1). */
  maskAt(x: number, z: number, step: number, out: Float32Array): void {
    out[0] = 0;
    out[1] = 0;
    const list = this.cells.get((Math.floor(x / CELL) + 8192) * 16384 + (Math.floor(z / CELL) + 8192));
    if (!list) return;
    const soft = Math.max(1.2, step * 0.6);
    if (this.padAt(x, z)) { out[0] = 1; out[1] = 1; return; }
    for (const s of list) {
      const r = this.roads[this.segRoad[s]], i = this.segPt[s];
      const ax = r.xs[i], az = r.zs[i], dx = r.xs[i + 1] - ax, dz = r.zs[i + 1] - az;
      const l2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      const hw = halfOf(r, i, t);
      const a = 1 - smooth(hw * 0.9, hw + soft, d);
      const b = 1 - smooth((hw + r.shoulder) * 0.95, hw + r.shoulder + soft, d);
      if (a > out[0]) out[0] = a;
      if (b > out[1]) out[1] = b;
    }
  }

  touchesArea(x0: number, z0: number, x1: number, z1: number): boolean {
    for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) if (this.cells.has((cx + 8192) * 16384 + (cz + 8192))) return true;
    }
    return false;
  }
}

const smooth = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};

let net: BoguraRoadNet | null = null;
/** The numbered roads (built on first use; null when Our Bogura is off). */
export function boguraRoadNet(): BoguraRoadNet | null {
  if (!Config.bogura.enabled) return null;
  return (net ??= new BoguraRoadNet());
}
