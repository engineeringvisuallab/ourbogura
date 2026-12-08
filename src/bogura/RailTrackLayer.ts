import * as THREE from 'three';
import { Soup } from '../park/CentralParkLayer';
import { RAIL_LINES } from './BoguraRailData';
import { stationList } from './RailRoute';
import { buildStation } from './railkit/rail';
import { flattenByMaterial } from './Flatten';

/**
 * OUR BOGURA railway (visual): the OSM rail lines (BoguraRailData.ts) as a track on a low embankment: earth slopes, a ballast bed with sleepers
 * (texture), steel rails (metre / broad gauge, 3 rails on dual gauge), bridges (piers + girders) where the ground dips (river channels), and a
 * platform, a small station building and a name board at each station. Built in ~1 km pieces near the camera (one piece per frame), dropped when
 * far. No colliders yet and no trains: Roktim corrects the lines later, the trains follow.
 */
const SHOW = 3000;
const DROP = 4200;
const STEP = 10;
const PIECE = 100; // samples per piece (~1 km)
const BED_HW = 1.75;
const GAUGE = [1.0, 1.676, 1.676];

const col = (hex: number): THREE.Color => new THREE.Color(hex);
const EARTH = col(0x8a7454);
const STEEL = col(0x6b6a68);
const STEEL_TOP = col(0xd2d1cb);
const SLEEPER = col(0x9f9a90);
const PIER = col(0xa9a397);
const GIRDER = col(0x55606a);

