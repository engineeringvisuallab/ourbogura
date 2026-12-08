// Engineering standards + an automatic checker. While a prototype is built, the shared helpers (roadDeck, supportPath, railTrack, ...)
// log every road / rail alignment here; builders add structural facts (spans, depths, clearances). engEnd() then measures grades,
// curve radii, lane widths and the vertical clearance wherever one deck passes over another road or track, and compares everything
// with the standards below. The report is stored on group.userData.eng and shown in the gallery.
import * as THREE from 'three';
import type { V3 } from './ProtoKit';

/**
 * Design standards used (metric). Sources: RHD (Roads and Highways Department, Bangladesh) Geometric Design Standards 2005 and
 * Bridge Design Standards, AASHTO "Green Book" (A Policy on Geometric Design of Highways and Streets) and AASHTO LRFD Bridge Design,
 * BIWTA waterway classification for navigation clearances, Bangladesh Railway broad gauge practice (Indian Railways schedule of
 * dimensions family), Dhaka MRT Line 6 (DMTCL) published train data, Indian Railways LHB coach data.
 */
export const STD = {
  laneWidth: 3.65, // RHD national highway lane (m)
  laneMin: 3.5,
  rampLaneWidth: 3.65,
  shoulderMin: 0.5, // on structures, each side (m)
  clearRoad: 5.7, // RHD vertical clearance over a road (m)
  clearRail: 6.5, // over a railway track, from rail top (m)
  gradeMain: 0.04, // expressway / highway main line max grade
  gradeFlyover: 0.05, // city flyover approach max grade
  gradeRamp: 0.06, // interchange ramp max grade
  K: 11, // crest vertical curve K (m per % grade change) ~ 60 km/h
  /** AASHTO min radius (m) for e_max = 8 %, by design speed (km/h). */
  rMin: { 30: 25, 40: 50, 50: 80, 60: 125, 70: 175, 80: 230, 100: 395 } as Record<number, number>,
  /** BIWTA waterway classes: vertical / horizontal navigation clearance (m). */
  nav: { I: [18.3, 76.22], II: [12.2, 76.22], III: [7.62, 30.48], IV: [5.0, 20.42] } as Record<string, [number, number]>,
  gaugeBG: 1.676,
  gaugeSG: 1.435,
  trackCentresBG: 5.3, // new BG lines, m
  platformHeightBG: [0.76, 0.84] as [number, number], // high-level platform above rail top
  platformEdgeBG: 1.68, // track centre to platform coping (m)
  platformHeightMetro: [1.05, 1.15] as [number, number], // level boarding = car floor height
  platformEdgeMetro: 1.55, // track centre to platform edge (half car width + gap)
  metroPlatformLen: 180, // Dhaka MRT-6 (6 cars x 19.8 m + margin)
  metroCar: { L: 19.8, W: 2.95, H: 4.1 },
  lhbCoach: { L: 23.54, W: 3.24, H: 4.04 },
  hsCar: { L: 25, W: 3.38, H: 3.9 },
  seatPitchMin: 0.85,
};

export type PathKind = 'main' | 'ramp' | 'flyover' | 'rail' | 'walk';
export interface EngPath { kind: PathKind; path: V3[]; width: number; depth: number; speed: number; name?: string }
export interface Check { name: string; value: number; unit: string; min?: number; max?: number; ok: boolean; std: string; at?: string }
export interface EngReport { checks: Check[]; facts: [string, string][]; ok: boolean; fails: number }

class Log {
  paths: EngPath[] = [];
  checks: Check[] = [];
  facts: [string, string][] = [];
  laneW: number[] = [];
}
let LOG: Log | null = null;

export function engBegin(): void { LOG = new Log(); }

