import * as THREE from 'three';
import type { RailNetwork } from '../rail/RailNetwork';
import { bn, bnNum } from '../i18n';
import { alightSpot, canAlight, findBoardable, pathIndex, type Boardable } from './TrainRide';
import type { TrainManager } from './TrainManager';
import type { CarPose, Train } from './TrainSim';
import type { GraphLeg } from './RailGraph';
import { boardSpot, cabSpot, walk, WALK_EYE_Y, type WalkSpot } from './TrainWalk';

/** What the rider needs from the game (kept small so the class has no dependency on the Engine). */
export interface RiderDeps {
  trains: TrainManager;
  rail: RailNetwork;
  groundAt: (x: number, z: number) => number;
  player: {
    active: boolean;
    inVehicle: boolean;
    setInVehicle(on: boolean): void;
    carryTo(world: THREE.Vector3): void;
    teleportTo(world: THREE.Vector3): void;
    getWorldPosition(out: THREE.Vector3): THREE.Vector3;
  };
  /** F was pressed this frame. */
  pressedF: () => boolean;
  /** True when the player may board right now (on foot, not in free-fly, not in a vehicle). */
  canBoard: () => boolean;
  /** Bottom-of-screen text ('' = hide) and a short message at the top. */
  prompt: (text: string) => void;
  toast: (text: string) => void;
  /** Called when the player gets on / off (the camera changes). `driving` = the player's own train (start in the cab). */
  onRide: (riding: boolean, driving?: boolean) => void;
  /** TRAIN WALK / DRIVE (optional: without them the rider is the old seated passenger). */
  isDown?: (code: string) => boolean;
  wasPressed?: (code: string) => boolean;
  /** Is the passenger camera in the walking view, and where does it look (yaw relative to the direction of travel, + = left)? */
  walkView?: () => boolean;
  lookYaw?: () => number;
}

/** What the passenger camera follows. `walk` is changed by the rider (W A S D) and read by the camera. */
export interface RideState {
  train: Train;
  /** Physical car the player is in (follows `walk.car`). */
  car: number;
  walk: WalkSpot;
  /** True: this is the player's own train (driving mode). */
  driving: boolean;
}

const name = (id: string): string => bn.rail.station[id] ?? id;
const secs = (s: number): string => bnNum(Math.max(0, Math.ceil(s)));
const kmh = (v: number): string => bnNum(Math.round(v * 3.6));
const NL = '\n';

/** Driving texts (Bangla). */
const T = {
  noStation: '🚆 ট্রেন চালাতে কোনো স্টেশনের কাছে যান (৪০০ মি-এর মধ্যে), তারপর Shift+F',
  busy: '🚆 এই স্টেশনের সব ট্র্যাকে এখন ট্রেন আছে — একটু পরে আবার চেষ্টা করুন',
  started: (st: string) => `🚆 আপনার নিজের ট্রেন ${st}-এ তৈরি হয়েছে — আপনি ড্রাইভারের কেবিনে। W চাপলে ছাড়বে`,
  stopFirst: 'আগে ট্রেন পুরো থামান (S / Space), তারপর F',
  endedHere: (st: string) => `🚉 ${st}-এ নেমেছেন — আপনার ট্রেন লাইন থেকে সরানো হলো`,
  endedTrack: '🚆 ট্রেন থেকে লাইনের পাশে নেমেছেন — আপনার ট্রেন সরানো হলো',
  route: (to: string) => `➡️ পরের গন্তব্য: ${to}`,
  red: '🔴 স্টেশন ছাড়ার সিগন্যাল লাল — সামনের ট্র্যাকে অন্য ট্রেন আছে, সবুজ হলেই ছাড়বে',
  walkHint: 'W A S D — ট্রেনের ভেতরে হাঁটুন (Shift দ্রুত) · C — ক্যামেরা',
};

/**
 * The player on a train:
 *  - PASSENGER: on a platform next to a standing train press F to get on. Inside you can WALK (W A S D, Shift = faster): along the aisle,
 *    through the inter-car doors into the next coach, into the driver's cab of the driving trailer. When the train stands at a station press F
 *    to step out onto its platform (next to the car you are in). C changes the camera (walk / window seat / cab / outside / cinematic).
 *  - DRIVER (2026-12-08, Roktim: "chaile train chalano jabe ... alada train create hobe"): near a station press Shift+F. A NEW train of your own
 *    appears on a free platform track there (the timetable trains keep running as before) and you sit in its cab:
 *      W = more power (and depart), S = brake (hold), X = coast, Space = emergency brake, R = choose the next destination,
 *      F (standing) = get off: your train is taken off the line. ATP stops the train before a red signal and at the platform end.
 *    Your train obeys the same block signals as the others, so the timetable trains wait for it and it waits for them.
 */
