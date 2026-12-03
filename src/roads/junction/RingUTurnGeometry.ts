// RING U-TURN, STEP 4 (2026-11-29, engineer decision = LANE-DROP variant, replaces the Step 3 "move the carriageways out" variant): geometry of ONE U-turn unit on the 8-lane ring M8 as PURE DATA
// (no three.js, no game imports except pure standards). NOT wired into the game (no Config switch, no mesh).
// WHY LANE-DROP: lane 1 of M8 (centre 6.325 m) already lies where the turning aux lane must be (centre 6.4 m). So LANE 1 BECOMES THE TURN LANE inside the unit; through traffic uses lanes 2-4 (3 lanes).
// The ring pavement does NOT move: only markings, the median opening and the island change. The Step 3 variant needed a 3.65 m shift and a curved-leg pad system (a 1.2 km unit turns 27 deg on the ring).
// LOCAL FRAME: s = along the ring (increasing station), v = LEFT of s (RoadSpec left normal), origin = middle of the unit on the ring centreline. Left-hand traffic: carriageway A (increasing s) is on v > 0, B on v < 0.
//   LEFT turn (centre s = -XC):  A leaves lane 1 into the decel pocket (s < -XC), turns, B accelerates in lane 1 (s < -XC) and the lane ends in a merge taper.
//   RIGHT turn (centre s = +XC): B decel pocket (s > +XC), turn, A accelerates in lane 1 (s > +XC), merge taper.
// ASSUMED (not from a standard): turn speed 11 km/h (what the 6.4 m path allows at friction 0.15), the 1:25 approach (the RingTapGeometry exit taper) and the 1:50 merge taper of a 3.65 m lane.
import { CRITERIA, speedChangeLength } from '../standards/Criteria';

export type V2 = [number, number];

export const RU = {
  /** M8 section (SectionTable.ts SECTION_M8): median half, inner shoulder, lane, lanes per direction, outer shoulder */
  medianHalf: 3.0, shoulderIn: 1.5, laneW: 3.65, lanes: 4, shoulderOut: 3.0,
  vRing: 100, vTurn: 11,
  /** P car (AASHTO) as in src/roads/UTurnUnits.ts: centre path R 6.4, outer wheel R 7.3, hollow island end R 8.0 */
  rc: 6.4, rOuter: 7.3, rHollow: 8.0,
  /** approach slope (lane-use change zone before the pocket) and merge taper slope */
  approachSlope: 25, mergeSlope: 50,
  /** distance from the unit middle to the island horn */
  horn: 15.0,
};
/** lane 1 (the turn lane) edges and centre, metres from the centreline */
export const RU_L1_IN = RU.medianHalf + RU.shoulderIn; // 4.50
export const RU_L1_OUT = RU_L1_IN + RU.laneW; // 8.15
export const RU_L1_C = (RU_L1_IN + RU_L1_OUT) / 2; // 6.325
export const RU_DX = Math.sqrt(RU.rHollow * RU.rHollow - RU.medianHalf * RU.medianHalf);
export const RU_XC = RU.horn + RU_DX; // turning centres at +-RU_XC
export const RU_NOSE = RU_XC + 3.0; // median ends here (round nose R 3.0 = half median)
export const RU_LDECEL = speedChangeLength(RU.vRing, RU.vTurn, CRITERIA.aDecel);
export const RU_LACCEL = speedChangeLength(RU.vTurn, 0.85 * RU.vRing, CRITERIA.aAccel);
export const RU_TAPP = RU.laneW * RU.approachSlope; // 91.25 m: lane-use change zone before the decel pocket
export const RU_TMERGE = RU.laneW * RU.mergeSlope; // 182.5 m: lane 1 ends by a merge taper
export const RU_AUXLEN = Math.max(RU_LDECEL + RU_TAPP, RU_LACCEL + RU_TMERGE);
export const RU_HALF = RU_XC + RU_AUXLEN; // half length of the whole unit
export const RU_LENGTH = 2 * RU_HALF;

export interface TurnLane { id: string; kind: 'decel' | 'accel'; carriageway: 'A' | 'B'; turn: 'left' | 'right'; /** exclusive turn lane (lane 1) */ pocket: V2[]; /** decel: lane-use change zone before the pocket; accel: the merge taper that closes lane 1 */ zone: V2[]; pocketLen: number; zoneLen: number }
export interface RingUTurnUnit {
  island: V2[];
  /** median pieces beyond the noses (left and right), with round noses */
  thin: V2[][];
  lanes: TurnLane[];
  /** car centre path of each U-turn (half circle, 25 points) */
  turns: Array<{ id: 'left' | 'right'; from: 'A' | 'B'; centre: V2; path: V2[] }>;
  /** pavement of the two median openings between the nose tips and the island (the median is cut here) */
  gaps: V2[][];
  halfLength: number;
}
const rng = (a: number, b: number, step: number): number[] => { const n = Math.max(1, Math.ceil(Math.abs(b - a) / step)); const out: number[] = []; for (let k = 0; k <= n; k++) out.push(a + ((b - a) * k) / n); return out; };