export function logPath(kind: PathKind, path: V3[], width: number, depth: number, speed = kind === 'ramp' ? 40 : kind === 'flyover' ? 50 : 80): EngPath | null {
  if (!LOG) return null;
  const p: EngPath = { kind, path, width, depth, speed };
  LOG.paths.push(p);
  return p;
}
/** Update the structural depth (deck top to soffit) of a logged path. */
export function setDepth(path: V3[], depth: number): void {
  const p = LOG?.paths.find((q) => q.path === path || (q.path.length === path.length && q.path[0].distanceTo(path[0]) < 0.3 && q.path[q.path.length - 1].distanceTo(path[path.length - 1]) < 0.3));
  if (p) p.depth = Math.max(p.depth, depth);
}
/** True when (x, z) is on a logged road / track lower than y (a pier there would block it). */
export function blockedAt(x: number, z: number, y: number, margin = 2): boolean {
  if (!LOG) return false;
  for (const e of LOG.paths) {
    if (e.kind === 'walk') continue;
    const hw = e.width / 2 + margin;
    for (const p of e.path) {
      if (p.y > y - 2) continue;
      if (Math.abs(p.x - x) > hw + 4 || Math.abs(p.z - z) > hw + 4) continue;
      if (Math.hypot(p.x - x, p.z - z) < hw) return true;
    }
  }
  return false;
}
export function logLane(w: number): void { LOG?.laneW.push(w); }
export function fact(label: string, value: string): void { LOG?.facts.push([label, value]); }
export function check(name: string, value: number, unit: string, min: number | undefined, max: number | undefined, std: string): void {
  if (!LOG) return;
  const ok = (min === undefined || value >= min - 1e-6) && (max === undefined || value <= max + 1e-6);
  LOG.checks.push({ name, value: Math.round(value * 1000) / 1000, unit, min, max, ok, std });
}

export function rMinFor(speed: number): number {
  const keys = Object.keys(STD.rMin).map(Number).sort((a, b) => a - b);
  for (const k of keys) if (speed <= k) return STD.rMin[k];
  return STD.rMin[100];
}

/** Grade-limited climb: y(s) for a rise of h with max grade G and parabolic vertical curves of length vc at both breaks. */
export function climbLen(h: number, G: number): number {
  const vc = vcLen(G);
  return Math.abs(h) / G + vc;
}
export function vcLen(G: number): number { return Math.max(30, STD.K * G * 100); }
export function easeClimb(s: number, h: number, G: number): number {
  const vc = vcLen(G), Lc = Math.abs(h) / G + vc, sg = Math.sign(h);
  if (s <= 0) return 0;
  if (s >= Lc) return h;
  let y: number;
  if (s < vc) y = (G * s * s) / (2 * vc);
  else if (s < Lc - vc) y = (G * vc) / 2 + G * (s - vc);
  else { const t = Lc - s; y = Math.abs(h) - (G * t * t) / (2 * vc); }
  return sg * y;
}

// ------------------------------------------------------------------------------------------------ analysis

function maxGrade(p: V3[]): number {
  let g = 0;
  let j = 0;
  const d: number[] = [0];
  for (let i = 1; i < p.length; i++) d.push(d[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z));
  for (let i = 0; i < p.length; i++) {
    while (j < p.length - 1 && d[j] - d[i] < 10) j++;
    const run = d[j] - d[i];
    if (run >= 8) g = Math.max(g, Math.abs(p[j].y - p[i].y) / run);
  }
  return g;
}

let RAD_AT = '';
function minRadius(p: V3[]): number {
  // circle through points ~12 m apart along the path (plan)
  const d: number[] = [0];
  for (let i = 1; i < p.length; i++) d.push(d[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z));
  let r = Infinity;
  let a = 0, c = 0;
  for (let b = 0; b < p.length; b++) {
    while (a < b && d[b] - d[a] > 12) a++;
    while (c < p.length - 1 && d[c] - d[b] < 12) c++;
    if (d[b] - d[a] < 10 || d[c] - d[b] < 10) continue;
    const A = p[a], B = p[b], C = p[c];
    const ab = Math.hypot(B.x - A.x, B.z - A.z), bc = Math.hypot(C.x - B.x, C.z - B.z), ca = Math.hypot(A.x - C.x, A.z - C.z);
    const area2 = Math.abs((B.x - A.x) * (C.z - A.z) - (B.z - A.z) * (C.x - A.x));
    if (area2 < 1e-6) continue;
    const rr = (ab * bc * ca) / (2 * area2);
    if (rr < r) { r = rr; RAD_AT = `x ${B.x.toFixed(0)}, z ${B.z.toFixed(0)}, y ${B.y.toFixed(1)}`; }
  }
  return r;
}

