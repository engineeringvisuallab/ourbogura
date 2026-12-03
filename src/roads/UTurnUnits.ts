// STEP 4b-1 (2026-11-27): the U-turn unit of the R4 divided arterial, as PURE data (no three.js): siting + geometry. The design is the user's sketch (see scripts/uturn-design.ts for the rules and checks).
// ONE UNIT = two U-turns (one per direction) with a WIDE median between them (hollow = reversed U ends); every other median stays 4.0 m; the road edges move out 2.15 m; hatching where the edge has moved and the median is thin.
// NOT drawn in the game yet (4b-2). Nothing here changes any road point.
import type { RoadSpec } from './RoadTypes';
import type { LegGeom, Marking, PadResult } from './JunctionAuto';

export type V2 = [number, number];
export const UT = {
  thinHalf: 2.0, wideHalf: 4.15, rc: 6.4, rOuter: 7.3, rHollow: 8.0, noseR: 2.0, taper: 35, horn: 15.0,
  /** road half width of the R4 section this unit is made for */
  roadHalf: 11.5,
  gapMin: 500, gapMax: 800, hardMin: 300, junction: 100, clean: 110, maxBendDeg: 15, maxGrade: 0.045, maxHigh: 4.5,
};
export const UT_SHIFT = UT.wideHalf - UT.thinHalf;
export const UT_DX = Math.sqrt(UT.rHollow * UT.rHollow - UT.wideHalf * UT.wideHalf); // horn distance from the turning centre along s
export const UT_XC = UT.horn + UT_DX; // turning centres at +-UT_XC
export const UT_NOSE = UT_XC + 2; // the thin median ends here (+-)
export const UT_FULL = UT_XC + 6; // full 8.3 m spacing to here
export const UT_FOOT = UT_FULL + UT.taper; // half length of the whole unit

/** how far the road edges (and half the carriageway spacing) are moved out at distance x (m) from the middle of the unit */
export const utShift = (x: number): number => { const a = Math.abs(x); return a <= UT_FULL ? UT_SHIFT : a >= UT_FOOT ? 0 : UT_SHIFT * (1 - (a - UT_FULL) / UT.taper); };

export interface UFrame { x: number; y: number; z: number; nx: number; nz: number; tx: number; tz: number }
/** road frame at arc length s (clamped); n = left normal as in RoadSpec, t = unit tangent */
export function utFrame(r: RoadSpec, s: number, out: UFrame = { x: 0, y: 0, z: 0, nx: 0, nz: 0, tx: 0, tz: 0 }): UFrame {
  const n = r.xs.length; const sc = Math.min(r.length, Math.max(0, s));
  let lo = 0, hi = n - 2;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (r.cum[mid] <= sc) lo = mid; else hi = mid - 1; }
  const i = lo, seg = r.cum[i + 1] - r.cum[i], f = seg > 1e-6 ? Math.min(1, Math.max(0, (sc - r.cum[i]) / seg)) : 0;
  const nx = r.nx[i] + (r.nx[i + 1] - r.nx[i]) * f, nz = r.nz[i] + (r.nz[i + 1] - r.nz[i]) * f, nl = Math.hypot(nx, nz) || 1;
  const tx = r.xs[i + 1] - r.xs[i], tz = r.zs[i + 1] - r.zs[i], tl = Math.hypot(tx, tz) || 1;
  out.x = r.xs[i] + (r.xs[i + 1] - r.xs[i]) * f; out.y = r.ys[i] + (r.ys[i + 1] - r.ys[i]) * f; out.z = r.zs[i] + (r.zs[i + 1] - r.zs[i]) * f;
  out.nx = nx / nl; out.nz = nz / nl; out.tx = tx / tl; out.tz = tz / tl;
  return out;
}

/**
 * STEP 5 (2026-11-29): the ZONE (kerbed, built-up) variant of the R4 section (standards/ClassSections.ts R4-ZONE: kerb + shy 0.5, footpath 2.5, verge + drain 1.5 with trees / poles / kerb inlets, ROW margin 0.5; paved half width 10.0 against 11.5 of OPEN).
 * DESIGN RULE for a unit in a ZONE stretch (the lanes, islands, hollow ends and 2.15 m shift are the same as in OPEN, they come from the centreline):
 *   - the kerb line moves out by UT_SHIFT with the same taper as the road edge (footprint edge = 10.0 + 2.15 = 12.15 m), and the footpath (2.5) and verge (1.5) move out with it: the formation is 2.15 m wider on each side;
 *   - no tree, pole, lamp, kerb inlet or bus stop in the footprint or UT.clearAlong m beyond its ends (poles: StreetLights.ts already skips it);
 *   - the footpath runs on unbroken (it is NOT cut by the opening: the opening is in the median).
 * The game draws ONLY the OPEN section today (every R4 has halfWidth 11.5, utEligible needs that), so this is DATA: the flag below + these numbers. When 21.6b builds R4-ZONE (halfWidth 10.0) utEligible and unitGeometry must take roadHalf from the stretch.
 */
