// 5 train prototypes with full exterior and interior (seats, berths, poles, lights, cab desk). The roof is a separate child group
// named "roof": hide it (group.getObjectByName('roof').visible = false) to look inside. Train runs along +x from 0 to its length,
// centred on z = 0, rail head at y = 0. "length" = wanted train length; the car count is derived from it.
import * as THREE from 'three';
import { ProtoBuilder, type MatKey, v3, type V3, line, type ProfilePt } from './ProtoKit';
import type { ProtoDef, ProtoInfo } from './Types';
import { STD, check, fact } from './Eng';

interface CarStyle {
  W: number; // body width
  floorY: number; // floor top above rail
  wallTop: number; // where the roof curve starts
  roofTop: number;
  winY0: number; winY1: number; // window band
  pitch: number; // window spacing
  body: MatKey; stripe: MatKey; stripe2?: MatKey; roof: MatKey;
  wall: MatKey; floor: MatKey;
  doors: number[]; // door centres, 0..1 along the car
  doorW: number;
}

export type CarKind = 'loco' | 'cab' | 'coach';
/** One car in its build frame: x from 0 (front, direction of travel = -x) to length, z lateral, y = 0 at rail top. */
export interface RawCar { kind: CarKind; length: number; group: THREE.Group; bogies: number[] }

export const BG = 1.676; // Bangladesh broad gauge
export const MG = 1.0; // Bangladesh metre gauge
export const SG = 1.435; // standard gauge (Dhaka MRT)
/** Metre-gauge car envelope used when gauge < 1.3 m (BR MG coaches ~2.9 m wide, ~3.75 m high). */
export const MG_ENVELOPE = { W: 2.9, H: 3.75 };

class TrainBuilder {
  readonly b = new ProtoBuilder();
  readonly r = new ProtoBuilder(); // roof + ceiling (hideable)
  readonly w = new ProtoBuilder(); // running gear (never scaled, follows the gauge)
  seatLogged = false;
  private bogieXs: number[] = [];
  constructor(readonly s: CarStyle, readonly gaugeM = BG) {}

  /** Bogie with 2 axles (2.5 m wheelbase) at x. Wheels sit on the rails at ±gauge/2. */
  bogie(x: number): void {
    const b = this.w, g = this.gaugeM, hz = g / 2 + 0.03, fw = g + 0.52;
    b.box('steelDark', x, 0.75, 0, 3.0, 0.35, fw);
    for (const dx of [-1.25, 1.25]) for (const z of [-hz, hz]) b.rod('steelDark', v3(x + dx, 0.46, z - 0.07), v3(x + dx, 0.46, z + 0.07), 0.46, 16);
    for (const dx of [-1.25, 1.25]) b.rod('steelGrey', v3(x + dx, 0.46, -hz - 0.06), v3(x + dx, 0.46, hz + 0.06), 0.08, 8);
    for (const z of [-fw / 2 + 0.05, fw / 2 - 0.05]) b.column('steelYellow', x, z, 0.6, 1.0, 0.12, 8);
    this.bogieXs.push(x);
  }

  /** Finish the car drawn so far (x 0..len) into its own group: children "body" (with "roof") and "running". */
  car(kind: CarKind, len: number): RawCar {
    const body = this.b.build('body');
    const roof = this.r.build('roof');
    roof.name = 'roof';
    body.add(roof);
    if (this.gaugeM < 1.3) body.scale.set(1, Math.min(1, MG_ENVELOPE.H / this.s.roofTop), Math.min(1, MG_ENVELOPE.W / this.s.W));
    const run = this.w.build('running');
    const g = new THREE.Group();
    g.name = kind;
    g.add(body, run);
    const bogies = this.bogieXs;
    this.bogieXs = [];
    return { kind, length: len, group: g, bogies };
  }

