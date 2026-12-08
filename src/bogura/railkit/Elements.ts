// Reusable road / rail / structure parts for the prototypes: decks, parapets, lane markings, lamps, piers, trusses, arches, rail track.
import * as THREE from 'three';
import { ProtoBuilder, type MatKey, type V3, v3, line, offsetPath, sampleAt, pathLength, cumulative, lateralFrames } from './ProtoKit';
import { logPath, logLane, setDepth, blockedAt, STD, type PathKind } from './Eng';

export type ParapetStyle = 'jersey' | 'steel' | 'glass' | 'ornate' | 'none';

export interface DeckOpts {
  /** Total deck width (m). */
  width: number;
  /** Lanes per direction (0 = one-way ramp: `oneWayLanes` used). */
  lanesEach?: number;
  oneWayLanes?: number;
  /** Concrete slab thickness under the asphalt. */
  slab?: number;
  slabMat?: MatKey;
  parapet?: ParapetStyle;
  parapetMat?: MatKey;
  /** Raised median barrier width (0 = painted double yellow). */
  median?: number;
  /** Footpath width on each side (0 = none). */
  walk?: number;
  lamps?: number; // spacing, 0 = none
  /** Lamps on the median instead of the edges. */
  medianLamps?: boolean;
  /** Engineering class of this alignment (default: ramp for one-way decks, main otherwise). */
  kind?: PathKind;
  /** Design speed km/h (for the curve-radius check). */
  speed?: number;
}

/** Road deck along a path (path = top of road surface, centre line). */
export function roadDeck(b: ProtoBuilder, path: V3[], o: DeckOpts): void {
  const W = o.width, hw = W / 2;
  const slab = o.slab ?? 0.45;
  const walk = o.walk ?? 0;
  const median = o.median ?? 0;
  b.sweepRect(o.slabMat ?? 'concrete', path, -hw, hw, -slab - 0.06, -0.06);
  const edge = 0.5 + walk;
  b.sweepRect('asphalt', path, -hw + edge, hw - edge, -0.08, 0);
  if (walk > 0) {
    b.sweepRect('concreteWarm', path, -hw + 0.4, -hw + edge, -0.08, 0.2);
    b.sweepRect('concreteWarm', path, hw - edge, hw - 0.4, -0.08, 0.2);
  }
  // markings
  const inner = hw - edge;
  b.sweepRect('marking', path, -inner + 0.25, -inner + 0.4, 0, 0.012);
  b.sweepRect('marking', path, inner - 0.4, inner - 0.25, 0, 0.012);
  const oneWay = (o.lanesEach ?? 0) === 0;
  if (oneWay) {
    const n = o.oneWayLanes ?? 1;
    const lw = Math.min(STD.laneWidth, (inner * 2 - 1.0) / n);
    logLane(lw);
    for (let i = 1; i < n; i++) b.dashes('marking', path, -inner + 0.5 + lw * i, 0.15, 3, 6, 0.012);
  } else {
    const n = o.lanesEach ?? 1;
    if (median > 0) {
      b.sweep('concrete', path, jerseyProfile(-median / 2, median / 2, 0.9));
      b.sweepRect('markingYellow', path, -median / 2 - 0.35, -median / 2 - 0.22, 0, 0.012);
      b.sweepRect('markingYellow', path, median / 2 + 0.22, median / 2 + 0.35, 0, 0.012);
    } else {
      b.sweepRect('markingYellow', path, -0.2, -0.07, 0, 0.012);
      b.sweepRect('markingYellow', path, 0.07, 0.2, 0, 0.012);
    }
    const m0 = Math.max(median / 2 + 0.3, 0.3);
    const lw = Math.min(STD.laneWidth, (inner - 0.5 - m0) / n);
    logLane(lw);
    for (let i = 1; i < n; i++) {
      b.dashes('marking', path, m0 + lw * i, 0.15, 3, 6, 0.012);
      b.dashes('marking', path, -(m0 + lw * i), 0.15, 3, 6, 0.012);
    }
  }
  logPath(o.kind ?? (oneWay ? 'ramp' : 'main'), path, W, slab + 0.06, o.speed);
  const ps = o.parapet ?? 'jersey';
  parapet(b, path, -hw, ps, o.parapetMat, -1);
  parapet(b, path, hw, ps, o.parapetMat, 1);
  if (o.lamps) lamps(b, path, o.medianLamps ? [0] : [-hw + 0.3, hw - 0.3], o.lamps, o.medianLamps ? 0.9 : 0);
}

