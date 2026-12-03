import { ShipPath } from './ShipPath';

/** What a ship does between the sea and its berth. */
export type ShipPhase = 'away' | 'approach' | 'sidestep' | 'berthed' | 'unberth' | 'astern' | 'pivot' | 'depart';

/** Phases in which the ship is moving through the shared lanes (the entrance channel and the basin): only one ship at a time may be in them. */
export const MOVING_PHASES: readonly ShipPhase[] = ['approach', 'sidestep', 'unberth', 'astern', 'pivot', 'depart'];

export interface ShipRoute {
  /** From the open sea to the stopping point in front of the berth (arrives heading along the quay). */
  inPath: ShipPath;
  /** From the stopping point back to the open sea (the ship has turned round first). */
  outPath: ShipPath;
  /** The lateral move from the stopping point to the quay line (thrusters / tugs), world x,z. */
  side: { x0: number; z0: number; x1: number; z1: number };
  /** Seconds at the quay, and seconds out at sea before the next call. */
  dwell: number;
  away: number;
  /** m/s: open sea, harbour limit (inside the last `harbourDist` m), thruster speed. Accelerations in m/s2. */
  vSea: number;
  vHarbour: number;
  harbourDist: number;
  vSide: number;
  aAcc: number;
  aDec: number;
  /** Pivot rate (rad/s) when the ship turns round (in the basin, or at the sea end of the path for an astern departure). */
  pivotRate: number;
  /** Set for a ship too long to turn in the basin: it leaves STERN FIRST back along `inPath` to the sea end (speed in m/s), turns round there and sails out along `outPath`. */
  astern?: { v: number };
}

export interface ShipState {
  x: number;
  z: number;
  yaw: number;
  /** Forward speed (m/s), negative never; for the sidestep the lateral speed. */
  speed: number;
  phase: ShipPhase;
  /** True while the ship is in the harbour and may be seen from the quay (not when it is far out at sea). */
  inPort: boolean;
}

const wrap = (a: number): number => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};

/**
 * SH-3a: the schedule of one ship at one berth: away -> approach (sea speed, then the harbour limit, brakes with `aDec` to the stop) -> sidestep onto the quay
 * -> berthed (dwell) -> unberth -> pivot (turns round in the basin) -> depart (out to sea) -> away ... Pure logic, no three.js, no physics.
 */
export class ShipTraffic {
  readonly state: ShipState;
  private s = 0; // distance along the current path
  private t = 0; // timer / lateral distance
  private tmp = { x: 0, z: 0, yaw: 0 };
  /** The ship may start a move (leave 'away', or leave the berth) only when this says yes (the manager keeps the lanes free). */
  canStart: (() => boolean) | null = null;
  /** Called when the phase changes (gangway, cargo and passengers hook in here later). */
  onPhase: ((p: ShipPhase) => void) | null = null;

  constructor(private readonly r: ShipRoute, startPhase: ShipPhase = 'away', startDelay = 0) {
    this.state = { x: r.inPath.pts[0].x, z: r.inPath.pts[0].z, yaw: r.inPath.pts[0].yaw, speed: 0, phase: startPhase, inPort: false };
    this.t = startDelay;
    if (startPhase === 'berthed') this.placeAtQuay();
  }

  private placeAtQuay(): void {
    const { side: sd } = this.r;
    const end = this.r.inPath.pts[this.r.inPath.pts.length - 1];
    this.state.x = sd.x1;
    this.state.z = sd.z1;
    this.state.yaw = end.yaw;
    this.state.inPort = true;
    this.t = 0;
  }

  private go(p: ShipPhase): void {
    this.state.phase = p;
    this.s = 0;
    this.t = 0;
    this.onPhase?.(p);
  }

