/**
 * OUR BOGURA OSM road layer, the shared (worker-safe) part: loads the 5 km road tiles (public/data/osm-roads, tools/make_bogura_osm.py) on demand
 * and answers "is there a road here" from a segment grid. The chunk worker uses it to keep trees and grass off the roads (it awaits the tiles of a
 * chunk before planting); the main thread's OsmRoadLayer draws the same lines. The roads are provisional: Roktim corrects them later.
 */
import { areaPaved } from './areas/BoguraAreas';
import { boguraRoadNet } from './roads/BoguraRoadNet';
import { CITY_ROADS, townAt } from './BoguraAdmin';
import { LOCAL_ROADS } from './land/Land';
import { boguraWaterAt, makeWaterHit } from './water/BoguraWater';

export const OSM_TILE = 5000;
/** A piece is filed in the tile of its middle and is at most ~600 m long: it can reach this far outside its tile. */
const REACH = 320;
const CELL = 50;
const VCELL = 4;
/** Highway index (index.json `highway`) -> carriageway width (m). */
/** Real Bangladesh widths (RHD / LGED): a national highway carriageway 7.3 m, regional 6.7, zila 5.5, upazila 4.5 (3.7-5.5), union / village 3.7 / 3.5, service 3.5. */
const HW_WIDTH = [7.3, 7.3, 6.7, 5.5, 4.5, 3.7, 3.5, 3.0, 3.5, 3.7, 3, 1.6, 1.6, 1.6, 1.4, 2.5, 1.6, 4];
/** Fallback width by class (primary, secondary, other, trail). */
const CLASS_WIDTH = [7, 6, 4, 1.6];

export interface OsmLine {
  /** class 0 primary, 1 secondary, 2 other, 3 trail */
  c: number;
  /** highway index (-1 unknown) */
  h: number;
  /** width (m) */
  w: number;
  bridge: boolean;
  /** an automatic bridge over a river / pond (made in buildTile by splitWaterBridges); drawn as a concrete bridge with piers, red-white railings and lamps */
  wb?: boolean;
  name: string | null;
  /** x0, z0, x1, z1 ... absolute game metres */
  p: Float64Array;
  /** surface of a hand-made local road (tools/make_bogura_land.py): bfs / hbb (brick), asphalt, rcc (concrete), earth; undefined = an OSM road */
  surf?: string;
  /** in a town (BoguraAdmin.townAt at the middle): town street look, low embankment */
  town?: boolean;
  /** a service lane beside a highway carriageway (tools/make_bogura_highway.py) */
  sl?: boolean;
  /** a piece of a bazar flyover: s0 = where the piece starts along the whole flyover, len = the whole flyover (m); see flyLift */
  fly?: { s0: number; len: number };
  /** a line of a numbered real road (tools/make_bogura_roads.py, tile field r = 1): its asphalt is the EVCity ribbon (bogura/roads/BoguraRoadNet.ts) */
  real?: boolean;
  /** a real road: its drawn ribbon (asphalt + gravel) reaches this far (m) from the line (tile field k) */
  edge?: number;
  /** a real road: its asphalt edge (m) from the line (tile field a); a town main road's footpath starts there */
  asph?: number;
  /** a real road: a carriageway of a divided road (tile field dv) */
  div?: boolean;
  /** traffic direction: 0 two-way, 1 only along p, -1 only against p (a carriageway of a divided road; worked out by `oneway`) */
  dir?: number;
}

export interface OsmTile {
  i: number;
  j: number;
  lines: OsmLine[];
  /** cell key -> [line, seg, line, seg ...] */
  grid: Map<number, number[]>;
  /** VCELL key -> [line, vertex index (in points), ...]: where lines meet (junctions, piece joints) */
  verts: Map<number, number[]>;
}

interface RawTile { names: string[]; lines: { c: number; m?: number; b?: number; n?: number; h?: number; w?: number; x?: number; f?: [number, number]; r?: number; k?: number; a?: number; dv?: number; p: number[] }[] }