  /** Hollow car body from x0 to x1 with windows, doors, floor, underframe, roof. ends: which end walls to draw. */
  shell(x0: number, x1: number, ends: [boolean, boolean] = [true, true]): void {
    const { b, r, s } = this;
    const len = x1 - x0, hw = s.W / 2;
    // floor, underframe, equipment
    b.box('steelDark', (x0 + x1) / 2, s.floorY - 0.35, 0, len, 0.4, s.W - 0.2);
    b.box(s.floor, (x0 + x1) / 2, s.floorY - 0.05, 0, len - 0.1, 0.1, s.W - 0.12);
    for (let x = x0 + 5; x < x1 - 5; x += 3.5) b.box('steelGrey', x, s.floorY - 0.85, 0, 2.2, 0.6, s.W * 0.6);
    // side walls: segments along x
    const doorsX = s.doors.map((t) => x0 + t * len);
    const step = 0.25;
    for (const side of [-1, 1]) {
      const z = side * (hw - 0.04);
      // lower / upper panels drawn as runs between doors
      const runs: [number, number][] = [];
      let a = x0;
      for (const d of [...doorsX].sort((p, q) => p - q)) { runs.push([a, d - s.doorW / 2]); a = d + s.doorW / 2; }
      runs.push([a, x1]);
      for (const [ra, rb] of runs) {
        if (rb - ra < 0.05) continue;
        const cx = (ra + rb) / 2, w = rb - ra;
        b.box(s.body, cx, (s.floorY - 0.6 + s.winY0) / 2, z, w, s.winY0 - s.floorY + 0.6, 0.08);
        b.box(s.body, cx, (s.winY1 + s.wallTop) / 2, z, w, s.wallTop - s.winY1, 0.08);
        b.box(s.wall, cx, (s.floorY + s.winY0) / 2, z - side * 0.06, w, s.winY0 - s.floorY, 0.04);
        b.box(s.stripe, cx, s.winY0 - 0.25, z + side * 0.03, w, 0.22, 0.04);
        if (s.stripe2) b.box(s.stripe2, cx, s.winY1 + 0.18, z + side * 0.03, w, 0.12, 0.04);
        // window glass + piers
        b.box('glass', cx, (s.winY0 + s.winY1) / 2, z, w, s.winY1 - s.winY0, 0.03);
        const n = Math.max(1, Math.round(w / s.pitch));
        for (let i = 0; i <= n; i++) b.box(s.body, ra + (w * i) / n, (s.winY0 + s.winY1) / 2, z, 0.28, s.winY1 - s.winY0, 0.1);
      }
      // doors (closed, with a window)
      for (const d of doorsX) {
        b.box(s.body, d, (s.floorY - 0.3 + s.wallTop) / 2, z + side * 0.02, s.doorW, s.wallTop - s.floorY + 0.3, 0.06);
        for (const dd of s.doorW > 1.4 ? [-s.doorW / 4, s.doorW / 4] : [0]) b.box('glass', d + dd, s.winY0 + 0.6, z + side * 0.06, s.doorW / (s.doorW > 1.4 ? 2 : 1) - 0.3, 1.1, 0.02);
        b.box('rubber', d, (s.floorY + s.wallTop) / 2, z + side * 0.06, 0.05, s.wallTop - s.floorY - 0.2, 0.02);
      }
      void step;
    }
    // end walls with a gangway door
    for (const [i, x] of [[0, x0], [1, x1]] as const) {
      if (!ends[i]) continue;
      for (const zz of [-1, 1]) b.box(s.body, x, (s.floorY + s.wallTop) / 2, zz * (hw / 2 + 0.4), 0.08, s.wallTop - s.floorY, hw - 0.8);
      b.box(s.body, x, s.wallTop - 0.25, 0, 0.08, 0.5, 1.6);
      b.box('rubber', x + (i === 0 ? -0.35 : 0.35), (s.floorY + s.wallTop) / 2, 0, 0.6, s.wallTop - s.floorY, 1.9);
    }
    // roof: outer shell + ceiling
    const roofProf = (y0: number, y1: number, half: number, t: number): ProfilePt[] => {
      const o: ProfilePt[] = [], ii: ProfilePt[] = [];
      for (let k = 0; k <= 12; k++) {
        const ang = Math.PI * (k / 12), u = -Math.cos(ang) * half, f = Math.sin(ang);
        o.push([u, y0 + (y1 - y0) * Math.pow(f, 0.6) + t, true]);
        ii.push([u * 0.98, y0 + (y1 - y0) * Math.pow(f, 0.6), true]);
      }
      return [...o, ...ii.reverse()];
    };
    const path = line(v3(x0, 0, 0), v3(x1, 0, 0), 4);
    r.sweep(s.roof, path, roofProf(s.wallTop, s.roofTop, hw, 0.06));
    r.box(s.wall, (x0 + x1) / 2, s.wallTop - 0.02, 0, len - 0.2, 0.04, s.W - 0.2);
    for (let x = x0 + 1.5; x < x1 - 1; x += 2.6) r.box('lamp', x, s.wallTop - 0.06, 0, 1.6, 0.04, 0.3);
    for (const zz of [-1, 1]) for (let x = x0 + 1.5; x < x1 - 1; x += 3) b.box('steelGrey', x, s.winY1 + 0.25, zz * (hw - 0.35), 2.4, 0.04, 0.5); // luggage racks
  }

