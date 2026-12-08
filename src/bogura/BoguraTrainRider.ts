import * as THREE from 'three';
import { Config } from '../core/Config';
import type { InputManager } from '../input/InputManager';
import type { FloatingOrigin } from '../world/FloatingOrigin';
import type { CameraMode } from '../camera/CameraController';
import { clamp } from '../utils/math';
import { routeAt, stationName } from './RailRoute';
import type { BogCar, BogTrain, BoguraTrains } from './BoguraTrains';
import type { RailTrackLayer } from './RailTrackLayer';

/**
 * OUR BOGURA: the player ON a train (2026-12-08, Roktim: "Train er vitore uthe hata jabe. chaile train chalano jabe. default train to jemon ase
 * cholbe, player jokhon chalanor mood a jabe tokhon alada train create hobe and chalano jabe"):
 *  - PASSENGER: a timetable train stands at a station -> walk up to a coach and press F. Inside: W A S D walk (Shift = faster) along the aisle,
 *    through the gangways into the next coaches; the mouse looks around. F at a station = get off onto the platform. C = camera (walk / outside).
 *  - DRIVER: near a station press Shift+F: a NEW train of your own (loco + 4 coaches) appears there and you are in the driver's place.
 *    W power, S brake, X neutral, Space emergency brake, R (standing) = change direction, H = horn, C = camera (cab / walk inside / outside),
 *    F (standing) = get off: your train is taken off the line. The timetable trains keep running; they stop behind your train, and ATP stops
 *    yours before them, before the line end and keeps it under the line speed.
 */
export type BogRideView = 'walk' | 'cab' | 'outside';
const VIEW_NAMES: Record<BogRideView, string> = { walk: 'ট্রেনের ভেতরে হাঁটা (W A S D)', cab: 'ড্রাইভারের চোখে (সামনে)', outside: 'ট্রেনের বাইরে থেকে' };

/** Floor height (m above the rail top) and walkable layout of the rail-kit coaches. */
const FLOOR: Record<string, number> = { 'train-01': 1.3, 'train-02': 1.1, 'train-03': 1.25, 'train-04': 1.3, 'train-05': 0.45 };
const EYE = 1.62;

interface Spot { car: number; along: number; lat: number }

export interface BogRiderDeps {
  trains: BoguraTrains;
  rail: RailTrackLayer | null;
  ground: (x: number, z: number) => number;
  camera: THREE.PerspectiveCamera;
  input: InputManager;
  origin: FloatingOrigin;
  player: {
    inVehicle: boolean;
    setInVehicle(on: boolean): void;
    carryTo(world: THREE.Vector3): void;
    teleportTo(world: THREE.Vector3): void;
    getWorldPosition(out: THREE.Vector3): THREE.Vector3;
  };
  canBoard: () => boolean;
  prompt: (text: string) => void;
  toast: (text: string, ms?: number) => void;
  /** The camera mode switches (enter = use this rider's camera; leave = back to the orbit camera). */
  onRide: (riding: boolean) => void;
}

const bnDigits = (s: string): string => s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
const num = (n: number, dec = 0): string => bnDigits(n.toFixed(dec));
const stName = (en: string): string => {
  // the route stops carry the English name; show the Bangla one too when it is known
  for (const raw of [en, `${en} Railway Station`]) {
    const n = stationName(raw);
    if (n.bn) return `${n.bn} (${n.en})`;
  }
  return en;
};

export class BoguraTrainRider {
  private train: BogTrain | null = null;
  private own: BogTrain | null = null;
  private spot: Spot = { car: 0, along: 0, lat: 0 };
  private cand: { train: BogTrain; car: number; along: number } | null = null;
  view: BogRideView = 'walk';
  private yaw = 0;
  private pitch = 0;
  private oyaw = 0.6;
  private opitch = 0.3;
  private odist = 34;
  private v = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private fwd = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private tmp = { x: 0, y: 0, z: 0 };

  constructor(private d: BogRiderDeps) {}

  get riding(): boolean {
    return this.train !== null;
  }

  get driving(): boolean {
    return this.own !== null && this.train === this.own;
  }

  private shift(): boolean {
    return this.d.input.isDown('ShiftLeft') || this.d.input.isDown('ShiftRight');
  }

  // ------------------------------------------------------------------ car geometry

  private floor(t: BogTrain): number {
    return FLOOR[t.kit] ?? 1.2;
  }

  /** Along limits (car frame z, + = the car's front). The loco is not walkable (a solid engine room). */
  private alongLim(c: BogCar): [number, number] {
    return [-c.len / 2 + 0.45, c.len / 2 - 0.45];
  }