let base = '';
let tileSet: Set<string> | null = null;
let stands: [number, number][] = [];
/** Bus stands / bazars on the divided highways (tools/make_bogura_highway.py): the service lanes come up to the highway level there. */
export function busStands(): readonly [number, number][] { return stands; }
let indexLoading: Promise<void> | null = null;
const tiles = new Map<string, OsmTile>();
const loading = new Map<string, Promise<void>>();

/** Absolute URL of the osm-roads folder (the main thread passes it to the worker). */
export function setOsmBase(url: string): void {
  if (url && url !== base) base = url.endsWith('/') ? url : url + '/';
}
export function osmBase(): string { return base; }

export function lineWidth(c: number, h: number): number {
  return h >= 0 && h < HW_WIDTH.length ? HW_WIDTH[h] : CLASS_WIDTH[c] ?? 4;
}

function cellKey(ix: number, iz: number): number { return (ix + 32768) * 65536 + (iz + 32768); }

/**
 * The ends of a local road are snapped onto the road they meet (within JOIN_R m): onto a vertex of it when one is close, otherwise a vertex is
 * put into that road at the foot point. Then the junction finder (shared vertices) links them, so the AI can drive in and out.
 */
const JOIN_R = 9;
/** class word of a local road -> [class, highway index] of the OSM tables */
const LOCAL_CLASS: Record<string, [number, number]> = { highway: [0, 1], primary: [0, 2], secondary: [1, 3], tertiary: [1, 4], village: [2, -1] };
function joinLocalRoads(all: OsmLine[]): void {
  for (const L of all) {
    if (!L.surf) continue;
    for (const end of [0, L.p.length - 2]) {
      const ex = L.p[end], ez = L.p[end + 1];
      let best = JOIN_R, bl: OsmLine | null = null, bs = -1, bt = 0;
      for (const M of all) {
        if (M === L) continue;
        const q = M.p;
        for (let k = 0; k + 3 < q.length; k += 2) {
          const ax = q[k], az = q[k + 1], dx = q[k + 2] - ax, dz = q[k + 3] - az;
          const l2 = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((ex - ax) * dx + (ez - az) * dz) / l2));
          const d = Math.hypot(ex - ax - dx * t, ez - az - dz * t);
          if (d < best) { best = d; bl = M; bs = k; bt = t; }
        }
      }
      if (!bl) continue;
      const q = bl.p;
      const segLen = Math.hypot(q[bs + 2] - q[bs], q[bs + 3] - q[bs + 1]);
      let px: number, pz: number;
      if (bt * segLen < 3) { px = q[bs]; pz = q[bs + 1]; }
      else if ((1 - bt) * segLen < 3) { px = q[bs + 2]; pz = q[bs + 3]; }
      else {
        px = q[bs] + (q[bs + 2] - q[bs]) * bt; pz = q[bs + 1] + (q[bs + 3] - q[bs + 1]) * bt;
        const n = new Float64Array(q.length + 2);
        n.set(q.subarray(0, bs + 2));
        n[bs + 2] = px; n[bs + 3] = pz;
        n.set(q.subarray(bs + 2), bs + 4);
        bl.p = n;
      }
      L.p[end] = px; L.p[end + 1] = pz;
    }
  }
}

/** Distance from (x, z) to a polyline; also the segment index and t of the foot point. */
function nearOnLine(p: Float64Array, x: number, z: number): { d: number; s: number; t: number } {
  let d = 1e9, bs = 0, bt = 0;
  for (let k = 0; k + 3 < p.length; k += 2) {
    const ax = p[k], az = p[k + 1], dx = p[k + 2] - ax, dz = p[k + 3] - az;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const e = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (e < d) { d = e; bs = k; bt = t; }
  }
  return { d, s: bs, t: bt };
}

/**
 * A local road REPLACES the OSM road it was drawn over (Roktim, 2026-12-03: "the old one must not be there"): every stretch of an OSM line that
 * runs along a local road (within DUP_R m, for at least DUP_LEN m) is cut out. Short crossings stay. Returns the new cut ends (to be joined).
 */
