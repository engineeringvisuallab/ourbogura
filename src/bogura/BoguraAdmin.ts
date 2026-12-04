/**
 * OUR BOGURA admin areas + geography helpers (from Bogura_v0_1, tools/make_bogura_admin.py): the thana (upazila) and union of a point
 * (simplified polygons, good to ~100 m: a label, not a gameplay border), the place list for the 0-key travel box, and world -> latitude / longitude.
 * Pure functions.
 */
import { PLACES, THANA_REGIONS, UNION_REGIONS } from './BoguraAdminData';
import { BOGURA_ORIGIN_UTM45 } from './BoguraTerrainData';

interface Part { minX: number; maxX: number; minZ: number; maxZ: number; rings: Float64Array[] }

class Regions {
  private parts: { name: string; part: Part }[] = [];
  constructor(f: { names: string[]; polys: number[][][][] }) {
    f.polys.forEach((parts, ni) => {
      for (const rings of parts) {
        const rs = rings.map((r) => {
          const a = Float64Array.from(r);
          for (let i = 2; i < a.length; i++) a[i] += a[i - 2];
          return a;
        });
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        const ex = rs[0];
        for (let i = 0; i < ex.length; i += 2) { minX = Math.min(minX, ex[i]); maxX = Math.max(maxX, ex[i]); minZ = Math.min(minZ, ex[i + 1]); maxZ = Math.max(maxZ, ex[i + 1]); }
        this.parts.push({ name: f.names[ni], part: { minX, maxX, minZ, maxZ, rings: rs } });
      }
    });
  }
  private static inRing(r: Float64Array, x: number, z: number): boolean {
    let inside = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }
  at(x: number, z: number): string | null {
    for (const { name, part } of this.parts) {
      if (x < part.minX || x > part.maxX || z < part.minZ || z > part.maxZ) continue;
      if (!Regions.inRing(part.rings[0], x, z)) continue;
      let hole = false;
      for (let k = 1; k < part.rings.length && !hole; k++) hole = Regions.inRing(part.rings[k], x, z);
      if (!hole) return name;
    }
    return null;
  }
}

let thanas: Regions | null = null;
let unions: Regions | null = null;
const NOT_A_UNION = /ward|paurashava|pourashava|cantonment|city corporation/i;

/** Union and thana lines ("Gokul Union", "Bogra Sadar Thana") of world (x, z); empty outside the district. */
export function adminLines(x: number, z: number): string[] {
  thanas ??= new Regions(THANA_REGIONS);
  unions ??= new Regions(UNION_REGIONS);
  const u = unions.at(x, z), t = thanas.at(x, z);
  const out: string[] = [];
  if (u) out.push(NOT_A_UNION.test(u) ? u : `${u} Union`);
  if (t) out.push(`${t} Thana`);
  return out;
}

export interface AdminPlace { name: string; x: number; z: number }
/** The 12 thanas (sorted by name; `index` = position in PLACES.thanas), centres in world metres. */
export function thanaList(): (AdminPlace & { index: number })[] {
  return PLACES.thanas.map(([name, x, z], index) => ({ name, x, z, index })).sort((a, b) => a.name.localeCompare(b.name));
}
/** The unions of a thana (by its index in PLACES.thanas), sorted by name. */
export function unionsOf(thana: number): AdminPlace[] {
  return PLACES.unions.filter((u) => u[1] === thana).map(([name, , x, z]) => ({ name, x, z })).sort((a, b) => a.name.localeCompare(b.name));
}

/** World (x, z) -> latitude / longitude (degrees, WGS84) through UTM zone 45N. */
export function worldToLatLon(x: number, z: number): { lat: number; lon: number } {
  const E = x + BOGURA_ORIGIN_UTM45.e, N = BOGURA_ORIGIN_UTM45.n - z;
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const xx = E - 500000, M = N / k0;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 * e1) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const C1 = ep2 * Math.cos(p1) ** 2, T1 = Math.tan(p1) ** 2;
  const N1 = a / Math.sqrt(1 - e2 * Math.sin(p1) ** 2), R1 = (a * (1 - e2)) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5;
  const D = xx / (N1 * k0);
  const lat = p1 - ((N1 * Math.tan(p1)) / R1) * ((D * D) / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6) / 720);
  const lon = (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5) / 120) / Math.cos(p1);
  return { lat: (lat * 180) / Math.PI, lon: 87 + (lon * 180) / Math.PI };
}

export function formatLatLon(p: { lat: number; lon: number }): string {
  return `${p.lat.toFixed(5)}° N   ${p.lon.toFixed(5)}° E`;
}

/**
 * TOWN ground (2026-12-04, roads look like the town streets, not raised): any Paurashava (municipality) of the district, and greater Bogura town
 * (an ellipse from Banani mor in the south to Matidali in the north, ~6 km x 9.6 km round Satmatha).
 */
export function townAt(x: number, z: number): boolean {
  const ex = x / 3000, ez = (z + 400) / 4800;
  if (ex * ex + ez * ez < 1) return true;
  unions ??= new Regions(UNION_REGIONS);
  const u = unions.at(x, z);
  return u !== null && /paurashava|pourashava/i.test(u);
}

/** The divided city roads of Bogura (Banani - Satmatha - Matidali, College Road, Santahar Road): red / white median, trees in it, footpaths. */
export const CITY_ROADS: ReadonlySet<string> = new Set(['Sherpur Road', 'Rangpur Road', 'College Road', 'Shantahar Road']);
