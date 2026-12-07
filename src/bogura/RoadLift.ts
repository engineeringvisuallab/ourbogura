/**
 * OUR BOGURA RAISED ROADS (worker-safe, pure numbers): the roads of Bogura run on earth embankments above the fields.
 *   highway (motorway / trunk) 3-7 m, primary 2-4 m, secondary 1-3 m, tertiary 1-2 m; village roads ~0.5 m, but 1-3 m on LOW land (beel, char)
 *   (Roktim 2026-12-04). The height changes slowly along a road (noise over ~600 m); paths and bridges get no embankment.
 *
 * Each 5 km OSM tile gets a lift raster (4 m nodes, Uint8 in 5 cm steps): how far the road surface / embankment stands above the smooth DEM.
 * TerrainGenerator.sample() raises the ground to it, so chunks, colliders, trees and the main thread all see the same embankments.
 *  - road top: DEM + raise, flat across the carriageway + shoulder, then 1:2 side slopes down to the fields
 *  - a smaller road climbs to the road it meets on a 6 % ramp (max-plus propagation over the road graph)
 *  - near the real areas (AreaData) the top blends to the area pad, near the railway down to the rail level (level crossings)
 * A raster depends only on the lines of its 3 x 3 tiles, so a worker and the main thread build the same numbers.
 */
import { boguraDem } from './BoguraTerrain';
import { townAt } from './BoguraAdmin';
import { AREAS, areaHeight, satmathaPad } from './areas/BoguraAreas';
import { RAIL_LINES } from './BoguraRailData';
import { BOGURA_OVERPASSES } from './roads/BoguraOverpassData';
import { ovRamp, overpassRaise } from './roads/OverpassShape';
import { FOOT_W, OSM_TILE, footInner, hasFootpath, loadTile, loadedTile, tileKnown, type OsmLine } from './OsmRoads';

const SIDE = 0.5; // embankment side slope (drop per metre)
/** TERRAIN MESH MODE (the chunk worker): the raised main lanes of an overpass approach are a separate walled structure (Roktim, Shimabari),
 *  so the terrain mesh stays on the ground under them. The 4 m mesh lattice would otherwise smear the 8 m drop over the service lane beside
 *  the wall. heightAt on the main thread (AI cars, people, the road ribbon) still sees the raised top; OsmRoadLayer adds its deck collider. */
let meshMode = false;
export function setRoadLiftMeshMode(on: boolean): void { meshMode = on; }
const RAMP = 0.06; // grade of a smaller road climbing to a bigger one
const HWY_RAMP = 0.025; // grade of a highway / service lane changing level (entering town, an overpass approach is separate)
const SEG = 8; // densify step of the road graph (m)
const JOIN = 2.5;
const END_JOIN = 6;

/** [lo, hi] raise (m) by highway index (index.json `highway`): motorway, trunk, primary, secondary, tertiary, unclassified, residential, living, service, road, track, path, footway, cycleway, steps, pedestrian, bridleway, construction */
const RAISE: ([number, number] | null)[] = [[3, 7], [3, 7], [2, 4], [1, 3], [1, 2], null, null, null, [0.3, 0.6], null, null, null, null, null, null, null, null, [1, 2]];
const VILLAGE = new Set([5, 6, 7, 9, 10]);

