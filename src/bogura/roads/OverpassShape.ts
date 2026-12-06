/**
 * OUR BOGURA overpass profile (worker-safe, pure numbers): how high the MAIN LANES stand at (x, z) over the fields along an overpass
 * (BoguraOverpassData: x, z centre, dx, dz direction, half length, ramp length, deck height). Shared by RoadLift (the road surface the cars
 * and people stand on), OsmRoadLayer (the walls and the deck collider) and BoguraRoadNet (the asphalt ribbon). The terrain MESH stays on the
 * ground under an overpass ramp (RoadLift mesh mode), so the ribbon must add this raise itself or the asphalt lies on the ground inside the walls.
 */
import { BOGURA_OVERPASSES } from './BoguraOverpassData';

/** default deck height and ramp for an overpass entry without its own numbers (Shimabari) */
export const OV_H = 8.5;
export const OV_GRADE = 0.04;
/** One overpass entry: [x, z, dx, dz, half length, ramp length, deck height]; the OSM-found ones have only 5 numbers (8.5 m, 212 m). */
export function ovRamp(o: readonly number[]): number { return o[5] ?? OV_H / OV_GRADE; }
export function ovH(o: readonly number[]): number { return o[6] ?? OV_H; }

/** Height (m) of the overpass main lanes above the fields at (x, z); 0 away from every overpass. */
export function overpassRaise(x: number, z: number): number {
  let best = 0;
  for (const o of BOGURA_OVERPASSES) {
    const half = o[4], ramp = ovRamp(o), H = ovH(o);
    const ex = x - o[0], ez = z - o[1];
    const u = Math.abs(ex * o[2] + ez * o[3]), v = Math.abs(ex * o[3] - ez * o[2]);
    if (v > 60 || u > half + 3 + ramp) continue;
    best = Math.max(best, H * (1 - Math.max(0, u - half - 3) / ramp));
  }
  return best;
}