  /** Transverse seat facing +x (dir 1) or -x (dir -1), seat width w, at (x, z). */
  seat(x: number, z: number, dir: number, mat: MatKey, w = 0.48, recline = 0.12): void {
    const b = this.b, y = this.s.floorY;
    b.box(mat, x, y + 0.45, z, 0.5, 0.14, w);
    b.beam(mat, v3(x - dir * 0.27, y + 0.5, z), v3(x - dir * (0.27 + recline), y + 1.25, z), w, 0.14);
    b.box(mat, x - dir * (0.29 + recline), y + 1.32, z, 0.14, 0.18, w * 0.75);
    b.box('steelGrey', x, y + 0.2, z, 0.3, 0.4, 0.08);
    b.box('steelGrey', x, y + 0.66, z + w / 2, 0.42, 0.05, 0.05);
  }

  /** Rows of seats from x0..x1, config e.g. [2, 2] (left, right), aisle in between. */
  seatRows(x0: number, x1: number, cfg: [number, number], pitch: number, mat: MatKey, w = 0.48, facing: 'one' | 'face' = 'face'): void {
    const hw = this.s.W / 2 - 0.15;
    const zs: number[] = [];
    for (let i = 0; i < cfg[0]; i++) zs.push(-hw + w / 2 + i * w);
    for (let i = 0; i < cfg[1]; i++) zs.push(hw - w / 2 - i * w);
    const mid = (x0 + x1) / 2;
    if (!this.seatLogged) {
      this.seatLogged = true;
      check('Seat pitch', pitch, 'm', STD.seatPitchMin, undefined, 'Chair car pitch ≥ 0.85 m');
      check('Aisle width', 2 * hw - (cfg[0] + cfg[1]) * w, 'm', 0.45, undefined, 'Aisle ≥ 0.45 m');
      fact('Seating', `${cfg[0]}+${cfg[1]}, seat ${Math.round(w * 1000)} mm`);
    }
    for (let x = x0 + pitch / 2; x < x1; x += pitch) {
      const dir = facing === 'one' ? 1 : x < mid ? 1 : -1;
      for (const z of zs) this.seat(x, z, dir, mat, w);
    }
  }

  /** Loading-gauge / size checks for a car of length len. gauge: max width and height above rail. */
  gauge(len: number, ref: { L: number; W: number; H: number }, maxW: number, maxH: number, refName: string): void {
    const s = this.s;
    check('Car body width', s.W, 'm', undefined, maxW, `Loading gauge ≤ ${maxW} m`);
    check('Car height above rail', s.roofTop, 'm', undefined, maxH, `Loading gauge ≤ ${maxH} m`);
    check('Car length vs reference', len, 'm', ref.L - 0.6, ref.L + 0.6, `${refName} ${ref.L} m`);
    fact('Car size (L × W × H)', `${len} × ${s.W} × ${s.roofTop} m`);
    fact('Floor height above rail', `${s.floorY} m`);
  }

}

