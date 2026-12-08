// Prototype kit: small geometry helpers shared by every bridge / interchange / flyover / expressway prototype.
// Everything is built in code (no assets). Geometry is collected per material and merged at the end, so a whole bridge is only a
// handful of draw calls. Coordinates: metres, y up, ground / water level = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type V3 = THREE.Vector3;
export const v3 = (x: number, y: number, z: number): V3 => new THREE.Vector3(x, y, z);

/** Material palette. Keys are used by builders; the colours are the only "art". */
export const MAT_DEFS = {
  concrete: { color: 0xc9c5bc, roughness: 0.92 },
  concreteDark: { color: 0x9c988f, roughness: 0.95 },
  concreteWarm: { color: 0xd8cbb3, roughness: 0.9 },
  asphalt: { color: 0x2f3134, roughness: 0.97 },
  asphaltLight: { color: 0x45474b, roughness: 0.96 },
  marking: { color: 0xf4f4ee, roughness: 0.7 },
  markingYellow: { color: 0xf2c230, roughness: 0.7 },
  steelRed: { color: 0xb3322a, roughness: 0.55, metalness: 0.35 },
  steelOrange: { color: 0xd8662b, roughness: 0.55, metalness: 0.35 },
  steelBlue: { color: 0x2f5f8f, roughness: 0.5, metalness: 0.4 },
  steelGreen: { color: 0x3d6b4a, roughness: 0.55, metalness: 0.35 },
  steelGrey: { color: 0x7d8790, roughness: 0.45, metalness: 0.55 },
  steelWhite: { color: 0xeef0f2, roughness: 0.4, metalness: 0.3 },
  steelDark: { color: 0x3a3f45, roughness: 0.5, metalness: 0.5 },
  steelYellow: { color: 0xe3b02a, roughness: 0.5, metalness: 0.35 },
  cable: { color: 0xf2f2ee, roughness: 0.35, metalness: 0.5 },
  cableRed: { color: 0xc23a2a, roughness: 0.45, metalness: 0.4 },
  rail: { color: 0x8a8d90, roughness: 0.3, metalness: 0.8 },
  sleeper: { color: 0x7a7066, roughness: 0.95 },
  ballast: { color: 0x6e6862, roughness: 1 },
  glass: { color: 0x9fd3e8, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.45 },
  lamp: { color: 0xfff1c2, emissive: 0xffe08a, emissiveIntensity: 0.9, roughness: 0.4 },
  grass: { color: 0x5f8a3e, roughness: 1 },
  earth: { color: 0x8a7a55, roughness: 1 },
  brick: { color: 0xa4553a, roughness: 0.95 },
  signGreen: { color: 0x1f6b3a, roughness: 0.6 },
  tollRoof: { color: 0xe6e9ec, roughness: 0.5, metalness: 0.2 },
  tin: { color: 0x8c9aa3, roughness: 0.6, metalness: 0.5 },
  roofRed: { color: 0x9a3b2c, roughness: 0.8 },
  cream: { color: 0xead9b0, roughness: 0.9 },
  plaster: { color: 0xf1ede4, roughness: 0.9 },
  window: { color: 0x2a3440, roughness: 0.2, metalness: 0.3 },
  trainGreen: { color: 0x2f6b45, roughness: 0.5, metalness: 0.2 },
  trainRed: { color: 0xa8322a, roughness: 0.5, metalness: 0.2 },
  trainSilver: { color: 0xd4d9de, roughness: 0.35, metalness: 0.6 },
  tile: { color: 0xbdb6a8, roughness: 0.8 },
  wood: { color: 0x7a5232, roughness: 0.9 },
  seatBlue: { color: 0x2b4f9a, roughness: 0.85 },
  seatRed: { color: 0x9e2b2b, roughness: 0.85 },
  seatGrey: { color: 0x6c737c, roughness: 0.85 },
  seatGreen: { color: 0x2f5a3c, roughness: 0.85 },
  rubber: { color: 0x1c1d1f, roughness: 0.95 },
  interior: { color: 0xe9e6de, roughness: 0.8 },
  floorVinyl: { color: 0x8d8a80, roughness: 0.85 },
  headlight: { color: 0xffffff, emissive: 0xfff6d0, emissiveIntensity: 1.2, roughness: 0.2 },
} as const satisfies Record<string, THREE.MeshStandardMaterialParameters>;
export type MatKey = keyof typeof MAT_DEFS;

const matCache = new Map<MatKey, THREE.MeshStandardMaterial>();
/** Shared materials (one per key for the whole game, never disposed by a prototype). */
export function protoMat(k: MatKey): THREE.MeshStandardMaterial {
  let m = matCache.get(k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ ...MAT_DEFS[k], side: THREE.DoubleSide });
    matCache.set(k, m);
  }
  return m;
}