  /** Lateral range [lo, hi] (car frame x) at `along`: the aisle, the door vestibules (full width), the sleeper's side corridor. */
  private latRange(t: BogTrain, c: BogCar, along: number): [number, number] {
    const h = c.len / 2;
    const vest = t.kit === 'train-05' ? 4.6 : t.kit === 'train-04' ? 1.35 : 1.25;
    if (Math.abs(along) > h - vest) return [-1.25, 1.25];
    if (t.kit === 'train-04') return [0.68, 1.4];
    return [-0.42, 0.42];
  }

  /** Neighbour car index through the +z (end = 1) or -z (end = -1) end of car i, or -1. */
  private neighbour(t: BogTrain, i: number, end: 1 | -1): number {
    // not turned: car 0 is in front (+z), so +z leads to i - 1
    const j = (end > 0) !== t.turned ? i - 1 : i + 1;
    if (j < 0 || j >= t.cars.length) return -1;
    if (t.cars[j].kind === 'loco' || t.cars[i].kind === 'loco') return -1;
    return j;
  }

  private walk(t: BogTrain, dAlong: number, dLat: number): void {
    const p = this.spot;
    const c = t.cars[p.car];
    const [a0, a1] = this.alongLim(c);
    let along = p.along + dAlong;
    let lat = p.lat + dLat;
    const [lo, hi] = this.latRange(t, c, along);
    if (lat < lo - 0.05 || lat > hi + 0.05) {
      // a wall / seat in the way: the narrower place ahead is entered only from inside its range
      if (p.lat < lo - 0.02 || p.lat > hi + 0.02) along = p.along;
    }
    const [lo2, hi2] = this.latRange(t, c, along);
    lat = clamp(lat, lo2, hi2);
    if (along > a1 || along < a0) {
      const end: 1 | -1 = along > a1 ? 1 : -1;
      const j = this.neighbour(t, p.car, end);
      if (j >= 0 && Math.abs(lat) < 0.55) {
        const over = Math.abs(along - (end > 0 ? a1 : a0));
        const [b0, b1] = this.alongLim(t.cars[j]);
        p.car = j;
        p.along = end > 0 ? b0 + over : b1 - over; // all cars face the same way: leaving through +z enters the next car at its -z end
        p.lat = lat;
        return;
      }
      along = clamp(along, a0, a1);
    }
    p.along = along;
    p.lat = lat;
  }

  /** Car frame -> absolute world position (car obj sits directly in the trains group, which has no transform). */
  private carPoint(c: BogCar, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(x, y, z).applyQuaternion(c.obj.quaternion).add(c.obj.position);
  }

  // ------------------------------------------------------------------ keys

  /** Before the other vehicle keys. True when the keys belong to the train (riding, or F used here). */
  handleKeys(): boolean {
    const inp = this.d.input;
    const t = this.train;
    if (t) {
      if (inp.wasPressed('KeyC')) {
        const order: BogRideView[] = this.driving ? ['cab', 'walk', 'outside'] : ['walk', 'outside'];
        this.view = order[(order.indexOf(this.view) + 1) % order.length];
        this.yaw = 0;
        this.pitch = 0;
        this.applyLens();
        this.d.toast('🎥 ' + VIEW_NAMES[this.view], 2000);
      }
      if (this.driving) this.driveKeys(t);
      if (inp.wasPressed('KeyF')) {
        if (this.driving) this.endDrive();
        else this.tryAlight();
      }
      return true;
    }
    this.cand = null;
    const can = this.d.canBoard();
    if (!can) return false;
    const me = this.d.player.getWorldPosition(this.v);
    if (inp.wasPressed('KeyF') && this.shift()) {
      this.startDrive(me.x, me.z);
      return true;
    }
    this.cand = this.findBoardable(me.x, me.y, me.z);
    if (this.cand && inp.wasPressed('KeyF')) {
      this.board(this.cand);
      return true;
    }
    return false;
  }

  /** A coach of a STANDING timetable train next to the player (within 7 m to the side). */
  private findBoardable(x: number, y: number, z: number): { train: BogTrain; car: number; along: number } | null {
    let best: { train: BogTrain; car: number; along: number } | null = null, bd = Infinity;
    for (const t of this.d.trains.trains) {
      if (t.player || t.wait <= 0 || !t.group.visible) continue;
      t.cars.forEach((c, i) => {
        if (c.kind === 'loco') return;
        const dx = x - c.obj.position.x, dy = y - c.obj.position.y, dz = z - c.obj.position.z;
        this.fwd.set(0, 0, 1).applyQuaternion(c.obj.quaternion);
        const along = dx * this.fwd.x + dz * this.fwd.z;
        const lat = Math.abs(-dx * this.fwd.z + dz * this.fwd.x);
        if (Math.abs(along) > c.len / 2 + 1 || lat > 7 || Math.abs(dy) > 5) return;
        const dd = lat + Math.abs(along) * 0.1;
        if (dd < bd) { bd = dd; best = { train: t, car: i, along }; }
      });
    }
    return best;
  }

