// MILITARY FIGHTER mesh (no three.js): a stealth multirole fighter (F-35 class: 15.7 m long, 10.7 m wing span), built from lofted sections: a chined, blended
// fuselage, a bubble canopy, side intakes, trapezoid wings with a thin airfoil, tailplanes, TWO canted fins and a round afterburner nozzle, landing gear.
// Same local frame and pieces as the airliner (src/airplane/AirplaneMesh.ts): nose towards +X, +Y up, +Z = right wing, origin on the ground under the middle of the
// fuselage. Pieces: fuselage (UV-mapped, camo + panel lines texture), fin (UV-mapped tail texture, used by both fins), body, gear, lights.
import { srgb } from '../army/ArmyPlan';
import { Geo, airfoilOutline, lerp, mix, type V3 } from './Loft';
import type { PlaneMeshData } from './AirplaneMesh';

export const FIGHTER_COLORS = {
  hull: srgb(0x6c747c),
  hullLight: srgb(0x8a939b),
  dark: srgb(0x30353a),
  nose: srgb(0x3b4146),
  glass: srgb(0x2a3440),
  frame: srgb(0x23272b),
  intake: srgb(0x111314),
  nozzle: srgb(0x3b3f42),
  nozzleHot: srgb(0x6b5a4a),
  green: srgb(0x2fae4a),
  tyre: srgb(0x1b1b1c),
  hub: srgb(0x9a9ea2),
  strut: srgb(0xb8bcc0),
  lightRed: srgb(0xff2a2a),
  lightGreen: srgb(0x20ff60),
  lightWhite: srgb(0xfff4d6),
  missile: srgb(0xe6e8ea),
  missileTip: srgb(0x3a3f44),
  radome: srgb(0x4f565d),
} as const;

export const FIGHTER_DIMS = { length: 15.7, span: 10.8, belly: 0.75, height: 4.6, noseX: 8.2, tailX: -7.5 } as const;

const C = FIGHTER_COLORS;

/**
 * Fuselage stations: x, half width, half height, centre height. REDESIGN (Roktim 2026-12-07 "valo vabe design koro"): a wide, flat, chined body that blends
 * into the wing (not a tube), a sharp radome nose, a raised spine behind the canopy, lofted side intakes, a big swept wing, and missiles on pylons.
 */
const FUSE: [number, number, number, number][] = [
  [8.2, 0.03, 0.03, 1.95],
  [7.5, 0.3, 0.22, 1.98],
  [6.4, 0.64, 0.42, 2.04],
  [5.0, 0.95, 0.58, 2.1],
  [3.4, 1.35, 0.68, 2.14],
  [0.6, 1.72, 0.72, 2.15],
  [-3.0, 1.68, 0.68, 2.15],
  [-5.6, 1.28, 0.64, 2.18],
  [-7.0, 0.94, 0.6, 2.2],
  [-7.5, 0.84, 0.58, 2.2],
];
const SEGS = 32;
const sp = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v), 2 / e); // superellipse exponent e (3 = squarer, chined)

function fuseAt(x: number): { rx: number; ry: number; cy: number } {
  for (let i = 0; i + 1 < FUSE.length; i++) {
    const a = FUSE[i], b = FUSE[i + 1];
    if (x <= a[0] && x >= b[0]) { const t = (a[0] - x) / (a[0] - b[0] || 1); return { rx: lerp(a[1], b[1], t), ry: lerp(a[2], b[2], t), cy: lerp(a[3], b[3], t) }; }
  }
  return { rx: 0.1, ry: 0.1, cy: 2.1 };
}

/** A ring of `n` points round (x, cy, cz) with half sizes rx (z) / ry (y), superellipse exponent e. */
function ring(x: number, cy: number, cz: number, rx: number, ry: number, n: number, e = 2): V3[] {
  const r: V3[] = [];
  for (let j = 0; j < n; j++) { const a = (j / n) * Math.PI * 2; r.push([x, cy + ry * sp(Math.sin(a), e), cz + rx * sp(Math.cos(a), e)]); }
  return r;
}

