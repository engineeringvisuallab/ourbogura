// 10 railway station + 5 metro station prototypes. Tracks run along +x from 0 to L (L = platform length), centred on z = 0.
import * as THREE from 'three';
import { ProtoBuilder, type MatKey, type V3, v3, line, type ProfilePt } from './ProtoKit';
import { railTrack, catenary, pier, lamps } from './Elements';
import type { ProtoDef, ProtoInfo } from './Types';
import { STD, check, fact, logPath } from './Eng';

const GAUGE = 1.676; // BD broad gauge
const MG = 1.435; // metro standard gauge
const RT = 0.66; // rail top above the track base (ballast 0.3 + sleeper + rail)
const PT = RT + STD.platformHeightBG[1]; // BG high-level platform top (0.84 m above rail) = 1.50
const PE = STD.platformEdgeBG; // track centre -> platform coping, 1.68 m
const TC = STD.trackCentresBG; // 5.3 m
const MRT = 0.36; // rail top above slab (ballastless)
const MPH = 1.1; // metro platform above rail top (= car floor, level boarding)
const MPE = STD.platformEdgeMetro; // 1.55 m

/** Build options (the game export switches the parked train and the rails off / changes the gauge). */
const OPTS = { train: true, rails: true, gauge: GAUGE };

/** Engineering checks for a station: platform height above rail, edge distance, track centres, platform length. */
function stationChecks(kind: 'BG' | 'metro', platTop: number, railTop: number, edge: number, centres: number[], L: number, trainLen: number): void {
  const h = platTop - railTop;
  if (kind === 'BG') {
    check('Platform height above rail', h, 'm', STD.platformHeightBG[0], STD.platformHeightBG[1], 'BR/IR high-level platform 0.76–0.84 m');
    check('Platform edge from track centre', edge, 'm', STD.platformEdgeBG - 0.01, STD.platformEdgeBG + 0.05, 'BG 1.68 m (coach 3.24 m + gap)');
    for (const c of centres) check('Track centres', c, 'm', STD.trackCentresBG, undefined, 'BG new lines ≥ 5.3 m');
  } else {
    check('Platform height above rail', h, 'm', STD.platformHeightMetro[0], STD.platformHeightMetro[1], 'Level boarding = car floor ~1.1 m');
    check('Platform edge from track centre', edge, 'm', STD.platformEdgeMetro - 0.01, STD.platformEdgeMetro + 0.05, 'Car 2.95 m / 2 + 75 mm gap');
  }
  check('Platform length vs train', L - trainLen, 'm', 0, undefined, 'Platform ≥ train length');
  fact('Platform length', `${Math.round(L)} m`);
  fact('Train shown', `${Math.round(trainLen)} m`);
}

function finish(b: ProtoBuilder, id: string, L: number, deckY: number, width: number, noGround = false): THREE.Group {
  const g = b.build(id);
  const info: ProtoInfo = { id, length: L, deckY, width };
  g.userData.proto = info;
  if (noGround) g.userData.noGround = true;
  return g;
}

// ------------------------------------------------------------------------------------------------ parts

/** Straight track at z, from x0 to x1, rail head height ~ y + 0.66 (ballast) / y + 0.36 (slab). */
function track(b: ProtoBuilder, x0: number, x1: number, z: number, y = 0, ballast = true, gauge?: number): void {
  if (!OPTS.rails) return;
  railTrack(b, line(v3(x0, y, z), v3(x1, y, z), 5), gauge ?? OPTS.gauge, ballast);
}

/** Platform slab from x0..x1 between z0..z1, top at y, with a yellow safety line along the track edges. */
function platform(b: ProtoBuilder, x0: number, x1: number, z0: number, z1: number, y = 0.9, base = 0, edges: ('a' | 'b')[] = ['a', 'b'], mat: MatKey = 'tile'): void {
  b.box('concreteDark', (x0 + x1) / 2, (base + y - 0.1) / 2, (z0 + z1) / 2, x1 - x0, y - 0.1 - base, z1 - z0);
  b.box(mat, (x0 + x1) / 2, y - 0.05, (z0 + z1) / 2, x1 - x0, 0.1, z1 - z0);
  if (edges.includes('a')) b.box('markingYellow', (x0 + x1) / 2, y + 0.005, z0 + 0.6, x1 - x0, 0.02, 0.3);
  if (edges.includes('b')) b.box('markingYellow', (x0 + x1) / 2, y + 0.005, z1 - 0.6, x1 - x0, 0.02, 0.3);
}

/** Row of columns along x at z. */
function colRow(b: ProtoBuilder, x0: number, x1: number, z: number, y0: number, y1: number, step: number, mat: MatKey = 'steelGrey', r = 0.15): void {
  const n = Math.max(1, Math.round((x1 - x0) / step));
  for (let i = 0; i <= n; i++) b.column(mat, x0 + ((x1 - x0) * i) / n, z, y0, y1, r, 10);
}

/** Box building with a row of windows (and doors) on both long faces. */
function building(b: ProtoBuilder, x: number, z: number, w: number, d: number, h: number, wall: MatKey, roof: MatKey | null, win: MatKey = 'window', arched = false, floors = 1): void {
  b.box(wall, x, h / 2, z, w, h, d);
  if (roof) b.box(roof, x, h + 0.2, z, w + 1, 0.4, d + 1);
  const fh = h / floors;
  for (let f = 0; f < floors; f++) {
    const n = Math.max(1, Math.floor(w / 3.2));
    for (let i = 0; i < n; i++) {
      const wx = x - w / 2 + (w * (i + 0.5)) / n;
      const door = f === 0 && i % 4 === 1;
      const wh = door ? fh * 0.7 : fh * 0.45, wy = f * fh + (door ? wh / 2 : fh * 0.55);
      for (const s of [-1, 1]) {
        b.box(win, wx, wy, z + s * (d / 2 + 0.03), 1.3, wh, 0.08);
        if (arched) {
          const g = new THREE.CylinderGeometry(0.65, 0.65, 0.08, 12, 1, false, -Math.PI / 2, Math.PI);
          g.rotateX(Math.PI / 2);
          g.translate(wx, wy + wh / 2, z + s * (d / 2 + 0.03));
          b.add(win, g);
          b.box('cream', wx, wy + wh / 2 + 0.75, z + s * (d / 2 + 0.05), 1.7, 0.18, 0.1);
        }
      }
    }
  }
}

