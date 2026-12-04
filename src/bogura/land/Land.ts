/**
 * OUR BOGURA real land (worker-safe, no three.js): the land patches read from satellite screenshots (tools/make_bogura_land.py).
 *  - landAt(x, z): the class of the 2 m cell (-1 = outside every patch, 0 = inside but left to the terrain)
 *  - onHouse(x, z, margin): on a house footprint (+ margin)
 *  - LAND_HOUSES / LOCAL_ROADS for the renderer and the road tiles
 */
import { LAND_PATCHES } from './LandData';

export const Land = { None: 0, Tree: 1, Field: 2, Mustard: 3, Pond: 4, Built: 5, Bare: 6 } as const;

export interface LandPatch { id: string; x0: number; z0: number; cell: number; nx: number; nz: number; cls: Uint8Array }
export interface LandHouse { x: number; z: number; L: number; D: number; yaw: number; kind: number; c: number; s: number }
/** A road drawn by hand (KML): width (m), surface (bfs, hbb, asphalt, rcc, earth), class (highway, primary, secondary, tertiary, village). */
export interface LocalRoad { w: number; surf: string; cls?: string; p: number[] }

function decode(rle: string, n: number): Uint8Array {
  const out = new Uint8Array(n);
  let i = 0, o = 0;
  while (i < rle.length && o < n) {
    const c = rle.charCodeAt(i++) - 65;
    let k = 0;
    while (i < rle.length) {
      const d = rle.charCodeAt(i) - 48;
      if (d < 0 || d > 9) break;
      k = k * 10 + d;
      i++;
    }
    const run = k || 1;
    out.fill(c, o, Math.min(n, o + run));
    o += run;
  }
  return out;
}

let patches: LandPatch[] | null = null;
function getPatches(): LandPatch[] {
  return (patches ??= LAND_PATCHES.map((p) => ({ id: p.id, x0: p.x0, z0: p.z0, cell: p.cell, nx: p.nx, nz: p.nz, cls: decode(p.rle, p.nx * p.nz) })));
}

export function landPatches(): readonly LandPatch[] { return getPatches(); }

/** Land class of the cell at (x, z): -1 outside every patch. */
export function landAt(x: number, z: number): number {
  for (const p of getPatches()) {
    const i = Math.floor((x - p.x0) / p.cell), j = Math.floor((z - p.z0) / p.cell);
    if (i < 0 || j < 0 || i >= p.nx || j >= p.nz) continue;
    return p.cls[j * p.nx + i];
  }
  return -1;
}

/** Inside a patch box (with a margin, m)? */
export function inLandPatch(x: number, z: number, margin = 0): boolean {
  for (const p of getPatches()) if (x >= p.x0 - margin && z >= p.z0 - margin && x <= p.x0 + p.nx * p.cell + margin && z <= p.z0 + p.nz * p.cell + margin) return true;
  return false;
}

export const LAND_HOUSES: readonly LandHouse[] = LAND_PATCHES.flatMap((p) => {
  const out: LandHouse[] = [];
  const h = p.houses;
  for (let k = 0; k + 5 < h.length; k += 6) out.push({ x: h[k], z: h[k + 1], L: h[k + 2], D: h[k + 3], yaw: h[k + 4], kind: h[k + 5], c: Math.cos(h[k + 4]), s: Math.sin(h[k + 4]) });
  return out;
});

export const LOCAL_ROADS: readonly LocalRoad[] = LAND_PATCHES.flatMap((p) => p.roads);

const HCELL = 32;
let hgrid: Map<number, LandHouse[]> | null = null;
const hkey = (i: number, j: number): number => (i + 32768) * 65536 + (j + 32768);
function houseGrid(): Map<number, LandHouse[]> {
  if (hgrid) return hgrid;
  hgrid = new Map();
  for (const q of LAND_HOUSES) {
    const r = Math.hypot(q.L, q.D) / 2 + 4;
    for (let i = Math.floor((q.x - r) / HCELL); i <= Math.floor((q.x + r) / HCELL); i++)
      for (let j = Math.floor((q.z - r) / HCELL); j <= Math.floor((q.z + r) / HCELL); j++) {
        const k = hkey(i, j);
        const l = hgrid.get(k);
        if (l) l.push(q); else hgrid.set(k, [q]);
      }
  }
  return hgrid;
}

/** On a house footprint (+ margin, at most 4 m)? */
export function onHouse(x: number, z: number, margin = 0): boolean {
  if (LAND_HOUSES.length === 0) return false;
  const l = houseGrid().get(hkey(Math.floor(x / HCELL), Math.floor(z / HCELL)));
  if (!l) return false;
  for (const q of l) {
    const dx = x - q.x, dz = z - q.z;
    const u = dx * q.c + dz * q.s, t = -dx * q.s + dz * q.c;
    if (Math.abs(u) <= q.L / 2 + margin && Math.abs(t) <= q.D / 2 + margin) return true;
  }
  return false;
}

/** Vegetation blocked here by the real land (houses, ponds)? */
export function landBlocked(x: number, z: number, margin = 1.2): boolean {
  const c = landAt(x, z);
  if (c < 0) return false;
  return c === Land.Pond || onHouse(x, z, margin);
}