function h01(i: number, j: number): number {
  let h = (i * 374761393 + j * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise 0..1. */
function vnoise(x: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(z);
  let fx = x - i, fz = z - j;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = h01(i, j), b = h01(i + 1, j), c = h01(i, j + 1), d = h01(i + 1, j + 1);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}
const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How LOW the land is here (m below the ground 250 m around). */
function lowness(x: number, z: number): number {
  let s = 0;
  for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; s += boguraDem(x + 250 * Math.cos(a), z + 250 * Math.sin(a)); }
  return s / 8 - boguraDem(x, z);
}

/** ROAD OVERPASS (Shimabari, Roktim's photo): over a road passing under a highway bridge the highway stands OV_H m above the fields, its
 *  approaches come down at OV_GRADE; the road below stays at grade (tools/make_bogura_overpasses.py finds the places). The profile itself
 *  lives in roads/OverpassShape.ts (shared with the road ribbon). */
export { overpassRaise };

/** 0..1: how much (x, z) is in an overpass's GROUND ZONE (Roktim, Shimabari: the bus stand area and every road there lie on the ground,
 *  only the overpass itself stands up as its own walled structure). 1 along the ramps and 100 m beyond, fading out over 150 m more. */
function overpassGround(x: number, z: number): number {
  let best = 0;
  for (const o of BOGURA_OVERPASSES) {
    const ex = x - o[0], ez = z - o[1];
    const u = Math.abs(ex * o[2] + ez * o[3]), v = Math.abs(ex * o[3] - ez * o[2]);
    const u0 = o[4] + 3 + ovRamp(o) + 100;
    if (v > 230 || u > u0 + 150) continue;
    best = Math.max(best, (1 - smooth(u0, u0 + 150, u)) * (1 - smooth(80, 230, v)));
  }
  return best;
}

/** Raise (m) of a line at (x, z): 0 = no embankment. */
export function roadRaise(L: OsmLine, x: number, z: number): number {
  if (L.bridge) return 0;
  const g = overpassGround(x, z);
  const base = g > 0 ? baseRaise(L, x, z) * (1 - g) + 0.3 * g : baseRaise(L, x, z);
  // the main lanes go up onto the overpass between retaining walls; everything else (service lanes, bus stand, side roads) stays on the ground
  if (L.c === 0 && !L.sl) return Math.max(overpassRaise(x, z), base);
  return base;
}
/** ROAD HEIGHT -50% (Roktim 2026-12-06: "highway te besi uchu ... height 50% komiye ... jekhane age theke kom ase seta jeno nuchu na hoy"):
 *  a raise above 1 m is halved but never goes below 1 m; a raise already at or under 1 m (town streets, low village roads) is NOT lowered. */
function lowerRaise(r: number): number { return r <= 1 ? r : Math.max(1, r * 0.5); }
function baseRaise(L: OsmLine, x: number, z: number): number { return lowerRaise(baseRaise0(L, x, z)); }
function baseRaise0(L: OsmLine, x: number, z: number): number {
  const n = vnoise(x / 600 + 13.1, z / 600 - 7.7);
  if (L.sl) {
    // SERVICE LANE (Roktim)
    if (townAt(x, z)) return 0.25 + 0.25 * n;
    // Roktim's real section: the service lane is at the carriageway's level (3 m gap between them), the 5 m slope is outside the lane
    return 3 + 4 * n;
  } // a service lane is on the highway's embankment, at the carriageway's level (same noise = same height)
  let village = VILLAGE.has(L.h) || (L.h < 0 && L.c === 2);
  let r: [number, number] | null = L.h >= 0 ? RAISE[L.h] ?? null : L.c === 0 ? [3, 7] : L.c === 1 ? [1, 3] : null;
  if (L.h < 0 && L.c === 3) { r = null; village = false; }
  if (!L.noTown && ((L.town && L.c !== 0) || townAt(x, z))) return 0.25 + 0.25 * n; // a highway main lane follows townAt per point like its service lane (Roktim 2026-12-06: "same koro": the line's town flag cut the main lanes down to street level beside the raised service lanes) // TOWN (per point: a long line that runs into town comes down to street level there) streets lie at the level of the shops and houses (Roktim's Sherpur Road / Gohail Road photos)
  if (village) {
    const low = smooth(0.3, 1.5, lowness(x, z));
    return 0.3 + 0.4 * n + (1 + 2 * n - (0.3 + 0.4 * n)) * low;
  }
  return r ? r[0] + (r[1] - r[0]) * n : 0;
}

/** Half width (m) of the flat top: carriageway + shoulder. */
function topHalf(L: OsmLine): number {
  // a town main road: the footpath lies on the road's level ground (attached like the road itself, not on the old terrain or a slope)
  if (hasFootpath(L)) return Math.max(L.edge ?? 0, footInner(L) + FOOT_W) + 0.3;
  // a numbered real road: its EVCity ribbon (asphalt + shy + gravel shoulder, bogura/roads/BoguraRoadNet.ts) + 0.3 m
  if (L.edge) return L.edge + 0.3;
  if (L.real) return L.w / 2 + (L.c === 0 ? 2.3 : L.sl ? 0.9 : L.c === 1 ? 1.4 : 1.0);
  return L.w / 2 + (L.c === 0 ? 1.9 : L.c === 1 ? 1.4 : 1.0); // the drawn shoulders / verges (OsmRoadLayer) + 0.3 m: no ribbon edge over a slope
}
/** Half width (m) of what is driven / drawn on: here the road's own surface wins over another road's side slope. */
function ownHalf(L: OsmLine): number {
  if (hasFootpath(L)) return Math.max(L.edge ?? 0, footInner(L) + FOOT_W);
  if (L.edge) return L.edge;
  if (L.real) return L.w / 2 + (L.c === 0 ? 2.0 : L.sl ? 0.6 : L.c === 1 ? 1.0 : 0.5);
  return L.w / 2 + 0.3;
}

// ---------- railway distance (level crossings)
const RCELL = 250;
let railGrid: Map<number, number[]> | null = null;
const rkey = (i: number, j: number): number => (i + 4096) * 8192 + (j + 4096);
function railDist(x: number, z: number, max: number): number {
  if (!railGrid) {
    railGrid = new Map();
    RAIL_LINES.forEach((l, li) => {
      for (let k = 0; k + 1 < l.p.length; k++) {
        const [ax, az] = l.p[k], [bx, bz] = l.p[k + 1];
        for (let i = Math.floor((Math.min(ax, bx) - 150) / RCELL); i <= Math.floor((Math.max(ax, bx) + 150) / RCELL); i++)
          for (let j = Math.floor((Math.min(az, bz) - 150) / RCELL); j <= Math.floor((Math.max(az, bz) + 150) / RCELL); j++) {
            const key = rkey(i, j);
            const a = railGrid!.get(key);
            if (a) a.push(li, k); else railGrid!.set(key, [li, k]);
          }
      }
    });
  }
  const a = railGrid.get(rkey(Math.floor(x / RCELL), Math.floor(z / RCELL)));
  let best = max;
  if (a) for (let n = 0; n < a.length; n += 2) {
    const p = RAIL_LINES[a[n]].p, k = a[n + 1];
    const [ax, az] = p[k], [bx, bz] = p[k + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** Road top (m above sea) wanted at a point of line L, before the ramps: DEM + raise, blended to the area pads and down at the railway. */
function topAt(L: OsmLine, x: number, z: number): number {
  const B = boguraDem(x, z);
  let lift = roadRaise(L, x, z);
  if (lift > 0) lift *= smooth(12, 120, railDist(x, z, 130));
  let T = B + lift;
  for (const a of AREAS) {
    const r = Math.hypot(x - a.cx, z - a.cz);
    if (r < a.radius + 150) T = areaHeight(a) + (T - areaHeight(a)) * smooth(a.radius - 10, a.radius + 150, r);
  }
  T = satmathaPad(x, z, T);
  return T;
}

// ---------- per-tile road surface
// The road surface is exact, not a raster: every densified road segment of the tile (ends at the graph heights V) with its flat top half width.
// At a point: S = the highest embankment surface over the segments (flat top, then 1:2 side slopes), C = how much of the ground is road
// (1 on the flat top, fading to 0 COVER m outside it). TerrainGenerator puts the ground exactly on S where C = 1 (cut or fill: no bumps on a
// road), blends to the natural ground over the cover band and keeps the embankment (max) beyond.
const COVER = 3;
const SC = 16; // grid cell (m)
const SEGF = 10; // floats per segment: ax az bx bz Va Vb topHalf reach asphaltHalf side
interface Surf { segs: Float32Array; grid: Map<number, number[]> }
const lifts = new Map<string, Surf>();
const building = new Map<string, Promise<void>>();
const RS = { s: 0, c: 0 };

/** The road surface at (x, z): out.s = surface height (m above sea, as the DEM), out.c = road cover 0..1. False = no road near. */
export function roadSurfaceAt(x: number, z: number, out: { s: number; c: number }): boolean {
  const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
  const T = lifts.get(`${ti}_${tj}`);
  if (!T) return false;
  const a = T.grid.get((Math.floor(x / SC) + 32768) * 65536 + (Math.floor(z / SC) + 32768));
  if (!a) return false;
  const g = T.segs;
  let best = -1e9, top = -1e9, topD = 1e9, cov = 0;
  for (let n = 0; n < a.length; n++) {
    const o = a[n] * SEGF;
    const ax = g[o], az = g[o + 1], dx = g[o + 2] - ax, dz = g[o + 3] - az, hw = g[o + 6], reach = g[o + 7], ha = g[o + 8];
    const l2 = dx * dx + dz * dz;
    let t = l2 > 1e-9 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + dx * t - x, ez = az + dz * t - z;
    const d = Math.sqrt(ex * ex + ez * ez);
    if (d > reach) continue;
    const S = g[o + 4] + (g[o + 5] - g[o + 4]) * t - g[o + 9] * Math.max(0, d - hw);
    if (S > best) best = S;
    if (d <= ha && (d < topD - 0.5 || (d < topD + 0.5 && S > top))) { top = S; topD = d; } // on a carriageway: the NEAREST road's own plane (Roktim: the pavement is one plane; a max over the segments of a bend tilted it), never another road's side slope
    const c = d <= hw ? 1 : d >= hw + COVER ? 0 : 1 - smooth(hw, hw + COVER, d);
    if (c > cov) cov = c;
  }
  if (best < -1e8) return false;
  out.s = top > -1e8 ? top : best; out.c = cov;
  return true;
}

/** Lift (m above the smooth DEM) of the road surface / embankment at (x, z); 0 where no road (or the tile is not built yet). */
export function roadLiftAt(x: number, z: number): number {
  if (!roadSurfaceAt(x, z, RS)) return 0;
  const r = RS.s - boguraDem(x, z);
  return r > 0 ? r : 0;
}

/** True when the road surface of the tile at (x, z) is built (or the tile has no roads). */
export function roadLiftReady(x: number, z: number): boolean {
  const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
  return lifts.has(`${ti}_${tj}`);
}

/** Loads the road tiles and builds the road surfaces of every tile the box touches (each needs its 3 x 3 neighbours). */
export async function ensureRoadLift(x0: number, z0: number, x1: number, z1: number): Promise<void> {
  const i0 = Math.floor(x0 / OSM_TILE), i1 = Math.floor(x1 / OSM_TILE), j0 = Math.floor(z0 / OSM_TILE), j1 = Math.floor(z1 / OSM_TILE);
  const all: Promise<void>[] = [];
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) all.push(buildTileLift(i, j));
  await Promise.all(all);
}

function buildTileLift(i: number, j: number): Promise<void> {
  const key = `${i}_${j}`;
  if (lifts.has(key)) return Promise.resolve();
  let p = building.get(key);
  if (!p) {
    p = (async () => {
      const loads: Promise<unknown>[] = [];
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) loads.push(loadTile(a, b));
      await Promise.all(loads);
      lifts.set(key, computeLift(i, j));
    })();
    building.set(key, p);
  }
  return p;
}

interface GNode { x: number; z: number; L: OsmLine; T: number; V: number; nb: number[]; w: number[] }

function computeLift(ti: number, tj: number): Surf {
  const X0 = ti * OSM_TILE, Z0 = tj * OSM_TILE;
  const empty: Surf = { segs: new Float32Array(0), grid: new Map() };
  // 1. lines of the 3 x 3 tiles (with an embankment), densified into a graph
  const lines: OsmLine[] = [];
  for (let a = ti - 1; a <= ti + 1; a++) for (let b = tj - 1; b <= tj + 1; b++) {
    if (!tileKnown(a, b)) continue;
    const t = loadedTile(a, b);
    if (t) for (const L of t.lines) if (!L.bridge && !(L.h >= 11 && L.h <= 16) && !(L.h < 0 && L.c === 3)) lines.push(L);
  }
  if (!lines.length) return empty;
  const nodes: GNode[] = [];
  const lineNodes: number[][] = [];
  const VC = 4;
  const vhash = new Map<number, number[]>();
  const vk = (x: number, z: number): number => (Math.floor(x / VC) + 32768) * 65536 + (Math.floor(z / VC) + 32768);
  for (const L of lines) {
    const ids: number[] = [];
    const p = L.p;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / SEG));
      for (let s = 0; s < n; s++) ids.push(addNode(ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n, L));
    }
    ids.push(addNode(p[p.length - 2], p[p.length - 1], L));
    for (let k = 0; k + 1 < ids.length; k++) {
      const a = nodes[ids[k]], b = nodes[ids[k + 1]];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      a.nb.push(ids[k + 1]); a.w.push(d);
      b.nb.push(ids[k]); b.w.push(d);
    }
    lineNodes.push(ids);
  }
  function addNode(x: number, z: number, L: OsmLine): number {
    const id = nodes.length;
    const T = topAt(L, x, z);
    nodes.push({ x, z, L, T, V: T, nb: [], w: [] });
    const key = vk(x, z);
    const a = vhash.get(key);
    if (a) a.push(id); else vhash.set(key, [id]);
    return id;
  }
  // junction links: nodes of different lines within JOIN m; the END of a line (a side road meeting another road between two of its 8 m nodes)
  // links to the nearest node of any line within END_JOIN m, so the side road comes up / down to that road's level
  const isEnd = new Uint8Array(nodes.length);
  for (const ids of lineNodes) { isEnd[ids[0]] = 1; isEnd[ids[ids.length - 1]] = 1; }
  for (let id = 0; id < nodes.length; id++) {
    const q = nodes[id];
    const R = isEnd[id] ? END_JOIN : JOIN;
    const cx = Math.floor(q.x / VC), cz = Math.floor(q.z / VC);
    let bestE = -1, bdE = R;
    for (let a = cx - 2; a <= cx + 2; a++) for (let b = cz - 2; b <= cz + 2; b++) {
      const l = vhash.get((a + 32768) * 65536 + (b + 32768));
      if (!l) continue;
      for (const o of l) {
        if (o === id || nodes[o].L === q.L) continue;
        const d = Math.hypot(nodes[o].x - q.x, nodes[o].z - q.z);
        if (d <= JOIN && o > id) {
          q.nb.push(o); q.w.push(0); // a junction: both roads at one level there
          nodes[o].nb.push(id); nodes[o].w.push(0);
        } else if (isEnd[id] && d > JOIN && d < bdE) { bdE = d; bestE = o; }
      }
    }
    if (bestE >= 0 && !q.nb.some((o) => nodes[o].L !== q.L)) {
      q.nb.push(bestE); q.w.push(0);
      nodes[bestE].nb.push(id); nodes[bestE].w.push(0);
    }
  }
  const landing = new Set<number>();
  // LANDING: a side road stays level with the road it meets across that road's carriageway + 1.5 m, then ramps (no step at the asphalt edge)
  for (const ids of lineNodes) {
    for (const end of [0, ids.length - 1]) {
      const e = nodes[ids[end]];
      let other: OsmLine | null = null;
      for (const o of e.nb) if (nodes[o].L !== e.L) { const L2 = nodes[o].L; if (!other || L2.w > other.w) other = L2; }
      if (!other) continue;
      let left = other.w / 2 + 1.5 + SEG; // + one node step: the first node past the edge is level too (the graph is linear between nodes)
      const dir = end === 0 ? 1 : -1;
      for (let k = end; left > 0 && k + dir >= 0 && k + dir < ids.length; k += dir) {
        const a = nodes[ids[k]], b = nodes[ids[k + dir]];
        const ia = a.nb.indexOf(ids[k + dir]), ib = b.nb.indexOf(ids[k]);
        if (ia < 0 || ib < 0) break;
        const d = a.w[ia];
        a.w[ia] = b.w[ib] = Math.max(0, d - left);
        if (d <= left) landing.add(ids[k + dir]);
        left -= d;
      }
    }
  }
  // 2. ramps: V(n) = max(T(n), V(m) - RAMP * dist) over the graph (max-plus Dijkstra: highest value first)
  const heap: number[] = [];
  const push = (id: number): void => {
    heap.push(id);
    let c = heap.length - 1;
    while (c > 0) { const p = (c - 1) >> 1; if (nodes[heap[p]].V >= nodes[heap[c]].V) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
  };
  const pop = (): number => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1, r = l + 1;
        let m = c;
        if (l < heap.length && nodes[heap[l]].V > nodes[heap[m]].V) m = l;
        if (r < heap.length && nodes[heap[r]].V > nodes[heap[m]].V) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]]; c = m;
      }
    }
    return top;
  };
  const done = new Uint8Array(nodes.length);
  for (let id = 0; id < nodes.length; id++) push(id);
  while (heap.length) {
    const id = pop();
    if (done[id]) continue;
    done[id] = 1;
    const q = nodes[id];
    for (let k = 0; k < q.nb.length; k++) {
      const o = q.nb[k];
      if (done[o]) continue;
      const Lo = nodes[o].L;
      const hwy = (Lo.c === 0 || Lo.sl) && overpassRaise(q.x, q.z) === 0 && overpassRaise(nodes[o].x, nodes[o].z) === 0;
      const v = q.V - (hwy ? HWY_RAMP : RAMP) * q.w[k]; // highways / service lanes: long gentle grades (Roktim: smooth)
      if (v > nodes[o].V) { nodes[o].V = v; push(o); }
    }
  }
  // 3. smooth vertical curves: a few passes of [1 2 1] along each line; junction nodes (linked to another line) stay put so roads meet level
  const pinned = new Uint8Array(nodes.length);
  for (let id = 0; id < nodes.length; id++) if (landing.has(id) || nodes[id].nb.some((o) => nodes[o].L !== nodes[id].L)) pinned[id] = 1;
  for (const ids of lineNodes) {
    if (ids.length < 3) continue;
    const v = ids.map((id) => nodes[id].V);
    const L0 = nodes[ids[0]].L;
    const hwy = L0.c === 0 || !!L0.sl;
    const passes = hwy ? 30 : 4; // highways / service lanes: long smooth vertical curves (Roktim); an overpass ramp keeps its shape (pinned)
    for (const id of ids) if ((hwy && overpassRaise(nodes[id].x, nodes[id].z) > 0) || Math.hypot(nodes[id].x - 8.8, nodes[id].z + 2.16) < 100) pinned[id] = 1; // Satmatha: dead flat
    for (let pass = 0; pass < passes; pass++) {
      const w = v.slice();
      for (let k = 1; k + 1 < ids.length; k++) if (!pinned[ids[k]]) w[k] = (v[k - 1] + 2 * v[k] + v[k + 1]) / 4;
      for (let k = 0; k < v.length; k++) v[k] = w[k];
    }
    ids.forEach((id, k) => { nodes[id].V = v[k]; });
  }
  // 4. the segments that reach into this tile, in a grid
  const segs: number[] = [];
  const grid = new Map<number, number[]>();
  lines.forEach((L, li) => {
    const ids = lineNodes[li];
    const hw0 = topHalf(L);
    for (let k = 0; k + 1 < ids.length; k++) {
      const a = nodes[ids[k]], b = nodes[ids[k + 1]];
      const lift = Math.max(0, a.V - boguraDem(a.x, a.z), b.V - boguraDem(b.x, b.z));
      // Roktim's highway section: the embankment slope of a highway / service lane is 5 m wide (steeper than 1:2 where it is high)
      let side = L.real && (L.c === 0 || L.sl) ? Math.max(0.33, lift / 8) : SIDE; // gentle grass embankment (1:3 or flatter, 8 m wide at 3.5 m)
      let hw = hw0;
      if (L.div && !L.sl) {
        // a divided carriageway: flat over the 3 m gap up to the service lane (same level), so the lane lies flat (no tilt / rocking);
        // at an overpass the main lanes stand on a retaining wall above the service lane instead
        if (overpassRaise((a.x + b.x) / 2, (a.z + b.z) / 2) > 0.3) { side = 10; hw = Math.min(hw0, (L.asph ?? hw0) + 0.3); }
        else hw = hw0 + 1.2;
      }
      const reach = hw + Math.max(lift / side, COVER) + 1;
      const minx = Math.min(a.x, b.x) - reach, maxx = Math.max(a.x, b.x) + reach, minz = Math.min(a.z, b.z) - reach, maxz = Math.max(a.z, b.z) + reach;
      if (maxx < X0 || minx > X0 + OSM_TILE || maxz < Z0 || minz > Z0 + OSM_TILE) continue;
      const id = segs.length / SEGF;
      let Va = a.V, Vb = b.V;
      if (meshMode && L.c === 0 && !L.sl && !L.bridge && overpassRaise((a.x + b.x) / 2, (a.z + b.z) / 2) > 0.3) {
        Va = Math.min(Va, boguraDem(a.x, a.z) + 0.3); Vb = Math.min(Vb, boguraDem(b.x, b.z) + 0.3);
      }
      segs.push(a.x, a.z, b.x, b.z, Va, Vb, hw, reach, ownHalf(L), side);
      for (let cx = Math.floor(Math.max(minx, X0) / SC); cx <= Math.floor(Math.min(maxx, X0 + OSM_TILE - 0.01) / SC); cx++)
        for (let cz = Math.floor(Math.max(minz, Z0) / SC); cz <= Math.floor(Math.min(maxz, Z0 + OSM_TILE - 0.01) / SC); cz++) {
          const key = (cx + 32768) * 65536 + (cz + 32768);
          const l = grid.get(key);
          if (l) l.push(id); else grid.set(key, [id]);
        }
    }
  });
  return { segs: new Float32Array(segs), grid };
}