/** Flat canopy on columns over x0..x1, z0..z1. */
function flatCanopy(b: ProtoBuilder, x0: number, x1: number, z0: number, z1: number, y: number, yBase: number, roof: MatKey = 'tin', col: MatKey = 'steelGrey', cols: number[] = [(z0 + z1) / 2]): void {
  b.box(roof, (x0 + x1) / 2, y, (z0 + z1) / 2, x1 - x0, 0.25, z1 - z0);
  for (const z of cols) colRow(b, x0 + 3, x1 - 3, z, yBase, y - 0.1, 8, col);
}

/** Roof shell swept along x with a profile in (z, y) — profile u = -z because +u is left of +x travel (= -z). */
function shell(b: ProtoBuilder, x0: number, x1: number, prof: [number, number][], mat: MatKey, closed = true): void {
  const pf: ProfilePt[] = prof.map(([z, y]) => [-z, y, true]);
  b.sweep(mat, line(v3(x0, 0, 0), v3(x1, 0, 0), 10), pf, closed);
}

/** Barrel vault (arc) profile, thickness t, from zc - half to zc + half, springing y0, rise. */
function vault(zc: number, half: number, y0: number, rise: number, t = 0.3, n = 16): [number, number][] {
  const outer: [number, number][] = [], inner: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = Math.PI * (i / n), z = zc - Math.cos(a) * half, f = Math.sin(a);
    outer.push([z, y0 + rise * f + t]);
    inner.push([z, y0 + rise * f]);
  }
  return [...outer, ...inner.reverse()];
}

/** Passenger train standing on a track at z. */
function train(b: ProtoBuilder, x0: number, z: number, railTop: number, cars: number, body: MatKey, carLen = 23.5, stripe: MatKey = 'cream', w = 3.24, h = 2.74): number {
  // body from the floor (railTop + 1.3 BG / 1.1 metro) up to railTop + 4.04 (LHB) / 4.0 (metro)
  if (!OPTS.train) return cars * (carLen + 1);
  const y = railTop + (w < 3 ? 1.1 : 1.3) - 1.1; // body bottom (y + 1.1) = car floor
  for (let i = 0; i < cars; i++) {
    const x = x0 + i * (carLen + 1) + carLen / 2;
    b.box(body, x, y + 1.1 + h / 2, z, carLen, h, w);
    b.box('window', x, y + 1.1 + h * 0.62, z, carLen - 1.6, 1.0, w + 0.04);
    b.box(stripe, x, y + 1.1 + h * 0.35, z, carLen, 0.3, w + 0.04);
    b.box('steelGrey', x, y + 1.1 + h + 0.1, z, carLen - 0.6, 0.25, w - 0.6);
    b.box('steelDark', x, y + 0.75, z, carLen - 2, 0.7, w - 0.6);
    for (const d of [-0.32, 0.32]) b.box('steelGrey', x + d * carLen, y + 1.1 + h * 0.4, z, 1.2, h * 0.78, w + 0.05);
  }
  return cars * (carLen + 1);
}

/** Footbridge across z0..z1 at x with stair flights down to each platform listed. */
function footbridge(b: ProtoBuilder, x: number, z0: number, z1: number, y: number, stairs: { z: number; base: number }[], mat: MatKey = 'steelGrey', glass = false): void {
  logPath('walk', line(v3(x, y + 0.25, z0), v3(x, y + 0.25, z1), 2), 4.4, 0.6);
  b.box(mat, x, y, (z0 + z1) / 2, 4.4, 0.5, z1 - z0);
  b.box(glass ? 'glass' : mat, x, y + 1.6, (z0 + z1) / 2, 4.4, 2.6, z1 - z0);
  b.box('tin', x, y + 3.1, (z0 + z1) / 2, 5, 0.25, z1 - z0 + 1);
  for (const s of stairs) {
    b.beam('concreteDark', v3(x + 2.2, y - 0.2, s.z), v3(x + 2.2 + (y - s.base) * 1.7, s.base + 0.2, s.z), 2.2, 0.5);
    b.box(mat, x, (s.base + y) / 2, s.z, 0.5, y - s.base, 0.5);
  }
}

/** Yellow station name boards on posts. */
function boards(b: ProtoBuilder, x0: number, x1: number, z: number, y: number): void {
  for (const x of [x0 + 10, (x0 + x1) / 2, x1 - 10]) {
    for (const d of [-1.2, 1.2]) b.box('steelDark', x + d, y + 1.2, z, 0.1, 2.4, 0.1);
    b.box('steelYellow', x, y + 2.2, z, 3.2, 0.9, 0.12);
  }
}

// ------------------------------------------------------------------------------------------------ railway 1..10

function r01(L: number): THREE.Group {
  // Village halt: one track, low brick platform, small brick hut with tin roof, benches, a tube well
  const b = new ProtoBuilder();
  track(b, -40, L + 40, 0);
  platform(b, 0, L, PE, 8, PT, 0, ['a'], 'concreteWarm');
  building(b, L / 2, 11.5, 10, 5, 4.2, 'brick', null);
  b.beam('tin', v3(L / 2, 4.2, 15), v3(L / 2, 4.0, 8.6), 13, 0.12);
  b.beam('tin', v3(L / 2, 4.6, 11.2), v3(L / 2, 4.2, 15), 13, 0.12);
  for (const x of [L / 2 - 14, L / 2 + 14]) { b.box('wood', x, PT + 0.45, 6, 2.4, 0.1, 0.6); b.box('wood', x, PT + 0.85, 6.3, 2.4, 0.5, 0.08); }
  for (const x of [L / 2 - 6, L / 2 + 6]) b.column('wood', x, 7.2, PT, 4.3, 0.12, 6);
  b.box('tin', L / 2, 4.3, 6.5, 14, 0.12, 4.5);
  boards(b, 0, L, 7.5, PT);
  stationChecks('BG', PT, RT, PE, [], L, 0);
  b.column('steelGreen', L / 2 + 22, 9, 0, 1.2, 0.1, 6);
  return finish(b, 'railway-01', L, PT, 16);
}