/** strip of carriageway side `side` (+1 = A, v > 0; -1 = B), from distance d0 to d1 outward of the turning centre (turn left = -s, right = +s); inner edge function vin(d) (m from centreline), outer edge fixed at lane 1 outer */
function strip(turn: 'left' | 'right', side: 1 | -1, d0: number, d1: number, vin: (d: number) => number): V2[] {
  const dir = turn === 'left' ? -1 : 1; const c = turn === 'left' ? -RU_XC : RU_XC; const ds = rng(d0, d1, 5);
  return [...ds.map((d) => [c + dir * d, side * vin(d)] as V2), ...ds.map((d) => [c + dir * d, side * RU_L1_OUT] as V2).reverse()];
}

export function ringUTurnUnit(): RingUTurnUnit {
  const th = Math.asin(RU.medianHalf / RU.rHollow);
  const lArc: V2[] = [], rArc: V2[] = [];
  for (let k = 0; k <= 20; k++) { const a = -th + (2 * th * k) / 20; lArc.push([-RU_XC + RU.rHollow * Math.cos(a), RU.rHollow * Math.sin(a)]); rArc.push([RU_XC - RU.rHollow * Math.cos(a), RU.rHollow * Math.sin(a)]); }
  const island: V2[] = [lArc[lArc.length - 1], ...rArc.slice().reverse(), ...lArc.slice(0, lArc.length - 1)];
  const thinPiece = (side: -1 | 1): V2[] => {
    const tip = side * RU_NOSE, c = tip + side * RU.medianHalf, far = side * RU_HALF;
    const edge = (v: number): V2[] => rng(c, far, 5).map((s) => [s, v] as V2);
    const cap: V2[] = []; for (let k = 0; k <= 20; k++) { const a = (Math.PI * k) / 20; cap.push([c - side * RU.medianHalf * Math.sin(a), RU.medianHalf * Math.cos(a)]); }
    return [...edge(RU.medianHalf), ...edge(-RU.medianHalf).reverse(), ...cap.reverse()];
  };
  // median opening pavement: between the nose tip and the island's hollow end, across the whole median (|v| <= medianHalf)
  const gap = (side: -1 | 1): V2[] => {
    const tip = side * RU_NOSE, c = side * RU_XC; const arc: V2[] = [];
    for (let k = 0; k <= 20; k++) { const a = -th + (2 * th * k) / 20; arc.push([c + side * RU.rHollow * Math.cos(a) * -1, RU.rHollow * Math.sin(a)]); }
    const cap: V2[] = []; for (let k = 0; k <= 20; k++) { const a = (Math.PI * k) / 20; cap.push([tip + side * RU.medianHalf - side * RU.medianHalf * Math.sin(a), RU.medianHalf * Math.cos(a)]); }
    return [...cap, ...arc]; // nose curve top -> bottom, then the hollow arc bottom -> top
  };
  const lanes: TurnLane[] = [
    { id: 'L-A-decel', kind: 'decel', carriageway: 'A', turn: 'left', pocket: strip('left', 1, 0, RU_LDECEL, () => RU_L1_IN), zone: strip('left', 1, RU_LDECEL, RU_LDECEL + RU_TAPP, () => RU_L1_IN), pocketLen: RU_LDECEL, zoneLen: RU_TAPP },
    { id: 'L-B-accel', kind: 'accel', carriageway: 'B', turn: 'left', pocket: strip('left', -1, 0, RU_LACCEL, () => RU_L1_IN), zone: strip('left', -1, RU_LACCEL, RU_LACCEL + RU_TMERGE, (d) => RU_L1_IN + RU.laneW * ((d - RU_LACCEL) / RU_TMERGE)), pocketLen: RU_LACCEL, zoneLen: RU_TMERGE },
    { id: 'R-B-decel', kind: 'decel', carriageway: 'B', turn: 'right', pocket: strip('right', -1, 0, RU_LDECEL, () => RU_L1_IN), zone: strip('right', -1, RU_LDECEL, RU_LDECEL + RU_TAPP, () => RU_L1_IN), pocketLen: RU_LDECEL, zoneLen: RU_TAPP },
    { id: 'R-A-accel', kind: 'accel', carriageway: 'A', turn: 'right', pocket: strip('right', 1, 0, RU_LACCEL, () => RU_L1_IN), zone: strip('right', 1, RU_LACCEL, RU_LACCEL + RU_TMERGE, (d) => RU_L1_IN + RU.laneW * ((d - RU_LACCEL) / RU_TMERGE)), pocketLen: RU_LACCEL, zoneLen: RU_TMERGE },
  ];
  const pathL: V2[] = [], pathR: V2[] = [];
  for (let k = 0; k <= 24; k++) { const t = (Math.PI * k) / 24; pathL.push([-RU_XC + RU.rc * Math.sin(t), RU.rc * Math.cos(t)]); pathR.push([RU_XC - RU.rc * Math.sin(t), -RU.rc * Math.cos(t)]); }
  return {
    island, thin: [thinPiece(-1), thinPiece(1)], lanes, gaps: [gap(-1), gap(1)],
    turns: [{ id: 'left', from: 'A', centre: [-RU_XC, 0], path: pathL }, { id: 'right', from: 'B', centre: [RU_XC, 0], path: pathR }],
    halfLength: RU_HALF,
  };
}