const DUP_R = 12;
const DUP_LEN = 25;
function dropDuplicates(all: OsmLine[]): { line: OsmLine; end: number }[] {
  const locals = all.filter((L) => L.surf);
  const cutEnds: { line: OsmLine; end: number }[] = [];
  if (!locals.length) return cutEnds;
  const near = (x: number, z: number): boolean => locals.some((L) => nearOnLine(L.p, x, z).d < DUP_R);
  const out: OsmLine[] = [];
  for (const M of all) {
    if (M.surf) { out.push(M); continue; }
    const p = M.p, n = p.length >> 1;
    // a segment is a duplicate when its ends and its quarter points all lie along a local road
    const dup: boolean[] = [];
    let any = false;
    for (let k = 0; k + 1 < n; k++) {
      const ax = p[k * 2], az = p[k * 2 + 1], bx = p[k * 2 + 2], bz = p[k * 2 + 3];
      let d = true;
      for (const u of [0, 0.25, 0.5, 0.75, 1]) if (!near(ax + (bx - ax) * u, az + (bz - az) * u)) { d = false; break; }
      dup.push(d);
      if (d) any = true;
    }
    if (!any) { out.push(M); continue; }
    // runs shorter than DUP_LEN are kept (a crossing)
    for (let k = 0; k < dup.length; ) {
      if (!dup[k]) { k++; continue; }
      let e = k, len = 0;
      while (e < dup.length && dup[e]) { len += Math.hypot(p[e * 2 + 2] - p[e * 2], p[e * 2 + 3] - p[e * 2 + 1]); e++; }
      if (len < DUP_LEN) for (let q = k; q < e; q++) dup[q] = false;
      k = e;
    }
    // split into the kept parts
    let start = -1;
    for (let k = 0; k <= dup.length; k++) {
      const keep = k < dup.length && !dup[k];
      if (keep && start < 0) start = k;
      if (!keep && start >= 0) {
        const part: OsmLine = { ...M, p: p.slice(start * 2, (k + 1) * 2) };
        out.push(part);
        if (start > 0) cutEnds.push({ line: part, end: 0 });
        if (k < dup.length) cutEnds.push({ line: part, end: -1 });
        start = -1;
      }
    }
  }
  all.length = 0;
  all.push(...out);
  return cutEnds;
}

/** The OSM ends left by a cut are joined onto the local road (a vertex is put into it there). */
function snapToLocal(all: OsmLine[], ends: { line: OsmLine; end: number }[]): void {
  const locals = all.filter((L) => L.surf);
  for (const { line, end } of ends) {
    const k = end < 0 ? line.p.length - 2 : 0;
    const x = line.p[k], z = line.p[k + 1];
    let best: OsmLine | null = null, bn = { d: DUP_R * 1.5, s: 0, t: 0 };
    for (const L of locals) { const r = nearOnLine(L.p, x, z); if (r.d < bn.d) { bn = r; best = L; } }
    if (!best) continue;
    const q = best.p, s = bn.s;
    const segLen = Math.hypot(q[s + 2] - q[s], q[s + 3] - q[s + 1]);
    let px: number, pz: number;
    if (bn.t * segLen < 4) { px = q[s]; pz = q[s + 1]; }
    else if ((1 - bn.t) * segLen < 4) { px = q[s + 2]; pz = q[s + 3]; }
    else {
      px = q[s] + (q[s + 2] - q[s]) * bn.t; pz = q[s + 1] + (q[s + 3] - q[s + 1]) * bn.t;
      const nq = new Float64Array(q.length + 2);
      nq.set(q.subarray(0, s + 2)); nq[s + 2] = px; nq[s + 3] = pz; nq.set(q.subarray(s + 2), s + 4);
      best.p = nq;
    }
    line.p[k] = px; line.p[k + 1] = pz;
  }
}

/**
 * AUTOMATIC WATER BRIDGES (Roktim 2026-12-05): every road that crosses a river (KMZ water) gets a bridge, no earth fill over the water.
 * The line is cut: dry piece | bridge piece (from PAD m before the first wet point to PAD m after the last) | dry piece. The bridge piece is a normal
 * `bridge` line (no embankment, deck at its ends' level) plus `wb`, which OsmRoadLayer draws as a real bridge.
 */