  /** Follow `path` from s = 0, speed-limited: sea speed, harbour limit near the end, brake to `stopAtEnd ? 0 : keep`. */
  private follow(path: ShipPath, dt: number, stopAtEnd: boolean, limitNearEnd: boolean): boolean {
    const r = this.r;
    const rem = path.length - this.s;
    let vt = limitNearEnd && rem < r.harbourDist ? r.vHarbour : r.vSea;
    if (!limitNearEnd && this.s < r.harbourDist) vt = r.vHarbour; // leaving: harbour limit first
    if (stopAtEnd) vt = Math.min(vt, Math.sqrt(2 * r.aDec * Math.max(0, rem)) + 0.2);
    const v = this.state.speed;
    this.state.speed = v < vt ? Math.min(vt, v + r.aAcc * dt) : Math.max(vt, v - r.aDec * dt * 1.5);
    this.s += this.state.speed * dt;
    path.at(Math.min(this.s, path.length), this.tmp);
    this.state.x = this.tmp.x;
    this.state.z = this.tmp.z;
    this.state.yaw = this.tmp.yaw;
    return stopAtEnd ? rem < 0.15 : this.s >= path.length;
  }

  update(dt: number): void {
    const r = this.r;
    const st = this.state;
    switch (st.phase) {
      case 'away':
        this.t -= dt;
        st.inPort = false;
        if (this.t <= 0 && (this.canStart?.() ?? true)) {
          const p0 = r.inPath.pts[0];
          st.x = p0.x; st.z = p0.z; st.yaw = p0.yaw; st.speed = 0;
          st.inPort = true;
          this.go('approach');
          st.speed = r.vSea * 0.6; // enters from the sea already under way
        }
        break;
      case 'approach':
        if (this.follow(r.inPath, dt, true, true)) {
          st.speed = 0;
          this.go('sidestep');
        }
        break;
      case 'sidestep':
      case 'unberth': {
        const d = Math.hypot(r.side.x1 - r.side.x0, r.side.z1 - r.side.z0);
        const rem = d - this.t;
        const vt = Math.min(r.vSide, Math.sqrt(2 * 0.06 * Math.max(0, rem)) + 0.05);
        st.speed = st.speed < vt ? Math.min(vt, st.speed + 0.08 * dt) : vt;
        this.t = Math.min(d, this.t + st.speed * dt);
        const u = this.t / d;
        const from = st.phase === 'sidestep' ? [r.side.x0, r.side.z0] : [r.side.x1, r.side.z1];
        const to = st.phase === 'sidestep' ? [r.side.x1, r.side.z1] : [r.side.x0, r.side.z0];
        st.x = from[0] + (to[0] - from[0]) * u;
        st.z = from[1] + (to[1] - from[1]) * u;
        if (this.t >= d - 0.02) {
          st.speed = 0;
          if (st.phase === 'sidestep') {
            this.go('berthed');
          } else if (r.astern) {
            this.go('astern');
            this.s = r.inPath.length;
          } else this.go('pivot');
        }
        break;
      }
      case 'berthed':
        this.t += dt;
        if (this.t >= r.dwell && (this.canStart?.() ?? true)) this.go('unberth');
        break;
      case 'astern': {
        const a = r.astern!;
        const vt = Math.min(a.v, Math.sqrt(2 * r.aDec * Math.max(0, this.s)) + 0.2);
        st.speed = st.speed < vt ? Math.min(vt, st.speed + r.aAcc * dt) : Math.max(vt, st.speed - r.aDec * dt * 1.5);
        this.s = Math.max(0, this.s - st.speed * dt);
        r.inPath.at(this.s, this.tmp);
        st.x = this.tmp.x; st.z = this.tmp.z; st.yaw = this.tmp.yaw; // the bow still points into the harbour
        if (this.s <= 0.15) {
          st.speed = 0;
          this.go('pivot');
        }
        break;
      }
      case 'pivot': {
        const target = r.outPath.pts[0].yaw;
        const diff = wrap(target - st.yaw);
        const step = r.pivotRate * dt;
        if (Math.abs(diff) <= step) {
          st.yaw = target;
          this.go('depart');
        } else st.yaw = wrap(st.yaw + Math.sign(diff || 1) * step);
        break;
      }
      case 'depart':
        if (this.follow(r.outPath, dt, false, false)) {
          st.inPort = false;
          this.go('away');
          this.t = r.away;
          st.speed = 0;
        }
        break;
    }
  }
}