/** New-Jersey barrier section between u0 and u1 (base), height h. */
export function jerseyProfile(u0: number, u1: number, h: number): [number, number][] {
  const c = (u0 + u1) / 2, hw = (u1 - u0) / 2;
  const top = Math.min(0.12, hw * 0.4);
  return [[u0, 0], [u1, 0], [c + hw * 0.75, 0.3], [c + top, h], [c - top, h], [c - hw * 0.75, 0.3]];
}

/** Parapet on one deck edge. side = -1 (left edge, at -hw) or +1. */
export function parapet(b: ProtoBuilder, path: V3[], u: number, style: ParapetStyle, mat?: MatKey, side = 1): void {
  const inward = -side;
  switch (style) {
    case 'none':
      return;
    case 'jersey': {
      const u0 = u, u1 = u + inward * 0.5;
      b.sweep(mat ?? 'concrete', path, jerseyProfile(Math.min(u0, u1), Math.max(u0, u1), 1.05));
      return;
    }
    case 'steel':
    case 'ornate': {
      const k = mat ?? 'steelGrey';
      const uc = u + inward * 0.25;
      b.sweepRect('concrete', path, Math.min(u, uc + inward * 0.2), Math.max(u, uc + inward * 0.2), 0, 0.3);
      b.sweepRect(k, path, uc - 0.05, uc + 0.05, 1.05, 1.15);
      b.sweepRect(k, path, uc - 0.04, uc + 0.04, 0.65, 0.72);
      const L = pathLength(path);
      const step = style === 'ornate' ? 2.5 : 2;
      for (let s = 0; s <= L; s += step) {
        const { p, left } = sampleAt(path, s);
        const q = p.clone().addScaledVector(left, uc);
        b.box(k, q.x, q.y + 0.7, q.z, 0.08, 0.8, 0.08);
        if (style === 'ornate') b.box('steelYellow', q.x, q.y + 1.2, q.z, 0.14, 0.1, 0.14);
      }
      return;
    }
    case 'glass': {
      const uc = u + inward * 0.25;
      b.sweep('concrete', path, jerseyProfile(Math.min(u, uc + inward * 0.25), Math.max(u, uc + inward * 0.25), 0.9));
      b.sweepRect('glass', path, uc - 0.03, uc + 0.03, 0.9, 3.2);
      b.sweepRect(mat ?? 'steelGrey', path, uc - 0.06, uc + 0.06, 3.2, 3.3);
      const L = pathLength(path);
      for (let s = 0; s <= L; s += 4) {
        const { p, left } = sampleAt(path, s);
        const q = p.clone().addScaledVector(left, uc);
        b.box(mat ?? 'steelGrey', q.x, q.y + 2.1, q.z, 0.12, 2.4, 0.12);
      }
      return;
    }
  }
}

/** Street lamps along a path at the given lateral offsets. Arms point inward (towards u = 0). */
export function lamps(b: ProtoBuilder, path: V3[], us: number[], spacing: number, yBase = 0): void {
  const L = pathLength(path);
  for (let s = spacing / 2; s < L; s += spacing) {
    const { p, left } = sampleAt(path, s);
    for (const u of us) {
      const base = p.clone().addScaledVector(left, u);
      base.y += yBase;
      const top = base.clone(); top.y += 10;
      b.rod('steelGrey', base, top, 0.11, 6, 0.08);
      const arms = u === 0 ? [1, -1] : [u > 0 ? -1 : 1];
      for (const a of arms) {
        const end = top.clone().addScaledVector(left, a * 2.2);
        b.rod('steelGrey', top, end, 0.06, 5);
        b.box('lamp', end.x, end.y - 0.08, end.z, 0.6, 0.12, 0.6);
      }
    }
  }
}

export type PierStyle = 'hammer' | 'twin' | 'wall' | 'round' | 'Y' | 'V' | 'portal' | 'twinWall' | 'flared';