/** Minimum vertical clearance under any deck where it overlaps another alignment in plan (merging decks, |dy| < 1.2 m, ignored). */
function clearances(paths: EngPath[]): { road: number; rail: number; clash: number; at: string; atRail: string } {
  const out = { road: Infinity, rail: Infinity, clash: 0, at: '', atRail: '' };
  const pts: { p: V3; e: EngPath; i: number }[] = [];
  paths.forEach((e, i) => {
    for (let k = 0; k < e.path.length; k++) pts.push({ p: e.path[k], e, i });
  });
  const cell = 12;
  const grid = new Map<string, typeof pts>();
  for (const q of pts) {
    const key = Math.floor(q.p.x / cell) + ',' + Math.floor(q.p.z / cell);
    let a = grid.get(key);
    if (!a) grid.set(key, (a = []));
    a.push(q);
  }
  for (const q of pts) {
    const cx = Math.floor(q.p.x / cell), cz = Math.floor(q.p.z / cell);
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      const a = grid.get(cx + dx + ',' + (cz + dz));
      if (!a) continue;
      for (const o of a) {
        if (o.i === q.i) continue;
        if (q.e.kind === 'rail') continue; // q is the upper deck candidate
        const dy = q.p.y - o.p.y;
        if (dy < 1.2) continue;
        const pd = Math.hypot(q.p.x - o.p.x, q.p.z - o.p.z);
        if (pd > (q.e.width + o.e.width) / 2 - 0.3) continue;
        const lowerTop = o.e.kind === 'rail' ? o.p.y + 0.66 : o.p.y;
        const c = q.p.y - q.e.depth - lowerTop;
        const where = `upper ${q.e.kind} at x ${q.p.x.toFixed(0)}, z ${q.p.z.toFixed(0)}, y ${q.p.y.toFixed(1)} over ${o.e.kind} y ${o.p.y.toFixed(1)}`;
        if (o.e.kind === 'rail') { if (c < out.rail) { out.rail = c; out.atRail = where; } }
        else if (o.e.kind !== 'walk' && c < out.road) { out.road = c; out.at = where; }
      }
    }
  }
  return out;
}

export function engEnd(group: THREE.Object3D, kind: 'bridge' | 'road' | 'station' | 'train'): EngReport {
  const L = LOG ?? new Log();
  LOG = null;
  const checks = [...L.checks];
  const add = (name: string, value: number, unit: string, min: number | undefined, max: number | undefined, std: string, at?: string) => {
    const ok = (min === undefined || value >= min - 1e-6) && (max === undefined || value <= max + 1e-6);
    checks.push({ name, value: Math.round(value * 1000) / 1000, unit, min, max, ok, std, at });
  };
  const roads = L.paths.filter((p) => p.kind !== 'rail' && p.kind !== 'walk');
  if (L.laneW.length) add('Lane width (min)', Math.min(...L.laneW), 'm', STD.laneMin, undefined, 'RHD 3.65 m lanes');
  const byKind = (k: PathKind) => roads.filter((p) => p.kind === k);
  const gMain = Math.max(0, ...byKind('main').map((p) => maxGrade(p.path)));
  const gRamp = Math.max(0, ...byKind('ramp').map((p) => maxGrade(p.path)));
  const gFly = Math.max(0, ...byKind('flyover').map((p) => maxGrade(p.path)));
  if (byKind('main').length) add('Main line grade (max)', gMain * 100, '%', undefined, STD.gradeMain * 100, 'AASHTO / RHD expressway ≤ 4 %');
  if (byKind('flyover').length) add('Flyover grade (max)', gFly * 100, '%', undefined, STD.gradeFlyover * 100, 'City flyover ≤ 5 %');
  if (byKind('ramp').length) add('Ramp grade (max)', gRamp * 100, '%', undefined, STD.gradeRamp * 100, 'AASHTO ramp ≤ 6 %');
  for (const k of ['ramp', 'flyover', 'main'] as PathKind[]) {
    const ps = byKind(k);
    if (!ps.length) continue;
    let worst = Infinity, need = 0, at = '';
    for (const p of ps) {
      const r = minRadius(p.path), n = rMinFor(p.speed);
      if (need === 0 || r / n < worst / need) { worst = r; need = n; at = RAD_AT; }
    }
    if (worst < 5000) add(`${k === 'ramp' ? 'Ramp' : k === 'flyover' ? 'Flyover' : 'Main line'} curve radius (min)`, worst, 'm', need, undefined, `AASHTO e=8 %: R ≥ ${need} m`, at);
  }
  const cl = clearances(L.paths);
  if (cl.road < Infinity) add('Vertical clearance over road', cl.road, 'm', STD.clearRoad, undefined, 'RHD ≥ 5.7 m', cl.at);
  if (cl.rail < Infinity) add('Vertical clearance over rail', cl.rail, 'm', STD.clearRail, undefined, '≥ 6.5 m above rail top', cl.atRail);
  void kind; void group;
  const fails = checks.filter((c) => !c.ok).length;
  return { checks, facts: L.facts, ok: fails === 0, fails };
}