export class TrainRider {
  private train: Train | null = null;
  private own: Train | null = null;
  private state: RideState | null = null;
  private cand: Boardable | null = null;
  private tmp = new THREE.Vector3();
  private pose: CarPose = { kind: 'coach', x: 0, y: 0, z: 0, fx: 1, fy: 0, fz: 0, flipped: false, bf: { x: 0, y: 0, z: 0 }, br: { x: 0, y: 0, z: 0 } };
  private eta: number | null = null;
  private etaT = 0;
  private holdMsgT = 0;

  constructor(private d: RiderDeps) {}

  get riding(): boolean {
    return this.train !== null;
  }

  /** True while the player drives their own train. */
  get driving(): boolean {
    return this.own !== null && this.train === this.own;
  }

  /** The player's own train (driving mode), for the tests / map. */
  get ownTrain(): Train | null {
    return this.own;
  }

  /** The train and the car the player is in (null when not riding): the passenger camera follows it. */
  get ride(): RideState | null {
    return this.state;
  }

  /** Once per frame, before the vehicle keys. Returns true when F belongs to the train (so the vehicles do not also use it) or the player is riding. */
  handleKeys(): boolean {
    const pressed = (c: string): boolean => this.d.wasPressed?.(c) ?? false;
    const down = (c: string): boolean => this.d.isDown?.(c) ?? false;
    if (this.train) {
      if (this.driving) this.driveKeys(pressed);
      if (this.d.pressedF()) {
        if (this.driving) this.endDrive();
        else this.tryAlight();
      }
      return true;
    }
    this.cand = null;
    const can = this.d.canBoard();
    if (can) {
      this.d.player.getWorldPosition(this.tmp);
      this.cand = findBoardable(this.d.trains.trains, this.tmp.x, this.tmp.y, this.tmp.z);
    }
    if (can && this.d.isDown && (down('ShiftLeft') || down('ShiftRight')) && this.d.pressedF()) {
      this.startDrive();
      return true;
    }
    if (this.cand && this.d.pressedF()) {
      this.board(this.cand);
      return true;
    }
    return false;
  }

  /** Every frame after the trains moved: walk, carry the player with the train and write the prompt. */
  update(dt: number): void {
    const t = this.train;
    const st = this.state;
    if (t && st) {
      if (this.driving) this.driveHold(dt);
      this.walkStep(dt);
      st.car = st.walk.car;
      t.carPose(pathIndex(t, st.car), this.pose);
      this.d.player.carryTo(this.walkWorld(this.tmp));
      this.etaT -= dt;
      this.holdMsgT -= dt;
      if (this.etaT <= 0) {
        this.etaT = 0.5;
        this.eta = t.etaArrive();
      }
      if (this.driving) {
        this.d.prompt(this.cabText(t));
        return;
      }
      const hint = this.d.isDown ? NL + T.walkHint : '';
      if (t.state === 'dwell') {
        const here = t.station;
        const next = t.leg.toStation;
        this.d.prompt((canAlight(this.d.rail, this.d.trains.fleet, t) ? bn.trains.ride.alight(name(here), name(next), secs(t.dwell)) : bn.trains.ride.noExit(name(here))) + hint);
      } else {
        this.d.prompt(bn.trains.ride.onTrain(name(t.leg.toStation), this.eta === null ? null : secs(this.eta)) + hint);
      }
      return;
    }
    const c = this.cand;
    this.d.prompt(c ? bn.trains.ride.board(name(c.train.leg.toStation), c.train.held ? null : secs(c.train.dwell)) + (this.d.isDown ? `${NL}Shift+F — নিজের ট্রেন চালান` : '') : '');
  }

  /** World position of the passenger's capsule centre (the camera puts the eye in the same place). */
  private walkWorld(out: THREE.Vector3): THREE.Vector3 {
    const p = this.pose, w = this.state!.walk;
    const s = p.flipped ? -1 : 1;
    const nx = p.fx * s, ny = p.fy * s, nz = p.fz * s;
    const hl = Math.hypot(nx, nz) || 1;
    // side = nose x up (the grade is small: up ~ world up)
    const sx = -nz / hl, sz = nx / hl;
    return out.set(p.x + nx * w.along + sx * w.lat, p.y + ny * w.along + WALK_EYE_Y - 0.7, p.z + nz * w.along + sz * w.lat);
  }