/** A pier from y0 (footing) to yTop (underside of the deck), across a deck of `width`. Pier axis = across (z) unless `yaw` given. */
export function pier(b: ProtoBuilder, x: number, z: number, y0: number, yTop: number, width: number, style: PierStyle, mat: MatKey = 'concrete', yaw = 0): void {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const at = (u: number) => ({ x: x + s * u, z: z + c * u }); // u across the deck (box local z after makeRotationY(yaw))
  const ax = c, az = -s; // along the deck
  const h = yTop - y0;
  if (h < 0.3) return;
  b.box('concreteDark', x, y0 - 0.5, z, 5, 1, width * 0.7, yaw); // footing / pile cap
  switch (style) {
    case 'hammer': {
      const colW = Math.min(3, width * 0.22);
      b.box(mat, x, y0 + (h - 1.6) / 2, z, 1.8, h - 1.6, colW, yaw);
      b.sweep(mat, [v3(x - 1.1 * ax, yTop - 1.6, z - 1.1 * az), v3(x + 1.1 * ax, yTop - 1.6, z + 1.1 * az)],
        [[-width * 0.45, 0.9], [-colW / 2, 0], [colW / 2, 0], [width * 0.45, 0.9], [width * 0.45, 1.6], [-width * 0.45, 1.6]]);
      return;
    }
    case 'twin': {
      for (const u of [-width * 0.3, width * 0.3]) { const p = at(u); b.column(mat, p.x, p.z, y0, yTop - 1.2, 0.9); }
      b.box(mat, x, yTop - 0.6, z, 1.8, 1.2, width * 0.85, yaw);
      return;
    }
    case 'round': {
      b.column(mat, x, z, y0, yTop - 1.4, Math.min(1.8, width * 0.1), 24);
      b.box(mat, x, yTop - 0.7, z, 2.4, 1.4, width * 0.7, yaw);
      return;
    }
    case 'wall': {
      b.box(mat, x, y0 + h / 2, z, 1.4, h, width * 0.8, yaw);
      return;
    }
    case 'twinWall': {
      for (const dx of [-1.6, 1.6]) b.box(mat, x + dx * ax, y0 + h / 2, z + dx * az, 0.9, h, width * 0.55, yaw);
      return;
    }
    case 'Y': {
      const split = y0 + h * 0.55;
      b.box(mat, x, (y0 + split) / 2, z, 2.2, split - y0, 2.6, yaw);
      for (const u of [-1, 1]) {
        const top = at(u * width * 0.32);
        b.beam(mat, v3(at(u * 0.6).x, split - 0.5, at(u * 0.6).z), v3(top.x, yTop, top.z), 1.8, 1.6);
      }
      return;
    }
    case 'V': {
      // V legs along the bridge axis (x), meeting at the footing
      for (const dx of [-1, 1]) for (const u of [-width * 0.28, width * 0.28]) {
        const bot = at(u), top = at(u);
        b.beam(mat, v3(bot.x, y0, bot.z), v3(top.x + dx * ax * h * 0.9, yTop, top.z + dx * az * h * 0.9), 1.4, 1.2);
      }
      return;
    }
    case 'portal': {
      for (const u of [-width * 0.42, width * 0.42]) { const p = at(u); b.box(mat, p.x, y0 + h / 2, p.z, 1.4, h, 1.4, yaw); }
      b.box(mat, x, yTop - 0.8, z, 1.6, 1.6, width * 0.95, yaw);
      return;
    }
    case 'flared': {
      // Padma-style: tall round shaft, flared head
      b.column(mat, x, z, y0, yTop - 4, 2.4, 24, 2.2);
      b.column(mat, x, z, yTop - 4, yTop - 1.5, 2.2, 24, 3.6);
      b.box(mat, x, yTop - 0.75, z, 5, 1.5, width * 0.95, yaw);
      return;
    }
  }
}

/** Positions of interior piers for n equal spans over x0..x1. */
export function spanPiers(x0: number, x1: number, target: number): number[] {
  const n = Math.max(1, Math.round((x1 - x0) / target));
  const out: number[] = [];
  for (let i = 1; i < n; i++) out.push(x0 + ((x1 - x0) * i) / n);
  return out;
}

/** Abutment walls at both ends of a straight bridge along x (0..L). */
export function abutments(b: ProtoBuilder, L: number, H: number, W: number, yBed = -3): void {
  for (const x of [0, L]) {
    const sgn = x === 0 ? -1 : 1;
    b.box('concreteDark', x + sgn * 1.5, (yBed + H - 0.5) / 2, 0, 3, H - 0.5 - yBed, W + 1);
    for (const z of [-W / 2 - 0.25, W / 2 + 0.25]) b.box('concreteDark', x + sgn * 7, (yBed + H) / 2, z, 12, H - yBed, 0.5);
  }
}

/** I-girders (web + bottom flange) under a deck, between x0 and x1, at the given lateral positions. Top at yTop. */
export function girders(b: ProtoBuilder, x0: number, x1: number, yTop: number, zs: number[], depth: number, mat: MatKey = 'concrete'): void {
  for (const z of zs) {
    b.box(mat, (x0 + x1) / 2, yTop - depth / 2, z, x1 - x0, depth, 0.25);
    b.box(mat, (x0 + x1) / 2, yTop - depth + 0.15, z, x1 - x0, 0.3, 0.8);
    b.box(mat, (x0 + x1) / 2, yTop - 0.1, z, x1 - x0, 0.2, 1.0);
  }
}