const WB_STEP = 6;
const WB_PAD = 18;
function splitWaterBridges(all: OsmLine[]): OsmLine[] {
  const hit = makeWaterHit();
  const out: OsmLine[] = [];
  for (const L of all) {
    if (L.bridge || L.fly || L.sl || L.c === 3 || L.p.length < 4) { out.push(L); continue; }
    // densify
    const xs: number[] = [], zs: number[] = [], seg: number[] = [];
    for (let k = 0; k + 3 < L.p.length; k += 2) {
      const ax = L.p[k], az = L.p[k + 1], bx = L.p[k + 2], bz = L.p[k + 3];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / WB_STEP));
      for (let s = 0; s < n; s++) { xs.push(ax + ((bx - ax) * s) / n); zs.push(az + ((bz - az) * s) / n); seg.push(k); }
    }
    xs.push(L.p[L.p.length - 2]); zs.push(L.p[L.p.length - 1]); seg.push(L.p.length - 4);
    const m = xs.length;
    const wet = new Uint8Array(m);
    let any = false;
    for (let k = 0; k < m; k++) if (boguraWaterAt(xs[k], zs[k], hit) && hit.sd > -1.5) { wet[k] = 1; any = true; }
    if (!any) { out.push(L); continue; }
    // grow each wet run by PAD m, merge runs closer than 2 x PAD
    const padN = Math.ceil(WB_PAD / WB_STEP);
    const br = new Uint8Array(m);
    for (let k = 0; k < m; k++) if (wet[k]) for (let q = Math.max(0, k - padN); q <= Math.min(m - 1, k + padN); q++) br[q] = 1;
    let k = 0;
    const emit = (a: number, b: number, isBr: boolean): void => {
      if (b <= a) return;
      const p = new Float64Array((b - a + 1) * 2);
      for (let q = a; q <= b; q++) { p[(q - a) * 2] = xs[q]; p[(q - a) * 2 + 1] = zs[q]; }
      out.push({ ...L, p, bridge: isBr, wb: isBr ? true : undefined });
    };
    while (k < m) {
      let e = k;
      while (e + 1 < m && br[e + 1] === br[k]) e++;
      // pieces share their end vertex with the next piece
      emit(k, Math.min(m - 1, e + 1), br[k] === 1);
      k = e + 1;
    }
  }
  return out;
}