export const UT_ZONE = { roadHalf: 10.0, footpath: 2.5, verge: 1.5, rowMargin: 0.5 };
/** is the unit inside a built-up (ZONE) stretch? Same rule as scripts/centre-use.ts: majority of stations every 10 m over the whole unit length (+-UT_FOOT) is built-up. `builtUp` = getWorldZoneAt kind in BUILT_UP_KINDS (src/city/WorldZones.ts, pure data). */
export function unitInZone(r: RoadSpec, u: { s: number }, builtUp: (x: number, z: number) => boolean): boolean {
  let a = 0, b = 0;
  for (let q = -UT_FOOT; q <= UT_FOOT + 1e-6; q += 10) { const f = utFrame(r, u.s + q); if (builtUp(f.x, f.z)) a++; else b++; }
  return a > b;
}

export interface UTurnUnit { id: string; roadId: number; road: string; s: number; x: number; z: number; y: number }
export interface SiteInput { roads: readonly RoadSpec[]; seed: number; nodes: ReadonlyArray<{ x: number; z: number }>; ground: (x: number, z: number) => number; hash2D: (seed: number, a: number) => number; rng: (seed: number) => () => number }
export interface SiteStats { blocked: Record<string, number>; eligibleRoads: number; eligibleKm: number }

/** which roads get units: R4 with a median, not earthen, long enough (motorways M4 / M6 / M8 are fully controlled: no opening) */
export const utEligible = (roads: readonly RoadSpec[]): RoadSpec[] => roads.filter((r) => /^R4-/.test(r.name) && r.medianHalf > 0 && !r.earth && r.length > 700 && Math.abs(r.halfWidth - UT.roadHalf) < 0.01);

export function siteUnits(inp: SiteInput): { units: UTurnUnit[]; stats: SiteStats } {
  const { nodes, ground } = inp;
  const near = (x: number, z: number): number => { let d = Infinity; for (const n of nodes) d = Math.min(d, Math.hypot(n.x - x, n.z - z)); return d; };
  const blocked: Record<string, number> = {};
  const why = (s: string): void => { blocked[s] = (blocked[s] ?? 0) + 1; };
  const dAng = (a: number, b: number): number => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };
  const eligible = utEligible(inp.roads);
  const units: UTurnUnit[] = [];
  for (const r of eligible) {
    const heading = (s: number): number => { const f = utFrame(r, s); return Math.atan2(f.tz, f.tx); };
    const ok = (s: number): boolean => {
      const f0 = utFrame(r, s); const nj = near(f0.x, f0.z);
      let bend = 0, grade = 0, high = -99, clean = Infinity;
      for (let q = -UT.clean; q <= UT.clean; q += 10) { const f = utFrame(r, s + q); clean = Math.min(clean, near(f.x, f.z)); }
      for (let q = -65; q <= 65; q += 10) { bend = Math.max(bend, dAng(heading(s), heading(s + q))); const fa = utFrame(r, s + q), fb = utFrame(r, s + q + 10); grade = Math.max(grade, Math.abs(fb.y - fa.y) / 10); high = Math.max(high, fa.y - ground(fa.x, fa.z)); }
      const bd = (bend * 180) / Math.PI;
      const good = nj >= UT.junction && clean >= 40 && bd <= UT.maxBendDeg && grade <= UT.maxGrade && high <= UT.maxHigh;
      if (!good) { if (nj < UT.junction) why('junction within 100 m'); else if (clean < 40) why('junction in the 110 m reach'); else if (bd > UT.maxBendDeg) why('not straight'); else if (grade > UT.maxGrade) why(`grade over ${(UT.maxGrade * 100).toFixed(1)} %`); else why(`road elevated over ${UT.maxHigh} m`); }
      return good;
    };
    const rnd = inp.rng(inp.hash2D(inp.seed, r.id * 7 + 1));
    let s = 200 + rnd() * 150; let last = -1e9;
    while (s < r.length - 250) {
      let pick = -1;
      for (let d = 0; d <= 150 && pick < 0; d += 10) for (const sg of d === 0 ? [0] : [1, -1]) { const c = s + sg * d; if (c < 200 || c > r.length - 250 || c - last < UT.hardMin) continue; if (ok(c)) { pick = c; break; } }
      if (pick < 0) { s += 100; continue; }
      const f = utFrame(r, pick);
      units.push({ id: `UT${String(units.length + 1).padStart(3, '0')}`, roadId: r.id, road: r.name, s: pick, x: f.x, z: f.z, y: f.y });
      last = pick; s = pick + UT.gapMin + rnd() * (UT.gapMax - UT.gapMin);
    }
  }
  return { units, stats: { blocked, eligibleRoads: eligible.length, eligibleKm: eligible.reduce((a, r) => a + r.length, 0) / 1000 } };
}