  private board(c: { train: BogTrain; car: number; along: number }): void {
    const t = c.train, car = t.cars[c.car];
    this.train = t;
    // in through the nearest door: the vestibule at that end of the coach
    const along = (c.along >= 0 ? 1 : -1) * (car.len / 2 - 0.9);
    this.spot = { car: c.car, along, lat: 0 };
    this.view = 'walk';
    this.yaw = c.along >= 0 ? Math.PI : 0;
    this.pitch = 0;
    this.d.player.setInVehicle(true);
    this.d.onRide(true);
    this.applyLens();
    this.d.toast('🚆 ট্রেনে উঠেছেন — W A S D দিয়ে ভেতরে হাঁটুন, C ক্যামেরা, স্টেশনে থামলে F দিয়ে নামুন', 4200);
  }

  /** Is the train standing at a station (the passenger may get off)? */
  private atStation(t: BogTrain): string | null {
    if (t.player) return this.d.trains.stationAt(t);
    if (t.wait <= 0 || t.v > 0.3) return null;
    return this.d.trains.stationAt(t) ?? (t.wait > 0 ? '' : null);
  }

  /** Spot on the platform beside the car the player is in (or beside the track when no platform is known). */
  private outsideSpot(t: BogTrain, out: THREE.Vector3): THREE.Vector3 {
    const c = t.cars[this.spot.car];
    const p = c.obj.position;
    const side = this.d.rail?.platformSide(p.x, p.z) ?? null;
    if (side) {
      const x = p.x + side.nx * (side.edge + 2.2), z = p.z + side.nz * (side.edge + 2.2);
      return out.set(x, Math.max(side.top, this.d.ground(x, z)) + 1.2, z);
    }
    this.fwd.set(0, 0, 1).applyQuaternion(c.obj.quaternion);
    const x = p.x - this.fwd.z * 4.5, z = p.z + this.fwd.x * 4.5;
    return out.set(x, Math.max(this.d.ground(x, z), p.y - 1) + 1.2, z);
  }

  private tryAlight(): void {
    const t = this.train!;
    const st = this.atStation(t);
    if (st === null) {
      this.d.toast('চলন্ত ট্রেন থেকে নামা যাবে না — স্টেশনে থামলে F চাপুন');
      return;
    }
    const out = this.outsideSpot(t, new THREE.Vector3());
    this.leave();
    this.d.player.teleportTo(out);
    this.d.toast(st ? `🚉 ${stName(st)} স্টেশনে নেমেছেন` : '🚉 ট্রেন থেকে নেমেছেন');
  }