const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

/** Profile point for sweep(): u = lateral offset (+ = left of travel), v = height above the path (or absolute y when `ground`). */
export type ProfilePt = [u: number, v: number, ground?: boolean];

/** Collects geometry per material and merges it into one mesh per material. */
export class ProtoBuilder {
  private parts = new Map<MatKey, THREE.BufferGeometry[]>();
  private deferred: (() => void)[] = [];

  /** Run later, just before build() (after every road is known): used for piers that must not stand on a road. */
  defer(fn: () => void): void { this.deferred.push(fn); }

  add(k: MatKey, g: THREE.BufferGeometry): void {
    if (g.index === null) g = indexed(g);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    let a = this.parts.get(k);
    if (!a) this.parts.set(k, (a = []));
    a.push(g);
  }

  /** Axis-aligned box (optionally turned by yaw) centred at (x, y, z). */
  box(k: MatKey, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0): void {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    _m.makeRotationY(yaw).setPosition(x, y, z);
    g.applyMatrix4(_m);
    this.add(k, g);
  }

  /** Rectangular member from a to b: w = width (lateral), h = depth (vertical-ish). */
  beam(k: MatKey, a: V3, b: V3, w: number, h: number): void {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-4) return;
    const x = d.clone().divideScalar(len);
    const ref = Math.abs(x.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : UP;
    const z = new THREE.Vector3().crossVectors(x, ref).normalize();
    const y = new THREE.Vector3().crossVectors(z, x).normalize();
    const g = new THREE.BoxGeometry(1, 1, 1);
    _m.makeBasis(x, y, z).scale(_s.set(len, h, w)).setPosition(a.x + d.x / 2, a.y + d.y / 2, a.z + d.z / 2);
    g.applyMatrix4(_m);
    this.add(k, g);
  }

