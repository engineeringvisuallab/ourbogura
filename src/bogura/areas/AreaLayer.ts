import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { Soup } from '../../park/CentralParkLayer';
import { AREAS, areaHeight, type AreaSpec } from './BoguraAreas';

/**
 * OUR BOGURA real areas, the meshes and colliders (main thread). Each area (AreaData.ts, traced from a satellite image + photos) is a pale
 * concrete plaza on its level pad with panel joints and white lane dashes, raised green islands with yellow / black painted kerbs, the round
 * central island (kerb, green ring, concrete ring, green centre), plus its landmarks (a telecom lattice tower, parked buses).
 * Positions are ABSOLUTE world metres (the root is moved by the floating origin). Kerbs, the round island, the tower and the buses have colliders.
 */
const SHOW = 2500;
const TAU = Math.PI * 2;
const KERB_H = 0.2;
const RIM = 0.28;
const DASH = 3, GAP = 5;

type P2 = [number, number];

const col = (hex: number): THREE.Color => new THREE.Color(hex);
const YELLOW = col(0xe8c21c);
const BLACK = col(0x1d1d1b);
const KERB_GREY = col(0xb9b4a8);
const WHITE = col(0xf2f0e8);

function signedArea(p: P2[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] - p[i][0]) * (p[j][1] + p[i][1]);
  return a / 2;
}