function buildTile(i: number, j: number, raw: RawTile): OsmTile {
  const lines: OsmLine[] = [];
  const grid = new Map<number, number[]>();
  const verts = new Map<number, number[]>();
  const all: OsmLine[] = [];
  for (const L of raw.lines) {
    const q = L.p;
    const p = new Float64Array(q.length);
    let x = q[0], z = q[1];
    p[0] = x; p[1] = z;
    for (let k = 2; k < q.length; k += 2) { x += q[k]; z += q[k + 1]; p[k] = x; p[k + 1] = z; }
    const h = L.h ?? -1;
    const name = L.n !== undefined ? raw.names[L.n] ?? null : null;
    const m = (p.length >> 2) << 1;
    const town = townAt(p[m], p[m + 1]);
    let w = lineWidth(L.c, h);
    if (town && (h === 5 || h === 6 || h === 9)) w = 4.5; // town streets (Gohail Road, Romena Afroz Sarak ...) are wider than village roads
    if (name && CITY_ROADS.has(name)) w = 7; // the divided city roads: 2 lanes each way
    if (L.w) w = L.w; // service lanes (tools/make_bogura_highway.py)
    const o: OsmLine = { c: L.c, h, w, bridge: L.b === 1, name, p, town };
    if (L.x === 2) { o.sl = true; o.town = false; }
    if (L.x === 3) o.sl = true; // an OSM side road moved onto the service lane line
    if (L.r === 1) o.real = true;
    if (L.k) o.edge = L.k;
    if (L.a) o.asph = L.a;
    if (L.dv) o.div = true;
    if (L.f) { o.fly = { s0: L.f[0], len: L.f[1] }; o.town = false; }
    all.push(o);
  }
  // the local roads (Roktim's KMZ lines: village brick roads ...) are filed in the tile of their middle point, like the OSM pieces
  for (const R of LOCAL_ROADS) {
    const m = (R.p.length >> 2) << 1;
    if (Math.floor(R.p[m] / OSM_TILE) !== i || Math.floor(R.p[m + 1] / OSM_TILE) !== j) continue;
    const [c, h] = LOCAL_CLASS[R.cls ?? 'village'] ?? [2, -1];
    all.push({ c, h, w: R.w, bridge: false, name: null, p: Float64Array.from(R.p), surf: R.surf, town: townAt(R.p[m], R.p[m + 1]) });
  }
  const cutEnds = dropDuplicates(all);
  const split = splitWaterBridges(all);
  all.length = 0;
  for (const q of split) all.push(q);
  joinLocalRoads(all);
  snapToLocal(all, cutEnds);
  for (const line of all) {
    const p = line.p;
    const li = lines.length;
    lines.push(line);
    for (let k = 0; k < p.length; k += 2) {
      const vk = cellKey(Math.floor(p[k] / VCELL), Math.floor(p[k + 1] / VCELL));
      let a = verts.get(vk);
      if (!a) verts.set(vk, (a = []));
      a.push(li, k >> 1);
    }
    const pad = line.w / 2 + 6;
    for (let s = 0; s + 3 < p.length; s += 2) {
      const ax = Math.floor((Math.min(p[s], p[s + 2]) - pad) / CELL), bx = Math.floor((Math.max(p[s], p[s + 2]) + pad) / CELL);
      const az = Math.floor((Math.min(p[s + 1], p[s + 3]) - pad) / CELL), bz = Math.floor((Math.max(p[s + 1], p[s + 3]) + pad) / CELL);
      for (let cx = ax; cx <= bx; cx++) for (let cz = az; cz <= bz; cz++) {
        const k = cellKey(cx, cz);
        let a = grid.get(k);
        if (!a) grid.set(k, (a = []));
        a.push(li, s);
      }
    }
  }
  return { i, j, lines, grid, verts };
}

async function loadIndex(): Promise<void> {
  if (tileSet) return;
  if (!indexLoading) {
    indexLoading = (async () => {
      try {
        const r = await fetch(base + 'index.json');
        const d = (await r.json()) as { tiles: string[]; stands?: [number, number][] };
        tileSet = new Set(d.tiles);
        stands = d.stands ?? [];
      } catch {
        tileSet = new Set();
      }
    })();
  }
  await indexLoading;
}

/** Loads one tile (resolves at once when loaded / missing). */
export async function loadTile(i: number, j: number): Promise<OsmTile | null> {
  if (!base) return null;
  await loadIndex();
  const key = `${i}_${j}`;
  if (!tileSet!.has(key)) return null;
  const t = tiles.get(key);
  if (t) return t;
  let p = loading.get(key);
  if (!p) {
    p = (async () => {
      try {
        const r = await fetch(`${base}t_${key}.json`);
        tiles.set(key, buildTile(i, j, (await r.json()) as RawTile));
      } catch {
        tiles.set(key, { i, j, lines: [], grid: new Map(), verts: new Map() });
      }
    })();
    loading.set(key, p);
  }
  await p;
  return tiles.get(key) ?? null;
}

/** Loads every tile whose roads can reach the box. */
export async function ensureRoads(x0: number, z0: number, x1: number, z1: number): Promise<void> {
  if (!base) return;
  const i0 = Math.floor((x0 - REACH) / OSM_TILE), i1 = Math.floor((x1 + REACH) / OSM_TILE);
  const j0 = Math.floor((z0 - REACH) / OSM_TILE), j1 = Math.floor((z1 + REACH) / OSM_TILE);
  const all: Promise<unknown>[] = [];
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) all.push(loadTile(i, j));
  await Promise.all(all);
}

export function loadedTile(i: number, j: number): OsmTile | null { return tiles.get(`${i}_${j}`) ?? null; }