/** Cab front: a nose swept along x with a shrinking ellipse cross-section. dir = -1 at the train start (nose to -x). */
function nose(t: TrainBuilder, xBase: number, len: number, dir: number, mat: MatKey, stripe: MatKey, sharp = 1): void {
  const { b, s } = t;
  const n = 14;
  const path: V3[] = [];
  for (let i = 0; i <= n; i++) path.push(v3(xBase + dir * len * (i / n), 0, 0));
  if (dir < 0) path.reverse();
  const prof = (i: number): ProfilePt[] => {
    const k = dir < 0 ? n - i : i;
    const f = Math.pow(1 - k / n, 0.5 * sharp) * 0.98 + 0.02;
    const pts: ProfilePt[] = [];
    const yc = s.floorY + 0.2, hy = (s.roofTop - s.floorY + 0.4) / 2;
    for (let j = 0; j < 16; j++) {
      const a = (j / 16) * Math.PI * 2;
      const hwz = (s.W / 2) * (0.35 + 0.65 * f), hyy = hy * (0.25 + 0.75 * f);
      pts.push([Math.cos(a) * hwz, yc + hy - (hy - hyy) * 1.6 + Math.sin(a) * hyy + (1 - f) * -0.2, true]);
    }
    return pts;
  };
  b.sweep(mat, path, prof);
  // windscreen and headlights
  const wx = xBase + dir * len * 0.38;
  b.beam('window', v3(wx, s.winY1 + 0.15, 0), v3(xBase + dir * len * 0.62, s.winY0 + 0.35, 0), 1.9, 0.05);
  for (const z of [-0.8, 0.8]) b.box('headlight', xBase + dir * len * 0.86, s.floorY + 0.15, z, 0.3, 0.18, 0.4);
  b.sweep(stripe, path, (i) => prof(i).map(([u, y]) => [u * 1.005, y < s.floorY + 0.4 && y > s.floorY - 0.1 ? y : s.floorY + 0.12, true] as ProfilePt).slice(0, 2).concat([[0, s.floorY, true]]), false, false);
}

interface TrainType {
  id: string; name: string; bn: string; about: string;
  defaultGauge: number;
  gap: number; // coupler gap between car bodies
  count(L: number): number; // car count for a wanted train length (gallery)
  style: CarStyle;
  checks(t: TrainBuilder): void;
  cars(t: TrainBuilder, n: number): RawCar[]; // n = cars (for t01: coaches behind the loco)
}

// ------------------------------------------------------------------------------------------------ 1. intercity (loco + coaches)
const T01: TrainType = {
  id: 'train-01', name: 'Intercity (diesel loco + coaches)', bn: 'আন্তঃনগর ট্রেন', about: 'Blue diesel loco + green coaches, 2+2 chair seats inside',
  defaultGauge: BG, gap: 0.96,
  count: (L) => Math.max(1, Math.round((L - 21) / 24.5)),
  style: { W: 3.24, floorY: 1.3, wallTop: 3.55, roofTop: 4.0, winY0: 2.1, winY1: 3.0, pitch: 1.9, body: 'trainGreen', stripe: 'cream', stripe2: 'cream', roof: 'steelGrey', wall: 'interior', floor: 'floorVinyl', doors: [0.05, 0.95], doorW: 0.9 },
  checks: (t) => t.gauge(23.54, STD.lhbCoach, 3.25, 4.265, 'LHB coach'),
  cars(t, n) {
    const { b } = t;
    const out: RawCar[] = [];
    // diesel locomotive (cab at both ends, engine room), 20 m
    b.box('steelBlue', 10, 2.4, 0, 17, 2.6, 3.0);
    b.box('steelYellow', 10, 1.55, 0, 19.6, 0.5, 3.04);
    b.box('steelDark', 10, 0.95, 0, 19.8, 0.5, 2.9);
    for (const x of [1.6, 18.4]) { b.box('steelBlue', x, 2.55, 0, 3.2, 2.9, 3.0); b.box('window', x, 3.4, 0, 3.22, 0.75, 2.6); }
    b.box('steelYellow', 0.05, 2.2, 0, 0.1, 1.1, 2.6);
    for (const z of [-0.9, 0.9]) b.box('headlight', -0.02, 2.0, z, 0.06, 0.25, 0.3);
    b.box('steelGrey', 10, 4.0, 0, 13, 0.2, 2.6);
    for (let x = 5; x < 16; x += 1.2) for (const z of [-1.51, 1.51]) b.box('steelDark', x, 2.6, z, 0.9, 1.2, 0.02);
    b.column('steelDark', 12, 0, 4.0, 4.5, 0.25, 10);
    b.box('steelGrey', 1.6, 2.1, 0, 0.6, 0.9, 2.2); // cab desk
    for (const x of [4, 16]) t.bogie(x);
    out.push(t.car('loco', 20));
    for (let i = 0; i < n; i++) {
      t.shell(0, 23.54);
      t.seatRows(1.4, 22.14, [2, 2], 0.95, 'seatBlue', 0.5);
      for (const x of [3, 20.54]) t.bogie(x);
      out.push(t.car('coach', 23.54));
    }
    return out;
  },
};