  /** Round member (cylinder) from a to b. */
  rod(k: MatKey, a: V3, b: V3, r: number, seg = 8, r2 = r): void {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-4) return;
    const g = new THREE.CylinderGeometry(r2, r, len, seg, 1, false);
    _q.setFromUnitVectors(UP, d.clone().divideScalar(len));
    _m.compose(new THREE.Vector3(a.x + d.x / 2, a.y + d.y / 2, a.z + d.z / 2), _q, _s.set(1, 1, 1));
    g.applyMatrix4(_m);
    this.add(k, g);
  }

  /** Vertical cylinder standing on y0 up to y1. */
  column(k: MatKey, x: number, z: number, y0: number, y1: number, r: number, seg = 16, rTop = r): void {
    if (y1 - y0 < 0.01) return;
    const g = new THREE.CylinderGeometry(rTop, r, y1 - y0, seg);
    g.translate(x, (y0 + y1) / 2, z);
    this.add(k, g);
  }

  /** Polyline of round members. */
  polyRod(k: MatKey, pts: V3[], r: number, seg = 8): void {
    for (let i = 0; i + 1 < pts.length; i++) this.rod(k, pts[i], pts[i + 1], r, seg);
  }

  /** Polyline of rectangular members. */
  polyBeam(k: MatKey, pts: V3[], w: number, h: number): void {
    for (let i = 0; i + 1 < pts.length; i++) this.beam(k, pts[i], pts[i + 1], w, h);
  }

  /**
   * Sweep a cross-section along a path. The section's lateral axis is horizontal and perpendicular to the path (no banking), so
   * decks stay level across. Each profile edge gets its own vertices (crisp edges). `closed` joins the last profile point to the first.
   */
  sweep(k: MatKey, path: V3[], prof: ProfilePt[] | ((i: number) => ProfilePt[]), closed = true, caps = closed): void {
    const n = path.length;
    const pf = typeof prof === 'function' ? prof : () => prof;
    const profile = pf(0);
    if (n < 2 || profile.length < 2) return;
    const lat = lateralFrames(path);
    const dist = cumulative(path);
    const edges = closed ? profile.length : profile.length - 1;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const at = (i: number, p: ProfilePt, out: V3): V3 => {
      const P = path[i], L = lat[i];
      out.set(P.x + L.x * p[0], p[2] ? p[1] : P.y + p[1], P.z + L.z * p[0]);
      return out;
    };
    const t = new THREE.Vector3();
    for (let e = 0; e < edges; e++) {
      const base = pos.length / 3;
      for (let i = 0; i < n; i++) {
        const pi = pf(i);
        at(i, pi[e], t); pos.push(t.x, t.y, t.z); uv.push(dist[i] / 4, 0);
        at(i, pi[(e + 1) % pi.length], t); pos.push(t.x, t.y, t.z); uv.push(dist[i] / 4, 1);
      }
      for (let i = 0; i + 1 < n; i++) {
        const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, c, b, b, c, d);
      }
    }
    if (caps && closed) {
      for (const end of [0, n - 1]) {
        const base = pos.length / 3;
        for (const p of pf(end)) { at(end, p, t); pos.push(t.x, t.y, t.z); uv.push(p[0], p[1]); }
        for (let j = 1; j + 1 < profile.length; j++) {
          if (end === 0) idx.push(base, base + j + 1, base + j);
          else idx.push(base, base + j, base + j + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.add(k, g);
  }

  /** Closed rectangle section sweep: u from u0..u1, v from v0..v1 (relative to the path). Winding works for path left = +u. */
  sweepRect(k: MatKey, path: V3[], u0: number, u1: number, v0: number, v1: number): void {
    this.sweep(k, path, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
  }

  /** Dashed strip on top of a path (lane line). */
  dashes(k: MatKey, path: V3[], u: number, w: number, dash: number, gap: number, y = 0.02): void {
    const segs = splitByDistance(path, dash, gap);
    for (const s of segs) this.sweepRect(k, s, u - w / 2, u + w / 2, y - 0.01, y);
  }

  /** Merge into a group of meshes (one per material). */
  build(name = 'prototype'): THREE.Group {
    const jobs = this.deferred;
    this.deferred = [];
    for (const j of jobs) j();
    const g = new THREE.Group();
    g.name = name;
    for (const [k, list] of this.parts) {
      const merged = mergeGeometries(list, false);
      for (const l of list) l.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const m = new THREE.Mesh(merged, protoMat(k));
      m.name = k;
      m.castShadow = k !== 'marking' && k !== 'markingYellow' && k !== 'glass';
      m.receiveShadow = true;
      g.add(m);
    }
    this.parts.clear();
    return g;
  }
}

function indexed(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.attributes.position.count;
  const ix = new Array<number>(n);
  for (let i = 0; i < n; i++) ix[i] = i;
  g.setIndex(ix);
  return g;
}

// ---------------------------------------------------------------- paths

/** Horizontal unit vector pointing to the LEFT of travel (+u side) for every path point. */
export function lateralFrames(path: V3[]): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    out.push(new THREE.Vector3(tz, 0, -tx)); // left of travel when looking down -y... (x east, z south): (tz, -tx)
  }
  return out;
}

export function cumulative(path: V3[]): number[] {
  const d = [0];
  for (let i = 1; i < path.length; i++) d.push(d[i - 1] + path[i].distanceTo(path[i - 1]));
  return d;
}

export function pathLength(path: V3[]): number {
  const d = cumulative(path);
  return d[d.length - 1];
}

/** Point + left vector at distance s along the path. */
export function sampleAt(path: V3[], s: number): { p: V3; left: V3; dir: V3 } {
  const d = cumulative(path);
  let i = 1;
  while (i < path.length - 1 && d[i] < s) i++;
  const a = path[i - 1], b = path[i];
  const t = THREE.MathUtils.clamp((s - d[i - 1]) / Math.max(1e-6, d[i] - d[i - 1]), 0, 1);
  const p = a.clone().lerp(b, t);
  const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
  return { p, left: new THREE.Vector3(dir.z, 0, -dir.x), dir };
}

/** Pieces of `dash` length separated by `gap`. */
export function splitByDistance(path: V3[], dash: number, gap: number): V3[][] {
  const total = pathLength(path);
  const out: V3[][] = [];
  for (let s = gap / 2; s + dash <= total; s += dash + gap) {
    const seg: V3[] = [];
    const steps = Math.max(1, Math.ceil(dash / 4));
    for (let j = 0; j <= steps; j++) seg.push(sampleAt(path, s + (dash * j) / steps).p);
    out.push(seg);
  }
  return out;
}

/** Straight path a -> b with points every `step` metres. */
export function line(a: V3, b: V3, step = 5): V3[] {
  const n = Math.max(1, Math.ceil(a.distanceTo(b) / step));
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) out.push(a.clone().lerp(b, i / n));
  return out;
}

/** Horizontal arc around (cx, cz), angles in radians (0 = +x, PI/2 = +z), height y0 -> y1 (smooth). */
export function arc(cx: number, cz: number, r: number, a0: number, a1: number, y0: number, y1: number, step = 4): V3[] {
  const n = Math.max(2, Math.ceil((Math.abs(a1 - a0) * r) / step));
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = a0 + (a1 - a0) * t;
    out.push(v3(cx + Math.cos(a) * r, y0 + (y1 - y0) * smooth(t), cz + Math.sin(a) * r));
  }
  return out;
}