export type TrussPattern = 'warren' | 'pratt' | 'howe' | 'k' | 'warrenV';

/** One plane of a truss at lateral z, between x0..x1. yBot / yTop give chord heights at x. */
export function trussPlane(
  b: ProtoBuilder, k: MatKey, x0: number, x1: number, z: number, panels: number,
  yBot: (x: number) => number, yTop: (x: number) => number, pattern: TrussPattern, size = 0.8,
): void {
  const X = (i: number) => x0 + ((x1 - x0) * i) / panels;
  const bot = (i: number) => v3(X(i), yBot(X(i)), z);
  const top = (i: number) => v3(X(i), yTop(X(i)), z);
  for (let i = 0; i < panels; i++) {
    b.beam(k, bot(i), bot(i + 1), size, size * 1.2);
    b.beam(k, top(i), top(i + 1), size, size * 1.2);
  }
  const web = size * 0.7;
  for (let i = 0; i <= panels; i++) {
    const vert = pattern !== 'warren' || i === 0 || i === panels;
    if (vert) b.beam(k, bot(i), top(i), web, web);
  }
  for (let i = 0; i < panels; i++) {
    const left = i < panels / 2;
    switch (pattern) {
      case 'warren':
      case 'warrenV':
        if (i % 2 === 0) b.beam(k, bot(i), top(i + 1), web, web); else b.beam(k, top(i), bot(i + 1), web, web);
        break;
      case 'pratt':
        if (left) b.beam(k, top(i), bot(i + 1), web, web); else b.beam(k, bot(i), top(i + 1), web, web);
        break;
      case 'howe':
        if (left) b.beam(k, bot(i), top(i + 1), web, web); else b.beam(k, top(i), bot(i + 1), web, web);
        break;
      case 'k': {
        const m0 = bot(i).lerp(top(i), 0.5);
        b.beam(k, m0, top(i + 1), web, web);
        b.beam(k, m0, bot(i + 1), web, web);
        break;
      }
    }
  }
}

/** Horizontal X bracing between two truss planes at height y(x). */
export function lateralBracing(b: ProtoBuilder, k: MatKey, x0: number, x1: number, z0: number, z1: number, panels: number, y: (x: number) => number, size = 0.35): void {
  for (let i = 0; i < panels; i++) {
    const xa = x0 + ((x1 - x0) * i) / panels, xb = x0 + ((x1 - x0) * (i + 1)) / panels;
    b.beam(k, v3(xa, y(xa), z0), v3(xb, y(xb), z1), size, size);
    b.beam(k, v3(xa, y(xa), z1), v3(xb, y(xb), z0), size, size);
    b.beam(k, v3(xa, y(xa), z0), v3(xa, y(xa), z1), size, size);
  }
  b.beam(k, v3(x1, y(x1), z0), v3(x1, y(x1), z1), size, size);
}

/** Parabolic arch points from x0 to x1, springing at ys, crown rise `rise`, at lateral z (lean = crown offset in z). */
export function archPoints(x0: number, x1: number, ys: number, rise: number, z: number, n = 24, lean = 0): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, f = 4 * t * (1 - t);
    out.push(v3(x0 + (x1 - x0) * t, ys + rise * f, z + lean * f));
  }
  return out;
}

/** Parabola height of an arch at x. */
export function archY(x: number, x0: number, x1: number, ys: number, rise: number): number {
  const t = (x - x0) / (x1 - x0);
  return ys + rise * 4 * t * (1 - t);
}

/** Railway track (ballast, sleepers, two rails). gauge default = BD broad gauge. */
export function railTrack(b: ProtoBuilder, path: V3[], gauge = 1.676, ballast = true): void {
  if (ballast) b.sweep('ballast', path, [[-2.2, -0.05], [2.2, -0.05], [1.6, 0.3], [-1.6, 0.3]]);
  const top = ballast ? 0.3 : 0;
  logPath('rail', ballast ? path : path.map((q) => v3(q.x, q.y - 0.3, q.z)), 3.4, 0);
  const L = pathLength(path);
  for (let s = 0.3; s < L; s += 0.65) {
    const { p, dir } = sampleAt(path, s);
    b.box('sleeper', p.x, p.y + top + 0.1, p.z, 0.26, 0.2, gauge + 1.0, Math.atan2(-dir.z, dir.x));
  }
  for (const u of [-gauge / 2, gauge / 2]) {
    b.sweep('rail', path, [[u - 0.04, top + 0.2], [u + 0.04, top + 0.2], [u + 0.04, top + 0.36], [u - 0.04, top + 0.36]]);
  }
}