function r02(L: number): THREE.Group {
  // Colonial red-brick station: arched windows, cream trim, cast-iron canopy, two platforms, footbridge
  const b = new ProtoBuilder();
  for (const z of [-TC / 2, TC / 2]) track(b, -40, L + 40, z);
  platform(b, 0, L, TC / 2 + PE, 14, PT, 0, ['a']);
  platform(b, 0, L, -12, -TC / 2 - PE, PT, 0, ['b']);
  const bw = Math.min(70, L * 0.4);
  building(b, L / 2, 19, bw, 10, 7, 'brick', 'roofRed', 'window', true);
  b.box('cream', L / 2, 7.1, 19, bw + 0.2, 0.5, 10.2);
  b.box('brick', L / 2, 6, 19, 12, 12, 11); // central gable block
  b.sweep('roofRed', line(v3(L / 2, 0, 13.2), v3(L / 2, 0, 24.8), 12), [[-7, 12, true], [7, 12, true], [0, 15.5, true]]);
  flatCanopy(b, L / 2 - bw / 2 - 20, L / 2 + bw / 2 + 20, 4.6, 13.5, PT + 4.8, PT, 'tin', 'steelGreen', [7.5]);
  flatCanopy(b, L * 0.25, L * 0.75, -12, -4.6, PT + 4.5, PT, 'tin', 'steelGreen', [-8.5]);
  footbridge(b, L * 0.2, -10, 12, RT + 7.4, [{ z: -8.5, base: PT }, { z: 9.5, base: PT }], 'steelGreen');
  boards(b, 0, L, 12.8, PT);
  lamps(b, line(v3(0, PT, -9), v3(L, PT, -9), 10), [0], 30);
  const tl = train(b, L * 0.05, -TC / 2, RT, Math.floor((L * 0.85) / 24.5), 'trainGreen');
  stationChecks('BG', PT, RT, PE, [TC], L, tl + L * 0.05);
  return finish(b, 'railway-02', L, PT, 30);
}

function r03(L: number): THREE.Group {
  // Big junction: 4 tracks, two island platforms with long canopies, overbridge, water tower, electrification
  const b = new ProtoBuilder();
  const zs = [-16.7, -5.4, 5.4, 16.7];
  for (const z of zs) track(b, -50, L + 50, z);
  for (const zc of [-11.05, 11.05]) {
    platform(b, 0, L, zc - 5.65 + PE, zc + 5.65 - PE, PT);
    flatCanopy(b, L * 0.1, L * 0.9, zc - 4.2, zc + 4.2, PT + 4.6, PT, 'roofRed', 'steelDark');
  }
  platform(b, 0, L, -5.4 + PE, 5.4 - PE, PT, 0, ['a', 'b'], 'concreteWarm');
  footbridge(b, L * 0.3, -22, 26, RT + 7.6, [{ z: -11.05, base: PT }, { z: 0, base: PT }, { z: 11.05, base: PT }], 'concrete', true);
  building(b, L / 2, 29, Math.min(90, L * 0.45), 12, 8, 'plaster', 'roofRed', 'window', false, 2);
  b.column('concrete', L - 20, 28, 0, 14, 0.6, 8);
  for (const dz of [-2, 2]) for (const dx of [-2, 2]) b.column('concrete', L - 20 + dx, 28 + dz, 0, 14, 0.3, 8);
  b.column('steelGrey', L - 20, 28, 14, 19, 4, 20);
  for (const z of zs) catenary(b, line(v3(-50, 0.3, z), v3(L + 50, 0.3, z), 10), z < 0 ? -2.4 : 2.4, 50);
  const tl = train(b, L * 0.03, 5.4, RT, Math.floor((L * 0.9) / 24.5), 'trainRed');
  stationChecks('BG', PT, RT, PE, [10.8, 11.3], L, tl + L * 0.03);
  return finish(b, 'railway-03', L, PT, 50);
}

function r04(L: number): THREE.Group {
  // Modern glass station: barrel-vault glass roof on white steel ribs over two side platforms
  const b = new ProtoBuilder();
  for (const z of [-TC / 2, TC / 2]) track(b, -40, L + 40, z);
  for (const s of [-1, 1]) platform(b, 0, L, s > 0 ? TC / 2 + PE : -12, s > 0 ? 12 : -TC / 2 - PE, PT, 0, [s > 0 ? 'a' : 'b']);
  const rx0 = L * 0.15, rx1 = L * 0.85;
  shell(b, rx0, rx1, vault(0, 13, 6, 7, 0.08), 'glass');
  for (let x = rx0; x <= rx1 + 0.1; x += 8) {
    const pts: V3[] = [];
    for (let i = 0; i <= 16; i++) { const a = Math.PI * (i / 16); pts.push(v3(x, 6 + 7 * Math.sin(a), -Math.cos(a) * 13)); }
    b.polyBeam('steelWhite', pts, 0.35, 0.5);
    for (const z of [-13, 13]) b.box('steelWhite', x, 3.45, z, 0.5, 5.1, 0.5);
  }
  building(b, L / 2, 17, Math.min(60, L * 0.35), 9, 6, 'glass', 'steelWhite', 'steelWhite');
  boards(b, 0, L, 11, PT);
  const tl = train(b, L * 0.05, TC / 2, RT, Math.floor((L * 0.85) / 24.5), 'trainSilver', 23.5, 'steelBlue');
  stationChecks('BG', PT, RT, PE, [TC], L, tl + L * 0.05);
  return finish(b, 'railway-04', L, PT, 26);
}

function r05(L: number): THREE.Group {
  // Terminus train shed: big arched shed over 5 tracks, head building with clock at the buffer end
  const b = new ProtoBuilder();
  const zs = [-16, -8, 0, 8, 16]; // 8 m centres: 4.64 m islands between
  for (const z of zs) { track(b, 0, L + 60, z); b.box('steelRed', 1.5, 1.2, z, 0.6, 1.2, 2.6); }
  for (const zc of [-12, -4, 4, 12]) platform(b, 0, L, zc - 4 + PE, zc + 4 - PE, PT, 0, ['a', 'b']);
  platform(b, -18, 2, -22, 22, PT, 0, [], 'concreteWarm'); // concourse at the head
  shell(b, 4, L * 0.8, vault(0, 22, 7, 13, 0.25), 'tin');
  for (let x = 4; x <= L * 0.8 + 0.1; x += 10) {
    const pts: V3[] = [];
    for (let i = 0; i <= 20; i++) { const a = Math.PI * (i / 20); pts.push(v3(x, 7 + 13 * Math.sin(a) - 0.4, -Math.cos(a) * 22)); }
    b.polyBeam('steelDark', pts, 0.4, 0.9);
    for (const z of [-22, 22]) b.box('steelDark', x, 3.5, z, 0.6, 7, 0.6);
  }
  shell(b, 4, L * 0.8, vault(0, 4, 19.6, 1.2, 0.1), 'glass'); // roof lantern
  building(b, -24, 0, 14, 56, 12, 'cream', 'roofRed', 'window', true, 2);
  b.box('cream', -24, 17, 0, 8, 10, 8);
  b.box('steelWhite', -16.9, 18, 0, 0.2, 3, 3);
  b.box('roofRed', -24, 22.8, 0, 9, 1.6, 9);
  const tl = train(b, 4, -8, RT, Math.floor((L * 0.75) / 24.5), 'trainGreen');
  train(b, 4, 8, RT, Math.floor((L * 0.5) / 24.5), 'trainRed');
  stationChecks('BG', PT, RT, PE, [8], L, tl + 4);
  return finish(b, 'railway-05', L, PT, 50);
}