/** The tile is loaded, or known to have no roads (not in the index). */
export function tileKnown(i: number, j: number): boolean {
  const k = `${i}_${j}`;
  return tiles.has(k) || (tileSet !== null && !tileSet.has(k));
}

/** Distance (m) from (x, z) to the edge of the nearest loaded road (negative = on it), up to `max` (returns max when none is nearer). */
export function roadEdgeDistance(x: number, z: number, max = 6): number {
  let best = max;
  const ck = cellKey(Math.floor(x / CELL), Math.floor(z / CELL));
  const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
  for (let i = ti - 1; i <= ti + 1; i++) for (let j = tj - 1; j <= tj + 1; j++) {
    const t = tiles.get(`${i}_${j}`);
    if (!t) continue;
    const a = t.grid.get(ck);
    if (!a) continue;
    for (let n = 0; n < a.length; n += 2) {
      const L = t.lines[a[n]], s = a[n + 1], p = L.p;
      const ax = p[s], az = p[s + 1], dx = p[s + 2] - ax, dz = p[s + 3] - az;
      const l2 = dx * dx + dz * dz;
      let u = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const ex = ax + dx * u - x, ez = az + dz * u - z;
      const d = Math.sqrt(ex * ex + ez * ez) - L.w / 2;
      if (d < best) best = d;
    }
  }
  return best;
}

/** True on a road (+ `clear` m) or inside a real area's paved circle. */
export function onOsmRoad(x: number, z: number, clear: number): boolean {
  if (areaPaved(x, z)) return true;
  const net = boguraRoadNet();
  if (net && net.onAsphalt(x, z, clear + 1.0)) return true; // a numbered real road: its asphalt + gravel shoulder (EVCity ribbon)
  return roadEdgeDistance(x, z, clear + 0.01) < clear;
}

/** Every loaded tile. */
export function loadedTiles(): IterableIterator<OsmTile> { return tiles.values(); }

/** The line vertices within `r` m (<= VCELL) of (x, z), in every loaded tile: [line, vertex index] pairs. */
export function vertsNear(x: number, z: number, r: number, out: { L: OsmLine; v: number }[]): { L: OsmLine; v: number }[] {
  out.length = 0;
  const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
  const cx = Math.floor(x / VCELL), cz = Math.floor(z / VCELL);
  for (let i = ti - 1; i <= ti + 1; i++) for (let j = tj - 1; j <= tj + 1; j++) {
    const t = tiles.get(`${i}_${j}`);
    if (!t) continue;
    for (let a = cx - 1; a <= cx + 1; a++) for (let b = cz - 1; b <= cz + 1; b++) {
      const l = t.verts.get(cellKey(a, b));
      if (!l) continue;
      for (let n = 0; n < l.length; n += 2) {
        const L = t.lines[l[n]], v = l[n + 1];
        if (Math.hypot(L.p[v * 2] - x, L.p[v * 2 + 1] - z) <= r) out.push({ L, v });
      }
    }
  }
  return out;
}

/** A random point on a loaded road (not a trail) between rmin and rmax m from (fx, fz): the line, segment start vertex, fraction, and the point. */
export function randomRoadSpot(fx: number, fz: number, rmin: number, rmax: number, rnd: () => number, ok?: (L: OsmLine) => boolean): { L: OsmLine; v: number; t: number; x: number; z: number } | null {
  for (let tries = 0; tries < 40; tries++) {
    const a = rnd() * Math.PI * 2, r = rmin + rnd() * (rmax - rmin);
    const x = fx + Math.cos(a) * r, z = fz + Math.sin(a) * r;
    const t = tiles.get(`${Math.floor(x / OSM_TILE)}_${Math.floor(z / OSM_TILE)}`);
    if (!t) continue;
    const l = t.grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!l || !l.length) continue;
    const n = Math.floor(rnd() * (l.length / 2)) * 2;
    const L = t.lines[l[n]], s = l[n + 1];
    if (L.c === 3 || (ok && !ok(L))) continue;
    const u = rnd();
    const px = L.p[s] + (L.p[s + 2] - L.p[s]) * u, pz = L.p[s + 1] + (L.p[s + 3] - L.p[s + 1]) * u;
    const d = Math.hypot(px - fx, pz - fz);
    if (d < rmin || d > rmax) continue;
    return { L, v: s >> 1, t: u, x: px, z: pz };
  }
  return null;
}