  private leave(): void {
    this.train = null;
    this.d.player.setInVehicle(false);
    this.d.onRide(false);
    this.d.prompt('');
    this.d.camera.near = 0.1;
    this.d.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ driving

  private startDrive(x: number, z: number): void {
    const r = this.d.trains.spawnPlayer(x, z);
    if (r === 'far') {
      this.d.toast('🚆 নিজের ট্রেন চালাতে কোনো রেলস্টেশনের কাছে যান (৬০০ মি-এর মধ্যে), তারপর Shift+F', 4000);
      return;
    }
    if (r === 'busy') {
      this.d.toast('🚆 এই স্টেশনে এখন অন্য ট্রেন দাঁড়িয়ে — একটু পরে আবার Shift+F চাপুন', 4000);
      return;
    }
    const t = r.train;
    this.own = t;
    this.train = t;
    // the walking spot (C -> walk) starts in the front vestibule of the first coach behind the loco
    const first = t.cars.findIndex((c) => c.kind !== 'loco');
    this.spot = { car: Math.max(0, first), along: t.cars[Math.max(0, first)].len / 2 - 1, lat: 0 };
    this.view = 'cab';
    this.yaw = 0;
    this.pitch = -0.05;
    this.d.player.setInVehicle(true);
    this.d.onRide(true);
    this.applyLens();
    this.d.toast(`🚆 আপনার নিজের ট্রেন ${stName(r.station)} স্টেশনে তৈরি হয়েছে — W চাপলে চলবে`, 4500);
  }

  private endDrive(): void {
    const t = this.own!;
    if (t.v > 0.5) {
      this.d.toast('আগে ট্রেন পুরো থামান (S / Space), তারপর F');
      return;
    }
    const st = this.d.trains.stationAt(t);
    const out = this.outsideSpot(t, new THREE.Vector3());
    this.own = null;
    this.leave();
    this.d.trains.removePlayer(t);
    this.d.player.teleportTo(out);
    this.d.toast(st ? `🚉 ${stName(st)}-এ নেমেছেন — আপনার ট্রেন লাইন থেকে সরানো হলো` : '🚆 লাইনের পাশে নেমেছেন — আপনার ট্রেন সরানো হলো');
  }

  private driveKeys(t: BogTrain): void {
    const inp = this.d.input;
    if (inp.wasPressed('Space')) { t.emergency = true; t.throttle = -1; }
    if (inp.wasPressed('KeyX')) { t.throttle = 0; t.emergency = false; }
    if (inp.wasPressed('KeyH')) {
      routeAt(t.route, t.s, this.tmp);
      this.d.trains.hornNear(t, this.tmp.x, this.tmp.z);
    }
    if (inp.wasPressed('KeyR')) {
      if (this.d.trains.reversePlayer(t)) {
        // every car turned 180 degrees in place: the player's spot turns with it
        this.spot.along = -this.spot.along;
        this.spot.lat = -this.spot.lat;
        this.d.toast('🔁 ট্রেনের দিক বদলানো হলো — এখন উল্টো দিকে চলবে', 2500);
      } else this.d.toast('দিক বদলাতে আগে ট্রেন থামান');
    }
  }

  private driveHold(t: BogTrain, dt: number): void {
    if (this.view === 'walk') return; // walking inside: the train keeps its power / brake setting
    const inp = this.d.input;
    if (inp.isDown('KeyW')) { t.emergency = false; t.throttle = Math.min(1, Math.max(0, t.throttle) + dt * 0.6); }
    else if (inp.isDown('KeyS')) t.throttle = Math.max(-1, Math.min(0, t.throttle) - dt * 0.8);
  }

  private cabText(t: BogTrain): string {
    const kmh = (v: number): string => num(v * 3.6);
    const thr = t.throttle;
    const lever = t.emergency ? '🛑 ইমার্জেন্সি ব্রেক' : thr > 0.02 ? `পাওয়ার ${num(thr * 100)}%` : thr < -0.02 ? `ব্রেক ${num(-thr * 100)}%` : 'নিউট্রাল';
    const lines = [`🚆 আপনার ট্রেন · গতি ${kmh(t.v)} কিমি/ঘ · সীমা ${kmh(t.limit)} · ${lever}${t.atp ? ' · ⚠️ ATP ব্রেক করছে' : ''}`];
    const here = this.d.trains.stationAt(t);
    const nx = this.d.trains.nextStopInfo(t);
    if (here) lines.push(`${stName(here)} স্টেশনে দাঁড়িয়ে · F — নামুন (ট্রেন সরে যাবে) · R — দিক বদলান`);
    if (nx) lines.push(`পরের স্টেশন: ${stName(nx.name)} — ${nx.d >= 1000 ? `${num(nx.d / 1000, 1)} কিমি` : `${num(nx.d)} মি`}`);
    else lines.push('সামনে লাইনের শেষ — থেমে R দিয়ে দিক বদলান');
    lines.push('W পাওয়ার · S ব্রেক · X নিউট্রাল · Space ইমার্জেন্সি · H হর্ন · C ক্যামেরা (ভেতরে হাঁটুন)');
    return lines.join('\n');
  }

  // ------------------------------------------------------------------ per frame

  /** After the trains moved: walking, carrying the player, the prompt. */
  update(dt: number): void {
    const t = this.train;
    if (!t) {
      const c = this.cand;
      this.d.prompt(c ? 'F — ট্রেনে উঠুন (ভেতরে হাঁটা যাবে)\nShift+F — নিজের ট্রেন চালান' : '');
      return;
    }
    if (!this.d.trains.trains.includes(t)) {
      this.leave();
      return;
    }
    if (this.driving) this.driveHold(t, dt);
    if (this.view === 'walk') {
      const inp = this.d.input;
      const f = (inp.isDown('KeyW') ? 1 : 0) - (inp.isDown('KeyS') ? 1 : 0);
      const r = (inp.isDown('KeyD') ? 1 : 0) - (inp.isDown('KeyA') ? 1 : 0);
      if (f || r) {
        const step = (this.shift() ? 2.6 : 1.4) * Math.min(dt, 0.1);
        const l = Math.hypot(f, r);
        // camera = car basis turned 180 deg about y, then yaw / pitch: it looks along car (sin yaw, 0, cos yaw); its right is car (-cos yaw, 0, sin yaw)
        const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
        const dAlong = ((c * f + s * r) / l) * step;
        const dLat = ((s * f - c * r) / l) * step;
        this.walk(t, dAlong, dLat);
      }
    }
    // the player's capsule moves with the train (eye - 0.7 m)
    const c = t.cars[this.spot.car];
    this.carPoint(c, this.spot.lat, this.floor(t) + EYE - 0.7, this.spot.along, this.v);
    this.d.player.carryTo(this.v);
    if (this.driving) this.d.prompt(this.cabText(t));
    else {
      const st = this.atStation(t);
      this.d.prompt(st !== null ? `${st ? stName(st) + ' স্টেশনে থেমেছে · ' : ''}F — এখানে নামুন\nW A S D — হাঁটুন · C — ক্যামেরা` : 'ট্রেন চলছে · W A S D — ভেতরে হাঁটুন (Shift দ্রুত) · C — ক্যামেরা');
    }
  }

  private applyLens(): void {
    const cam = this.d.camera;
    cam.near = this.view === 'outside' ? 0.5 : 0.1;
    cam.updateProjectionMatrix();
  }

  /** CameraMode: place the camera from the car pose (render coordinates = world - origin). */
  updateCamera(dt: number): void {
    const t = this.train;
    if (!t) return;
    const inp = this.d.input;
    const md = inp.consumeMouseDelta();
    const wheel = inp.consumeWheel();
    const k = Config.camera.mouseSensitivity;
    const cam = this.d.camera;
    const o = this.d.origin.origin;
    void dt;
    if (this.view === 'outside') {
      this.oyaw -= md.x * k;
      this.opitch = clamp(this.opitch + md.y * k, -0.05, 1.3);
      if (wheel !== 0) this.odist = clamp(this.odist * Math.exp(wheel * 0.0012), 8, 160);
      const c = t.cars[Math.min(this.spot.car, t.cars.length - 1)];
      const focus = this.carPoint(c, 0, 2.2, 0, new THREE.Vector3());
      this.fwd.set(0, 0, 1).applyQuaternion(c.obj.quaternion);
      const hl = Math.hypot(this.fwd.x, this.fwd.z) || 1;
      const hx = this.fwd.x / hl, hz = this.fwd.z / hl;
      const cp = Math.cos(this.opitch);
      const along = -Math.cos(this.oyaw) * cp * this.odist, across = Math.sin(this.oyaw) * cp * this.odist;
      const pos = new THREE.Vector3(focus.x + hx * along - hz * across, focus.y + Math.sin(this.opitch) * this.odist, focus.z + hz * along + hx * across);
      pos.y = Math.max(pos.y, this.d.ground(pos.x, pos.z) + 1.5);
      cam.position.set(pos.x - o.x, pos.y, pos.z - o.z);
      cam.lookAt(focus.x - o.x, focus.y, focus.z - o.z);
      return;
    }
    this.yaw = Math.atan2(Math.sin(this.yaw - md.x * k), Math.cos(this.yaw - md.x * k));
    this.pitch = clamp(this.pitch - md.y * k, -1.1, 1.2);
    let c: BogCar, eye: THREE.Vector3;
    if (this.view === 'cab') {
      // the driver's eye: at the front of the leading car (just ahead of its nose, at cab height), looking down the line
      const lead = t.cars.reduce((a, b) => (b.off < a.off ? b : a), t.cars[0]);
      c = lead;
      eye = this.carPoint(c, 0, 3.35, c.len / 2 + 0.35, new THREE.Vector3());
    } else {
      c = t.cars[this.spot.car];
      eye = this.carPoint(c, this.spot.lat, this.floor(t) + EYE, this.spot.along, new THREE.Vector3());
    }
    cam.position.set(eye.x - o.x, eye.y, eye.z - o.z);
    // car frame: +z forward. A camera looks down its -z: rotate the car basis by 180 degrees about y, then yaw / pitch.
    this.m.makeRotationFromQuaternion(c.obj.quaternion);
    this.q.setFromRotationMatrix(this.m);
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    this.e.set(this.pitch, this.yaw, 0);
    cam.quaternion.copy(this.q).multiply(turn).multiply(new THREE.Quaternion().setFromEuler(this.e));
  }

  /** The camera mode for CameraController (its update places the camera). */
  readonly cameraMode: CameraMode = { update: (dt: number) => this.updateCamera(dt) };

  dispose(): void {
    if (this.own) this.d.trains.removePlayer(this.own);
    this.own = null;
  }
}
