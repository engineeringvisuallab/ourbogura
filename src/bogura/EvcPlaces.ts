import { Config } from '../core/Config';

/**
 * EVCITY PLACES AT REAL BOGURA SPOTS (Config.bogura.evcPlace). Pure numbers, worker-safe.
 * Every EVCity site file keeps its own EVCity layout numbers; it asks here for the SHIFT (world metres) that carries its reference point
 * (the point the file was laid out round: runway centre, camp centre, mall centre ...) to the real Bogura spot.
 * EVCity map (Our Bogura off): no shift. A place that is not listed in evcPlace: the old evcShift (the bunch ~22 km west of town).
 */
type Place = { X: number; Y: number; bearingDeg?: number; block?: [number, number]; access?: number; yawDeg?: number };

export function evcPlaceOf(name: string): Place | null {
  if (!Config.bogura.enabled) return null;
  return Config.bogura.evcPlace[name] ?? null;
}

/** Shift (world x, z) for a place whose EVCity reference point is (ox, oz). */
export function evcShiftOf(name: string, ox: number, oz: number): { x: number; z: number } {
  const p = evcPlaceOf(name);
  if (!p) return { x: Config.bogura.evcShift.x, z: Config.bogura.evcShift.z };
  return { x: p.X - ox, z: -p.Y - oz };
}

/** Airport heading (AirportPlan: local +x = runway direction, world (cos h, -sin h)) from a runway bearing (deg from north); fallback = the EVCity heading. */
export function evcHeadingOf(name: string, fallback: number): number {
  const p = evcPlaceOf(name);
  if (!p || p.bearingDeg === undefined) return fallback;
  return ((90 - p.bearingDeg) * Math.PI) / 180;
}
