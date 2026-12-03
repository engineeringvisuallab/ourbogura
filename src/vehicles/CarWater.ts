/**
 * Ordinary cars in water: the pure numbers (no physics engine, so they can be tested headless).
 *
 * WHY THIS FILE (2026-11-29, bug "a car that drives into water shoots up and flies far"): the first version (CAR_WATER v1.0) pushed the car with
 *  - a buoyancy force that could be 3 x the weight (net 2 g UP for as long as the car was deep), and
 *  - quadratic drag applied as an explicit FORCE with sign(v): at high speed this overshoots / chatters across zero, and any error in the force
 *    pumps energy into the body instead of taking it out.
 * Now:
 *  - drag is applied as a velocity change that can only REMOVE speed (never more than the speed there is, never more than the g limit);
 *  - buoyancy is limited to 1.8 x weight (net 0.8 g up at most);
 *  - a last guard: in water the car may not gain horizontal speed (a little for slopes / the engine) and may not rise faster than 2.5 m/s.
 */
export interface V3 { x: number; y: number; z: number }

export const CAR_WATER = {
  /** drag deceleration limits (m/s^2): forward, sideways, vertical */
  maxAF: 18,
  maxAS: 18,
  maxAV: 15,
  /** the buoyancy force never exceeds this many times the weight */
  maxBuoy: 1.8,
  /** a car in water never rises faster than this (m/s) */
  maxRise: 2.5,
  /** and gains at most this much horizontal speed per physics step (m/s) */
  maxGainPerStep: 0.4,
} as const;

/** Archimedes with the open underbody (12 %) and the closed cabin (45 %) of the car, less and less air as it floods. Force in newtons (up). */
export function buoyancyForce(m: number, g: number, L: number, W: number, dh: number, flooded: number): number {
  const low = Math.min(dh, 0.3);
  const high = Math.max(0, dh - 0.3);
  const vol = L * W * (0.12 * low + 0.45 * high) * (1 - flooded);
  return Math.min(Math.max(0, 1000 * g * vol), CAR_WATER.maxBuoy * m * g);
}

/** Removes `dv` (>= 0) from the speed `s` (a signed value): never past zero. */
function slow(s: number, k: number, cap: number, dt: number): number {
  const a = Math.min(cap, k * s * s);
  const dv = Math.min(a * dt, Math.abs(s));
  return s - Math.sign(s) * dv;
}

/**
 * Water drag on the car for one physics step. `lv` = velocity, (fx, fz) = horizontal nose direction, `dh` = submerged height (m).
 * Returns the new velocity. Quadratic drag (1000 kg/m3) on the front area, the side area and the underbody; it can only take speed away.
 */
export function waterDrag(lv: V3, fx: number, fz: number, m: number, L: number, W: number, dh: number, dt: number): V3 {
  const n = Math.hypot(fx, fz) || 1;
  const ux = fx / n;
  const uz = fz / n;
  const rx = uz;
  const rz = -ux;
  const vf = lv.x * ux + lv.z * uz;
  const vs = lv.x * rx + lv.z * rz;
  const kF = (0.5 * 1000 * 1.0 * W * dh) / m;
  const kS = (0.5 * 1000 * 1.2 * L * dh) / m;
  const kV = (0.5 * 1000 * 1.1 * L * W * 0.2) / m;
  const nf = slow(vf, kF, CAR_WATER.maxAF, dt);
  const ns = slow(vs, kS, CAR_WATER.maxAS, dt);
  const nv = slow(lv.y, kV, CAR_WATER.maxAV, dt);
  return { x: nf * ux + ns * rx, y: nv, z: nf * uz + ns * rz };
}

/**
 * Last guard: the car in water may not rise faster than maxRise and may not gain horizontal speed beyond `prevHs` + maxGainPerStep
 * (prevHs < 0 = the car has just touched the water: no reference yet). Returns the safe velocity.
 */
export function guardWaterVelocity(lv: V3, prevHs: number): V3 {
  let { x, y, z } = lv;
  const hs = Math.hypot(x, z);
  if (prevHs >= 0 && hs > prevHs + CAR_WATER.maxGainPerStep) {
    const k = (prevHs + CAR_WATER.maxGainPerStep) / hs;
    x *= k;
    z *= k;
  }
  if (y > CAR_WATER.maxRise) y = CAR_WATER.maxRise;
  return { x, y, z };
}