export interface UnitGeometry {
  /** whole footprint: closed polygon, left outer edge forward then right outer edge back (plan x, z) */
  footprint: V2[];
  /** thin median pieces (flush concrete): left and right of the unit, from the nose tip to the end of the unit */
  thin: V2[][];
  /** the wide median between the two U-turns, with the hollow (reversed U) ends */
  island: V2[];
  /** painted hatching beside the thin median where the road edge has moved out (4 polygons) */
  hatch: V2[][];
  /** the two turning centres and the path of the car centre (half circle, 25 points) of each U-turn */
  turns: Array<{ centre: V2; path: V2[]; from: 'left' | 'right' }>;
  /** unit end points on the centreline (s = -FOOT, +FOOT) */
  ends: [V2, V2];
}

/** plan geometry of ONE unit along road r; the road is straight inside a unit (<= 10 deg), the frame at the middle is used for the whole unit */
export function unitGeometry(r: RoadSpec, u: UTurnUnit): UnitGeometry {
  const f = utFrame(r, u.s);
  const at = (x: number, off: number): V2 => { const g = utFrame(r, u.s + x); return [g.x + g.nx * off, g.z + g.nz * off]; };
  const nx = Math.ceil((2 * UT_FOOT) / 2.5); const xs: number[] = []; for (let k = 0; k <= nx; k++) xs.push(-UT_FOOT + (2 * UT_FOOT * k) / nx); // both ends of the unit are sample points
  const hw = UT.roadHalf;
  const left = xs.map((x) => at(x, hw + utShift(x))), right = xs.map((x) => at(x, -(hw + utShift(x))));
  const footprint = [...left, ...right.reverse()];
  // thin medians: constant half width thinHalf, round nose (noseR) ending at the nose tip
  const thinPiece = (side: -1 | 1): V2[] => {
    const tip = side * UT_NOSE, c = tip + side * UT.noseR; // centre of the nose circle (inside the body, further from the middle of the unit)
    const far = side * UT_FOOT;
    const edge = (off: number): V2[] => { const pts: V2[] = []; const n = Math.ceil(Math.abs(far - c) / 5); for (let k = 0; k <= n; k++) pts.push(at(c + (far - c) * (k / n), off)); return pts; };
    const top = edge(UT.thinHalf), bot = edge(-UT.thinHalf);
    const cap: V2[] = []; for (let k = 0; k <= 20; k++) { const a = Math.PI * k / 20; cap.push(at(c - side * UT.noseR * Math.sin(a), UT.noseR * Math.cos(a))); }
    return [...top, ...bot.reverse(), ...cap.reverse()]; // top c -> far, bottom far -> c, then the nose cap bottom -> top
  };
  const thin = [thinPiece(-1), thinPiece(1)];
  // the wide median: horns at +-horn, the ends are arcs of radius rHollow about the turning centres (hollow)
  const th = Math.asin(UT.wideHalf / UT.rHollow);
  const lArc: V2[] = [], rArc: V2[] = [];
  for (let k = 0; k <= 20; k++) { const a = -th + (2 * th * k) / 20; lArc.push(at(-UT_XC + UT.rHollow * Math.cos(a), UT.rHollow * Math.sin(a))); rArc.push(at(UT_XC - UT.rHollow * Math.cos(a), UT.rHollow * Math.sin(a))); }
  const island = [lArc[lArc.length - 1], ...rArc.slice().reverse(), ...lArc.slice(0, lArc.length - 1)]; // top-left horn, right end top to bottom, left end bottom to top
  // hatching: between the thin median (half thinHalf) and the moved inner edge (half thinHalf + shift) from the nose to the taper end
  const hatch: V2[][] = [];
  for (const side of [-1, 1] as const) for (const sg of [1, -1] as const) {
    const a = side * (UT_NOSE + UT.noseR), b = side * UT_FOOT, n = Math.ceil(Math.abs(b - a) / 5); const o1: V2[] = [], o2: V2[] = [];
    for (let k = 0; k <= n; k++) { const x = a + (b - a) * (k / n); o1.push(at(x, sg * (UT.thinHalf + utShift(x)))); o2.push(at(x, sg * UT.thinHalf)); }
    hatch.push([...o1, ...o2.reverse()]);
  }
  const turns: UnitGeometry['turns'] = [];
  const centreL = at(-UT_XC, 0), centreR = at(UT_XC, 0);
  const pathL: V2[] = [], pathR: V2[] = [];
  for (let k = 0; k <= 24; k++) { const t = (Math.PI * k) / 24; pathL.push(at(-UT_XC + UT.rc * Math.sin(t), UT.rc * Math.cos(t))); pathR.push(at(UT_XC - UT.rc * Math.sin(t), -UT.rc * Math.cos(t))); }
  turns.push({ centre: centreL, path: pathL, from: 'left' }, { centre: centreR, path: pathR, from: 'right' });
  void f;
  return { footprint, thin, island, hatch, turns, ends: [at(-UT_FOOT, 0), at(UT_FOOT, 0)] };
}