/** Cubic Hermite curve in plan from p0 (heading t0) to p1 (heading t1); height eased p0.y -> p1.y. */
export function hermite(p0: V3, t0: V3, p1: V3, t1: V3, step = 4): V3[] {
  const chord = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const k = chord * 1.0;
  const T0 = t0.clone().setY(0).normalize().multiplyScalar(k);
  const T1 = t1.clone().setY(0).normalize().multiplyScalar(k);
  const n = Math.max(4, Math.ceil((chord * 1.3) / step));
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    out.push(v3(
      h00 * p0.x + h10 * T0.x + h01 * p1.x + h11 * T1.x,
      p0.y + (p1.y - p0.y) * smooth(t),
      h00 * p0.z + h10 * T0.z + h01 * p1.z + h11 * T1.z,
    ));
  }
  return out;
}

/** Join paths, dropping duplicated joint points. */
export function join(...parts: V3[][]): V3[] {
  const out: V3[] = [];
  for (const p of parts) for (const q of p) if (!out.length || out[out.length - 1].distanceTo(q) > 0.05) out.push(q);
  return out;
}

/** Re-height a path with f(s, total) (s = distance along). */
export function profileY(path: V3[], f: (s: number, total: number) => number): V3[] {
  const d = cumulative(path), L = d[d.length - 1];
  return path.map((p, i) => v3(p.x, f(d[i], L), p.z));
}

/** Offset a path sideways (left = +). */
export function offsetPath(path: V3[], u: number, dy = 0): V3[] {
  const lat = lateralFrames(path);
  return path.map((p, i) => v3(p.x + lat[i].x * u, p.y + dy, p.z + lat[i].z * u));
}

export const smooth = (t: number): number => t * t * (3 - 2 * t);
/** 0 at both ends, 1 in the middle part, smooth ramps of length `ramp` (for climbs). */
export function rampProfile(s: number, L: number, h: number, ramp: number, base = 0): number {
  const r = Math.min(ramp, L / 2);
  if (s < r) return base + (h - base) * smooth(s / r);
  if (s > L - r) return base + (h - base) * smooth((L - s) / r);
  return h;
}

/**
 * Plan alignment from straights and circular arcs (tangent-continuous, exact radii), like a highway alignment design.
 * Heading theta: direction (cos, sin) in (x, z); 0 = +x (east), 90 = +z (south). seg = number (straight, m) or [R, deg]:
 * deg > 0 turns right (clockwise seen from above), deg < 0 turns left. Returns points every ~step m at y = 0.
 */
export type Seg = number | [number, number];
export function turtle(x: number, z: number, headingDeg: number, segs: Seg[], step = 3): V3[] {
  let th = (headingDeg * Math.PI) / 180;
  const out: V3[] = [v3(x, 0, z)];
  for (const s of segs) {
    if (typeof s === 'number') {
      const n = Math.max(1, Math.ceil(s / step));
      for (let i = 1; i <= n; i++) out.push(v3(x + Math.cos(th) * (s * i) / n, 0, z + Math.sin(th) * (s * i) / n));
      x += Math.cos(th) * s; z += Math.sin(th) * s;
    } else {
      const [R, deg] = s;
      const sg = Math.sign(deg), a = (Math.abs(deg) * Math.PI) / 180;
      // centre is to the right (sg > 0) or left of travel; right of heading th = (cos(th+90), sin(th+90))
      const cx = x + R * Math.cos(th + sg * Math.PI / 2), cz = z + R * Math.sin(th + sg * Math.PI / 2);
      const a0 = Math.atan2(z - cz, x - cx);
      const n = Math.max(2, Math.ceil((a * R) / step));
      for (let i = 1; i <= n; i++) { const t = a0 + sg * (a * i) / n; out.push(v3(cx + R * Math.cos(t), 0, cz + R * Math.sin(t))); }
      const t1 = a0 + sg * a;
      x = cx + R * Math.cos(t1); z = cz + R * Math.sin(t1);
      th += sg * a;
    }
  }
  return out;
}

/** Mirror / rotate a plan path around (cx, 0): sx, sz = +-1 mirror, then rotate k * 90 deg. */
export function place(path: V3[], cx: number, sx = 1, sz = 1, k = 0): V3[] {
  return path.map((p) => {
    let dx = (p.x - cx) * sx, dz = p.z * sz;
    for (let i = 0; i < ((k % 4) + 4) % 4; i++) [dx, dz] = [-dz, dx];
    return v3(cx + dx, p.y, dz);
  });
}
