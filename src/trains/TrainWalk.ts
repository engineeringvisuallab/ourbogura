import { CONSIST } from './TrainConfig';
import { AISLE_EYE, INSIDE } from './TrainMesh';

/**
 * WALKING INSIDE A TRAIN (2026-12-08, Roktim: "train er vitore uthe hata jabe"): pure geometry, no three.js.
 * The passenger stands in a car at (along, lat) of the CAR frame (along = model +x = the nose axis, lat = model +z, origin = middle of the car).
 * W A S D walk the aisle; through the inter-car doors (gangways) into the next coach; through the partition door into the driver's cab.
 * The walls, the seats and the machine room are kept out by simple per-car limits (the aisle, the door vestibules, the cab).
 */
export interface WalkSpot {
  /** PHYSICAL car index (0 = the loco as built). */
  car: number;
  along: number;
  lat: number;
}

/** Eye height above the rail head of a standing passenger. */
export const WALK_EYE_Y = AISLE_EYE.y;

const half = (car: number): number => CONSIST[car].length / 2;

/** Is there a gangway (inter-car door) at the +x (end = 1) / -x (end = -1) end of a car? Coaches both ends, the driving trailer only behind (its nose is +x), the loco none. */
function gangway(car: number, end: 1 | -1): boolean {
  const k = CONSIST[car].kind;
  if (k === 'coach') return true;
  if (k === 'cab') return end === -1;
  return false;
}

/** Which way (+1 = +x, -1 = -x) car `car` faces the FRONT of the consist (car 0), whatever the running direction. */
const toward0 = (car: number): 1 | -1 => (CONSIST[car].flip ? -1 : 1);

/** Doors (x) of each car kind (the door vestibule is wider than the aisle). */
const DOORS: Record<string, number[]> = { coach: [-9.0, 9.0], cab: [-9.0, 6.9], loco: [] };

/** How far from the car axis the passenger may stand at `along`. */
export function latLimit(car: number, along: number): number {
  const k = CONSIST[car].kind;
  const h = half(car);
  if (k === 'loco') return Math.abs(along) > h - INSIDE.cabLen + 0.05 ? 1.1 : 0.22; // cabs at both ends, a narrow walkway past the machines
  if (k === 'cab' && along > 8.05) return 1.1; // driver's cab
  for (const d of DOORS[k]) if (Math.abs(along - d) < 0.55) return 1.25;
  return 0.5;
}

/** Along-limits of a car (inside the end walls / noses). */
export function alongLimits(car: number): [number, number] {
  const k = CONSIST[car].kind, h = half(car);
  if (k === 'loco') return [-h + 0.9, h - 0.9];
  if (k === 'cab') return [-h + 0.35, h - 0.95];
  return [-h + 0.35, h - 0.35];
}

/** Where a passenger who boards car `car` stands: in the aisle near the middle of the car. */
export function boardSpot(car: number): WalkSpot {
  const k = CONSIST[car].kind;
  if (k === 'loco') return { car, along: half(car) - 1.8, lat: 0 };
  return { car, along: k === 'cab' ? -7.0 : -7.6, lat: 0 };
}

/** Driver's place in the leading cab of a train (physical car `car`, 'loco' or 'cab' kind). */
export function cabSpot(car: number): WalkSpot {
  const toFront = toward0(car);
  const nose = CONSIST[car].kind === 'loco' ? toFront * (half(car) - 2.25) : half(car) - 2.25;
  return { car, along: nose, lat: 0 };
}

/**
 * Move the passenger by (dAlong, dLat) in the frame of the car they stand in. Crossing an end with a gangway puts them into the next car
 * (the lateral axis flips when the two cars face different ways). Returns the same object.
 */
export function walk(p: WalkSpot, dAlong: number, dLat: number): WalkSpot {
  const [a0, a1] = alongLimits(p.car);
  let along = p.along + dAlong;
  let lat = p.lat + dLat;
  // a wall in the way (seat backs beside the aisle, the cab partition, the machines): the narrower place ahead is entered only near the middle
  if (Math.abs(lat) > latLimit(p.car, along) + 0.05) along = p.along;
  lat = Math.max(-latLimit(p.car, along), Math.min(latLimit(p.car, along), lat));
  if (along > a1 || along < a0) {
    const end: 1 | -1 = along > a1 ? 1 : -1;
    const j = end === toward0(p.car) ? p.car - 1 : p.car + 1;
    if (j >= 0 && j < CONSIST.length && gangway(p.car, end) && Math.abs(lat) < 0.55) {
      // into the next car through its end that faces this one
      const jEnd: 1 | -1 = j < p.car ? (-toward0(j) as 1 | -1) : toward0(j);
      const over = Math.abs(along - (end > 0 ? a1 : a0));
      const [b0, b1] = alongLimits(j);
      if (gangway(j, jEnd)) {
        const flip = toward0(j) !== toward0(p.car);
        p.car = j;
        p.along = jEnd > 0 ? b1 - over : b0 + over;
        p.lat = flip ? -lat : lat;
        return p;
      }
    }
    along = Math.max(a0, Math.min(a1, along));
  }
  p.along = along;
  p.lat = lat;
  return p;
}