  /** W A S D in the walking view: move in the car frame, relative to where the camera looks. */
  private walkStep(dt: number): void {
    const st = this.state!;
    if (!this.d.isDown || !this.d.walkView?.()) return;
    const down = this.d.isDown;
    const f = (down('KeyW') ? 1 : 0) - (down('KeyS') ? 1 : 0);
    const r = (down('KeyD') ? 1 : 0) - (down('KeyA') ? 1 : 0);
    if (!f && !r) return;
    const step = (down('ShiftLeft') || down('ShiftRight') ? 2.6 : 1.4) * Math.min(dt, 0.1);
    const yaw = this.d.lookYaw?.() ?? 0;
    // the travel frame (forward, right); the camera looks forward turned LEFT by +yaw
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const l = Math.hypot(f, r);
    const dF = ((c * f + s * r) / l) * step;
    const dR = ((-s * f + c * r) / l) * step;
    // car frame: nose = forward * sg, side = right * sg (sg = -1 when the car's model faces backwards)
    const t = this.train!;
    t.carPose(pathIndex(t, st.walk.car), this.pose);
    const sg = this.pose.flipped ? -1 : 1;
    walk(st.walk, dF * sg, dR * sg);
  }

  private board(c: Boardable): void {
    this.train = c.train;
    this.state = { train: c.train, car: c.car, walk: boardSpot(c.car), driving: false };
    this.cand = null;
    this.eta = c.train.etaArrive();
    this.etaT = 0;
    this.d.player.setInVehicle(true);
    this.d.onRide(true, false);
    this.d.toast(bn.trains.ride.boarded(name(c.train.leg.toStation)));
  }

  private tryAlight(): void {
    const t = this.train;
    if (!t) return;
    if (t.state !== 'dwell') {
      this.d.toast(bn.trains.ride.moving);
      return;
    }
    const spot = alightSpot(this.d.rail, this.d.trains.fleet, this.d.groundAt, t, this.state?.car ?? 0);
    if (!spot) {
      this.d.toast(bn.trains.ride.noExit(name(t.station)));
      return;
    }
    const st = t.station;
    this.leave();
    this.d.player.teleportTo(this.tmp.set(spot.x, spot.y, spot.z));
    this.d.toast(bn.trains.ride.left(name(st)));
  }

  private leave(): void {
    this.train = null;
    this.state = null;
    this.d.player.setInVehicle(false);
    this.d.onRide(false);
    this.d.prompt('');
  }

  // ------------------------------------------------------------------ driving mode

  /** The station ends (routing-graph nodes) of the passenger station nearest to the player (within 400 m). */
  private nearestEnds(px: number, pz: number): { station: string; nodes: string[] } | null {
    const rail = this.d.rail, fleet = this.d.trains.fleet;
    let best: { id: string; d: number } | null = null;
    for (const s of rail.stations) {
      if (s.kind === 'freight') continue;
      const d = Math.hypot(s.x - px, s.z - pz);
      if (d < 400 && (!best || d < best.d)) best = { id: s.id, d };
    }
    if (!best) return null;
    const id = best.id;
    const nodes = [...fleet.graph.nodes.values()].filter((n) => n.station === id).map((n) => n.key);
    return { station: id, nodes };
  }

  private startDrive(): void {
    this.d.player.getWorldPosition(this.tmp);
    const ends = this.nearestEnds(this.tmp.x, this.tmp.z);
    if (!ends || !ends.nodes.length) {
      this.d.toast(T.noStation);
      return;
    }
    let train: Train | null = null;
    for (const n of ends.nodes) if ((train = this.d.trains.spawnPlayerTrain(n))) break;
    if (!train) {
      this.d.toast(T.busy);
      return;
    }
    this.own = train;
    this.train = train;
    // the driver sits in the LEADING cab: the loco, or the driving trailer when the train leaves reversed
    const lead = pathIndex(train, 0);
    this.state = { train, car: lead, walk: cabSpot(lead), driving: true };
    this.eta = null;
    this.d.player.setInVehicle(true);
    this.d.onRide(true, true);
    this.d.toast(T.started(name(ends.station)));
  }

  /** Leave the driving mode: only when the train stands. At a platform the player steps out onto it, elsewhere beside the track. */
  private endDrive(): void {
    const t = this.own;
    if (!t) return;
    if (t.v > 0.5) {
      this.d.toast(T.stopFirst);
      return;
    }
    const car = this.state?.car ?? 0;
    let spot: { x: number; y: number; z: number } | null = null;
    let msg = T.endedTrack;
    if (t.state === 'dwell') {
      spot = alightSpot(this.d.rail, this.d.trains.fleet, this.d.groundAt, t, car);
      if (spot) msg = T.endedHere(name(t.station));
    }
    if (!spot) {
      // beside the track: 4.5 m to the side of the car, above the ground
      t.carPose(pathIndex(t, car), this.pose);
      const hl = Math.hypot(this.pose.fx, this.pose.fz) || 1;
      const x = this.pose.x - (this.pose.fz / hl) * 4.5, z = this.pose.z + (this.pose.fx / hl) * 4.5;
      spot = { x, y: Math.max(this.d.groundAt(x, z), this.pose.y - 1) + 1.2, z };
    }
    this.own = null;
    this.leave();
    this.d.trains.removeTrain(t);
    this.d.player.teleportTo(this.tmp.set(spot.x, spot.y, spot.z));
    this.d.toast(msg);
  }

