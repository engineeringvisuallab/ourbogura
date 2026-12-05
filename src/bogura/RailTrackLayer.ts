import * as THREE from 'three';
import { Soup } from '../park/CentralParkLayer';
import { RAIL_LINES, RAIL_STATIONS } from './BoguraRailData';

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
const STEEL_TOP = col(0xb9b8b2);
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
    // one station per name (OSM has doubles a few metres apart)
    const seen: { x: number; z: number }[] = [];
    this.stations = [];
    for (const s of RAIL_STATIONS) {
      if (seen.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < 150)) continue;
      seen.push(s);
      this.stations.push({ x: s.x, z: s.z, name: s.name, objs: null });
    }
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
      if (o instanceof THREE.Mesh) {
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
          const w = 0.036, h = 0.17;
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

  /** Platform (120 m) beside the nearest track, a small station building and a name board. */
  private buildStation(x: number, z: number, name: string): THREE.Object3D[] {
    // nearest rail segment for the direction
    let best = Infinity, dirX = 1, dirZ = 0, px = x, pz = z;
    for (const L of RAIL_LINES) {
      for (let k = 0; k + 1 < L.p.length; k++) {
        const [ax, az] = L.p[k], [bx, bz] = L.p[k + 1];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
        if (l2 < 1e-6) continue;
        let u = ((x - ax) * dx + (z - az) * dz) / l2;
        u = Math.max(0, Math.min(1, u));
        const qx = ax + dx * u, qz = az + dz * u;
        const d = Math.hypot(qx - x, qz - z);
        if (d < best) { best = d; const l = Math.sqrt(l2); dirX = dx / l; dirZ = dz / l; px = qx; pz = qz; }
      }
    }
    if (best > 300) { px = x; pz = z; }
    const nx = -dirZ, nz = dirX;
    const yaw = Math.atan2(dirX, dirZ);
    const off = BED_HW + 2.6;
    const cx = px + nx * off, cz = pz + nz * off;
    const gy = this.ground(cx, cz);
    const ty = this.ground(px, pz) + 0.6;
    const s = new Soup();
    const top = Math.max(gy, ty) + 0.4;
    s.box(cx, (top + gy - 0.5) / 2, cz, 2.2, (top - gy + 0.5) / 2, 60, yaw, col(0xc9c3b5)); // platform
    s.box(cx - nx * 2.15, top + 0.01, cz - nz * 2.15, 0.08, 0.02, 60, yaw, col(0xe2c21e)); // yellow edge line
    // shelter roof on posts
    for (const lz of [-20, -10, 0, 10, 20]) {
      const qx = cx + dirX * lz, qz = cz + dirZ * lz;
      s.box(qx + nx * 0.8, top + 1.6, qz + nz * 0.8, 0.08, 1.6, 0.08, yaw, col(0x5a6066));
    }
    s.box(cx + nx * 0.5, top + 3.3, cz + nz * 0.5, 1.8, 0.08, 22, yaw, col(0x8b2e24));
    // station building (cream walls, red trim) behind the platform
    const bx = cx + nx * 6.5, bz = cz + nz * 6.5;
    const by = this.ground(bx, bz);
    s.box(bx, by + 2, bz, 4, 2, 9, yaw, col(0xe9dfc4));
    s.box(bx, by + 4.15, bz, 4.4, 0.15, 9.4, yaw, col(0x9a3b2c));
    s.box(bx - nx * 4.01, by + 1.2, bz - nz * 4.01, 0.02, 1.2, 0.8, yaw, col(0x4b3a2a)); // door
    const objs: THREE.Object3D[] = [];
    const m = new THREE.Mesh(s.geometry(), this.soupMat);
    m.castShadow = m.receiveShadow = true;
    objs.push(m);
    if (name) {
      const tex = labelTexture(name);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.95), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
      board.position.set(cx + nx * 0.5, top + 4.0, cz + nz * 0.5);
      board.rotation.y = yaw + Math.PI / 2;
      objs.push(board);
    }
    for (const o of objs) { o.matrixAutoUpdate = false; o.updateMatrix(); }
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
