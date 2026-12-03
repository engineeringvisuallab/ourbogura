import { Config } from '../core/Config';
import type { TerrainSample } from './Lakes';
import type { RiverNetwork } from './RiverNetwork';

/**
 * RIVER RECONNECT (2026-11-30, river step R2b; user: "river shob jayga e continuous, pahari jhorna theke sea porjonto").
 *
 * Bug found in R2a: on the main river (the longest one, NE hill stream -> SW sea) four stretches are BURIED. A level pad (airport, farm fields, one more) is applied
 * AFTER the river is carved and fills the channel up to its own flat level, so the river stops at the pad and starts again behind it (about 1.8 km of 11 km).
 *
 * This is a LATE layer (applied near the end of TerrainGenerator.sample(), just before BigWater, and like BigWater it gives way to roads / junction pads, so no
 * road centre point moves). It re-cuts the same channel (same water level, same depth, same half width as RiverNetwork) through the pad, with a gorge wall of
 * slope `wall` (m per m, 0.5 = 1:2) up to the pad level. Only the stretches found buried at plan time are touched; everywhere else it does nothing.
 * Pure function of the world seed. `Config.terrain.river.reconnect.enabled = false` -> the old world exactly.
 */

const smoothstep = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};

interface Reach {
  /** Centre line points every <= 25 m with the old river values. */
  xs: number[]; zs: number[]; ws: number[]; hw: number[]; wd: number[];
  x0: number; x1: number; z0: number; z1: number;
  dFrom: number; dTo: number;
}

export class RiverReconnect {
  readonly enabled: boolean;
  readonly stats = { stretches: 0, lengthM: 0, mainLengthM: 0 };
  readonly reaches: Reach[] = [];
  private planned = false;

  constructor(private readonly rivers: RiverNetwork) {
    this.enabled = Config.terrain.river.reconnect.enabled;
  }

  get active(): boolean {
    return this.enabled && this.planned;
  }

  /** The main river: the longest chain of segments from a source down to a mouth (indices, upstream first). */
  mainPath(): number[] {
    const segs = this.rivers.segments;
    const key = (x: number, z: number): string => `${Math.round(x)},${Math.round(z)}`;
    const inn = new Map<string, number[]>();
    const hasOut = new Set<string>();
    segs.forEach((s, i) => {
      const b = key(s.bx, s.bz);
      let l = inn.get(b);
      if (!l) inn.set(b, (l = []));
      l.push(i);
      hasOut.add(key(s.ax, s.az));
    });
    const memo = new Map<number, { len: number; path: number[] }>();
    const best = (i: number): { len: number; path: number[] } => {
      const m = memo.get(i);
      if (m) return m;
      let b = { len: 0, path: [] as number[] };
      for (const u of inn.get(key(segs[i].ax, segs[i].az)) ?? []) {
        const r = best(u);
        if (r.len > b.len) b = r;
      }
      const r = { len: b.len + segs[i].len, path: [...b.path, i] };
      memo.set(i, r);
      return r;
    };
    let bestAll = { len: 0, path: [] as number[] };
    segs.forEach((s, i) => {
      if (hasOut.has(key(s.bx, s.bz))) return; // not a mouth
      const r = best(i);
      if (r.len > bestAll.len) bestAll = r;
    });
    return bestAll.path;
  }

