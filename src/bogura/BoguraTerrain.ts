/**
 * OUR BOGURA terrain: the real ground of Bogura district (Copernicus GLO-90, 125 m) and the district boundary (signed distance, 250 m). Data: BoguraTerrainData.ts (tools/make_bogura_terrain.py). Pure functions (water: src/bogura/water), the same in
 * every worker, chunk and collider. Game grid: x = UTM45N easting - 740000, z = 2746000 - northing.
 */
import { AUX_GRID, DEM_B64, DEM_GRID, SDF_B64 } from './BoguraTerrainData';
import { BOGURA_OVERPASSES } from './roads/BoguraOverpassData';

function decode(b64: string): Uint8Array {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

const DEM = decode(DEM_B64);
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
function demRaw(x: number, z: number): number {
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

// ---------- OVERPASS PAD (Roktim 2026-12-06: "overpass a terrain o flat na ... bridge and embankment smooth vabe mile nai")
// The ground along every overpass (ramps + deck + 30 m, 45 m each side of the highway, then a 80 m fade) is ONE flat level: the DEM at the overpass
// centre. So the ramp, the deck, the walls, the road below and the concrete under the bridge all stand on the same plane. Every user of boguraDem
// (terrain, road lift, area pads, trees, buildings) sees it, and TerrainGenerator drops the micro relief there too (overpassPadWeight).
const PAD_CORE_U = 30, PAD_CORE_V = 45, PAD_FADE = 80;
const padH0: number[] = [];
const sm = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** 0..1: how much (x, z) lies on an overpass pad (1 = dead flat); [pad weight, pad level] of the strongest one in `PAD`. */
const PAD = { w: 0, h: 0 };
function padAt(x: number, z: number): void {
  PAD.w = 0; PAD.h = 0;
  for (let i = 0; i < BOGURA_OVERPASSES.length; i++) {
    const o = BOGURA_OVERPASSES[i];
    const ex = x - o[0], ez = z - o[1];
    const reach = o[4] + 3 + (o[5] ?? 212.5) + PAD_CORE_U + PAD_FADE;
    if (Math.abs(ex) > reach || Math.abs(ez) > reach) continue;
    const u = Math.abs(ex * o[2] + ez * o[3]), v = Math.abs(ex * o[3] - ez * o[2]);
    const U = o[4] + 3 + (o[5] ?? 212.5) + PAD_CORE_U;
    const w = (1 - sm(U, U + PAD_FADE, u)) * (1 - sm(PAD_CORE_V, PAD_CORE_V + PAD_FADE, v));
    if (w <= 0) continue;
    if (padH0[i] === undefined) padH0[i] = demRaw(o[0], o[1]);
    if (w > PAD.w) { PAD.w = w; PAD.h = padH0[i]; }
  }
}
/** 0..1 weight of the overpass pad at (x, z) (TerrainGenerator scales its micro relief by 1 - this). */
export function overpassPadWeight(x: number, z: number): number { padAt(x, z); return PAD.w; }
/** Ground height (m above sea) of the real DEM, Catmull-Rom bicubic (smooth, no 125 m facets), flattened on the overpass pads. */
export function boguraDem(x: number, z: number): number {
  const h = demRaw(x, z);
  padAt(x, z);
  return PAD.w > 0 ? h + (PAD.h - h) * PAD.w : h;
}

/** Metres inside (+) / outside (-) the Bogura district boundary (about 50 m accurate, saturates at +-2.5 km). */
export function boguraInside(x: number, z: number): number {
  return (bil(SDF, AUX_GRID, x, z) - 128) * AUX_GRID.sdfStep;
}

/** The whole data box (the terrain exists here; the player stays inside the district boundary). */
export const BOGURA_BOX = { x0: DEM_GRID.x0, z0: DEM_GRID.z0, x1: DEM_GRID.x0 + DEM_GRID.cols * DEM_GRID.cell, z1: DEM_GRID.z0 + DEM_GRID.rows * DEM_GRID.cell } as const;