// ------------------------------------------------------------------------------------------------ 2. metro EMU
const T02: TrainType = {
  id: 'train-02', name: 'Metro EMU', bn: 'মেট্রো ট্রেন', about: 'Silver 6-car EMU, side benches, poles, hand straps, pantographs',
  defaultGauge: SG, gap: 1.0,
  count: (L) => Math.max(2, Math.min(8, Math.round(L / 20.8))),
  style: { W: 2.95, floorY: 1.1, wallTop: 3.45, roofTop: 3.9, winY0: 1.95, winY1: 2.85, pitch: 2.4, body: 'trainSilver', stripe: 'trainRed', stripe2: 'steelBlue', roof: 'trainSilver', wall: 'interior', floor: 'floorVinyl', doors: [0.14, 0.38, 0.62, 0.86], doorW: 1.4 },
  checks: (t) => t.gauge(19.8, STD.metroCar, 2.95, 4.1, 'Dhaka MRT-6 car'),
  cars(t, n) {
    const { b } = t;
    const out: RawCar[] = [];
    for (let i = 0; i < n; i++) {
      const x0 = 0, x1 = 19.8;
      const first = i === 0, last = i === n - 1;
      const c0 = first ? x0 + 2 : x0, c1 = last ? x1 - 2 : x1;
      t.shell(c0, c1, [!first, !last]);
      if (first) nose(t, c0, 2.0, -1, 'trainSilver', 'trainRed', 0.6);
      if (last) nose(t, c1, 2.0, 1, 'trainSilver', 'trainRed', 0.6);
      // longitudinal benches between doors + poles + hand rails
      const doors = [0.14, 0.38, 0.62, 0.86].map((d) => c0 + d * (c1 - c0));
      const segs: [number, number][] = [[c0 + 0.6, doors[0] - 0.9], [doors[0] + 0.9, doors[1] - 0.9], [doors[1] + 0.9, doors[2] - 0.9], [doors[2] + 0.9, doors[3] - 0.9], [doors[3] + 0.9, c1 - 0.6]];
      for (const [a, z] of segs) {
        if (z - a < 0.5) continue;
        for (const side of [-1, 1]) {
          b.box('seatBlue', (a + z) / 2, t.s.floorY + 0.45, side * 1.2, z - a, 0.12, 0.5);
          b.box('seatBlue', (a + z) / 2, t.s.floorY + 0.8, side * 1.4, z - a, 0.6, 0.1);
          b.box('steelGrey', (a + z) / 2, t.s.floorY + 0.2, side * 1.2, z - a, 0.4, 0.4);
          b.column('steelGrey', a - 0.1, side * 0.95, t.s.floorY, t.s.wallTop, 0.025, 6);
        }
      }
      for (const d of doors) b.column('steelGrey', d, 0, t.s.floorY, t.s.wallTop, 0.03, 6);
      for (const side of [-1, 1]) b.rod('steelGrey', v3(c0 + 0.5, t.s.wallTop - 0.35, side * 0.6), v3(c1 - 0.5, t.s.wallTop - 0.35, side * 0.6), 0.02, 6);
      for (let x = c0 + 1; x < c1 - 1; x += 0.6) for (const side of [-1, 1]) b.box('rubber', x, t.s.wallTop - 0.6, side * 0.6, 0.04, 0.45, 0.12);
      for (const x of [x0 + 3, x1 - 3]) t.bogie(x);
      if (i % 2 === 1) { // pantograph on every second car
        t.r.beam('steelDark', v3(x0 + 9, t.s.roofTop + 0.1, 0), v3(x0 + 10.2, t.s.roofTop + 1.1, 0), 0.08, 0.08);
        t.r.beam('steelDark', v3(x0 + 10.2, t.s.roofTop + 1.1, 0), v3(x0 + 9.6, t.s.roofTop + 1.7, 0), 0.08, 0.08);
        t.r.box('steelDark', x0 + 9.6, t.s.roofTop + 1.75, 0, 0.2, 0.06, 1.6);
      }
      t.r.box('steelGrey', x0 + 5, t.s.roofTop + 0.15, 0, 3, 0.35, 1.8);
      out.push(t.car(first || last ? 'cab' : 'coach', 19.8));
    }
    return out;
  },
};

