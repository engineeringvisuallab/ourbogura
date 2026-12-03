// RING U-TURN, STEP 6 (2026-11-29): the AI side of the lane-drop units of the 8-lane ring M8. PURE maths (no three.js): the car-centre path of the two U-turns in world coordinates, the AI numbers of a unit and the speed ramp before the turn.
// Used by traffic/RoadGraph.ts (GraphUnit.ring) and traffic/Route.ts (unitAhead / unitTurn). The R4 unit code path is unchanged: a unit without `ring` behaves as before.
import { RU, RU_L1_C, RU_XC } from './RingUTurnGeometry';
import type { RingLike } from './RingUTurnMesh';

export interface RingUnitAI {
  /** turning centre distance from the unit middle (m), centre path radius (m), index of the turn lane counted from the kerb lane (0 = kerb lane, lanesPerDir - 1 = inner lane = lane 1 of the section) */
  xc: number; rc: number; inner: number;
  /** the driver decides when the start of the turn is this far ahead (m) and moves into the inner lane from there; closer than minDist: no decision */
  decideDist: number; minDist: number; chanceMin: number; chanceMax: number;
  /** comfortable braking (m/s2) planned into the route points before the turn, and the speed (m/s) of the half circle */
  decel: number; turnSpeed: number;
}
export interface RingAIConfig { decideDist: number; minDist: number; chanceMin: number; chanceMax: number; decel: number; turnSpeed: number }

export function ringUnitAI(cfg: RingAIConfig): RingUnitAI {
  return { xc: RU_XC, rc: RU.rc, inner: RU.lanes - 1, decideDist: cfg.decideDist, minDist: cfg.minDist, chanceMin: cfg.chanceMin, chanceMax: cfg.chanceMax, decel: cfg.decel, turnSpeed: cfg.turnSpeed };
}

function frame(r: RingLike, s: number): { x: number; y: number; z: number; nx: number; nz: number } {
  const L = r.length, ss = ((s % L) + L) % L; let lo = 0, hi = r.cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (r.cum[m] <= ss) lo = m; else hi = m; }
  const h = Math.min(lo + 1, r.cum.length - 1), span = r.cum[h] - r.cum[lo] || 1, t = (ss - r.cum[lo]) / span, nl = Math.hypot(r.nx[lo], r.nz[lo]) || 1;
  return { x: r.xs[lo] + (r.xs[h] - r.xs[lo]) * t, y: r.ys[lo] + (r.ys[h] - r.ys[lo]) * t, z: r.zs[lo] + (r.zs[h] - r.zs[lo]) * t, nx: r.nx[lo] / nl, nz: r.nz[lo] / nl };
}

/** The 25 points of the half circle of the left (k = 0, for traffic in +s) or right (k = 1, for traffic in -s) U-turn of the unit at ring station S0, like unitTurnPoints() of the R4 unit. */
export function ringUnitTurnPoints(r: RingLike, S0: number, k: 0 | 1): Array<{ x: number; y: number; z: number; along: number }> {
  const out: Array<{ x: number; y: number; z: number; along: number }> = [];
  for (let i = 0; i <= 24; i++) {
    const t = (Math.PI * i) / 24;
    const a = k === 0 ? -RU_XC + RU.rc * Math.sin(t) : RU_XC - RU.rc * Math.sin(t);
    const off = k === 0 ? RU.rc * Math.cos(t) : -RU.rc * Math.cos(t);
    const f = frame(r, S0 + a);
    out.push({ x: f.x + f.nx * off, y: f.y, z: f.z + f.nz * off, along: S0 + a });
  }
  return out;
}

/** Speed (m/s) a route point may have when `dist` m are left to the start of the turn: braking at `decel` down to the turn speed (never above the cruise speed). */
export function ringTurnSpeedCap(cruise: number, turnSpeed: number, decel: number, dist: number): number {
  return Math.min(cruise, Math.sqrt(turnSpeed * turnSpeed + 2 * decel * Math.max(0, dist)));
}

/** The U-turn path must begin on the lane 1 centre (RU_L1_C from the centreline) within this many metres. */
export const RING_PATH_TOL = Math.abs(RU.rc - RU_L1_C);