/**
 * Traffic direction of a line: a carriageway of a divided road (a primary line with a parallel primary twin 6..40 m to one side) is one-way. Left-hand traffic:
 * the other carriageway is on the driver's right, so the line is driven along p when its twin lies to the right of p. Cached on the line.
 */
export function oneway(L: OsmLine): number {
  if (L.dir !== undefined) return L.dir;
  L.dir = 0;
  if (L.c !== 0 || L.p.length < 4) return 0;
  // the middle segment
  const k = Math.floor((L.p.length / 2 - 1) / 2) * 2;
  const ax = L.p[k], az = L.p[k + 1], bx = L.p[k + 2], bz = L.p[k + 3];
  const len = Math.hypot(bx - ax, bz - az) || 1;
  const tx = (bx - ax) / len, tz = (bz - az) / len;
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  // right of the direction of travel (x right, z down the map = south): right normal of (tx, tz) is (-tz, tx)
  for (const side of [1, -1]) {
    for (let d = 6; d <= 40; d += 2) {
      const qx = mx - tz * d * side, qz = mz + tx * d * side;
      const hit = segAt(qx, qz, 2.5, (o) => o !== L && o.c === 0 && !o.fly === !L.fly);
      if (!hit) continue;
      // parallel?
      if (Math.abs(hit.tx * tx + hit.tz * tz) < 0.85) continue;
      L.dir = side;
      return L.dir;
    }
  }
  return 0;
}

/** The nearest loaded line segment within r m that passes `ok`: its unit direction. */
function segAt(x: number, z: number, r: number, ok: (L: OsmLine) => boolean): { L: OsmLine; tx: number; tz: number } | null {
  const ck = cellKey(Math.floor(x / CELL), Math.floor(z / CELL));
  const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
  let best: { L: OsmLine; tx: number; tz: number } | null = null, bd = r;
  for (let i = ti - 1; i <= ti + 1; i++) for (let j = tj - 1; j <= tj + 1; j++) {
    const t = tiles.get(`${i}_${j}`);
    const a = t?.grid.get(ck);
    if (!t || !a) continue;
    for (let n = 0; n < a.length; n += 2) {
      const L = t.lines[a[n]];
      if (!ok(L)) continue;
      const s = a[n + 1], p = L.p;
      const ax = p[s], az = p[s + 1], dx = p[s + 2] - ax, dz = p[s + 3] - az, l2 = dx * dx + dz * dz;
      if (l2 < 1e-6) continue;
      let u = ((x - ax) * dx + (z - az) * dz) / l2;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const d = Math.hypot(ax + dx * u - x, az + dz * u - z);
      if (d < bd) { bd = d; const l = Math.sqrt(l2); best = { L, tx: dx / l, tz: dz / l }; }
    }
  }
  return best;
}

/**
 * The PARALLEL road beside line L at (x, z) on one side (side +1 = along the normal (-tz, tx), -1 the other way): the nearest primary-class line
 * whose centre lies 4..40 m away and runs within ~30 degrees of (tx, tz). Divided highways (two carriageways), service lanes. null = none.
 */
export function parallelGap(L: OsmLine, x: number, z: number, tx: number, tz: number, side: number): { d: number; L: OsmLine } | null {
  const nx = -tz * side, nz = tx * side;
  for (let d = 4; d <= 40; d += 1.5) {
    const hit = segAt(x + nx * d, z + nz * d, 1.6, (o) => o !== L && o.c === 0 && !o.surf && !o.fly === !L.fly);
    if (!hit) continue;
    if (Math.abs(hit.tx * tx + hit.tz * tz) < 0.86) continue;
    return { d, L: hit.L };
  }
  return null;
}

