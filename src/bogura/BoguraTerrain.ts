/**
 * OUR BOGURA terrain: the real ground of Bogura district (Copernicus GLO-90, 125 m), the big rivers (Jamuna, Bangali: Major_River, 250 m)
 * and the district boundary (signed distance, 250 m). Data: BoguraTerrainData.ts (tools/make_bogura_terrain.py). Pure functions, the same in
 * every worker, chunk and collider. Game grid: x = UTM45N easting - 740000, z = 2746000 - northing.
 */
import { AUX_GRID, DEM_B64, DEM_GRID, RIVER_B64, SDF_B64 } from './BoguraTerrainData';

function decode(b64: string): Uint8Array {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

const DEM = decode(DEM_B64);
const RIV = decode(RIVER_B64);
const SDF = decode(SDF_B64);

function bil(d: Uint8Array, g: { x0: number; z0: number; cell: number; cols: number; rows: number }, x: number, z: number): number {
  let u = (x - g.x0) / g.cell - 0.5, v = (z - g.z0) / g.cell - 0.5;
  const um = g.cols - 1.001, vm = g.rows - 1.001;
  u = u < 0 ? 0 : u > um ? um : u;
  v = v < 0 ? 0 : v > vm ? vm : v;
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const o = j * g.cols + i;
  const p = d[o], q = d[o + 1], r = d[o + g.cols], s = d[o + g.cols + 1];
  return (p + (q - p) * fu) * (1 - fv) + (r + (s - r) * fu) * fv;
}

function demAt(i: number, j: number): number {
  const g = DEM_GRID;
  i = i < 0 ? 0 : i >= g.cols ? g.cols - 1 : i;
  j = j < 0 ? 0 : j >= g.rows ? g.rows - 1 : j;
  return DEM[j * g.cols + i] * g.step;
}

/** Ground height (m above sea) of the real DEM, Catmull-Rom bicubic (smooth, no 125 m facets). */
export function boguraDem(x: number, z: number): number {
  const g = DEM_GRID;
  const u = (x - g.x0) / g.cell - 0.5, v = (z - g.z0) / g.cell - 0.5;
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const u2 = fu * fu, u3 = u2 * fu, v2 = fv * fv, v3 = v2 * fv;
  const a = [0.5 * (-u3 + 2 * u2 - fu), 0.5 * (3 * u3 - 5 * u2 + 2), 0.5 * (-3 * u3 + 4 * u2 + fu), 0.5 * (u3 - u2)];
  const b = [0.5 * (-v3 + 2 * v2 - fv), 0.5 * (3 * v3 - 5 * v2 + 2), 0.5 * (-3 * v3 + 4 * v2 + fv), 0.5 * (v3 - v2)];
  let r = 0;
  for (let k = 0; k < 4; k++) {
    const jj = j - 1 + k;
    r += b[k] * (a[0] * demAt(i - 1, jj) + a[1] * demAt(i, jj) + a[2] * demAt(i + 1, jj) + a[3] * demAt(i + 2, jj));
  }
  return r;
}

/** 0..1 big-river water coverage. */
export function boguraRiver(x: number, z: number): number {
  return bil(RIV, AUX_GRID, x, z) / 255;
}

/** Metres inside (+) / outside (-) the Bogura district boundary (about 50 m accurate, saturates at +-2.5 km). */
export function boguraInside(x: number, z: number): number {
  return (bil(SDF, AUX_GRID, x, z) - 128) * AUX_GRID.sdfStep;
}

/** The whole data box (the terrain exists here; the player stays inside the district boundary). */
export const BOGURA_BOX = { x0: DEM_GRID.x0, z0: DEM_GRID.z0, x1: DEM_GRID.x0 + DEM_GRID.cols * DEM_GRID.cell, z1: DEM_GRID.z0 + DEM_GRID.rows * DEM_GRID.cell } as const;
