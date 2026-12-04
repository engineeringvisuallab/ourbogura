import type { RoutePt } from '../traffic/Route';
import { oneway, vertsNear, type OsmLine } from './OsmRoads';
import { boguraInside } from './BoguraTerrain';

/** The district wall: a car never drives on towards a point closer than this to the boundary (it ends its trip there and goes away). */
const BORDER = 60;

/**
 * OUR BOGURA AI route on the OSM road lines: the same job as traffic/RouteBuilder (a path of points in front of the car, built a few metres at a
 * time) and the same fields the AIDriver reads, so AI cars drive the provisional OSM roads with the normal EVCity physics, driver and braking.
 * Left-hand traffic (Bangladesh): the car keeps left of the centre line; a carriageway of a divided road is one-way (OsmRoads.oneway). At every
 * point where lines meet the driver picks a way on (mostly straight on, never back the way he came, never onto a trail); no way on = dead end.
 */
const STEP = 5;
/** Lines whose vertices are this close (m) are connected. */
const JOIN = 1.6;
const CRUISE = [16, 13.5, 9, 5]; // m/s by class: primary, secondary, other, trail

const SNAP: { L: OsmLine; v: number }[] = [];

export class OsmRoute {
  pts: RoutePt[] = [];
  terminal = false;
  lane = 0;
  roadId = -1;
  s = 0;
  dir: 1 | -1 = 1;
  visit = null;
  plan = null;
  target = null;
  onBigHw = false;
  /** current line, the vertex we come from, the way along it (+1 / -1), metres done on the current segment */
  private L: OsmLine;
  private v: number;
  private d: 1 | -1;
  private t: number;
  private hx = 0;
  private hz = 1;

  constructor(L: OsmLine, v: number, t: number, d: 1 | -1, private readonly temper: number, private readonly ground: (x: number, z: number) => number, private readonly okLine: (L: OsmLine) => boolean) {
    this.L = L;
    this.v = d === 1 ? v : v + 1;
    this.d = d;
    // metres already done from vertex this.v towards the next one
    const len = this.segLen();
    this.t = d === 1 ? t * len : (1 - t) * len;
  }

  get turnOk(): boolean { return false; }

  frame(x: number, z: number): { ok: boolean; s: number; cx: number; cz: number; tx: number; tz: number; half: number } {
    return { ok: false, s: 0, cx: x, cz: z, tx: this.hx, tz: this.hz, half: this.L.w / 2 };
  }

  cruise(L = this.L): number { return CRUISE[L.c] * this.temper * (L.w < 3.6 ? 0.75 : 1); }

  private vx(i: number): number { return this.L.p[i * 2]; }
  private vz(i: number): number { return this.L.p[i * 2 + 1]; }
  private segLen(): number {
    const n = this.v + this.d;
    return Math.hypot(this.vx(n) - this.vx(this.v), this.vz(n) - this.vz(this.v));
  }
  private lateral(L: OsmLine): number {
    const o = oneway(L) !== 0 ? L.w / 4 : L.w / 4;
    return Math.max(0.9, Math.min(2.2, o));
  }

  /** Heading start point + the car's yaw. */
  start(): void {
    this.emit(this.cruise(), false);
  }

  /** The point at the current position (lane offset to the left of the way of travel). */
  private emit(vmax: number, jn: boolean): void {
    const a = this.v, b = this.v + this.d;
    const ax = this.vx(a), az = this.vz(a), bx = this.vx(b), bz = this.vz(b);
    const len = Math.hypot(bx - ax, bz - az) || 1;
    const tx = (bx - ax) / len, tz = (bz - az) / len;
    this.hx = tx; this.hz = tz;
    const u = Math.min(1, this.t / len);
    const off = this.lateral(this.L);
    // left of the travel direction (x east, z south): (tz, -tx)
    const x = ax + (bx - ax) * u + tz * off, z = az + (bz - az) * u - tx * off;
    this.pts.push({ x, z, y: this.ground(x, z), vmax, os: 0, oc: false, jn });
  }

  fill(from: number, minLen: number): void {
    let guard = 400;
    while (!this.terminal && guard-- > 0) {
      let len = 0;
      for (let i = Math.max(from, 1); i < this.pts.length; i++) len += Math.hypot(this.pts[i].x - this.pts[i - 1].x, this.pts[i].z - this.pts[i - 1].z);
      if (len >= minLen) return;
      this.step();
    }
  }

  private step(): void {
    const len = this.segLen();
    if (this.t + STEP < len) {
      this.t += STEP;
      this.emit(this.cruise(), false);
      return;
    }
    // arrived at the next vertex: go on along this line, or turn onto another one
    const at = this.v + this.d;
    const x = this.vx(at), z = this.vz(at);
    const inx = this.hx, inz = this.hz;
    const opts: { L: OsmLine; v: number; d: 1 | -1; turn: number; w: number }[] = [];
    const add = (L: OsmLine, v: number, d: 1 | -1, same: boolean): void => {
      const n = L.p.length / 2;
      const nv = v + d;
      if (nv < 0 || nv >= n) return;
      if (boguraInside(L.p[nv * 2], L.p[nv * 2 + 1]) < BORDER) return; // 2026-12-04: no driving into the district wall (cars piled up there)
      const ow = oneway(L);
      if (ow !== 0 && ow !== d) return;
      const ox = L.p[nv * 2] - L.p[v * 2], oz = L.p[nv * 2 + 1] - L.p[v * 2 + 1];
      const ol = Math.hypot(ox, oz) || 1;
      const cos = (ox * inx + oz * inz) / ol;
      if (cos < -0.55) return; // never (nearly) back the way we came
      const turn = Math.acos(Math.max(-1, Math.min(1, cos)));
      let w = turn < 0.45 ? 1 : 0.35;
      if (same) w *= 1.6;
      if (L.c < this.L.c) w *= 1.4;
      opts.push({ L, v, d, turn, w });
    };
    add(this.L, at, this.d, true);
    for (const q of vertsNear(x, z, JOIN, SNAP)) {
      if (q.L === this.L) continue;
      if (!this.okLine(q.L)) continue;
      add(q.L, q.v, 1, false);
      add(q.L, q.v, -1, false);
    }
    if (!opts.length) {
      // dead end: stop at the end
      this.terminal = true;
      this.t = len;
      this.emit(0, false);
      return;
    }
    let tot = 0;
    for (const o of opts) tot += o.w;
    let r = Math.random() * tot;
    let pick = opts[opts.length - 1];
    for (const o of opts) { if (r < o.w) { pick = o; break; } r -= o.w; }
    const changed = pick.L !== this.L;
    this.L = pick.L;
    this.v = pick.v;
    this.d = pick.d;
    this.t = Math.max(0, this.t + STEP - len);
    // the bend / turn decides the speed at this point
    const v = pick.turn < 0.25 ? this.cruise() : Math.max(3.5, Math.min(this.cruise(), 10 - 6 * pick.turn));
    const jn = changed || opts.length > 1;
    if (jn && this.pts.length) {
      const last = this.pts[this.pts.length - 1];
      last.vmax = Math.min(last.vmax, v);
      last.jn = true;
    }
    this.emit(v, jn);
  }
}