  /** Key presses of the driver (only in the driving mode). */
  private driveKeys(pressed: (c: string) => boolean): void {
    const t = this.own!;
    const walking = this.d.walkView?.() ?? false;
    if (pressed('Space')) {
      t.emergency = true;
      t.throttle = -1;
    }
    if (pressed('KeyX')) {
      t.throttle = 0;
      t.emergency = false;
    }
    if (t.state === 'dwell') {
      if (pressed('KeyR')) {
        const legs = t.legChoices();
        if (legs.length) {
          const i = legs.indexOf(t.leg);
          const next: GraphLeg = legs[(i + 1) % legs.length];
          t.chooseNext(next);
          this.d.toast(T.route(name(next.toStation)));
        }
      }
      if (!walking && pressed('KeyW')) {
        t.departReq = true;
        t.emergency = false;
        t.throttle = Math.max(t.throttle, 0.4);
      }
    }
  }

  /** Held keys of the driver: W more power, S more brake (not while walking inside: then the train keeps its setting). */
  private driveHold(dt: number): void {
    const t = this.own!;
    if (t.departReq && t.state === 'dwell' && this.d.trains.fleet.signals && !this.d.trains.fleet.signals.routeFree(t) && this.holdMsgT <= 0) {
      this.holdMsgT = 5;
      this.d.toast(T.red);
    }
    if (!this.d.isDown || this.d.walkView?.()) return;
    const down = this.d.isDown;
    if (down('KeyW')) {
      t.emergency = false;
      t.throttle = Math.min(1, Math.max(0, t.throttle) + dt * 0.6);
    } else if (down('KeyS')) t.throttle = Math.max(-1, Math.min(0, t.throttle) - dt * 0.8);
  }

  /** The driver's display at the bottom of the screen. */
  private cabText(t: Train): string {
    const lines: string[] = [];
    const thr = t.throttle;
    const lever = t.emergency ? '🛑 ইমার্জেন্সি ব্রেক' : thr > 0.02 ? `পাওয়ার ${bnNum(Math.round(thr * 100))}%` : thr < -0.02 ? `ব্রেক ${bnNum(Math.round(-thr * 100))}%` : 'নিউট্রাল (গড়িয়ে চলছে)';
    if (t.state === 'dwell') {
      const legs = t.legChoices();
      lines.push(`🚆 আপনার ট্রেন · ${name(t.station)} স্টেশনে দাঁড়িয়ে · পরের গন্তব্য: ${name(t.leg.toStation)}`);
      lines.push(t.departReq ? 'সিগন্যালের অপেক্ষা… সবুজ হলেই ছাড়বে' : `W — ছাড়ুন${legs.length > 1 ? ' · R — গন্তব্য বদলান' : ''} · F — নামুন (ট্রেন সরে যাবে) · C — ক্যামেরা`);
    } else {
      const toGo = Math.max(0, t.path.sStop - t.s);
      const dist = toGo >= 1000 ? `${bnNum(toGo / 1000, 1)} কিমি` : `${bnNum(Math.round(toGo))} মি`;
      const sig = t.signalLimit !== Infinity ? ` · 🔴 সামনে লাল সিগন্যাল ${bnNum(Math.max(0, Math.round(t.signalLimit - t.s)))} মি` : ' · 🟢 সিগন্যাল সবুজ';
      lines.push(`🚆 গতি ${kmh(t.v)} কিমি/ঘ · সীমা ${kmh(t.limit)} · ${lever}${t.atp ? ' · ⚠️ ATP ব্রেক করছে' : ''}`);
      lines.push(`পরের স্টেশন: ${name(t.leg.toStation)} — ${dist}${sig}`);
      lines.push('W পাওয়ার · S ব্রেক · X নিউট্রাল · Space ইমার্জেন্সি · C ক্যামেরা (হেঁটে ট্রেন ঘুরে দেখুন)');
    }
    return lines.join(NL);
  }

  dispose(): void {
    if (this.own) this.d.trains.removeTrain(this.own);
    this.own = null;
    this.d.prompt('');
  }
}
