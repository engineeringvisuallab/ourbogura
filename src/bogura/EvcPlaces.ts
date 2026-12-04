import { Config } from '../core/Config';

/**
 * EVCITY PLACES AT REAL BOGURA SPOTS (EVC_PLACES below). Pure numbers, worker-safe.
 * Every EVCity site file keeps its own EVCity layout numbers; it asks here for the SHIFT (world metres) that carries its reference point
 * (the point the file was laid out round: runway centre, camp centre, mall centre ...) to the real Bogura spot.
 * EVCity map (Our Bogura off): no shift. A place that is not listed in evcPlace: the old evcShift (the bunch ~22 km west of town).
 */
type Place = { X: number; Y: number; bearingDeg?: number; block?: [number, number]; access?: number; yawDeg?: number };

/**
 * The places (2026-12-04, Roktim: "evcity er je sob jinis cilo ... jaigamoto bosano"). Map X / Y (Y = north), metres from Satmatha.
 * Kept HERE (not in Config.ts) so a newer Config.ts from another update can never drop them.
 *  - airport:   runway centre + runway bearing (deg from north): Bogura Airport / BAF Bogura, Erulia, runway 12/30.
 *               `block` = local x range (m, along the runway) of the terminal side (T-shaped fence + pad); `access` = entrance road length (m).
 *  - airportMil: the second (military) airport: open land west of Majhira cantonment.
 *  - army: Majhira cantonment.  mall: south-east of Banani mor.  library: beside Edward Park.  thana: Police Lines, gate yaw in deg.
 */
export const EVC_PLACES: Record<string, Place> = {
  airport: { X: -5724, Y: 1967, bearingDeg: 120.4, block: [-500, 260], access: 330 },
  airportMil: { X: 317, Y: -10390, bearingDeg: 270 },
  army: { X: 1817, Y: -9790 },
  mall: { X: 1884, Y: -4129 },
  library: { X: -232, Y: -165 },
  thana: { X: 800, Y: -2800, yawDeg: 0 },
};

export function evcPlaceOf(name: string): Place | null {
  if (!Config.bogura.enabled) return null;
  return EVC_PLACES[name] ?? null;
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