  /**
   * Finds the buried stretches of the main river and stores them. Call ONCE at the very end of the TerrainGenerator constructor (pads ready, BigWater planned).
   * `ground` = ground with rivers but WITHOUT pads / roads; `full` = the full sample().
   */
  plan(ground: (x: number, z: number, o: TerrainSample) => void, full: (x: number, z: number, o: TerrainSample) => void, mk: () => TerrainSample): void {
    if (!this.enabled) return;
    const cfg = Config.terrain.river.reconnect;
    const segs = this.rivers.segments;
    const path = this.mainPath();
    // dense centre line (every <= 25 m)
    const px: number[] = [], pz: number[] = [], pw: number[] = [], ph: number[] = [], pd: number[] = [], pdist: number[] = [];
    let dist = 0;
    for (const si of path) {
      const s = segs[si];
      const n = Math.max(1, Math.ceil(s.len / 25));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        px.push(s.ax + (s.bx - s.ax) * t); pz.push(s.az + (s.bz - s.az) * t);
        pw.push(s.wsA + (s.wsB - s.wsA) * t); ph.push(s.hwA + (s.hwB - s.hwA) * t); pd.push(s.wdA + (s.wdB - s.wdA) * t);
        pdist.push(dist + s.len * t);
      }
      dist += s.len;
    }
    this.stats.mainLengthM = dist;
    const A = mk(), B = mk();
    const buried: boolean[] = px.map((x, i) => {
      if (pw[i] < cfg.minWaterLevel) return false; // the mouth / sea: nothing to reconnect
      ground(x, pz[i], A);
      full(x, pz[i], B);
      return B.h > A.h + cfg.buriedBy;
    });
    // group (gaps up to 3 points are bridged), extend each group by `margin` m on both ends
    let i = 0;
    while (i < px.length) {
      if (!buried[i]) { i++; continue; }
      let j = i, gap = 0;
      for (let k = i + 1; k < px.length && gap <= 3; k++) {
        if (buried[k]) { j = k; gap = 0; } else gap++;
      }
      const a = Math.max(0, i - Math.ceil(cfg.margin / 25)), b = Math.min(px.length - 1, j + Math.ceil(cfg.margin / 25));
      const r: Reach = { xs: px.slice(a, b + 1), zs: pz.slice(a, b + 1), ws: pw.slice(a, b + 1), hw: ph.slice(a, b + 1), wd: pd.slice(a, b + 1), x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, dFrom: pdist[a], dTo: pdist[b] };
      const infl = Math.max(...r.hw) + cfg.maxWall + 20;
      for (let q = 0; q < r.xs.length; q++) {
        r.x0 = Math.min(r.x0, r.xs[q] - infl); r.x1 = Math.max(r.x1, r.xs[q] + infl);
        r.z0 = Math.min(r.z0, r.zs[q] - infl); r.z1 = Math.max(r.z1, r.zs[q] + infl);
      }
      this.reaches.push(r);
      this.stats.stretches++;
      this.stats.lengthM += pdist[b] - pdist[a];
      i = j + 1;
    }
    this.planned = true;
  }

  near(x: number, z: number): boolean {
    for (const r of this.reaches) if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) return true;
    return false;
  }

  /** Re-cuts the channel through the pad. `keep` (0..1) = how much the layer may change the ground (0 on a road / junction pad). */
  apply(x: number, z: number, out: TerrainSample, keep: number): void {
    if (!this.planned || keep <= 0) return;
    const wall = Config.terrain.river.reconnect.wall;
    for (const r of this.reaches) {
      if (x <= r.x0 || x >= r.x1 || z <= r.z0 || z >= r.z1) continue;
      let best = Infinity, bi = 0, bt = 0;
      for (let q = 0; q < r.xs.length - 1; q++) {
        const dx = r.xs[q + 1] - r.xs[q], dz = r.zs[q + 1] - r.zs[q];
        const l2 = dx * dx + dz * dz || 1;
        let t = ((x - r.xs[q]) * dx + (z - r.zs[q]) * dz) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = r.xs[q] + dx * t - x, ez = r.zs[q] + dz * t - z;
        const d2 = ex * ex + ez * ez;
        if (d2 < best) { best = d2; bi = q; bt = t; }
      }
      const d = Math.sqrt(best);
      const ws = r.ws[bi] + (r.ws[bi + 1] - r.ws[bi]) * bt;
      const hw = r.hw[bi] + (r.hw[bi + 1] - r.hw[bi]) * bt;
      const wd = r.wd[bi] + (r.wd[bi + 1] - r.wd[bi]) * bt;
      if (d > hw + Config.terrain.river.reconnect.maxWall) continue;
      const bed = ws - wd;
      // same cross-section as RiverNetwork.apply(), but the bank climbs with slope `wall` (a gorge wall) instead of 0.22
      const P = d < hw ? bed + (ws + 0.4 - bed) * smoothstep(0.5 * hw, hw, d) : ws + 0.4 + wall * (d - hw);
      if (P < out.h) out.h += (P - out.h) * keep;
      if (d < hw + 4) {
        out.water = ws;
        const sx = r.xs[bi + 1] - r.xs[bi], sz = r.zs[bi + 1] - r.zs[bi];
        const sl = Math.hypot(sx, sz) || 1;
        const slope = (r.ws[bi] - r.ws[bi + 1]) / sl;
        const speed = Math.min(5, Math.max(0.6, 0.8 + slope * 20));
        out.fx = (sx / sl) * speed;
        out.fz = (sz / sl) * speed;
      }
      return; // one reach is enough (reaches do not overlap)
    }
  }
}
