/**
 * OUR BOGURA OSM road layer, the shared (worker-safe) part: loads the 5 km road tiles (public/data/osm-roads, tools/make_bogura_osm.py) on demand
 * and answers "is there a road here" from a segment grid. The chunk worker uses it to keep trees and grass off the roads (it awaits the tiles of a
 * chunk before planting); the main thread's OsmRoadLayer draws the same lines. The roads are provisional: Roktim corrects them later.
 */
import { areaPaved } from './areas/BoguraAreas';

export const OSM_TILE = 5000;
/** A piece is filed in the tile of its middle and is at most ~600 m long: it can reach this far outside its tile. */
const REACH = 320;
const CELL = 50;
/** Highway index (index.json `highway`) -> carriageway width (m). */
const HW_WIDTH = [8, 7.5, 7, 6, 5.5, 4.5, 4, 3.5, 3, 4, 3, 1.6, 1.6, 1.6, 1.4, 2.5, 1.6, 4];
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
  name: string | null;
  /** x0, z0, x1, z1 ... absolute game metres */
  p: Float64Array;
}

export interface OsmTile {
  i: number;
  j: number;
  lines: OsmLine[];
  /** cell key -> [line, seg, line, seg ...] */
  grid: Map<number, number[]>;
}

interface RawTile { names: string[]; lines: { c: number; m?: number; b?: number; n?: number; h?: number; p: number[] }[] }

let base = '';
let tileSet: Set<string> | null = null;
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

function buildTile(i: number, j: number, raw: RawTile): OsmTile {
  const lines: OsmLine[] = [];
  const grid = new Map<number, number[]>();
  for (const L of raw.lines) {
    const q = L.p;
    const p = new Float64Array(q.length);
    let x = q[0], z = q[1];
    p[0] = x; p[1] = z;
    for (let k = 2; k < q.length; k += 2) { x += q[k]; z += q[k + 1]; p[k] = x; p[k + 1] = z; }
    const h = L.h ?? -1;
    const line: OsmLine = { c: L.c, h, w: lineWidth(L.c, h), bridge: L.b === 1, name: L.n !== undefined ? raw.names[L.n] ?? null : null, p };
    const li = lines.length;
    lines.push(line);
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
  return { i, j, lines, grid };
}

async function loadIndex(): Promise<void> {
  if (tileSet) return;
  if (!indexLoading) {
    indexLoading = (async () => {
      try {
        const r = await fetch(base + 'index.json');
        const d = (await r.json()) as { tiles: string[] };
        tileSet = new Set(d.tiles);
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
        tiles.set(key, { i, j, lines: [], grid: new Map() });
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
  return roadEdgeDistance(x, z, clear + 0.01) < clear;
}
