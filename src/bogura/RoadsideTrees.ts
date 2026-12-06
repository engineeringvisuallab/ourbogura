/**
 * OUR BOGURA ROADSIDE PLANTING (worker-safe): the trees and bushes along the roads (Roktim's street-view photos, 2026-12-04):
 *  - zila / upazila / union roads: rows of mahogany / rain trees with tal and khejur palms on both sides, thick in some stretches, thin in others,
 *    and a bushy verge (shrubs, ferns) on the embankment slope
 *  - the highways: a few trees well back from the road
 *  - the divided city roads: small trees in the median
 * Positions depend only on the road line (hashes of the point), so every chunk / worker plants the same trees.
 */
import { CITY_ROADS } from './BoguraAdmin';
import { OSM_TILE, loadedTile, oneway, parallelGap, roadNear, type OsmLine } from './OsmRoads';
import { TreeKind } from '../vegetation/TreeTypes';

export interface RoadsideTree { kind: number; x: number; z: number; scale: number; yaw: number; tint: number; shrub: boolean }

function h01(i: number, j: number, s: number): number {
  let h = (i * 374761393 + j * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(z);
  let fx = x - i, fz = z - j;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = h01(i, j, 7), b = h01(i + 1, j, 7), c = h01(i, j + 1, 7), d = h01(i + 1, j + 1, 7);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}

interface Rule { step: number; chance: number; off: [number, number]; shrub: number }
function ruleOf(L: OsmLine): Rule | null {
  if (L.bridge || L.surf || L.fly) return null;
  if (L.town) return null; // town streets: houses and shops, no planted rows
  if (L.c === 0) return { step: 16, chance: 0.28, off: [5, 9], shrub: 0.25 };
  if (L.h === 3 || L.h === 4 || L.c === 1) return { step: 10, chance: 0.62, off: [2.6, 4.5], shrub: 0.55 };
  if (L.h === 5) return { step: 9, chance: 0.7, off: [2.2, 3.8], shrub: 0.6 };
  return { step: 11, chance: 0.35, off: [2.0, 3.5], shrub: 0.35 };
}

function kindPick(r: number, highway: boolean): { kind: number; scale: number } {
  if (r < 0.1) return { kind: TreeKind.palmyra, scale: 1.1 + r * 4 };
  if (r < 0.2) return { kind: TreeKind.datePalm, scale: 1.0 + (r - 0.1) * 4 };
  if (r < 0.26) return { kind: TreeKind.coconut, scale: 1.1 };
  if (highway && r < 0.45) return { kind: TreeKind.koroi, scale: 0.75 + (r - 0.26) * 2 };
  if (r < 0.34) return { kind: TreeKind.krishnachura, scale: 0.9 };
  if (r < 0.62) return { kind: TreeKind.slender, scale: 1.0 + (r - 0.34) * 2 }; // mahogany: tall and slim
  if (r < 0.8) return { kind: TreeKind.vase, scale: 0.95 + (r - 0.62) * 2 };
  return { kind: TreeKind.broadleaf, scale: 0.9 + (r - 0.8) * 2 }; // mango / jackfruit / rain tree
}

/** Every roadside tree / bush whose foot lies in [x0, x0 + S) x [z0, z0 + S), from the loaded road tiles. */
export function roadsideTrees(x0: number, z0: number, S: number, withShrubs: boolean): RoadsideTree[] {
  const out: RoadsideTree[] = [];
  const x1 = x0 + S, z1 = z0 + S, M = 12;
  const ti0 = Math.floor((x0 - 400) / OSM_TILE), ti1 = Math.floor((x1 + 400) / OSM_TILE);
  const tj0 = Math.floor((z0 - 400) / OSM_TILE), tj1 = Math.floor((z1 + 400) / OSM_TILE);
  for (let ti = ti0; ti <= ti1; ti++) for (let tj = tj0; tj <= tj1; tj++) {
    const t = loadedTile(ti, tj);
    if (!t) continue;
    for (const L of t.lines) {
      const p = L.p;
      const city = L.c === 0 && L.name !== null && CITY_ROADS.has(L.name) && oneway(L) !== 0;
      const rule = city ? null : ruleOf(L);
      if (!rule && !city) continue;
      const hw = L.w / 2;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
        if (Math.max(ax, bx) < x0 - M - 12 || Math.min(ax, bx) > x1 + M + 12 || Math.max(az, bz) < z0 - M - 12 || Math.min(az, bz) > z1 + M + 12) continue;
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1) continue;
        const tx = (bx - ax) / len, tz = (bz - az) / len;
        if (city) {
          // median trees: from the carriageway that "wins" (the same rule as the kerbs in OsmRoadLayer), every ~7 m
          for (let s = 3; s < len; s += 7) {
            const x = ax + tx * s, z = az + tz * s;
            for (const side of [1, -1]) {
              const g = parallelGap(L, x, z, tx, tz, side);
              if (!g || g.d < 2 * hw + 1.6) continue;
              const win = L.p[0] < g.L.p[0] || (L.p[0] === g.L.p[0] && L.p[1] < g.L.p[1]);
              if (!win) continue;
              const nx = -tz * side * (g.d / 2), nz = tx * side * (g.d / 2);
              const X = x + nx, Z = z + nz;
              if (X < x0 || X >= x1 || Z < z0 || Z >= z1) continue;
              const r = h01(Math.round(X), Math.round(Z), 31);
              out.push({ kind: r < 0.3 ? TreeKind.krishnachura : TreeKind.slender, x: X, z: Z, scale: 0.45 + r * 0.25, yaw: r * 6.28, tint: 0.9 + r * 0.2, shrub: false });
              if (withShrubs) out.push({ kind: TreeKind.shrub, x: X + tx * 3.5, z: Z + tz * 3.5, scale: 0.5 + r * 0.2, yaw: r * 17, tint: 0.95, shrub: true });
            }
          }
          continue;
        }
        const R = rule!;
        // Roktim's highway photo: small shrubs (oleander) in the narrow median of a real divided highway, one row each side of the centre guardrail, from the "winning" carriageway
        if (withShrubs && L.real === true && L.div === true && L.c === 0 && !L.town) {
          for (let s = 2; s < len; s += 6) {
            const x = ax + tx * s, z = az + tz * s;
            for (const side of [1, -1]) {
              const g = parallelGap(L, x, z, tx, tz, side);
              if (!g || g.d / 2 - hw < 1.2) continue;
              const win = L.p[0] < g.L.p[0] || (L.p[0] === g.L.p[0] && L.p[1] < g.L.p[1]);
              if (!win) continue;
              for (const q of [-0.55, 0.55]) {
                const X = x - tz * side * (g.d / 2 + q) + tx * (q > 0 ? 3 : 0), Z = z + tx * side * (g.d / 2 + q) + tz * (q > 0 ? 3 : 0);
                if (X < x0 || X >= x1 || Z < z0 || Z >= z1) continue;
                const r = h01(Math.round(X), Math.round(Z), 37);
                out.push({ kind: TreeKind.shrub, x: X, z: Z, scale: 0.4 + r * 0.2, yaw: r * 20, tint: 0.9 + r * 0.15, shrub: true });
              }
            }
          }
        }
        // the walk starts at a multiple of `step` along the world (stable for every chunk)
        for (let s = 0; s < len; s += R.step) {
          const x = ax + tx * s, z = az + tz * s;
          const dens = vnoise(x / 420 + 3.3, z / 420 - 8.1); // thick and thin stretches
          for (const side of [1, -1]) {
            const r = h01(Math.round(x * 2), Math.round(z * 2), side > 0 ? 11 : 13);
            const r2 = h01(Math.round(x * 2), Math.round(z * 2), side > 0 ? 17 : 19);
            const nx = -tz * side, nz = tx * side;
            if (L.c === 0 && parallelGap(L, x, z, tx, tz, side)) continue; // a divided highway: nothing between the carriageways
            if (L.sl && roadNear(x - tz * side * 10.5, z + tx * side * 10.5, 3)?.c === 0) continue; // a service lane: trees only on its outer side
            const chance = R.chance * (0.25 + 1.2 * dens);
            if (r < chance) {
              const off = hw + R.off[0] + (R.off[1] - R.off[0]) * r2;
              const X = x + nx * off + tx * (r2 - 0.5) * R.step * 0.5, Z = z + nz * off + tz * (r2 - 0.5) * R.step * 0.5;
              if (X >= x0 && X < x1 && Z >= z0 && Z < z1) {
                const kp = kindPick(r2, L.c === 0);
                out.push({ kind: kp.kind, x: X, z: Z, scale: kp.scale, yaw: r * 40, tint: 0.85 + r2 * 0.3, shrub: false });
              }
            }
            if (!withShrubs) continue;
            // bushy verge: 2 bushes per step on the embankment slope
            for (let q = 0; q < 2; q++) {
              const rs = h01(Math.round(x * 3) + q * 7, Math.round(z * 3), side > 0 ? 23 : 29);
              if (rs > R.shrub * (0.4 + dens)) continue;
              const off = hw + 1.1 + rs * 1.6;
              const along = (q + rs) * R.step * 0.5;
              const X = x + nx * off + tx * along, Z = z + nz * off + tz * along;
              if (X < x0 || X >= x1 || Z < z0 || Z >= z1) continue;
              out.push({ kind: rs < 0.15 ? TreeKind.fern : TreeKind.shrub, x: X, z: Z, scale: 0.45 + rs * 0.5, yaw: rs * 50, tint: 0.85 + rs * 0.3, shrub: true });
            }
          }
        }
      }
    }
  }
  return out;
}