function r06(L: number): THREE.Group {
  // Elevated station: tracks on a viaduct, concourse hall underneath, side platforms with curved roofs
  const b = new ProtoBuilder();
  const H = 9;
  b.box('concrete', L / 2, H - 0.6, 0, L + 120, 1.2, 12);
  for (let x = -55; x <= L + 55; x += 30) pier(b, x, 0, 0, H - 1.2, 12, 'portal');
  for (const z of [-TC / 2, TC / 2]) track(b, -60, L + 60, z, H, false);
  for (const s of [-1, 1]) {
    platform(b, 0, L, s > 0 ? TC / 2 + PE : -11, s > 0 ? 11 : -TC / 2 - PE, H + MRT + STD.platformHeightBG[1], H - 1.2, [s > 0 ? 'a' : 'b']);
    shell(b, L * 0.1, L * 0.9, [[s * 4.5, H + 5.5], [s * 9, H + 6.8], [s * 11.5, H + 5.2], [s * 11.5, H + 4.9], [s * 9, H + 6.5], [s * 4.5, H + 5.2]], 'steelWhite');
    colRow(b, L * 0.1 + 2, L * 0.9 - 2, s * 10.5, H + MRT + STD.platformHeightBG[1], H + 5.4, 9, 'steelWhite');
  }
  building(b, L / 2, 0, Math.min(80, L * 0.5), 22, H - 1.4, 'glass', null, 'steelWhite');
  for (const x of [L * 0.3, L * 0.7]) for (const s of [-1, 1]) b.beam('concreteDark', v3(x, H + MRT + STD.platformHeightBG[1], s * 12), v3(x + 14, 0.2, s * 12), 2.4, 0.5);
  const tl = train(b, L * 0.05, -TC / 2, H + MRT, Math.floor((L * 0.85) / 24.5), 'trainSilver', 23.5, 'trainRed');
  stationChecks('BG', H + MRT + STD.platformHeightBG[1], H + MRT, PE, [TC], L, tl + L * 0.05);
  return finish(b, 'railway-06', L, H + MRT + STD.platformHeightBG[1], 24);
}

function r07(L: number): THREE.Group {
  // Island platform with a butterfly (V) canopy, underpass stairs, station office at the side
  const b = new ProtoBuilder();
  for (const z of [-4 - PE, 4 + PE]) track(b, -40, L + 40, z);
  platform(b, 0, L, -4, 4, PT);
  const x0 = L * 0.12, x1 = L * 0.88;
  b.beam('roofRed', v3(x0, 5.6, 0), v3(x1, 5.6, 0), 0.4, 0.3);
  for (const s of [-1, 1]) shell(b, x0, x1, [[0, 5.6], [s * 5.5, 6.8], [s * 5.5, 7.0], [0, 5.85]], 'roofRed');
  for (let x = x0 + 2; x < x1; x += 9) { b.column('steelDark', x, 0, PT, 5.6, 0.2, 10); for (const s of [-1, 1]) b.beam('steelDark', v3(x, 5.5, 0), v3(x, 6.6, s * 5.1), 0.25, 0.25); }
  b.box('concreteDark', L * 0.3, PT, 0, 8, 0.2, 3.4);
  b.beam('concreteWarm', v3(L * 0.3 - 4, 0.95, 0), v3(L * 0.3 + 4, -2.5, 0), 3, 0.3);
  building(b, L / 2, 15, 40, 8, 4.5, 'plaster', 'steelGreen');
  boards(b, 0, L, 0, PT);
  const tl = train(b, L * 0.05, -4 - PE, RT, Math.floor((L * 0.85) / 24.5), 'trainGreen');
  stationChecks('BG', PT, RT, PE, [8 + 2 * PE], L, tl + L * 0.05);
  return finish(b, 'railway-07', L, PT, 30);
}

function r08(L: number): THREE.Group {
  // Sawtooth roof station: factory-style north-light roof over a wide platform hall, brick end walls
  const b = new ProtoBuilder();
  for (const z of [-8, -2.7, 7.5]) track(b, -40, L + 40, z);
  platform(b, 0, L, -2.7 + PE, 7.5 - PE, PT, 0, ['a', 'b']);
  platform(b, 0, L, -14, -8 - PE, PT, 0, ['b']);
  const x0 = L * 0.15, x1 = L * 0.85, tooth = 8;
  for (let x = x0; x < x1 - 0.1; x += tooth) {
    for (const [zA, zB] of [[-14, -10], [-10, 5.3]] as const) {
      const zc = (zA + zB) / 2, d = zB - zA;
      b.beam('tin', v3(x, 6, zc), v3(x + tooth * 0.8, 8.4, zc), d, 0.15);
      b.box('glass', x + tooth * 0.85, 7.2, zc, 0.08, 2.4, d);
      b.box('steelDark', x + tooth * 0.85, 7.2, zc, 0.2, 2.4, 0.2);
    }
  }
  colRow(b, x0, x1, -12, PT, 6, tooth, 'steelDark', 0.2);
  colRow(b, x0, x1, 2.8, PT, 6, tooth, 'steelDark', 0.2);
  for (const x of [x0 - 1, x1 + 1]) b.box('brick', x, 4.5, 14, 1.2, 9, 8);
  building(b, L / 2, 14, x1 - x0, 8, 7, 'brick', 'tin', 'window', true);
  const tl = train(b, L * 0.05, -2.7, RT, Math.floor((L * 0.85) / 24.5), 'trainRed');
  stationChecks('BG', PT, RT, PE, [5.3], L, tl + L * 0.05);
  return finish(b, 'railway-08', L, PT, 36);
}

