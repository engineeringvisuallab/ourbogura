// RING U-TURN, STEP S9 (2026-11-30): the advance SIGNS of the ring U-turn units. PURE data and maths (no three.js, no Config, no canvas): where each board stands, which way it faces, what it says.
// Per unit and per decel approach (carriageway A before the left-turn pocket, carriageway B before the right-turn pocket) there are 3 side boards on the OUTER edge of the ring:
//   'km1'  : 1000 m before the turning centre   "U-TURN 1 km"
//   'm500' :  500 m before the turning centre   "U-TURN 500 m"
//   'lane' : at the start of the lane-use change zone (RU_LDECEL + RU_TAPP = 243 m before the centre)   "U-TURN, RIGHT LANE ONLY"  (lane 1 is the lane next to the median = the driver's right lane, traffic keeps left)
// 3 sites x 2 approaches x 3 boards = 18 boards. ASSUMED (not from a standard): 1000 / 500 m distances, post axis 1.2 m outside the pavement edge, board centre 3.2 m over the ground, sizes below. Guardrail / ditch clearance NOT checked.
import { RU_LDECEL, RU_TAPP, RU_XC } from './RingUTurnGeometry';
import type { RingLike } from './RingUTurnMesh';

export type RingSignKind = 'km1' | 'm500' | 'lane';
export const RING_SIGN = {
  /** distance from the turning centre (m) back along the approach, per kind */
  dist: { km1: 1000, m500: 500, lane: RU_LDECEL + RU_TAPP } as Record<RingSignKind, number>,
  /** board size (m): width, height */
  size: { km1: [3.2, 1.6], m500: [3.2, 1.6], lane: [3.2, 2.4] } as Record<RingSignKind, [number, number]>,
  /** M8 pavement edge from the centreline (SECTION_M8, see ShaderRow.halfWidth) and the post axis outside it */
  edge: 22.1,
  postOut: 1.2,
  /** board centre over the ground, post length and the part of it below the ground (m) */
  centreY: 3.2,
  postLen: 4.8,
  postBelow: 0.8,
} as const;

export interface RingSignSpot {
  site: number;
  kind: RingSignKind;
  carriageway: 'A' | 'B';
  /** arc length on the ring (m) and distance from the centreline (m, + = left of the growing s) */
  s: number;
  v: number;
  /** post axis position on the ground (heightAt) */
  x: number; y: number; z: number;
  /** three.js rotation.y: the board face looks along local +z = (sin yaw, cos yaw) in (x, z) */
  yaw: number;
  /** unit vector the board face looks along (towards the driver) */
  fx: number; fz: number;
}

export interface SignText { bn1: string; en1: string; bn2: string; en2: string }
const bnDigits = (t: string): string => t.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
/** the words of a board: line 1 = U-TURN, line 2 = distance or lane rule (Bangla + English) */
export function ringSignText(kind: RingSignKind): SignText {
  if (kind === 'km1') return { bn1: 'ইউ-টার্ন', en1: 'U-TURN', bn2: `${bnDigits('1')} কিমি`, en2: '1 km' };
  if (kind === 'm500') return { bn1: 'ইউ-টার্ন', en1: 'U-TURN', bn2: `${bnDigits('500')} মিটার`, en2: '500 m' };
  return { bn1: 'ইউ-টার্ন', en1: 'U-TURN', bn2: 'শুধু ডান লেন', en2: 'RIGHT LANE ONLY' };
}

function frameAt(r: RingLike, s: number): { x: number; z: number; nx: number; nz: number; tx: number; tz: number } {
  const L = r.length, ss = ((s % L) + L) % L; let lo = 0, hi = r.cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (r.cum[m] <= ss) lo = m; else hi = m; }
  const h = Math.min(lo + 1, r.cum.length - 1), span = r.cum[h] - r.cum[lo] || 1, t = (ss - r.cum[lo]) / span;
  const nl = Math.hypot(r.nx[lo], r.nz[lo]) || 1;
  let tx = r.xs[h] - r.xs[lo], tz = r.zs[h] - r.zs[lo]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
  return { x: r.xs[lo] + (r.xs[h] - r.xs[lo]) * t, z: r.zs[lo] + (r.zs[h] - r.zs[lo]) * t, nx: r.nx[lo] / nl, nz: r.nz[lo] / nl, tx, tz };
}

/** every board of every site (see the header). Carriageway A (v > 0, growing s) is approached from smaller s before the left-turn centre S0 - RU_XC; B (v < 0) from larger s before S0 + RU_XC. */
export function ringUTurnSignSpots(ring: RingLike, stations: readonly number[], heightAt: (x: number, z: number) => number): RingSignSpot[] {
  const out: RingSignSpot[] = [];
  const kinds: RingSignKind[] = ['km1', 'm500', 'lane'];
  for (const S0 of stations) {
    for (const cw of ['A', 'B'] as const) {
      const side = cw === 'A' ? 1 : -1;
      const dir = cw === 'A' ? -1 : 1; // the approach lies at smaller s (A) / larger s (B) than the turning centre
      const c = cw === 'A' ? -RU_XC : RU_XC;
      for (const kind of kinds) {
        const s = S0 + c + dir * RING_SIGN.dist[kind];
        const f = frameAt(ring, s);
        const v = side * (RING_SIGN.edge + RING_SIGN.postOut);
        const x = f.x + f.nx * v, z = f.z + f.nz * v;
        // the face looks at the driver: A drives towards growing s, so the face looks along -t; B drives towards falling s, so the face looks along +t
        const fx = -side * f.tx, fz = -side * f.tz;
        out.push({ site: S0, kind, carriageway: cw, s, v, x, y: heightAt(x, z), z, yaw: Math.atan2(fx, fz), fx, fz });
      }
    }
  }
  return out;
}
