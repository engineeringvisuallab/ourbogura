/**
 * OUR BOGURA real areas: the pure (worker-safe) part. Each area is a level pad (the paved junction sits on it) that blends into the real ground
 * over `BLEND` m outside its circle. Used by TerrainGenerator.sample() (every chunk, worker and collider sees the same pad) and by the OSM road
 * layer (roads are cut where an area draws its own surface).
 */
import { boguraDem } from '../BoguraTerrain';
import { AREAS, type AreaSpec } from './AreaData';

export { AREAS };
export type { AreaSpec };

const BLEND = 70;
/** A real area (junction) stands this much above the natural ground, like the raised highways meeting there (RoadLift.ts). */
const AREA_LIFT = 1.0;
const H = new Map<string, number>();

/** Pad height (m) of an area: the real ground at its centre. */
export function areaHeight(a: AreaSpec): number {
  let h = H.get(a.id);
  if (h === undefined) {
    h = boguraDem(a.cx, a.cz) + AREA_LIFT; // the junction sits up on the raised main roads
    H.set(a.id, h);
  }
  return h;
}

/** SATMATHA (Roktim): the mor and 100 m around it are dead flat, ground and roads, at the town street level; blends out over 60 m more. */
const SAT_X = 8.8, SAT_Z = -2.16, SAT_R = 100, SAT_BLEND = 60;
let satH = NaN;
export function satmathaPad(x: number, z: number, h: number): number {
  const dx = x - SAT_X, dz = z - SAT_Z, r2 = dx * dx + dz * dz;
  if (r2 > (SAT_R + SAT_BLEND) * (SAT_R + SAT_BLEND)) return h;
  if (Number.isNaN(satH)) satH = boguraDem(SAT_X, SAT_Z) + 0.35;
  const r = Math.sqrt(r2), t = r <= SAT_R ? 0 : (r - SAT_R) / SAT_BLEND, s = t * t * (3 - 2 * t);
  return satH * (1 - s) + h * s;
}

/** Levels `h` on the area pads (returns the new height). */
export function areaPad(x: number, z: number, h: number): number {
  h = satmathaPad(x, z, h);
  for (const a of AREAS) {
    const dx = x - a.cx, dz = z - a.cz;
    const r2 = dx * dx + dz * dz, R = a.radius + 4;
    if (r2 > (R + BLEND) * (R + BLEND)) continue;
    const r = Math.sqrt(r2);
    const t = r <= R ? 0 : (r - R) / BLEND;
    const s = t * t * (3 - 2 * t);
    h = areaHeight(a) * (1 - s) + h * s;
  }
  return h;
}

/** The area whose drawn surface covers (x, z), with a margin (m), or null. */
export function areaAt(x: number, z: number, margin = 0): AreaSpec | null {
  for (const a of AREAS) {
    const dx = x - a.cx, dz = z - a.cz, R = a.radius - margin;
    if (dx * dx + dz * dz < R * R) return a;
  }
  return null;
}

/** Point in polygon (even-odd). */
export function inPoly(p: [number, number][], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** True on the paved surface (or an island) of a real area. */
export function areaPaved(x: number, z: number): boolean {
  const a = areaAt(x, z);
  if (!a) return false;
  for (let i = 0; i < a.paved.length; i++) {
    if (!inPoly(a.paved[i], x, z)) continue;
    for (const h of a.holes[i] ?? []) if (inPoly(h, x, z)) return false;
    return true;
  }
  return false;
}