function r09(L: number): THREE.Group {
  // Wave-roof station: an undulating white roof over 3 tracks and 2 island platforms
  const b = new ProtoBuilder();
  for (const z of [-10.5, 0, 10.5]) track(b, -40, L + 40, z);
  for (const zc of [-5.25, 5.25]) platform(b, 0, L, zc - 5.25 + PE, zc + 5.25 - PE, PT);
  const x0 = L * 0.1, x1 = L * 0.9;
  const p = line(v3(x0, 0, 0), v3(x1, 0, 0), 2);
  const wave = (x: number) => 9 + 2.4 * Math.sin(((x - x0) / (x1 - x0)) * Math.PI * 4);
  b.sweep('steelWhite', p, (i) => { const y = wave(p[i].x); return [[16, y - 1.4, true], [-16, y + 1.4, true], [-16, y + 1.8, true], [16, y - 1.0, true]]; });
  for (let x = x0 + 4; x < x1; x += 12) for (const zc of [-4.5, 4.5]) {
    const top = wave(x) - (zc / 16) * 1.4;
    b.beam('steelWhite', v3(x, PT, zc), v3(x - 2, top, zc - 3), 0.35, 0.35);
    b.beam('steelWhite', v3(x, PT, zc), v3(x + 2, top, zc + 3), 0.35, 0.35);
  }
  building(b, L / 2, 20, Math.min(70, L * 0.4), 10, 6, 'glass', 'steelWhite', 'steelWhite');
  b.box('concreteWarm', L / 2, PT / 2, 16, Math.min(70, L * 0.4), PT, 4);
  const tl = train(b, L * 0.05, 0, RT, Math.floor((L * 0.85) / 24.5), 'trainSilver', 23.5, 'trainGreen');
  stationChecks('BG', PT, RT, PE, [10.5], L, tl + L * 0.05);
  return finish(b, 'railway-09', L, PT, 34);
}

function r10(L: number): THREE.Group {
  // Freight / container station: loading sidings, rail-mounted gantry crane, warehouse shed, container stacks
  const b = new ProtoBuilder();
  for (const z of [-8.3, -3]) track(b, -50, L + 50, z);
  check('Track centres', 5.3, 'm', STD.trackCentresBG, undefined, 'BG new lines ≥ 5.3 m');
  b.box('concreteDark', L / 2, 0.06, 9, L, 0.12, 20);
  const g0 = L * 0.35;
  for (const z of [-12, 18]) { b.box('rail', L / 2, 0.15, z, L, 0.2, 0.3); }
  for (const dx of [0, 14]) {
    for (const z of [-12, 18]) b.box('steelYellow', g0 + dx, 9, z, 1.2, 18, 1.2);
    b.box('steelYellow', g0 + dx, 18.2, 3, 1.4, 1.6, 34);
  }
  b.box('steelYellow', g0 + 7, 18.2, -12, 15, 1.4, 1.2);
  b.box('steelYellow', g0 + 7, 18.2, 18, 15, 1.4, 1.2);
  b.box('steelDark', g0 + 7, 16.8, -3, 5, 1.6, 3);
  const cols: MatKey[] = ['steelBlue', 'steelRed', 'steelGreen', 'steelOrange', 'steelGrey'];
  let k = 0;
  for (let x = 10; x < L - 10; x += 14) for (let row = 0; row < 3; row++) for (let lev = 0; lev < 1 + ((x * 7 + row) % 3); lev++) b.box(cols[(k++ * 7) % cols.length], x, 1.4 + lev * 2.6, 6 + row * 3, 12, 2.5, 2.4);
  // flat wagons with containers on the siding
  for (let x = 10; x < L * 0.6; x += 15) { b.box('steelDark', x, 1.4, -8, 14, 0.5, 2.8); b.box(cols[(x * 3) % 5 | 0], x, 2.9, -8, 12, 2.5, 2.4); }
  building(b, L * 0.8, 24, Math.min(70, L * 0.3), 18, 9, 'tin', 'tin');
  b.box('concreteDark', L * 0.8, 0.6, 14, Math.min(70, L * 0.3), 1.2, 3);
  return finish(b, 'railway-10', L, 0.9, 50);
}

// ------------------------------------------------------------------------------------------------ metro 1..5

/** Metro viaduct with two tracks at height H from x0..x1. */
function metroViaduct(b: ProtoBuilder, x0: number, x1: number, H: number, span = 30, z = 0): void {
  // track centres 4.2 m (MRT-6 viaduct)
  const p = line(v3(x0, H, z), v3(x1, H, z), 5);
  b.sweep('concrete', p, [[-5, -2.2], [5, -2.2], [5.2, 0], [-5.2, 0]]);
  for (let x = x0 + span / 2; x < x1; x += span) { b.column('concrete', x, z, 0, H - 3.2, 1.0, 16); b.box('concrete', x, H - 2.7, z, 2.2, 1.0, 8); }
  for (const dz of [-2.1, 2.1]) { track(b, x0, x1, z + dz, H, false, MG); catenary(b, line(v3(x0, H, z + dz), v3(x1, H, z + dz), 10), dz > 0 ? 4 : -4, 45); }
}

/** City road under the metro. */
function street(b: ProtoBuilder, x0: number, x1: number, width = 26): void {
  b.box('asphalt', (x0 + x1) / 2, 0.05, 0, x1 - x0, 0.1, width);
  for (let x = x0; x < x1; x += 9) for (const z of [-width / 4, width / 4]) b.box('marking', x, 0.11, z, 3, 0.02, 0.15);
  b.box('concreteWarm', (x0 + x1) / 2, 0.2, 0, x1 - x0, 0.3, 2.4);
}

function m01(L: number): THREE.Group {
  // Elevated side-platform metro station (Dhaka MRT style): concourse level over the road, platform level above, curved roof
  const b = new ProtoBuilder();
  const Hc = 7, Hp = 14;
  street(b, -80, L + 80);
  metroViaduct(b, -80, 0, Hp);
  metroViaduct(b, L, L + 80, Hp);
  b.box('concrete', L / 2, Hc, 0, L, 0.8, 26); // concourse slab
  building(b, L / 2, 0, L * 0.6, 22, 0, 'glass', null);
  b.box('glass', L / 2, Hc + 2.3, 0, L * 0.6, 3.8, 22);
  b.box('concrete', L / 2, Hp - 1.2, 0, L, 1.6, 10.4);
  for (const dz of [-2.1, 2.1]) track(b, 0, L, dz, Hp, false, MG);
  for (const s of [-1, 1]) platform(b, 0, L, s > 0 ? 2.1 + MPE : -10.5, s > 0 ? 10.5 : -2.1 - MPE, Hp + MRT + MPH, Hp - 1.2, [s > 0 ? 'a' : 'b']);
  shell(b, 0, L, vault(0, 12, Hp + 6, 3.5, 0.25), 'steelWhite');
  for (let x = 4; x < L; x += 12) {
    b.column('concrete', x, -8, 0, Hc, 0.8, 12); b.column('concrete', x, 8, 0, Hc, 0.8, 12);
    for (const z of [-11.5, 11.5]) b.box('steelWhite', x, Hp + 3.5, z, 0.4, 5, 0.4);
    b.box('glass', x, Hp + 3.5, -11.5, 12, 4.6, 0.06);
    b.box('glass', x, Hp + 3.5, 11.5, 12, 4.6, 0.06);
  }
  for (const s of [-1, 1]) { b.beam('concreteDark', v3(L * 0.2, Hc, s * 15), v3(L * 0.2 + 12, 0.2, s * 15), 2.4, 0.4); b.box('tin', L * 0.2 + 6, Hc - 0.2, s * 15, 14, 0.2, 3); }
  const tl = train(b, 2, -2.1, Hp + MRT, Math.min(6, Math.floor((L - 4) / 20.8)), 'trainSilver', 19.8, 'trainRed', 2.95, 2.9);
  stationChecks('metro', Hp + MRT + MPH, Hp + MRT, MPE, [], L, tl + 2);
  return finish(b, 'metro-01', L, Hp + 1.1, 26);
}

