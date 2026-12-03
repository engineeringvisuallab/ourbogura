/**
 * SH-3a: a smooth sailing path. The way points are joined by straight legs, every corner is rounded by an arc (a ship cannot turn on the spot while sailing).
 * Ship heading `yaw` uses the three.js convention: the bow (local +Z) points along (sin yaw, cos yaw) in (x, z), so yaw = 0 sails to +z (south), PI to -z (north), PI/2 to +x (east).
 */
export interface PathPoint {
  x: number;
  z: number;
  yaw: number;
  /** Distance from the start along the path (m). */
  s: number;
}

export class ShipPath {
  readonly pts: PathPoint[] = [];
  length = 0;

  /** Position and heading at distance `s` (clamped to the path). */
  at(s: number, out: { x: number; z: number; yaw: number }): void {
    const p = this.pts;
    if (s <= 0) return void Object.assign(out, { x: p[0].x, z: p[0].z, yaw: p[0].yaw });
    if (s >= this.length) {
      const l = p[p.length - 1];
      return void Object.assign(out, { x: l.x, z: l.z, yaw: l.yaw });
    }
    let lo = 0, hi = p.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (p[mid].s <= s) lo = mid;
      else hi = mid;
    }
    const a = p[lo], b = p[hi];
    const t = (s - a.s) / Math.max(1e-6, b.s - a.s);
    let dy = b.yaw - a.yaw;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.yaw = a.yaw + dy * t;
  }
}

/** Build the path through `wps` ([x, z] pairs), corners rounded with radius `radius` (reduced where the legs are too short), samples every `step` m. */
export function buildShipPath(wps: ReadonlyArray<readonly [number, number]>, radius: number, step = 2): ShipPath {
  const path = new ShipPath();
  const raw: [number, number][] = [];
  const n = wps.length;
  let cur: [number, number] = [wps[0][0], wps[0][1]];
  raw.push(cur);
  for (let i = 1; i < n - 1; i++) {
    const A = wps[i - 1], P = wps[i], B = wps[i + 1];
    let ux = P[0] - A[0], uz = P[1] - A[1];
    const la = Math.hypot(ux, uz);
    ux /= la; uz /= la;
    let vx = B[0] - P[0], vz = B[1] - P[1];
    const lb = Math.hypot(vx, vz);
    vx /= lb; vz /= lb;
    const cos = Math.max(-1, Math.min(1, ux * vx + uz * vz));
    const phi = Math.acos(cos); // turn angle
    if (phi < 1e-3) {
      raw.push([P[0], P[1]]);
      continue;
    }
    const tanH = Math.tan(phi / 2);
    const t = Math.min(radius * tanH, 0.45 * Math.min(la, lb));
    const R = t / tanH;
    const T1: [number, number] = [P[0] - ux * t, P[1] - uz * t];
    // arc centre: from T1, perpendicular to the leg, on the side we turn to; sg = turn direction (+1 = x -> z sense)
    const cross = ux * vz - uz * vx;
    const sg = cross > 0 ? 1 : -1;
    const cx = T1[0] - sg * uz * R, cz = T1[1] + sg * ux * R;
    const a0 = Math.atan2(T1[1] - cz, T1[0] - cx);
    const arcN = Math.max(2, Math.ceil((R * phi) / step));
    const T2: [number, number] = [P[0] + vx * t, P[1] + vz * t];
    raw.push(T1);
    for (let k = 1; k < arcN; k++) {
      const ang = a0 + (sg * phi * k) / arcN;
      raw.push([cx + R * Math.cos(ang), cz + R * Math.sin(ang)]);
    }
    raw.push(T2);
  }
  raw.push([wps[n - 1][0], wps[n - 1][1]]);

  // resample every `step` m along the polyline
  let s = 0;
  const pts: { x: number; z: number; s: number }[] = [{ x: raw[0][0], z: raw[0][1], s: 0 }];
  for (let i = 1; i < raw.length; i++) {
    const dx = raw[i][0] - raw[i - 1][0], dz = raw[i][1] - raw[i - 1][1];
    const d = Math.hypot(dx, dz);
    if (d < 1e-6) continue;
    const k = Math.max(1, Math.ceil(d / step));
    for (let j = 1; j <= k; j++) {
      s += d / k;
      pts.push({ x: raw[i - 1][0] + (dx * j) / k, z: raw[i - 1][1] + (dz * j) / k, s });
    }
  }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    path.pts.push({ x: pts[i].x, z: pts[i].z, s: pts[i].s, yaw: Math.atan2(b.x - a.x, b.z - a.z) });
  }
  path.length = s;
  return path;
}