/** The loaded line whose centre line is nearest to (x, z), within r m (<= CELL), or null. */
export function roadNear(x: number, z: number, r: number): OsmLine | null {
  return segAt(x, z, r, () => true)?.L ?? null;
}

/** The service lane beside highway carriageway L on one side (its centre 8..13 m away), or null. */
export function serviceLane(L: OsmLine, x: number, z: number, tx: number, tz: number, side: number): { d: number; L: OsmLine } | null {
  void L;
  const nx = -tz * side, nz = tx * side;
  for (let d = 8; d <= 13; d += 0.75) {
    // a service lane, or (in town, where no service lanes are made) a real side road running along the highway at that distance
    const hit = segAt(x + nx * d, z + nz * d, 0.8, (o) => o.sl === true || (o.real === true && o.c !== 0 && !o.bridge));
    if (hit && Math.abs(hit.tx * tx + hit.tz * tz) > 0.9) return { d, L: hit.L };
  }
  return null;
}

/**
 * BAZAR FLYOVER profile (tools/make_bogura_highway.py): from each end the flyover lane first runs FORK m at grade beside the at-grade road (they
 * part), then climbs RAMP m to the deck (TOP m above the road), then stays up over the bazar. e = distance from the nearer end (m) -> height.
 */
export const FLY = { FORK: 120, RAMP: 170, TOP: 8.0, DECK: 1.1 };
export function flyLift(e: number): number {
  const t = Math.max(0, Math.min(1, (e - FLY.FORK) / FLY.RAMP));
  return FLY.TOP * t * t * (3 - 2 * t);
}

/** Junction points near (x, z): vertices within r m of lines that are not L and do not run along L (side roads, crossings). */
export function crossingNear(L: OsmLine, x: number, z: number, r: number, tx: number, tz: number): boolean {
  const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
  const c0 = Math.floor((x - r) / VCELL), c1 = Math.floor((x + r) / VCELL), d0 = Math.floor((z - r) / VCELL), d1 = Math.floor((z + r) / VCELL);
  for (let i = ti - 1; i <= ti + 1; i++) for (let j = tj - 1; j <= tj + 1; j++) {
    const t = tiles.get(`${i}_${j}`);
    if (!t) continue;
    for (let a = c0; a <= c1; a++) for (let b = d0; b <= d1; b++) {
      const l = t.verts.get(cellKey(a, b));
      if (!l) continue;
      for (let n = 0; n < l.length; n += 2) {
        const o = t.lines[l[n]], v = l[n + 1], p = o.p;
        if (o === L || o.sl || o.fly || Math.hypot(p[v * 2] - x, p[v * 2 + 1] - z) > r) continue;
        // its direction at that vertex: a carriageway running along L (its next piece, the other carriageway) is not a crossing
        const m = p.length / 2, ia = Math.max(0, v - 1) * 2, ib = Math.min(m - 1, v + 1) * 2;
        const dx = p[ib] - p[ia], dz = p[ib + 1] - p[ia + 1], len = Math.hypot(dx, dz) || 1;
        if (o.c === 0 && Math.abs((dx * tx + dz * tz) / len) > 0.9) continue;
        return true;
      }
    }
  }
  return false;
}

/** Is a flyover lane beside (x, z) along the normal (nx, nz), d0..d1 m away? */
export function flyBeside(x: number, z: number, nx: number, nz: number, d0: number, d1: number): boolean {
  for (let d = d0; d <= d1; d += 1) if (segAt(x + nx * d, z + nz * d, 1.2, (o) => o.fly !== undefined)) return true;
  return false;
}

/** Footpath (raised concrete, OsmRoadLayer) beside a town main road: it starts this far (m) from the line and is FOOT_W wide. */
export const FOOT_W = 2.05;
export function footInner(L: OsmLine): number {
  return (L.asph ?? L.w / 2) + 0.05;
}
/** The line has footpaths: a town main road (c 0). RoadLift keeps the ground at road level under them. */
export function hasFootpath(L: OsmLine): boolean {
  return L.town === true && L.c === 0 && !L.sl;
}