function m02(L: number): THREE.Group {
  // Elevated island-platform metro station with a tall arched glass roof and a slim tree-like column line
  const b = new ProtoBuilder();
  const Hp = 13;
  street(b, -80, L + 80, 30);
  metroViaduct(b, -80, 0, Hp);
  metroViaduct(b, L, L + 80, Hp);
  b.box('concrete', L / 2, Hp - 1.2, 0, L, 1.6, 18);
  for (const dz of [-6, 6]) track(b, 0, L, dz, Hp, false, MG);
  platform(b, 0, L, -6 + MPE, 6 - MPE, Hp + MRT + MPH, Hp - 1.2);
  shell(b, 0, L, vault(0, 9.5, Hp + 1, 9, 0.1), 'glass');
  for (let x = 0; x <= L + 0.1; x += 10) {
    const pts: V3[] = [];
    for (let i = 0; i <= 16; i++) { const a = Math.PI * (i / 16); pts.push(v3(x, Hp + 1 + 9 * Math.sin(a), -Math.cos(a) * 9.5)); }
    b.polyBeam('steelBlue', pts, 0.3, 0.45);
  }
  for (let x = 15; x < L; x += 30) { b.column('concrete', x, 0, 0, Hp - 2, 1.4, 16); b.box('concrete', x, Hp - 2, 0, 2.6, 1.2, 16); }
  for (const x of [L * 0.25, L * 0.75]) { b.box('glass', x, Hp / 2, 0, 3, Hp, 3); b.box('steelBlue', x, Hp / 2, 0, 3.1, 0.3, 3.1); }
  for (const s of [-1, 1]) { b.box('concrete', L / 2, 6.2, s * 21, 30, 0.6, 6); b.beam('concreteDark', v3(L / 2 + 15, 6.2, s * 21), v3(L / 2 + 26, 0.2, s * 21), 2.4, 0.4); b.box('concrete', L / 2, 6.5, s * 12, 3, 0.5, 12); }
  const tl = train(b, 2, 6, Hp + MRT, Math.min(6, Math.floor((L - 4) / 20.8)), 'trainSilver', 19.8, 'steelBlue', 2.95, 2.9);
  stationChecks('metro', Hp + MRT + MPH, Hp + MRT, MPE, [], L, tl + 2);
  return finish(b, 'metro-02', L, Hp + 1.1, 30);
}

function m03(L: number): THREE.Group {
  // Underground metro station (cut-away): street level with entrance kiosks, concourse level, island platform level
  const b = new ProtoBuilder();
  const D1 = -8, D2 = -16; // concourse floor, platform rail level
  const W = 28;
  // street with a cut-away (only the -z half of the street slab is drawn so you can look in)
  b.box('asphalt', L / 2, -0.25, W / 4 + 6, L + 60, 0.5, W / 2 + 12);
  b.box('concreteWarm', L / 2, -0.25, -W / 2 - 6, L + 60, 0.5, 12);
  // box walls / floors
  b.box('concreteDark', L / 2, (D2 - 1.5) / 2, -W / 2 - 0.5, L, -D2 + 1.5, 1);
  for (const x of [-0.5, L + 0.5]) b.box('concreteDark', x, (D2 - 1.5) / 2, 0, 1, -D2 + 1.5, W);
  b.box('concreteDark', L / 2, D2 - 1, 0, L, 1, W);
  b.box('concrete', L * 0.35, D1 - 0.3, 0, L * 0.7, 0.6, W);
  b.box('concreteDark', L / 2, -0.8, W / 4, L, 0.6, W / 2);
  for (const dz of [-7, 7]) track(b, -30, L + 30, dz, D2 - 0.5, false, MG);
  platform(b, 0, L, -7 + MPE, 7 - MPE, D2 - 0.5 + MRT + MPH, D2 - 0.5);
  for (let x = 8; x < L; x += 12) b.box('tile', x, (D2 + D1) / 2, 0, 0.8, D1 - D2 - 1, 0.8);
  // screen doors
  for (const s of [-1, 1]) { b.box('glass', L / 2, D2 + 2.2, s * (7 - MPE - 0.3), L - 4, 2.2, 0.06); b.box('steelGrey', L / 2, D2 + 3.4, s * (7 - MPE - 0.3), L - 4, 0.25, 0.15); }
  // escalators concourse -> platform and street -> concourse
  b.beam('steelGrey', v3(L * 0.55, D1 - 0.2, 0), v3(L * 0.55 + 14, D2 + 0.7, 0), 2.6, 0.6);
  for (const x of [L * 0.15, L * 0.75]) {
    b.beam('steelGrey', v3(x, -0.1, -W / 2 - 4), v3(x + 13, D1 - 0.2, -W / 2 + 4), 2.6, 0.6);
    b.box('glass', x - 1, 1.6, -W / 2 - 6, 7, 3.2, 4.5);
    b.box('steelGreen', x - 1, 3.3, -W / 2 - 6, 7.6, 0.3, 5);
  }
  // ticket gates on the concourse
  for (let z = -8; z <= 8; z += 2) b.box('steelGrey', L * 0.3, D1 + 0.5, z, 1.2, 1, 0.3);
  const tl = train(b, 2, -7, D2 - 0.5 + MRT, Math.min(6, Math.floor((L - 4) / 20.8)), 'trainSilver', 19.8, 'steelGreen', 2.95, 2.9);
  stationChecks('metro', D2 - 0.5 + MRT + MPH, D2 - 0.5 + MRT, MPE, [], L, tl + 2);
  return finish(b, 'metro-03', L, D2 + 0.6, W, true);
}