/** Pale concrete with panel joints, 4 m panels (one texture repeat = 8 m). */
function concreteTexture(): THREE.CanvasTexture {
  const N = 512;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d6d0c2';
  g.fillRect(0, 0, N, N);
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 9000; i++) {
    const v = 190 + Math.floor(rnd() * 50);
    g.fillStyle = `rgba(${v},${v - 4},${v - 14},0.35)`;
    g.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  // tyre wear: faint darker streaks
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(120,112,98,${0.012 + rnd() * 0.02})`;
    g.fillRect(rnd() * N, 0, 6 + rnd() * 20, N);
  }
  g.strokeStyle = 'rgba(110,104,94,0.55)';
  g.lineWidth = 2;
  for (const t of [0, N / 2]) {
    g.beginPath(); g.moveTo(t + 1, 0); g.lineTo(t + 1, N); g.stroke();
    g.beginPath(); g.moveTo(0, t + 1); g.lineTo(N, t + 1); g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function grassTexture(): THREE.CanvasTexture {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5c8a38';
  g.fillRect(0, 0, N, N);
  let seed = 11;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 6000; i++) {
    const k = rnd();
    g.fillStyle = k < 0.5 ? 'rgba(70,110,40,0.5)' : k < 0.85 ? 'rgba(120,160,70,0.45)' : 'rgba(150,140,90,0.35)';
    g.fillRect(rnd() * N, rnd() * N, 1, 2 + rnd() * 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Flat polygon (+ holes) at height y, world UV = x / uvScale. */
function flatPoly(outer: P2[], holes: P2[][], y: number, uvScale: number): THREE.BufferGeometry {
  const v2 = (p: P2[]): THREE.Vector2[] => p.map((q) => new THREE.Vector2(q[0], q[1]));
  const o = v2(outer), hs = holes.map(v2);
  if (THREE.ShapeUtils.isClockWise(o)) o.reverse();
  for (const h of hs) if (!THREE.ShapeUtils.isClockWise(h)) h.reverse();
  const tris = THREE.ShapeUtils.triangulateShape(o, hs);
  const all = [o, ...hs].flat();
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const v of all) {
    pos.push(v.x, y, v.y);
    uv.push(v.x / uvScale, v.y / uvScale);
  }
  for (const t of tris) idx.push(t[0], t[2], t[1]); // shape is in (x, z): flip so the face points up
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function circle(cx: number, cz: number, r: number, n = 64): P2[] {
  const p: P2[] = [];
  for (let i = 0; i < n; i++) p.push([cx + r * Math.cos((i / n) * TAU), cz + r * Math.sin((i / n) * TAU)]);
  return p;
}

export class AreaLayer {
  readonly group = new THREE.Group();
  private readonly mats: THREE.Material[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly bodies: RAPIER.RigidBody[] = [];

  constructor(
    private readonly root: THREE.Object3D,
    private readonly physics: PhysicsWorld,
    private readonly origin: { x: number; z: number },
  ) {
    this.group.name = 'bogura-areas';
    root.add(this.group);
    const concrete = concreteTexture();
    concrete.repeat.set(1, 1);
    const grass = grassTexture();
    const paveMat = new THREE.MeshLambertMaterial({ map: concrete, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const apronMat = new THREE.MeshLambertMaterial({ map: concrete, color: 0xf4efe6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    const grassMat = new THREE.MeshLambertMaterial({ map: grass });
    const soupMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const markMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    this.mats.push(paveMat, apronMat, grassMat, soupMat, markMat);
    for (const a of AREAS) this.build(a, paveMat, apronMat, grassMat, soupMat, markMat);
  }

  private mesh(g: THREE.BufferGeometry, m: THREE.Material, name: string): void {
    const mesh = new THREE.Mesh(g, m);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.geos.push(g);
    this.group.add(mesh);
  }

  private build(a: AreaSpec, paveMat: THREE.Material, apronMat: THREE.Material, grassMat: THREE.Material, soupMat: THREE.Material, markMat: THREE.Material): void {
    const H = areaHeight(a);
    const C = a.circle;
    // 1. the concrete plaza (8 m texture repeat: 4 m panels)
    a.paved.forEach((ring, i) => this.mesh(flatPoly(ring, a.holes[i] ?? [], H + 0.04, 8), paveMat, `${a.id}-paved`));
    // the flush apron around the round island (lighter concrete)
    this.mesh(flatPoly(circle(a.cx, a.cz, C.apron), [circle(a.cx, a.cz, C.kerb - 0.05)], H + 0.05, 8), apronMat, `${a.id}-apron`);

    const kerbs = new Soup();
    const marks = new Soup();
    // 2. islands: grass top + painted kerb (wall + top rim, 1 m yellow / black blocks)
    for (const isl of a.islands) {
      const top = H + KERB_H;
      this.mesh(flatPoly(isl.p, [], top + 0.005, 3), grassMat, `${a.id}-${isl.id}`);
      this.paintedKerb(kerbs, isl.p, H, top, true);
    }
    // 3. round island: painted kerb ring, green ring, concrete ring (raised), green centre
    const ringH = H + 0.25;
    this.paintedKerb(kerbs, circle(a.cx, a.cz, C.kerb, 72), H, ringH, true);
    this.mesh(flatPoly(circle(a.cx, a.cz, C.kerb, 72), [circle(a.cx, a.cz, C.ring, 64)], ringH + 0.005, 3), grassMat, `${a.id}-green-ring`);
    const cRing = H + 0.32;
    this.wall(kerbs, circle(a.cx, a.cz, C.ring, 64), ringH, cRing, KERB_GREY);
    this.mesh(flatPoly(circle(a.cx, a.cz, C.ring, 64), [circle(a.cx, a.cz, C.inner, 56)], cRing, 4), paveMat, `${a.id}-concrete-ring`);
    const cTop = H + 0.42;
    this.wall(kerbs, circle(a.cx, a.cz, C.inner, 56), cRing, cTop, KERB_GREY);
    this.rimRing(kerbs, a.cx, a.cz, C.inner, 0.25, cTop + 0.003, KERB_GREY);
    this.mesh(flatPoly(circle(a.cx, a.cz, C.inner - 0.25, 56), [], cTop, 3), grassMat, `${a.id}-green-centre`);

    // 4. markings: a dashed lane line around the roundabout and on the carriageways
    const lr = (C.apron + 22) / 2 + 1.5;
    this.dashes(marks, circle(a.cx, a.cz, lr, 96).concat([circle(a.cx, a.cz, lr, 96)[0]]), H + 0.06);
    for (const l of a.lanes) this.dashes(marks, l, H + 0.06);
    // give-way lines where the roads enter the circulating lane
    this.giveWay(marks, a, H + 0.06);

    // 5. the outer edge of the plaza: a low grey kerb (no collider), not where the roads leave the area
    for (const ring of [...a.paved, ...a.holes.flat()]) {
      const n = ring.length;
      for (let i = 0; i < n; i++) {
        const p = ring[i], q = ring[(i + 1) % n];
        const r1 = Math.hypot(p[0] - a.cx, p[1] - a.cz), r2 = Math.hypot(q[0] - a.cx, q[1] - a.cz);
        if (r1 > a.radius - 3 || r2 > a.radius - 3) continue;
        this.kerbSeg(kerbs, p, q, H, H + 0.15, KERB_GREY, KERB_GREY, ring);
      }
    }

    // 6. landmarks
    const tower = this.tower(kerbs, a.tower[0], a.tower[1], H);
    const buses = a.buses.map((b, i) => this.bus(kerbs, b[0], b[1], H, i));

    this.mesh(kerbs.geometry(), soupMat, `${a.id}-kerbs`);
    this.mesh(marks.geometry(), markMat, `${a.id}-markings`);
    this.colliders(a, H, tower, buses);
  }

  /** A painted kerb around a polygon: vertical face + a top rim, alternating 1 m yellow / black blocks. */
  private paintedKerb(s: Soup, p: P2[], y0: number, y1: number, painted: boolean): void {
    const ccw = signedArea(p) < 0; // in (x, z) with z down the screen, the sign of the shoelace flips
    let along = 0;
    const n = p.length;
    for (let i = 0; i < n; i++) {
      const a = p[i], b = p[(i + 1) % n];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-3) continue;
      // split into ~1 m blocks
      const k = Math.max(1, Math.round(L));
      for (let j = 0; j < k; j++) {
        const t0 = j / k, t1 = (j + 1) / k;
        const q0: P2 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
        const q1: P2 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
        const c = painted ? (Math.floor(along + 0.5) % 2 === 0 ? YELLOW : BLACK) : KERB_GREY;
        this.kerbSeg(s, q0, q1, y0, y1, c, c, null, ccw);
        along += L / k;
      }
    }
  }

  /** One kerb block from p to q: outward wall + top rim (inward). `ring` given = decide the side from the ring's orientation. */
  private kerbSeg(s: Soup, p: P2, q: P2, y0: number, y1: number, wallC: THREE.Color, topC: THREE.Color, ring: P2[] | null, ccw?: boolean): void {
    if (ccw === undefined) ccw = ring ? signedArea(ring) < 0 : true;
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const L = Math.hypot(dx, dz);
    if (L < 1e-4) return;
    // left normal of p->q in (x, z)
    let nx = dz / L, nz = -dx / L;
    if (!ccw) { nx = -nx; nz = -nz; }
    // (nx, nz) now points INTO the polygon
    const ix = nx * RIM, iz = nz * RIM;
    // wall (faces outward)
    const w0 = s.vert(p[0], y0, p[1], wallC, 0.82), w1 = s.vert(q[0], y0, q[1], wallC, 0.82);
    const w2 = s.vert(q[0], y1, q[1], wallC, 0.82), w3 = s.vert(p[0], y1, p[1], wallC, 0.82);
    s.tri(w0, w1, w2); s.tri(w0, w2, w3);
    // top rim
    const t0 = s.vert(p[0], y1 + 0.004, p[1], topC), t1 = s.vert(q[0], y1 + 0.004, q[1], topC);
    const t2 = s.vert(q[0] + ix, y1 + 0.004, q[1] + iz, topC), t3 = s.vert(p[0] + ix, y1 + 0.004, p[1] + iz, topC);
    s.tri(t0, t1, t2); s.tri(t0, t2, t3);
  }

  private wall(s: Soup, p: P2[], y0: number, y1: number, c: THREE.Color): void {
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const v0 = s.vert(a[0], y0, a[1], c, 0.85), v1 = s.vert(b[0], y0, b[1], c, 0.85), v2 = s.vert(b[0], y1, b[1], c, 0.85), v3 = s.vert(a[0], y1, a[1], c, 0.85);
      s.tri(v0, v1, v2); s.tri(v0, v2, v3);
    }
  }

  private rimRing(s: Soup, cx: number, cz: number, r: number, w: number, y: number, c: THREE.Color): void {
    const n = 56;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * TAU, a1 = ((i + 1) / n) * TAU;
      const o0 = s.vert(cx + r * Math.cos(a0), y, cz + r * Math.sin(a0), c), o1 = s.vert(cx + r * Math.cos(a1), y, cz + r * Math.sin(a1), c);
      const i1 = s.vert(cx + (r - w) * Math.cos(a1), y, cz + (r - w) * Math.sin(a1), c), i0 = s.vert(cx + (r - w) * Math.cos(a0), y, cz + (r - w) * Math.sin(a0), c);
      s.tri(o0, o1, i1); s.tri(o0, i1, i0);
    }
  }

  /** Flat white stripe from p to q (width w). */
  private stripe(s: Soup, p: P2, q: P2, w: number, y: number, c = WHITE): void {
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const L = Math.hypot(dx, dz);
    if (L < 1e-3) return;
    const nx = (-dz / L) * (w / 2), nz = (dx / L) * (w / 2);
    const v0 = s.vert(p[0] + nx, y, p[1] + nz, c), v1 = s.vert(q[0] + nx, y, q[1] + nz, c), v2 = s.vert(q[0] - nx, y, q[1] - nz, c), v3 = s.vert(p[0] - nx, y, p[1] - nz, c);
    s.tri(v0, v1, v2); s.tri(v0, v2, v3);
  }

  private dashes(s: Soup, line: P2[], y: number): void {
    let phase = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i], b = line[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let t = 0;
      while (t < L) {
        const inDash = phase < DASH;
        const step = Math.min(L - t, inDash ? DASH - phase : DASH + GAP - phase);
        if (inDash) {
          const u0 = t / L, u1 = (t + step) / L;
          this.stripe(s, [a[0] + (b[0] - a[0]) * u0, a[1] + (b[1] - a[1]) * u0], [a[0] + (b[0] - a[0]) * u1, a[1] + (b[1] - a[1]) * u1], 0.15, y);
        }
        t += step;
        phase = (phase + step) % (DASH + GAP);
      }
    }
  }

  /** Dashed give-way lines across each entry: short dashes along the outer edge of the circulating lane where a lane line arrives. */
  private giveWay(s: Soup, a: AreaSpec, y: number): void {
    const R = 22.5;
    for (const l of a.lanes) {
      // the end of the lane line nearest the circle
      const p0 = l[0], p1 = l[l.length - 1];
      const d0 = Math.hypot(p0[0] - a.cx, p0[1] - a.cz), d1 = Math.hypot(p1[0] - a.cx, p1[1] - a.cz);
      const e = d0 < d1 ? p0 : p1;
      if (Math.min(d0, d1) > 45) continue;
      const ang = Math.atan2(e[1] - a.cz, e[0] - a.cx);
      const half = 6.5 / R;
      for (let k = -4; k <= 4; k++) {
        const t0 = ang + (k / 4) * half, t1 = t0 + 0.6 / R;
        this.stripe(s, [a.cx + R * Math.cos(t0), a.cz + R * Math.sin(t0)], [a.cx + R * Math.cos(t1), a.cz + R * Math.sin(t1)], 0.3, y);
      }
    }
  }

  /** Telecom lattice tower (~42 m): 4 tapering legs, braces, red / white bands at the top, antenna panels and dishes. Returns its foot (x, z, half size). */
  private tower(s: Soup, x: number, z: number, H: number): [number, number, number] {
    const HT = 42, B = 3.2, T = 0.8;
    const steel = col(0x9aa0a4), red = col(0xc23a2a), white = col(0xeeeeee), grey = col(0x6c7074), concrete = col(0xbdb7aa);
    const half = (y: number): number => B + (T - B) * (y / HT);
    // footing
    s.box(x, H + 0.3, z, B + 1, 0.3, B + 1, 0, concrete);
    const corners: P2[] = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    const legBox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, c: THREE.Color): void => {
      // a thin box from point to point (approximated by its midpoint, length and two angles)
      const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
      const L = Math.hypot(dx, dy, dz);
      const m = new THREE.Matrix4();
      const dir = new THREE.Vector3(dx, dy, dz).normalize();
      const qq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      m.compose(new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), qq, new THREE.Vector3(r, L / 2, r));
      const base = s.p.length / 3;
      s.box(0, 0, 0, 1, 1, 1, 0, c);
      const v = new THREE.Vector3();
      for (let i = base; i < s.p.length / 3; i++) {
        v.set(s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]).applyMatrix4(m);
        s.p[i * 3] = v.x; s.p[i * 3 + 1] = v.y; s.p[i * 3 + 2] = v.z;
      }
    };
    const SEG = 7;
    for (let k = 0; k < SEG; k++) {
      const y0 = (k / SEG) * HT, y1 = ((k + 1) / SEG) * HT;
      const h0 = half(y0), h1 = half(y1);
      const band = k >= SEG - 2 ? (k % 2 === 0 ? red : white) : steel;
      for (let c = 0; c < 4; c++) {
        const [sx, sz] = corners[c], [tx, tz] = corners[(c + 1) % 4];
        legBox(x + sx * h0, H + 0.6 + y0, z + sz * h0, x + sx * h1, H + 0.6 + y1, z + sz * h1, 0.12, band);
        // X braces on each face
        legBox(x + sx * h0, H + 0.6 + y0, z + sz * h0, x + tx * h1, H + 0.6 + y1, z + tz * h1, 0.05, steel);
        legBox(x + tx * h0, H + 0.6 + y0, z + tz * h0, x + sx * h1, H + 0.6 + y1, z + sz * h1, 0.05, steel);
        // horizontal
        legBox(x + sx * h1, H + 0.6 + y1, z + sz * h1, x + tx * h1, H + 0.6 + y1, z + tz * h1, 0.05, steel);
      }
    }
    // antenna panels (3 sectors) and two dishes near the top
    const top = H + 0.6 + HT;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + 0.3;
      s.box(x + Math.cos(a) * 1.3, top - 2.5, z + Math.sin(a) * 1.3, 0.15, 1.2, 0.35, -a, white);
    }
    s.box(x + 1.2, top - 7, z, 0.25, 0.5, 0.5, 0, grey);
    s.box(x, top - 9, z - 1.3, 0.5, 0.5, 0.25, 0, grey);
    s.box(x, top + 1.5, z, 0.06, 1.5, 0.06, 0, steel); // lightning rod
    s.box(x, top + 0.1, z, 0.25, 0.1, 0.25, 0, red); // aviation light
    // equipment shelter
    s.box(x + B + 3, H + 1.3, z, 1.5, 1.3, 2, 0, col(0xdedad0));
    return [x, z, B + 1];
  }

  /** A parked long-distance bus between two points (front -> back). Returns its centre, yaw and half sizes. */
  private bus(s: Soup, f: P2, b: P2, H: number, i: number): { x: number; z: number; yaw: number; hx: number; hz: number } {
    const liveries = [col(0x1f7a4a), col(0xb8322a), col(0x2a58a8)];
    const body = liveries[i % liveries.length], cream = col(0xf1ead8), glass = col(0x22313a), tyre = col(0x151515);
    const x = (f[0] + b[0]) / 2, z = (f[1] + b[1]) / 2;
    const yaw = Math.atan2(b[0] - f[0], b[1] - f[1]);
    const HL = 5.5, HW = 1.25;
    const at = (lx: number, lz: number): P2 => [x + lx * Math.cos(yaw) + lz * Math.sin(yaw), z - lx * Math.sin(yaw) + lz * Math.cos(yaw)];
    const y0 = H + 0.06;
    // the body is long along local z
    s.box(x, y0 + 1.75, z, HW, 1.15, HL, yaw, body);
    s.box(x, y0 + 2.0, z, HW + 0.02, 0.45, HL - 0.6, yaw, glass); // window band
    s.box(x, y0 + 2.95, z, HW - 0.05, 0.08, HL - 0.1, yaw, cream); // roof
    s.box(x, y0 + 1.15, z, HW + 0.01, 0.12, HL + 0.01, yaw, cream); // stripe
    const [fx, fz] = at(0, -HL + 0.05);
    s.box(fx, y0 + 2.0, fz, HW - 0.1, 0.6, 0.05, yaw, glass); // windscreen
    for (const lz of [-HL + 1.3, HL - 1.6]) for (const lx of [-HW + 0.1, HW - 0.1]) {
      const [wx, wz] = at(lx, lz);
      s.box(wx, y0 + 0.5, wz, 0.18, 0.5, 0.5, yaw, tyre);
    }
    return { x, z, yaw, hx: HW, hz: HL };
  }

  private colliders(a: AreaSpec, H: number, tower: [number, number, number], buses: { x: number; z: number; yaw: number; hx: number; hz: number }[]): void {
    const R = this.physics.RAPIER;
    const world = this.physics.world;
    const o = this.origin;
    const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(a.cx - o.x, H, a.cz - o.z));
    this.bodies.push(body);
    const rot = (yaw: number): RAPIER.Rotation => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
    // island kerbs: a 0.3 m wide, KERB_H high block along every edge
    const edge = (p: P2, q: P2, h: number): void => {
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.05) return;
      const yaw = Math.atan2(q[0] - p[0], q[1] - p[1]);
      world.createCollider(
        R.ColliderDesc.cuboid(0.15, h / 2, L / 2 + 0.05).setTranslation((p[0] + q[0]) / 2 - a.cx, h / 2, (p[1] + q[1]) / 2 - a.cz).setRotation(rot(yaw)).setFriction(0.8),
        body,
      );
    };
    for (const isl of a.islands) for (let i = 0; i < isl.p.length; i++) edge(isl.p[i], isl.p[(i + 1) % isl.p.length], KERB_H);
    // the round island: one solid drum (kerb height), with the raised centre on it
    world.createCollider(R.ColliderDesc.cylinder(0.125, a.circle.kerb).setTranslation(0, 0.125, 0).setFriction(0.8), body);
    world.createCollider(R.ColliderDesc.cylinder(0.21, a.circle.ring).setTranslation(0, 0.21, 0).setFriction(0.8), body);
    // tower footing + shelter, buses
    world.createCollider(R.ColliderDesc.cuboid(tower[2], 1.5, tower[2]).setTranslation(tower[0] - a.cx, 1.5, tower[1] - a.cz), body);
    for (const b of buses) {
      world.createCollider(R.ColliderDesc.cuboid(b.hx, 1.55, b.hz).setTranslation(b.x - a.cx, 1.6, b.z - a.cz).setRotation(rot(b.yaw)).setFriction(0.6), body);
    }
  }

  /** Hides the areas far from the camera (absolute world x, z). */
  update(x: number, z: number): void {
    let near = false;
    for (const a of AREAS) if (Math.hypot(x - a.cx, z - a.cz) < SHOW + a.radius) near = true;
    this.group.visible = near;
  }

  dispose(): void {
    this.root.remove(this.group);
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) {
      const mm = m as THREE.MeshLambertMaterial;
      mm.map?.dispose();
      m.dispose();
    }
    for (const b of this.bodies) this.physics.world.removeRigidBody(b);
  }
}