/** Overhead catenary masts for an electrified track. */
export function catenary(b: ProtoBuilder, path: V3[], u: number, spacing = 50): void {
  const L = pathLength(path);
  const pts: V3[] = [];
  for (let s = 0; s <= L; s += spacing) {
    const { p, left } = sampleAt(path, s);
    const base = p.clone().addScaledVector(left, u);
    b.rod('steelGrey', base, base.clone().setY(base.y + 7), 0.15, 6);
    b.beam('steelGrey', base.clone().setY(base.y + 6.6), p.clone().setY(p.y + 6.6), 0.15, 0.15);
    pts.push(p.clone().setY(p.y + 6.1));
  }
  b.polyRod('steelDark', pts, 0.02, 3);
}

/** Minimum deck width for the lanes (3.65 m), median, 0.5 m shoulders, parapets and walkways. */
export function reqWidth(o: { lanesEach?: number; oneWayLanes?: number; median?: number; walk?: number }): number {
  const edge = 0.5 + (o.walk ?? 0);
  if ((o.lanesEach ?? 0) === 0) return (o.oneWayLanes ?? 1) * STD.laneWidth + 1.0 + 2 * edge;
  const m0 = Math.max((o.median ?? 0) / 2 + 0.3, 0.3);
  return 2 * (edge + m0 + (o.lanesEach ?? 1) * STD.laneWidth + 0.5);
}

/** Simple wide flat strip on the ground (road at grade) along a path, plus markings. */
export function groundRoad(b: ProtoBuilder, path: V3[], width: number, lanesEach: number, median = 0, speed = 50): void {
  roadDeck(b, path.map((p) => v3(p.x, Math.max(p.y, 0.12), p.z)), { width: Math.max(width, reqWidth({ lanesEach, median })), lanesEach, median, slab: 0.1, parapet: 'none', slabMat: 'concreteDark', speed });
}

/** Piers under a curved deck path wherever it is high enough; earth fill wall where it is low. */
export function supportPath(b: ProtoBuilder, path: V3[], width: number, spacing: number, style: PierStyle, mat: MatKey = 'concrete', depth = 1.6): void {
  const L = pathLength(path);
  const d = cumulative(path);
  const lat = lateralFrames(path);
  setDepth(path, depth);
  // deck soffit girder (concrete box)
  b.sweep(mat, path, (i) => {
    const dd = path[i].y < depth + 0.6 ? Math.max(0.2, path[i].y - 0.15) : depth;
    return [[-width * 0.36, -dd], [width * 0.36, -dd], [width * 0.48, -0.5], [-width * 0.48, -0.5]];
  });
  // retaining walls + fill where the deck is low
  const low: V3[][] = [];
  let cur: V3[] = [];
  path.forEach((p) => {
    if (p.y > 0.2 && p.y < depth + 0.8) cur.push(p);
    else if (cur.length) { if (cur.length > 1) low.push(cur); cur = []; }
  });
  if (cur.length > 1) low.push(cur);
  for (const seg of low) b.sweep('concreteDark', seg, [[-width / 2, -0.4], [width / 2, -0.4], [width / 2, 0, true], [-width / 2, 0, true]]);
  for (let s = spacing / 2; s < L; s += spacing) {
    let i = 1;
    while (i < path.length - 1 && d[i] < s) i++;
    const { p, dir } = sampleAt(path, s);
    if (p.y < depth + 1.2) continue;
    void lat;
    b.defer(() => { if (!blockedAt(p.x, p.z, p.y - depth, width * 0.35)) pier(b, p.x, p.z, 0, p.y - depth, width, style, mat, Math.atan2(-dir.z, dir.x)); });
  }
}

/** Points for an elevated straight road along x from x0 to x1 at lateral z, with ramps down to grade at both ends. */
export function rampedLine(x0: number, x1: number, z: number, h: number, ramp: number, alongZ = false): V3[] {
  const pts = line(v3(x0, 0, 0), v3(x1, 0, 0), 4);
  const L = Math.abs(x1 - x0);
  return pts.map((p) => {
    const s = Math.abs(p.x - x0);
    const r = Math.min(ramp, L / 2);
    const y = s < r ? h * smoothstep(s / r) : s > L - r ? h * smoothstep((L - s) / r) : h;
    return alongZ ? v3(z, Math.max(0.12, y), p.x) : v3(p.x, Math.max(0.12, y), z);
  });
}
const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** Sample a parametric function to a path. */
export function fnPath(n: number, f: (t: number) => V3): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) out.push(f(i / n));
  return out;
}

export { offsetPath, THREE };