/**
 * STEP 4c: the path of the CAR CENTRE of one U-turn of a unit (half circle, 25 points, centre radius UT.rc) with the road height, for the AI route.
 * k = 0: the LEFT U-turn (traffic coming from -s, turns at x = -UT_XC, ends going -s); k = 1: the RIGHT one (traffic coming from +s). The x / z are the same as UnitGeometry.turns[k].path.
 * `along` = arc position (m) of the point on the road.
 */
export function unitTurnPoints(r: RoadSpec, u: UTurnUnit, k: 0 | 1): Array<{ x: number; y: number; z: number; along: number }> {
  const out: Array<{ x: number; y: number; z: number; along: number }> = [];
  for (let i = 0; i <= 24; i++) {
    const t = (Math.PI * i) / 24;
    const a = k === 0 ? -UT_XC + UT.rc * Math.sin(t) : UT_XC - UT.rc * Math.sin(t);
    const off = k === 0 ? UT.rc * Math.cos(t) : -UT.rc * Math.cos(t);
    const f = utFrame(r, u.s + a);
    out.push({ x: f.x + f.nx * off, y: f.y, z: f.z + f.nz * off, along: u.s + a });
  }
  return out;
}

/** Straight strips along an offset line of the unit: from x0 to x1 (m from the middle), offset(x) in m from the centreline (+ = left), dashes [on, off] or solid, skip(x) = no line there */
function lineMarks(at: (x: number, off: number) => V2, x0: number, x1: number, offset: (x: number) => number, width: number, color: 'white' | 'yellow', dash: [number, number] | null, skip?: (x: number) => boolean): Marking[] {
  const out: Marking[] = [];
  const push = (xa: number, xb: number): void => { if (xb - xa < 0.2) return; if (skip && (skip((xa + xb) / 2))) return; out.push({ kind: 'line', leg: 0, p0: at(xa, offset(xa)), p1: at(xb, offset(xb)), width, color }); };
  const step = 2.5;
  if (!dash) { for (let x = x0; x < x1 - 1e-9; x += step) push(x, Math.min(x1, x + step)); return out; }
  for (let x = x0; x < x1 - 1e-9; x += dash[0] + dash[1]) { const e = Math.min(x1, x + dash[0]); for (let a = x; a < e - 1e-9; a += step) push(a, Math.min(e, a + step)); }
  return out;
}