// ------------------------------------------------------------------------------------------------ 3. high-speed
const T03: TrainType = {
  id: 'train-03', name: 'High-speed train', bn: 'হাই-স্পিড ট্রেন', about: 'Long aerodynamic nose, 2+3 seats',
  defaultGauge: BG, gap: 1.0,
  count: (L) => Math.max(2, Math.round(L / 26)),
  style: { W: 3.38, floorY: 1.25, wallTop: 3.4, roofTop: 3.85, winY0: 2.0, winY1: 2.75, pitch: 1.0, body: 'steelWhite', stripe: 'steelBlue', stripe2: 'steelYellow', roof: 'steelWhite', wall: 'interior', floor: 'floorVinyl', doors: [0.06, 0.94], doorW: 0.95 },
  checks: (t) => t.gauge(25, STD.hsCar, 3.4, 4.0, 'High-speed car'),
  cars(t, n) {
    const out: RawCar[] = [];
    for (let i = 0; i < n; i++) {
      const x0 = 0, x1 = 25;
      const first = i === 0, last = i === n - 1;
      const c0 = first ? x0 + 9 : x0, c1 = last ? x1 - 9 : x1;
      t.shell(c0, c1, [!first, !last]);
      if (first) nose(t, c0, 9, -1, 'steelWhite', 'steelBlue', 1.6);
      if (last) nose(t, c1, 9, 1, 'steelWhite', 'steelBlue', 1.6);
      t.seatRows(c0 + 1.6, c1 - 1.6, [2, 3], 1.02, i % 3 === 0 ? 'seatRed' : 'seatBlue', 0.5, 'one');
      for (const x of [x0 + 3.5, x1 - 3.5]) t.bogie(x);
      if (first || last) t.b.box('steelGrey', first ? c0 - 1 : c1 + 1, t.s.floorY + 0.5, 0, 1.2, 1, 2.4); // cab desk
      if (i === 1) { t.r.beam('steelDark', v3(4, 4.0, 0), v3(5.4, 5.1, 0), 0.08, 0.08); t.r.box('steelDark', 5.0, 5.2, 0, 0.2, 0.06, 1.6); }
      out.push(t.car(first || last ? 'cab' : 'coach', 25));
    }
    return out;
  },
};

// ------------------------------------------------------------------------------------------------ 4. night sleeper
const T04: TrainType = {
  id: 'train-04', name: 'Night sleeper', bn: 'স্লিপার কোচ (রাতের ট্রেন)', about: 'Compartments with 4 berths, side corridor',
  defaultGauge: BG, gap: 0.96,
  count: (L) => Math.max(1, Math.round(L / 24.5)),
  style: { W: 3.24, floorY: 1.3, wallTop: 3.6, roofTop: 4.04, winY0: 2.05, winY1: 2.95, pitch: 2.1, body: 'steelBlue', stripe: 'cream', stripe2: 'steelYellow', roof: 'steelGrey', wall: 'wood', floor: 'floorVinyl', doors: [0.05, 0.95], doorW: 0.9 },
  checks(t) {
    t.gauge(23.54, STD.lhbCoach, 3.25, 4.265, 'LHB sleeper');
    fact('Berths', '4 per 2.1 m compartment (lower 0.55 m, upper 1.75 m), side corridor');
    check('Corridor width', t.s.W / 2 - 0.55 - 0.1, 'm', 0.65, undefined, 'Sleeper side corridor ≥ 0.65 m');
  },
  cars(t, n) {
    const { b } = t;
    const out: RawCar[] = [];
    for (let i = 0; i < n; i++) {
      const x0 = 0, x1 = 23.54;
      t.shell(x0, x1);
      // side corridor on +z, compartments on -z with 4 berths each
      const comp = 2.1, cz0 = -t.s.W / 2 + 0.1, cz1 = 0.55;
      for (let x = x0 + 1.4; x + comp <= x1 - 1.2; x += comp) {
        b.box('wood', x, (t.s.floorY + t.s.wallTop) / 2, (cz0 + cz1) / 2, 0.06, t.s.wallTop - t.s.floorY, cz1 - cz0);
        b.box('wood', x + comp / 2 - 0.45, (t.s.floorY + t.s.wallTop) / 2, cz1, comp - 0.95, t.s.wallTop - t.s.floorY, 0.05);
        for (const [dx, lvl] of [[0.4, 0.55], [0.4, 1.75], [comp - 0.4, 0.55], [comp - 0.4, 1.75]] as const) {
          b.box('seatGreen', x + dx, t.s.floorY + lvl, (cz0 + cz1) / 2 - 0.1, 0.7, 0.18, cz1 - cz0 - 0.3);
          b.box('plaster', x + dx, t.s.floorY + lvl + 0.13, (cz0 + cz1) / 2 - 0.4, 0.5, 0.1, 0.35);
        }
        b.box('wood', x + comp / 2, t.s.floorY + 0.75, cz0 + 0.25, 0.5, 0.05, 0.35); // little table
        b.box('steelGrey', x + comp - 0.1, t.s.floorY + 1.2, cz1 - 0.2, 0.04, 1.4, 0.3); // ladder
      }
      for (const x of [x0 + 3, x1 - 3]) t.bogie(x);
      out.push(t.car('coach', 23.54));
    }
    return out;
  },
};