function m04(L: number): THREE.Group {
  // Tube station: elevated, fully enclosed glass tube over side platforms, diagonal steel grid, round piers
  const b = new ProtoBuilder();
  const Hp = 12;
  street(b, -80, L + 80);
  metroViaduct(b, -80, 0, Hp);
  metroViaduct(b, L, L + 80, Hp);
  b.box('concrete', L / 2, Hp - 1.2, 0, L, 1.6, 22);
  for (const dz of [-2.1, 2.1]) track(b, 0, L, dz, Hp, false, MG);
  for (const s of [-1, 1]) platform(b, 0, L, s > 0 ? 2.1 + MPE : -10, s > 0 ? 10 : -2.1 - MPE, Hp + MRT + MPH, Hp - 1.2, [s > 0 ? 'a' : 'b']);
  const R = 11, cy = Hp + 1;
  const tube: [number, number][] = [];
  for (let i = 0; i <= 20; i++) { const a = Math.PI * (i / 20); tube.push([-Math.cos(a) * R, cy + Math.sin(a) * R * 0.75]); }
  shell(b, 0, L, [...tube, ...tube.slice().reverse().map(([z, y]) => [z * 0.995, y - 0.05] as [number, number])], 'glass');
  // diagonal grid
  for (let x = -6; x < L + 6; x += 6) {
    const a: V3[] = [], c: V3[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20, ang = Math.PI * t;
      const z = -Math.cos(ang) * R, y = cy + Math.sin(ang) * R * 0.75;
      const xa = Math.min(L, Math.max(0, x + t * 12)), xc = Math.min(L, Math.max(0, x + 12 - t * 12));
      a.push(v3(xa, y, z)); c.push(v3(xc, y, z));
    }
    b.polyBeam('steelDark', a, 0.18, 0.18);
    b.polyBeam('steelDark', c, 0.18, 0.18);
  }
  for (let x = 10; x < L; x += 20) for (const z of [-8, 8]) b.column('concrete', x, z, 0, Hp - 2, 1.0, 16);
  for (const x of [L * 0.2, L * 0.8]) for (const s of [-1, 1]) b.beam('steelDark', v3(x, Hp + 1.1, s * 12), v3(x + 15, 0.2, s * 12), 2.4, 0.5);
  const tl = train(b, 2, 2.1, Hp + MRT, Math.min(6, Math.floor((L - 4) / 20.8)), 'trainSilver', 19.8, 'steelOrange', 2.95, 2.9);
  stationChecks('metro', Hp + MRT + MPH, Hp + MRT, MPE, [], L, tl + 2);
  return finish(b, 'metro-04', L, Hp + 1.1, 26);
}

function m05(L: number): THREE.Group {
  // Interchange metro station: Line A elevated along x (level 2), Line B higher along z (level 3), shared concourse with lifts
  const b = new ProtoBuilder();
  const HA = 12, HB = 22;
  street(b, -80, L + 80);
  b.box('asphalt', L / 2, 0.06, 0, 26, 0.12, L + 160);
  metroViaduct(b, -80, 0, HA);
  metroViaduct(b, L, L + 80, HA);
  b.box('concrete', L / 2, HA - 1.2, 0, L, 1.6, 20);
  for (const dz of [-2.1, 2.1]) track(b, 0, L, dz, HA, false, MG);
  for (const s of [-1, 1]) platform(b, 0, L, s > 0 ? 2.1 + MPE : -10, s > 0 ? 10 : -2.1 - MPE, HA + MRT + MPH, HA - 1.2, [s > 0 ? 'a' : 'b']);
  flatCanopy(b, 0, L, -11, 11, HA + 6, HA + 1.1, 'roofRed', 'steelGrey', [-9.5, 9.5]);
  // line B on a high viaduct along z through the middle
  const BL = L * 0.7;
  const pB = line(v3(L / 2, HB, -BL / 2 - 90), v3(L / 2, HB, BL / 2 + 90), 5);
  b.sweep('concrete', pB, [[-5, -2.2], [5, -2.2], [5.2, 0], [-5.2, 0]]);
  if (OPTS.rails) for (const dx of [-2.1, 2.1]) railTrack(b, pB.map((p) => v3(p.x + dx, p.y, p.z)), MG, false);
  for (let z = -BL / 2 - 75; z < BL / 2 + 90; z += 30) if (Math.abs(z) > 14) { b.column('concrete', L / 2, z, 0, HB - 3.2, 1.2, 16); b.box('concrete', L / 2, HB - 2.7, z, 8, 1.0, 2.2); }
  for (const s of [-1, 1]) platform(b, L / 2 + s * (2.1 + MPE), L / 2 + s * (2.1 + MPE + 6), -BL / 2, BL / 2, HB + MRT + MPH, HB - 1.2);
  for (const s of [-1, 1]) b.box('tin', L / 2 + s * 5.5, HB + 6, 0, 7, 0.3, BL);
  for (let z = -BL / 2 + 5; z < BL / 2; z += 12) if (Math.abs(z) > 12) for (const s of [-1, 1]) b.column('steelGrey', L / 2 + s * 8.5, z, HB + 1.1, HB + 6, 0.2, 10);
  for (const z of [-13, 13]) for (const s of [-1, 1]) b.column('concrete', L / 2 + s * 6, z, 0, HB - 1.2, 1.2, 16);
  for (const s of [-1, 1]) { b.box('glass', L / 2 + s * 14, (HB + 2) / 2, 0, 3, HB + 2, 3); b.box('steelGrey', L / 2 + s * 14, HB + 2.2, 0, 3.4, 0.4, 3.4); }
  const tl = train(b, 2, -2.1, HA + MRT, Math.min(6, Math.floor((L - 4) / 20.8)), 'trainSilver', 19.8, 'trainRed', 2.95, 2.9);
  stationChecks('metro', HA + MRT + MPH, HA + MRT, MPE, [], L, tl + 2);
  return finish(b, 'metro-05', L, HA + 1.1, 26);
}

const rdef = (n: number, name: string, bn: string, about: string, build: (L: number) => THREE.Group, d = 300, min = 150, max = 700): ProtoDef => ({
  id: `railway-${String(n).padStart(2, '0')}`, category: 'railway', name, bn, material: 'mixed', about, build, defaultLength: d, minLength: min, maxLength: max,
});
const mdef = (n: number, name: string, bn: string, about: string, build: (L: number) => THREE.Group): ProtoDef => ({
  id: `metro-${String(n).padStart(2, '0')}`, category: 'metro', name, bn, material: 'mixed', about, build, defaultLength: 180, minLength: 120, maxLength: 260,
});