/** The unit as a PadResult for the auto pad system (terrain carve, ribbon trim, mesh): type 'uturn', two legs (the road both ways from the middle), islands, markings. No road point moves. */
export function unitPad(r: RoadSpec, u: UTurnUnit, ground?: (x: number, z: number) => number): PadResult {
  const g = unitGeometry(r, u);
  const at = (x: number, off: number): V2 => { const f = utFrame(r, u.s + x); return [f.x + f.nx * off, f.z + f.nz * off]; };
  const f0 = utFrame(r, u.s);
  const yAt = (x: number): number => utFrame(r, u.s + x).y;
  const slope = (yAt(UT_FOOT) - yAt(-UT_FOOT)) / (2 * UT_FOOT);
  // plane: only the chord of the unit (information; the terrain level of a unit follows the real road height along the road, see AutoPadTerrain.level)
  const hwUnit = UT.roadHalf + UT_SHIFT; // widest point of the footprint: the corridor of the legs covers all of it
  const mkLeg = (dir: 1 | -1): LegGeom => {
    const ux = dir * f0.tx, uz = dir * f0.tz; const prof: number[] = [];
    for (let k = 0; k <= Math.ceil(UT_FOOT) + 2; k++) prof.push(yAt(dir * k));
    const e = utFrame(r, u.s + dir * UT_FOOT);
    return { roadId: r.id, name: r.name, cls: '4' as LegGeom['cls'], u: [ux, uz], n: [uz, -ux], heading: (Math.atan2(uz, ux) * 180) / Math.PI, halfW: hwUnit, q: [f0.x, f0.z], axisOffset: 0, trim: UT_FOOT, straightDev: 0, avail: Math.max(0, dir > 0 ? r.length - u.s - UT_FOOT : u.s - UT_FOOT), endXZ: [e.x, e.z], endY: e.y, yAtJ: f0.y, stepToPlane: 0, gradeInTrim: (e.y - f0.y) / UT_FOOT, prof };
  };
  const mh = (x: number): number => UT.thinHalf + utShift(x);
  const gap = (x: number): boolean => { const a = Math.abs(x); return a > UT_XC - UT.rHollow && a < UT_NOSE; }; // the two U-turn gaps: no yellow edge line there
  const marks: Marking[] = [];
  for (const sg of [1, -1]) {
    marks.push(...lineMarks(at, -UT_FOOT, UT_FOOT, (x) => sg * (UT.roadHalf + utShift(x) - 0.45), 0.15, 'white', null)); // outer edge line
    marks.push(...lineMarks(at, -UT_FOOT, UT_FOOT, (x) => sg * (mh(x) + 0.35), 0.15, 'yellow', null, gap)); // median side edge line, broken at the gaps
    marks.push(...lineMarks(at, -UT_FOOT, UT_FOOT, (x) => sg * (mh(x) + 4.0), 0.15, 'white', [3, 6])); // lane line
  }
  // hatching: diagonal bars in the four wedges between the thin median and the moved road edge
  for (const side of [-1, 1]) for (const sg of [1, -1]) {
    const a = side * (UT_NOSE + UT.noseR), b = side * UT_FOOT, n = Math.floor(Math.abs(b - a) / 3);
    for (let k = 0; k <= n; k++) { const x = a + (b - a) * (k / Math.max(1, n)); const w = utShift(x); if (w < 0.4) continue; const x2 = Math.max(-UT_FOOT, Math.min(UT_FOOT, x + side * w)); marks.push({ kind: 'line', leg: 0, p0: at(x, sg * (UT.thinHalf + 0.02)), p1: at(x2, sg * (UT.thinHalf + w - 0.02)), width: 0.3, color: 'white' }); }
  }
  // cut / fill of the footprint against the natural ground (the skirt of the pad grows with it: side slope 1 : 2)
  let cut = 0, fill = 0;
  if (ground) for (let x = -UT_FOOT; x <= UT_FOOT; x += 6) for (const off of [-hwUnit, -hwUnit / 2, 0, hwUnit / 2, hwUnit]) { const q = at(x, off), y = yAt(x), gh = ground(q[0], q[1]); cut = Math.max(cut, gh - y); fill = Math.max(fill, y - gh); }
  let ar = 0; for (let i = 0; i < g.footprint.length; i++) { const a = g.footprint[i], c = g.footprint[(i + 1) % g.footprint.length]; ar += a[0] * c[1] - c[0] * a[1]; }
  return {
    id: u.id, type: 'uturn', x: f0.x, z: f0.z, legs: [mkLeg(1), mkLeg(-1)], fillets: [], outline: g.footprint, area: Math.abs(ar) / 2,
    plane: { y0: f0.y, gx: slope * f0.tx, gz: slope * f0.tz }, markings: marks, checks: [], pass: true, cut, fill, waterSamples: 0, islands: [g.island, ...g.thin],
  };
}