// ------------------------------------------------------------------------------------------------ 5. double-decker coach
const UP = 2.5; // upper floor
const T05: TrainType = {
  id: 'train-05', name: 'Double-decker coach', bn: 'ডাবল-ডেকার কোচ', about: 'Two seat levels with stairs at the doors',
  defaultGauge: BG, gap: 0.6,
  count: (L) => Math.max(1, Math.round(L / 27)),
  style: { W: 2.8, floorY: 0.45, wallTop: 4.45, roofTop: 4.6, winY0: 1.15, winY1: 1.95, pitch: 1.9, body: 'trainRed', stripe: 'steelWhite', stripe2: 'steelWhite', roof: 'steelGrey', wall: 'interior', floor: 'floorVinyl', doors: [0.13, 0.87], doorW: 1.3 },
  checks(t) {
    t.gauge(26.4, { L: 26.4, W: 2.8, H: 4.6 }, 2.82, 4.65, 'UIC double-deck coach');
    check('Headroom lower deck', UP - 0.15 - 0.45, 'm', 1.9, undefined, 'Double-deck ≥ 1.9 m');
    check('Headroom upper deck', 4.45 - UP, 'm', 1.9, undefined, 'Double-deck ≥ 1.9 m');
  },
  cars(t, n) {
    const { b, s } = t;
    const out: RawCar[] = [];
    for (let i = 0; i < n; i++) {
      const x0 = 0, x1 = 26.4;
      t.shell(x0, x1);
      const u0 = x0 + 0.13 * 26.4 + 1.2, u1 = x0 + 0.87 * 26.4 - 1.2;
      for (const side of [-1, 1]) b.box('glass', (u0 + u1) / 2, UP + 0.9, side * (s.W / 2 - 0.03), u1 - u0, 0.75, 0.04);
      for (const side of [-1, 1]) for (let x = u0; x <= u1; x += 1.9) b.box(s.body, x, UP + 0.95, side * (s.W / 2 - 0.04), 0.25, 0.75, 0.1);
      b.box('floorVinyl', (u0 + u1) / 2, UP - 0.05, 0, u1 - u0, 0.12, s.W - 0.15);
      t.seatRows(u0 + 0.3, u1 - 0.3, [2, 2], 0.95, 'seatBlue', 0.5); // lower deck
      for (let x = u0 + 0.3 + 0.475; x < u1 - 0.3; x += 0.95) for (const z of [-1.0, -0.5, 0.5, 1.0]) {
        const dir = x < (u0 + u1) / 2 ? 1 : -1;
        b.box('seatRed', x, UP + 0.42, z, 0.48, 0.12, 0.48);
        b.beam('seatRed', v3(x - dir * 0.26, UP + 0.46, z), v3(x - dir * 0.36, UP + 1.1, z), 0.48, 0.12);
      }
      for (const [xa, xb] of [[u0 - 0.1, u0 + 2], [u1 + 0.1, u1 - 2]]) b.beam('steelGrey', v3(xb, s.floorY, 0), v3(xa, UP, 0), 0.9, 0.12);
      for (const x of [x0 + 2.6, x1 - 2.6]) t.bogie(x);
      out.push(t.car('coach', 26.4));
    }
    return out;
  },
};