export const RAILWAY_STATIONS: ProtoDef[] = [
  rdef(1, 'Village halt', 'গ্রামের হল্ট স্টেশন', 'One track, brick hut with tin roof, benches', r01, 200, 100),
  rdef(2, 'Colonial brick station', 'পুরনো লাল ইটের স্টেশন', 'Arched windows, cast-iron canopy, footbridge', r02),
  rdef(3, 'Junction station', 'জংশন স্টেশন', '4 tracks, 2 island platforms, overbridge, water tower', r03, 380, 200),
  rdef(4, 'Modern glass vault', 'আধুনিক গ্লাস স্টেশন', 'Glass barrel roof on white steel ribs', r04),
  rdef(5, 'Terminus train shed', 'টার্মিনাস ট্রেন শেড', 'Big arched shed over 5 tracks, clock building', r05, 320, 160),
  rdef(6, 'Elevated railway station', 'এলিভেটেড রেল স্টেশন', 'Tracks on a viaduct, glass hall underneath', r06),
  rdef(7, 'Butterfly-roof island', 'বাটারফ্লাই ছাদ আইল্যান্ড', 'Island platform under a V canopy', r07, 260, 120),
  rdef(8, 'Sawtooth-roof station', 'স-টুথ ছাদের স্টেশন', 'Factory-style north-light roof, brick walls', r08),
  rdef(9, 'Wave-roof station', 'ঢেউ ছাদের স্টেশন', 'Undulating white roof over 3 tracks', r09, 320, 160),
  rdef(10, 'Freight / container station', 'মালবাহী কন্টেইনার স্টেশন', 'Gantry crane, container stacks, warehouse', r10, 360, 200),
];

export const METRO_STATIONS: ProtoDef[] = [
  mdef(1, 'Elevated side-platform metro', 'এলিভেটেড মেট্রো (সাইড প্ল্যাটফর্ম)', 'Dhaka MRT style: concourse over the road, curved roof', m01),
  mdef(2, 'Elevated island metro', 'এলিভেটেড মেট্রো (আইল্যান্ড)', 'Island platform under a tall arched glass roof', m02),
  mdef(3, 'Underground metro (cut-away)', 'আন্ডারগ্রাউন্ড মেট্রো', 'Street kiosks, concourse, platform with screen doors', m03),
  mdef(4, 'Glass tube metro', 'গ্লাস টিউব মেট্রো', 'Fully enclosed glass tube with a diagonal grid', m04),
  mdef(5, 'Interchange metro (2 lines)', 'ইন্টারচেঞ্জ মেট্রো (২ লাইন)', 'Two lines cross on different levels', m05),
];

// ------------------------------------------------------------------------------------------------ game export

/** Per station: the main platform track (z in the build frame; its platform lies on +z), every track z, rail top y, metro or not. */
const META: Record<string, { main: number; tracks: number[]; railTop: number; metro?: boolean; freight?: boolean }> = {
  'railway-01': { main: 0, tracks: [0], railTop: RT },
  'railway-02': { main: TC / 2, tracks: [-TC / 2, TC / 2], railTop: RT },
  'railway-03': { main: -5.4, tracks: [-16.7, -5.4, 5.4, 16.7], railTop: RT },
  'railway-04': { main: TC / 2, tracks: [-TC / 2, TC / 2], railTop: RT },
  'railway-05': { main: -8, tracks: [-16, -8, 0, 8, 16], railTop: RT },
  'railway-06': { main: TC / 2, tracks: [-TC / 2, TC / 2], railTop: 9 + MRT },
  'railway-07': { main: -4 - PE, tracks: [-4 - PE, 4 + PE], railTop: RT },
  'railway-08': { main: -2.7, tracks: [-8, -2.7, 7.5], railTop: RT },
  'railway-09': { main: 0, tracks: [-10.5, 0, 10.5], railTop: RT },
  'railway-10': { main: -3, tracks: [-8.3, -3], railTop: RT, freight: true },
  'metro-01': { main: 2.1, tracks: [-2.1, 2.1], railTop: 14 + MRT, metro: true },
  'metro-02': { main: -6, tracks: [-6, 6], railTop: 13 + MRT, metro: true },
  'metro-03': { main: -7, tracks: [-7, 7], railTop: -16.5 + MRT, metro: true },
  'metro-04': { main: 2.1, tracks: [-2.1, 2.1], railTop: 12 + MRT, metro: true },
  'metro-05': { main: 2.1, tracks: [-2.1, 2.1], railTop: 12 + MRT, metro: true },
};

export interface StationOptions {
  /** platform length in m (clamped to the design's range) */ length?: number;
  /** draw the station's own rails + ballast (default true; set false when the game lays its own track) */ rails?: boolean;
  /** park a simple train at the platform (default false) */ train?: boolean;
  /** gauge for the BG station rails (metro stations always 1.435) */ gauge?: number;
}

/**
 * Station for the game. Frame: track along x, platform from x = -L/2 to +L/2, main track centre line at z = 0 with its
 * platform on the +z side, y = 0 at the rail top. userData: platformLength, platformTop (above rail), platformEdge (track
 * centre -> coping), tracksZ (every track's centre z), groundY (street / ground level in this frame), metro.
 */
export function buildStation(id: string, opts: StationOptions = {}): THREE.Group {
  const d = [...RAILWAY_STATIONS, ...METRO_STATIONS].find((x) => x.id === id);
  const m = META[id];
  if (!d || !m) throw new Error('unknown station ' + id);
  const L = Math.min(d.maxLength, Math.max(d.minLength, opts.length ?? d.defaultLength));
  const keep = { ...OPTS };
  OPTS.rails = opts.rails ?? true; OPTS.train = opts.train ?? false; OPTS.gauge = opts.gauge ?? GAUGE;
  let inner: THREE.Group;
  try { inner = d.build(L); } finally { Object.assign(OPTS, keep); }
  inner.position.set(-L / 2, -m.railTop, -m.main);
  const g = new THREE.Group();
  g.name = id;
  g.add(inner);
  g.userData = {
    stationId: id, platformLength: L,
    platformTop: m.freight ? 0 : m.metro ? MPH : STD.platformHeightBG[1],
    platformEdge: m.freight ? 0 : m.metro ? MPE : PE,
    tracksZ: m.tracks.map((z) => z - m.main), groundY: -m.railTop, metro: !!m.metro,
  };
  return g;
}

export const STATION_IDS = Object.keys(META);