function bedTexture(): THREE.CanvasTexture {
  // u across the bed (0..1 = 3.5 m), v along (1 repeat = 0.65 m: one sleeper)
  const W = 128, H = 32;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#7d776d';
  g.fillRect(0, 0, W, H);
  let seed = 3;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) {
    const v = 90 + Math.floor(rnd() * 90);
    g.fillStyle = `rgb(${v},${v - 6},${v - 14})`;
    g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  // concrete sleeper (2.0 m of the 3.5 m bed)
  const s0 = W * (0.75 / 3.5), s1 = W * (2.75 / 3.5);
  g.fillStyle = '#9c968a';
  g.fillRect(s0, H * 0.3, s1 - s0, H * 0.4);
  g.fillStyle = 'rgba(60,55,50,0.5)';
  g.fillRect(s0, H * 0.68, s1 - s0, H * 0.04);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function labelTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f1e6';
  g.fillRect(0, 0, 512, 96);
  g.strokeStyle = '#1d5c33';
  g.lineWidth = 8;
  g.strokeRect(4, 4, 504, 88);
  g.fillStyle = '#1d3b2a';
  let size = 52;
  g.font = `bold ${size}px sans-serif`;
  while (g.measureText(text).width > 470 && size > 18) g.font = `bold ${(size -= 2)}px sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 50);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Piece { line: number; k0: number; k1: number; cx: number; cz: number; r: number; objs: THREE.Object3D[] | null }

/** A line resampled every STEP m with its levelled track profile. */
interface Track { g: number; x: Float64Array; z: Float64Array; ground: Float64Array; y: Float64Array; along: Float64Array }

export class RailTrackLayer {
  readonly group = new THREE.Group();
  private readonly bedMat: THREE.MeshLambertMaterial;
  private readonly soupMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private readonly tracks: (Track | null)[] = RAIL_LINES.map(() => null);
  private readonly pieces: Piece[] = [];
  private readonly stationGeos: THREE.BufferGeometry[] = [];
  private readonly stations: { x: number; z: number; name: string; objs: THREE.Object3D[] | null }[];

  constructor(private readonly root: THREE.Object3D, private readonly ground: (x: number, z: number) => number) {
    this.group.name = 'bogura-rail';
    root.add(this.group);
    this.bedMat = new THREE.MeshLambertMaterial({ map: bedTexture(), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    // pieces: by raw length (no ground sampling yet)
    RAIL_LINES.forEach((L, li) => {
      let acc = 0, k0 = 0;
      const n = L.p.length;
      for (let k = 1; k < n; k++) {
        acc += Math.hypot(L.p[k][0] - L.p[k - 1][0], L.p[k][1] - L.p[k - 1][1]);
        if (acc >= PIECE * STEP || k === n - 1) {
          let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
          for (let q = k0; q <= k; q++) { x0 = Math.min(x0, L.p[q][0]); x1 = Math.max(x1, L.p[q][0]); z0 = Math.min(z0, L.p[q][1]); z1 = Math.max(z1, L.p[q][1]); }
          this.pieces.push({ line: li, k0, k1: k, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2, objs: null });
          k0 = k; acc = 0;
        }
      }
    });
    // one station per place, with its proper English + Bangla name (RailRoute.stationList)
    this.stations = stationList().map((q) => ({ x: q.x, z: q.z, name: q.bn ? `${q.en}  ${q.bn}` : q.en, objs: null }));
  }

  /** Resamples line li and levels its profile (fills river dips -> bridges). */
  private track(li: number): Track {
    const t0 = this.tracks[li];
    if (t0) return t0;
    const L = RAIL_LINES[li];
    const xs: number[] = [], zs: number[] = [], al: number[] = [];
    let a = 0;
    for (let k = 0; k + 1 < L.p.length; k++) {
      const [ax, az] = L.p[k], [bx, bz] = L.p[k + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(len / STEP));
      for (let s = 0; s < n; s++) { xs.push(ax + ((bx - ax) * s) / n); zs.push(az + ((bz - az) * s) / n); al.push(a + (len * s) / n); }
      a += len;
    }
    const last = L.p[L.p.length - 1];
    xs.push(last[0]); zs.push(last[1]); al.push(a);
    const n = xs.length;
    const gr = new Float64Array(n);
    for (let k = 0; k < n; k++) gr[k] = this.ground(xs[k], zs[k]);
    // moving max (+-80 m) then moving average (+-50 m): the bed bridges channels and rides ~0.6 m above the fields
    const mx = new Float64Array(n), y = new Float64Array(n);
    const W1 = 8, W2 = 5;
    for (let k = 0; k < n; k++) {
      let m = -Infinity;
      for (let q = Math.max(0, k - W1); q <= Math.min(n - 1, k + W1); q++) m = Math.max(m, gr[q]);
      mx[k] = m;
    }
    for (let k = 0; k < n; k++) {
      let s = 0, c = 0;
      for (let q = Math.max(0, k - W2); q <= Math.min(n - 1, k + W2); q++) { s += mx[q]; c++; }
      y[k] = Math.max(s / c, gr[k]) + 0.6;
    }
    const t: Track = { g: L.g, x: Float64Array.from(xs), z: Float64Array.from(zs), ground: gr, y, along: Float64Array.from(al) };
    this.tracks[li] = t;
    return t;
  }

  update(x: number, z: number): void {
    let built = false;
    for (const p of this.pieces) {
      const d = Math.hypot(p.cx - x, p.cz - z) - p.r;
      if (!p.objs && d < SHOW && !built) {
        p.objs = this.buildPiece(p);
        for (const o of p.objs) this.group.add(o);
        built = true;
      } else if (p.objs && d > DROP) this.drop(p.objs, () => (p.objs = null));
    }
    for (const s of this.stations) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (!s.objs && d < SHOW && !built) {
        s.objs = this.buildStation(s.x, s.z, s.name);
        for (const o of s.objs) this.group.add(o);
        built = true;
      } else if (s.objs && d > DROP) this.drop(s.objs, () => (s.objs = null));
    }
  }

  private drop(objs: THREE.Object3D[], done: () => void): void {
    for (const o of objs) {
      this.group.remove(o);
      if (!(o instanceof THREE.Mesh)) {
        // a rail-kit station: merged geometries are ours, the kit's materials are shared and stay
        o.traverse((q) => {
          if (!(q instanceof THREE.Mesh)) return;
          q.geometry.dispose();
          const i = this.stationGeos.indexOf(q.geometry);
          if (i >= 0) this.stationGeos.splice(i, 1);
        });
        continue;
      }
      {
        o.geometry.dispose();
        if (o.material !== this.bedMat && o.material !== this.soupMat) {
          const m = o.material as THREE.MeshLambertMaterial;
          m.map?.dispose();
          m.dispose();
        }
      }
    }
    done();
  }

  private buildPiece(p: Piece): THREE.Object3D[] {
    const t = this.track(p.line);
    const L = RAIL_LINES[p.line];
    // sample range of this piece: nearest samples to the raw vertices k0..k1
    const near = (x: number, z: number): number => {
      let best = 0, bd = Infinity;
      for (let k = 0; k < t.x.length; k++) {
        const d = (t.x[k] - x) ** 2 + (t.z[k] - z) ** 2;
        if (d < bd) { bd = d; best = k; }
      }
      return best;
    };
    let s0 = near(L.p[p.k0][0], L.p[p.k0][1]), s1 = near(L.p[p.k1][0], L.p[p.k1][1]);
    if (s0 > s1) [s0, s1] = [s1, s0];
    if (s1 - s0 < 1) return [];

    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const soup = new Soup();
    const gauge = GAUGE[t.g] ?? 1.0;
    const rails = t.g === 2 ? [-GAUGE[1] / 2, GAUGE[1] / 2, -GAUGE[1] / 2 + 1.0] : [-gauge / 2, gauge / 2];
    let prev = -1;
    const side: number[][] = [[], []]; // earth slopes as soup strips
    for (let k = s0; k <= s1; k++) {
      const a = Math.max(0, k - 1), b = Math.min(t.x.length - 1, k + 1);
      let dx = t.x[b] - t.x[a], dz = t.z[b] - t.z[a];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const nx = -dz, nz = dx;
      const x = t.x[k], z = t.z[k], y = t.y[k];
      const v = t.along[k] / 0.65;
      const i0 = pos.length / 3;
      pos.push(x + nx * BED_HW, y, z + nz * BED_HW, x - nx * BED_HW, y, z - nz * BED_HW);
      uv.push(1, v, 0, v);
      if (prev >= 0) idx.push(prev, i0, prev + 1, prev + 1, i0, i0 + 1);
      prev = i0;
      // embankment slopes down to the ground (1:1.5), not under a bridge
      const high = y - t.ground[k] > 2.6;
      for (let sd = 0; sd < 2; sd++) {
        const sg = sd === 0 ? 1 : -1;
        const drop = high ? 0.4 : Math.max(0.3, y - t.ground[k] + 0.2);
        side[sd].push(x + nx * sg * BED_HW, y, z + nz * sg * BED_HW, x + nx * sg * (BED_HW + drop * 1.5), y - drop, z + nz * sg * (BED_HW + drop * 1.5));
      }
      // rails (top + both sides) from k-1 to k
      if (k > s0) {
        const px = t.x[k - 1], pz = t.z[k - 1], py = t.y[k - 1];
        for (const off of rails) {
          const q0 = [px + nx * off, py, pz + nz * off], q1 = [x + nx * off, y, z + nz * off];
          const w = 0.045, h = 0.17;
          // rail foot (wide flange on the sleepers)
          const f0 = soup.vert(q0[0] + nx * 0.075, q0[1] + 0.02, q0[2] + nz * 0.075, STEEL), f1 = soup.vert(q1[0] + nx * 0.075, q1[1] + 0.02, q1[2] + nz * 0.075, STEEL);
          const f2 = soup.vert(q1[0] - nx * 0.075, q1[1] + 0.02, q1[2] - nz * 0.075, STEEL), f3 = soup.vert(q0[0] - nx * 0.075, q0[1] + 0.02, q0[2] - nz * 0.075, STEEL);
          soup.tri(f0, f1, f2); soup.tri(f0, f2, f3);
          const v0 = soup.vert(q0[0] + nx * w, q0[1] + h, q0[2] + nz * w, STEEL_TOP), v1 = soup.vert(q1[0] + nx * w, q1[1] + h, q1[2] + nz * w, STEEL_TOP);
          const v2 = soup.vert(q1[0] - nx * w, q1[1] + h, q1[2] - nz * w, STEEL_TOP), v3 = soup.vert(q0[0] - nx * w, q0[1] + h, q0[2] - nz * w, STEEL_TOP);
          soup.tri(v0, v1, v2); soup.tri(v0, v2, v3);
          for (const sg of [1, -1]) {
            const a0 = soup.vert(q0[0] + nx * w * sg, q0[1], q0[2] + nz * w * sg, STEEL), a1 = soup.vert(q1[0] + nx * w * sg, q1[1], q1[2] + nz * w * sg, STEEL);
            const a2 = soup.vert(q1[0] + nx * w * sg, q1[1] + h, q1[2] + nz * w * sg, STEEL), a3 = soup.vert(q0[0] + nx * w * sg, q0[1] + h, q0[2] + nz * w * sg, STEEL);
            soup.tri(a0, a1, a2); soup.tri(a0, a2, a3);
          }
        }
      }
      // concrete sleepers (raised blocks, 0.65 m apart) between this sample and the previous one
      if (k > s0 && !high) {
        const px0 = t.x[k - 1], pz0 = t.z[k - 1], py0 = t.y[k - 1];
        const yawS = Math.atan2(dx, dz), sw = (t.g === 0 ? 1.0 : 1.35);
        for (let q = 0; q < STEP / 0.65 - 0.5; q++) {
          const f = (q + 0.5) * 0.65 / STEP;
          soup.box(px0 + (x - px0) * f, py0 + (y - py0) * f + 0.0, pz0 + (z - pz0) * f, sw, 0.05, 0.12, yawS + Math.PI / 2, SLEEPER);
        }
      }
      // bridge: a pier every 3rd sample + girders on both sides
      if (high) {
        if (k % 3 === 0) soup.box(x, (y - 0.5 + t.ground[k] - 1.5) / 2, z, 0.9, (y - 0.5 - (t.ground[k] - 1.5)) / 2, 2.2, Math.atan2(dx, dz), PIER);
        // STEEL TRUSS BRIDGE (Roktim 2026-12-05): a Warren through-truss on each side: bottom + top chord, a post at the middle of the panel, two diagonals,
        // a cross strut over the track at every panel and a steel deck plate under the sleepers. (Panels are STEP = 10 m long, 4.6 m high.)
        const yaw = Math.atan2(dx, dz), TH = 4.6, TW = BED_HW + 0.35, hl = STEP / 2;
        for (const sg of [1, -1]) {
          const cx = x + nx * TW * sg, cz = z + nz * TW * sg;
          soup.box(cx, y - 0.1, cz, 0.16, 0.45, hl + 0.05, yaw, GIRDER); // bottom chord (deep beam)
          soup.box(cx, y + TH, cz, 0.2, 0.2, hl + 0.05, yaw, GIRDER); // top chord
          soup.box(cx, y + TH / 2, cz, 0.14, TH / 2, 0.14, yaw, GIRDER); // middle post
          soup.box(cx - dx * hl, y + TH / 2, cz - dz * hl, 0.14, TH / 2, 0.14, yaw, GIRDER); // panel-end post (shared with the next panel)
          for (const e of [-1, 1]) { // diagonals as thin plates in the side plane: bottom end -> top middle
            const bx0 = cx + dx * hl * e, bz0 = cz + dz * hl * e;
            const w = 0.12;
            const a0 = soup.vert(bx0 + nx * w, y + 0.1, bz0 + nz * w, GIRDER), a1 = soup.vert(bx0 - nx * w, y + 0.1, bz0 - nz * w, GIRDER);
            const b0 = soup.vert(cx - nx * w, y + TH - 0.1, cz - nz * w, GIRDER), b1 = soup.vert(cx + nx * w, y + TH - 0.1, cz + nz * w, GIRDER);
            soup.tri(a0, a1, b0); soup.tri(a0, b0, b1);
            const a2 = soup.vert(bx0 + dx * 0.2, y + 0.1, bz0 + dz * 0.2, GIRDER), a3 = soup.vert(bx0 - dx * 0.2, y + 0.1, bz0 - dz * 0.2, GIRDER);
            const b2 = soup.vert(cx - dx * 0.2, y + TH - 0.1, cz - dz * 0.2, GIRDER), b3 = soup.vert(cx + dx * 0.2, y + TH - 0.1, cz + dz * 0.2, GIRDER);
            soup.tri(a2, a3, b2); soup.tri(a2, b2, b3);
          }
        }
        soup.box(x, y + TH, z, TW, 0.14, 0.14, yaw, GIRDER); // cross strut over the track
        soup.box(x, y - 0.35, z, TW, 0.12, hl + 0.05, yaw, GIRDER); // steel deck plate
      }
    }
    for (const sd of side) {
      const n = sd.length / 6;
      for (let k = 1; k < n; k++) {
        const o = (k - 1) * 6, q = k * 6;
        const a0 = soup.vert(sd[o], sd[o + 1], sd[o + 2], EARTH), a1 = soup.vert(sd[o + 3], sd[o + 4], sd[o + 5], EARTH, 0.85);
        const b0 = soup.vert(sd[q], sd[q + 1], sd[q + 2], EARTH), b1 = soup.vert(sd[q + 3], sd[q + 4], sd[q + 5], EARTH, 0.85);
        soup.tri(a0, b0, b1); soup.tri(a0, b1, a1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const nrm = new Float32Array(pos.length);
    for (let k = 1; k < nrm.length; k += 3) nrm[k] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setIndex(idx);
    const bed = new THREE.Mesh(g, this.bedMat);
    bed.name = 'rail-bed';
    bed.receiveShadow = true;
    const rest = new THREE.Mesh(soup.geometry(), this.soupMat);
    rest.name = 'rail-track';
    rest.castShadow = true;
    rest.receiveShadow = true;
    for (const m of [bed, rest]) { m.matrixAutoUpdate = false; m.updateMatrix(); }
    return [bed, rest];
  }

  /**
   * TRAIN WALK / DRIVE (2026-12-08): which side of the track the platform of the station near (x, z) is on (the same nearest-track rule
   * buildStation uses: kit +z = the platform side). Returns the unit normal towards the platform, the platform edge distance from the track
   * centre and the platform top height, or null when no station is within 400 m.
   */
  platformSide(x: number, z: number): { nx: number; nz: number; edge: number; top: number } | null {
    const st = this.stations.find((s) => Math.hypot(s.x - x, s.z - z) < 400);
    if (!st) return null;
    let best = Infinity, bl = -1, bk = 0;
    RAIL_LINES.forEach((L, li) => {
      if (!L.p.some((q) => Math.abs(q[0] - st.x) < 2000 && Math.abs(q[1] - st.z) < 2000)) return;
      const t = this.track(li);
      for (let k = 0; k < t.x.length; k++) {
        const d = (t.x[k] - st.x) ** 2 + (t.z[k] - st.z) ** 2;
        if (d < best) { best = d; bl = li; bk = k; }
      }
    });
    if (bl < 0 || best > 300 * 300) return null;
    const t = this.track(bl);
    const a = Math.max(0, bk - 3), b = Math.min(t.x.length - 1, bk + 3);
    let dx = t.x[b] - t.x[a], dz = t.z[b] - t.z[a];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    return { nx: -dz, nz: dx, edge: 1.68, top: t.y[bk] + 0.17 + 0.84 };
  }

  /**
   * The station at (x, z): a design from the structures thread's rail kit (src/bogura/railkit, all code), laid along the nearest track
   * (kit frame: tracks along x, main track at z = 0, platform on +z, y = 0 = rail top), with its English + Bangla name boards.
   * Bogura: colonial red-brick station; the junctions: 4-track junction; Joypurhat: modern vault; the town halts: sawtooth roof; the rest: village halt.
   */
  private buildStation(x: number, z: number, name: string): THREE.Object3D[] {
    // nearest sample of the nearest levelled track
    let best = Infinity, bl = -1, bk = 0;
    RAIL_LINES.forEach((L, li) => {
      // cheap reject: no raw vertex within 2 km
      if (!L.p.some((q) => Math.abs(q[0] - x) < 2000 && Math.abs(q[1] - z) < 2000)) return;
      const t = this.track(li);
      for (let k = 0; k < t.x.length; k++) {
        const d = (t.x[k] - x) ** 2 + (t.z[k] - z) ** 2;
        if (d < best) { best = d; bl = li; bk = k; }
      }
    });
    if (bl < 0 || best > 300 * 300) return [];
    const t = this.track(bl);
    const a = Math.max(0, bk - 3), b = Math.min(t.x.length - 1, bk + 3);
    let dx = t.x[b] - t.x[a], dz = t.z[b] - t.z[a];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const en = name.split('  ')[0];
    const id = en === 'Bogura' ? 'railway-02' : en.includes('Junction') ? 'railway-03' : en === 'Joypurhat' ? 'railway-04'
      : ['Sonatala', 'Gabtali', 'Adamdighi', 'Akkelpur', 'Kahaloo', 'Talora', 'Mohimaganj'].includes(en) ? 'railway-08' : 'railway-01';
    const len = id === 'railway-01' ? 160 : id === 'railway-08' ? 220 : 300;
    const objs: THREE.Object3D[] = [];
    let st: THREE.Group;
    try {
      st = buildStation(id, { length: len, rails: false, train: false, gauge: GAUGE[t.g] ?? 1.676 });
    } catch {
      return [];
    }
    const ud = st.userData as { platformTop?: number; platformEdge?: number };
    const flat = flattenByMaterial(st, this.stationGeos);
    const railTop = t.y[bk] + 0.17;
    flat.position.set(t.x[bk], railTop, t.z[bk]);
    flat.rotation.y = Math.atan2(-dz, dx); // kit +x -> along the track
    objs.push(flat);
    // name boards (English + Bangla) on posts at both platform ends and the middle
    if (name) {
      const tex = labelTexture(name);
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      const pe = (ud.platformEdge ?? 1.7) + 2.2, top = (ud.platformTop ?? 0.84) + 2.6;
      const nx = -dz, nz = dx; // kit +z in world
      for (const f of [-0.42, 0.42]) {
        const bx = t.x[bk] + dx * len * f + nx * pe, bz = t.z[bk] + dz * len * f + nz * pe;
        const board = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.15), mat);
        board.position.set(bx, railTop + top, bz);
        board.rotation.y = Math.atan2(-dz, dx);
        objs.push(board);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, top, 0.12), this.soupMat);
        post.position.set(bx, railTop + top / 2, bz);
        objs.push(post);
      }
    }
    for (const o of objs) { o.updateMatrixWorld(true); o.matrixAutoUpdate = false; o.updateMatrix(); }
    return objs;
  }

  dispose(): void {
    for (const p of this.pieces) if (p.objs) this.drop(p.objs, () => (p.objs = null));
    for (const s of this.stations) if (s.objs) this.drop(s.objs, () => (s.objs = null));
    this.root.remove(this.group);
    this.bedMat.map?.dispose();
    this.bedMat.dispose();
    this.soupMat.dispose();
  }
}