const TYPES: TrainType[] = [T01, T02, T03, T04, T05];

/** Gallery build: whole train along +x from 0, front at x = 0, rail top y = 0. Cars are children (named loco/cab/coach). */
function compose(tt: TrainType, L: number): THREE.Group {
  const t = new TrainBuilder(tt.style, tt.defaultGauge);
  tt.checks(t);
  fact('Gauge', `${tt.defaultGauge} m`);
  const cars = tt.cars(t, tt.count(L));
  const g = new THREE.Group();
  g.name = tt.id;
  let x = 0;
  for (const c of cars) { c.group.position.x = x; x += c.length + tt.gap; g.add(c.group); }
  const info: ProtoInfo = { id: tt.id, length: L, deckY: tt.style.floorY, width: tt.style.W };
  g.userData.proto = info;
  g.userData.train = true;
  return g;
}

// ------------------------------------------------------------------------------------------------ game export

export interface TrainCar {
  /** Car root. Local frame: +z = forward (direction of travel), y = 0 at rail top, origin = middle of the car body. */
  group: THREE.Group;
  kind: CarKind;
  /** Body length over the car ends, m. Couple the next car at length/2 + gap/2 behind this one's centre. */
  length: number;
  /** Bogie pivot positions along local z (front first): put these on the track centre line on curves. */
  bogieZ: number[];
}
export interface TrainSet { id: string; gauge: number; gap: number; cars: TrainCar[]; /** sum of car lengths + gaps */ length: number }
export interface TrainOptions { /** total cars incl. loco (train-01) / cab cars. Default: the design's usual size */ cars?: number; /** rail gauge in m: 1.676 BG, 1.0 MG, 1.435 SG */ gauge?: number }

const USUAL_CARS: Record<string, number> = { 'train-01': 8, 'train-02': 6, 'train-03': 8, 'train-04': 8, 'train-05': 6 };

/** Build a train for the game: one THREE.Group per car, see TrainCar for the frame. Car 0 is the front. */
export function buildTrainCars(id: string, opts: TrainOptions = {}): TrainSet {
  const tt = TYPES.find((x) => x.id === id);
  if (!tt) throw new Error('unknown train ' + id);
  const gauge = opts.gauge ?? tt.defaultGauge;
  const total = Math.max(id === 'train-01' ? 2 : id === 'train-02' || id === 'train-03' ? 2 : 1, opts.cars ?? USUAL_CARS[id]);
  const t = new TrainBuilder(tt.style, gauge);
  const raw = tt.cars(t, id === 'train-01' ? total - 1 : total);
  const cars: TrainCar[] = raw.map((c) => {
    const root = new THREE.Group();
    root.name = `${id}-${c.kind}`;
    const pivot = new THREE.Group();
    pivot.rotation.y = Math.PI / 2; // build -x (front) -> +z
    c.group.position.x = -c.length / 2;
    pivot.add(c.group);
    root.add(pivot);
    const bogieZ = c.bogies.map((x) => c.length / 2 - x);
    root.userData = { kind: c.kind, length: c.length, bogieZ, gauge, trainId: id };
    return { group: root, kind: c.kind, length: c.length, bogieZ };
  });
  const length = cars.reduce((s, c) => s + c.length, 0) + tt.gap * (cars.length - 1);
  return { id, gauge, gap: tt.gap, cars, length };
}

export const TRAIN_IDS = TYPES.map((x) => x.id);

export const TRAINS: ProtoDef[] = TYPES.map((tt, i) => ({
  id: tt.id, category: 'train', name: tt.name, bn: tt.bn, material: 'steel', about: tt.about,
  build: (L: number) => compose(tt, L),
  defaultLength: [90, 125, 130, 70, 81][i], minLength: [45, 40, 52, 23, 27][i], maxLength: [400, 200, 400, 400, 400][i],
}));