export function buildFighterMesh(): PlaneMeshData {
  const fuse = new Geo(), body = new Geo(), fin = new Geo(), gear = new Geo(), lights = new Geo();
  const x0 = FIGHTER_DIMS.tailX, x1 = FIGHTER_DIMS.noseX;

  // ---- fuselage (UV mapped: u along x, v round: 0 = right side, .25 top, .5 left, .75 belly). The chine (exponent 3.4) gives the flat, edged stealth look.
  const xs: number[] = [];
  for (let i = 0; i + 1 < FUSE.length; i++) { const a = FUSE[i][0], b = FUSE[i + 1][0], n = Math.max(1, Math.round(Math.abs(a - b) / 0.5)); for (let k = 0; k < n; k++) xs.push(lerp(a, b, k / n)); }
  xs.push(FUSE[FUSE.length - 1][0]);
  const rings: V3[][] = xs.map((x) => { const s = fuseAt(x); return ring(x, s.cy, 0, s.rx, s.ry, SEGS, 3.4); });
  fuse.loft(rings, (r, j) => (xs[r] > 6.6 ? C.radome : Math.sin((j / SEGS) * Math.PI * 2) < -0.3 ? C.hull : C.hullLight), (r, j) => [(xs[r] - x0) / (x1 - x0), j / SEGS], { start: false, end: true });

  // ---- raised spine behind the canopy (fuel / avionics hump), blending into the tail
  {
    const st: [number, number, number, number][] = [[1.2, 0.1, 0.05, 2.62], [0.4, 0.5, 0.26, 2.6], [-2.5, 0.62, 0.3, 2.56], [-5.0, 0.48, 0.22, 2.48], [-6.6, 0.2, 0.08, 2.4]];
    body.loft(st.map(([x, rx, ry, cy]) => ring(x, cy, 0, rx, ry, 16, 2.6)), () => C.hullLight, undefined, { start: true, end: true });
  }

  // ---- bubble canopy: smoky glass with a frame bow and a darker sill
  {
    const st: [number, number, number, number][] = [[6.1, 0.05, 0.04, 2.48], [5.4, 0.36, 0.26, 2.6], [4.2, 0.5, 0.44, 2.76], [2.6, 0.49, 0.44, 2.76], [1.2, 0.36, 0.3, 2.66], [0.3, 0.08, 0.06, 2.58]];
    body.loft(st.map(([x, rx, ry, cy]) => ring(x, cy, 0, rx, ry, 18)), (r, j) => (j > 9 || r === 0 || r === st.length - 1 || r === 3 ? C.frame : C.glass), undefined, { start: true, end: true });
    body.box(3.0, 2.3, 0, 0.12, 0.1, 1.06, C.frame); // canopy bow
  }

  // ---- side air intakes: lofted ducts with a dark mouth and a sharp lip, blending into the body behind the canopy
  for (const side of [1, -1] as const) {
    const st: [number, number, number, number, number][] = [[4.0, 1.38, 0.36, 0.5, 1.88], [3.9, 1.42, 0.4, 0.54, 1.88], [2.4, 1.46, 0.42, 0.56, 1.86], [0.4, 1.3, 0.36, 0.5, 1.9], [-1.4, 1.0, 0.26, 0.4, 1.95]];
    body.loft(st.map(([x, cz, rx, ry, cy]) => ring(x, cy, side * cz, rx, ry, 16, 3)), (r) => (r === 0 ? C.intake : C.hull), undefined, { start: true, end: true });
    body.box(4.02, 1.5, side * 1.38, 0.06, 0.76, 0.6, C.intake); // dark duct face
  }

  // ---- wings: big swept trapezoid (leading edge 36 deg), thin airfoil, slight anhedral; tailplanes
  const panel = (side: 1 | -1, zRoot: number, zTip: number, xLE: number, sweep: number, cRoot: number, cTip: number, yRoot: number, dy: number, tRoot: number, tTip: number, n: number): V3[][] => {
    const out: V3[][] = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n, chord = lerp(cRoot, cTip, t), xle = xLE - sweep * t, y0 = yRoot + dy * t, z = side * lerp(zRoot, zTip, t);
      out.push(airfoilOutline(10, lerp(tRoot, tTip, t), 0.01).map(([xc, yc]) => [xle - xc * chord, y0 + yc * chord, z] as V3));
    }
    return out;
  };
  for (const side of [1, -1] as const) {
    body.loft(panel(side, 1.4, 5.4, 2.6, 3.9, 6.6, 1.5, 2.02, -0.16, 0.06, 0.035, 6), (_r, j) => (j <= 10 ? C.hullLight : C.hull), undefined, { start: false, end: true });
    body.loft(panel(side, 0.95, 3.5, -4.5, 1.9, 3.1, 1.15, 2.16, -0.08, 0.055, 0.035, 4), (_r, j) => (j <= 10 ? C.hullLight : C.hull), undefined, { start: false, end: true }); // tailplane
    lights.box(-1.4, 1.8, side * 5.45, 0.22, 0.12, 0.12, side > 0 ? C.lightGreen : C.lightRed); // wing-tip nav lights

    // ---- weapons: a pylon and an air-to-air missile under each wing (white body, dark seeker, cruciform fins), a smaller one further out
    for (const [mz, len, r] of [[2.9, 3.0, 0.1], [4.3, 2.4, 0.075]] as [number, number, number][]) {
      const mx = 0.2 - (mz - 1.4) * 0.6;
      body.box(mx - 0.2, 1.62, side * mz, 1.4, 0.36, 0.08, C.hull); // pylon
      body.cylinder('x', mx, 1.52, side * mz, r, len, C.missile, 10);
      body.loft([ring(mx + len / 2, 1.52, side * mz, r, r, 10), ring(mx + len / 2 + 0.3, 1.52, side * mz, 0.01, 0.01, 10)], () => C.missileTip, undefined, { start: false, end: false });
      for (const [fx, fs] of [[mx - len / 2 + 0.2, 0.22], [mx + len / 2 - 0.5, 0.12]] as [number, number][]) {
        body.box(fx, 1.52 - 0.01, side * mz, 0.32, 0.02, fs * 2 + r * 2, C.missileTip);
        body.box(fx, 1.52 - fs - r, side * mz, 0.32, (fs + r) * 2, 0.02, C.missileTip);
      }
    }
  }

  // ---- two canted fins (outwards 24 degrees), taller and swept: own mesh, with the tail texture (u = chord LE->TE, v = height). The left fin's u is mirrored so its
  //      flag and serial read the right way round on its outer side.
  {
    const outline = airfoilOutline(8, 0.07, 0);
    for (const side of [1, -1] as const) {
      const r: V3[][] = [], cant = (24 * Math.PI) / 180;
      for (let k = 0; k <= 6; k++) {
        const t = k / 6, chord = lerp(3.9, 1.3, t), xle = -3.2 - 2.4 * t, h = 2.8 * t;
        const y = 2.65 + h * Math.cos(cant), z = side * (1.0 + h * Math.sin(cant));
        r.push(outline.map(([xc, yc]) => [xle - xc * chord, y, z + yc * chord] as V3));
      }
      fin.loft(r, () => C.hullLight, (rr, j) => { const u = outline[j % outline.length][0]; void side; return [u, rr / 6]; }, { start: false, end: true });
    }
  }

  // ---- afterburner nozzle: tapered petals with a hot inner ring
  {
    const n: V3[][] = [[-7.4, 0.82], [-7.9, 0.76], [-8.4, 0.64]].map(([x, r]) => ring(x, 2.2, 0, r, r, 20, 2.3));
    body.loft(n, (rr) => (rr === 2 ? C.dark : C.nozzle), undefined, { start: false, end: false });
    body.loft([ring(-8.38, 2.2, 0, 0.56, 0.56, 20), ring(-7.8, 2.2, 0, 0.42, 0.42, 20)], () => C.nozzleHot, undefined, { start: true, end: true });
  }
  // ---- pitot probe and small blade antennas
  body.box(8.55, 1.94, 0, 0.7, 0.03, 0.03, C.strut);
  body.box(-1.0, 2.84, 0, 0.5, 0.18, 0.04, C.dark);
  body.box(2.0, 1.4, 0, 0.4, 0.12, 0.04, C.dark);

  // ---- landing gear (hidden in flight): nose leg + two main legs, with gear doors
  const wheel = (x: number, z: number, r: number, w: number): void => {
    gear.cylinder('z', x, r, z, r, w, C.tyre, 14);
    gear.cylinder('z', x, r, z, r * 0.55, w + 0.03, C.hub, 10);
  };
  gear.box(5.2, 0.3, 0, 0.14, 1.15, 0.14, C.strut);
  gear.box(5.15, 0.55, 0, 0.36, 0.06, 0.08, C.strut); // torque link
  wheel(5.2, 0, 0.3, 0.18);
  gear.box(5.0, 0.9, 0.26, 1.1, 0.5, 0.03, C.hull); // nose gear doors
  gear.box(5.0, 0.9, -0.26, 1.1, 0.5, 0.03, C.hull);
  for (const side of [1, -1] as const) {
    gear.box(-1.2, 0.4, side * 1.65, 0.2, 1.1, 0.2, C.strut);
    gear.box(-0.9, 0.9, side * 1.45, 0.6, 0.08, 0.06, C.strut); // side brace
    wheel(-1.2, side * 1.65, 0.42, 0.26);
    gear.box(-1.2, 0.95, side * 1.95, 1.3, 0.6, 0.03, C.hull); // main gear door
  }
  lights.box(-7.7, 2.95, 0, 0.2, 0.16, 0.16, C.lightWhite);
  lights.box(0.0, 1.38, 0, 0.18, 0.1, 0.18, C.lightRed); // belly beacon

  void mix;
  return { fuselage: fuse.build(), body: body.build(), fin: fin.build(), gear: gear.build(), lights: lights.build() };
}
