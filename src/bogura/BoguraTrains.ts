import * as THREE from 'three';
import { buildRoute, routeAt, type RailRoute } from './RailRoute';
import { flattenByMaterial } from './Flatten';
import { buildTrainCars, BG, type CarKind } from './railkit/rail';

/**
 * OUR BOGURA trains (2026-12-07, Roktim: "railway te rail nai ... train niye ase bosaw"): passenger trains run on the real lines
 * (Santahar - Bogura - Bonarpara, Santahar - Joypurhat), stop at every station on the way (longer at Bogura and the junctions),
 * turn round at the end of the line, sound the horn when they leave near the player. The cars are drawn within SHOW m of the camera.
 * The cars are the structures thread's rail kit (src/bogura/railkit, built in code). They sit on the levelled track profile (RailRoute) with both bogies on the rails, so they follow curves and grades.
 *
 * TRAIN DRIVING (2026-12-08, Roktim: "chaile train chalano jabe ... default train jemon ase cholbe, player chalanor mood a gele alada train
 * create hobe"): spawnPlayer() puts a NEW train of the player's own on the line at the nearest station (the timetable trains keep running).
 * The player drives it (throttle / brake); ATP keeps it under the line speed, stops it before the line end and before another train on the
 * same track. The timetable trains also stop for it (after 60 s of waiting they pass through as before, so nothing can lock up for ever).
 */
const SHOW = 3500;
const UP = new THREE.Vector3(0, 1, 0);
const VMAX = 22; // m/s (~80 km/h)
const ACC = 0.45;
const DEC = 0.6;
/** Player train: top speed (m/s, 100 km/h), traction, service / emergency braking (m/s^2). */
export const PLAYER_TRAIN = { vmax: 27.8, acc: 0.6, brake: 0.9, emergency: 1.4, town: 11 };

/** off = from the train head to the front of this car body; bogieZ = the two bogie pivots in the car frame (front, rear). */
export interface BogCar { obj: THREE.Object3D; off: number; len: number; bogieZ: [number, number]; kind: CarKind }
export interface BogTrain {
  id: number;
  /** rail-kit design id (train-01 = loco + chair coaches, train-04 = sleeper, train-05 = double decker) */
  kit: string;
  route: RailRoute;
  s: number; // head position along the route
  dir: 1 | -1;
  v: number;
  wait: number;
  next: number; // index into route.stops
  cars: BogCar[];
  group: THREE.Group;
  lamps: THREE.Mesh | null;
  name: string;
  horn: boolean;
  /** TRAIN DRIVING: the player's own train, its controls and the ATP state. */
  player: boolean;
  throttle: number;
  emergency: boolean;
  atp: boolean;
  /** The speed the ATP allows now (m/s) and the line limit (m/s), for the cab display. */
  allowed: number;
  limit: number;
  /** Timetable trains: seconds stopped for the player's train; when long, they pass as before. */
  held: number;
  ghost: boolean;
  /** The cars were turned round (the player's train changed direction): car i+1 is then AHEAD of car i in the car frame. */
  turned: boolean;
  geos: THREE.BufferGeometry[];
}

export class BoguraTrains {
  readonly group = new THREE.Group();
  readonly trains: BogTrain[] = [];
  private audio: AudioContext | null = null;
  private readonly tmp = { x: 0, y: 0, z: 0 };
  private readonly tmp2 = { x: 0, y: 0, z: 0 };
  private readonly va = new THREE.Vector3();
  private readonly vb = new THREE.Vector3();
  private readonly mat = new THREE.Matrix4();
  private built = false;
  private nextId = 0;
  private routes: RailRoute[] = [];

  constructor(private readonly root: THREE.Object3D, private readonly ground: (x: number, z: number) => number) {
    this.group.name = 'bogura-trains';
    root.add(this.group);
  }

  /** Routes need the ground (heightAt); built on the first update so the terrain is there. */
  private build(): void {
    this.built = true;
    const main = buildRoute(-39034, 5264, 14556, -35322, this.ground); // Santahar Jn - Bogura - Bonarpara Jn (83 km)
    const west = buildRoute(-39034, 5264, -35476, -27230, this.ground); // Santahar Jn - Joypurhat (33 km)
    if (main) {
      this.routes.push(main);
      const bog = main.stops.find((q) => q.en === 'Bogura');
      const sB = bog ? bog.s : main.len / 2;
      // one train standing at Bogura, others on both sides running the other way
      this.add(main, sB + 120, 1, 'train-01', 9, 'Rangpur Express', 40);
      this.add(main, Math.max(600, sB - 9000), 1, 'train-04', 8, 'Karatoya Express (night)', 0);
      this.add(main, Math.min(main.len - 400, sB + 14000), -1, 'train-05', 6, 'Lalmoni Express (double decker)', 0);
    }
    if (west) {
      this.routes.push(west);
      this.add(west, west.len * 0.4, 1, 'train-01', 7, 'Uttarbanga Express', 0);
    }
  }

  private add(route: RailRoute, s: number, dir: 1 | -1, id: string, n: number, name: string, wait: number, player = false): BogTrain {
    const set = buildTrainCars(id, { cars: n, gauge: BG });
    const group = new THREE.Group();
    group.name = `train-${name}`;
    const cars: BogCar[] = [];
    const geos: THREE.BufferGeometry[] = [];
    let off = 0;
    for (const c of set.cars) {
      const obj = flattenByMaterial(c.group, geos);
      group.add(obj);
      cars.push({ obj, off, len: c.length, bogieZ: [c.bogieZ[0], c.bogieZ[1]], kind: c.kind });
      off += c.length + set.gap;
    }
    this.group.add(group);
    const t: BogTrain = {
      id: this.nextId++, kit: id, route, s, dir, v: 0, wait, next: 0, cars, group, lamps: null, name, horn: false,
      player, throttle: 0, emergency: false, atp: false, allowed: 0, limit: 0, held: 0, ghost: false, turned: false, geos,
    };
    t.next = this.nextStop(t);
    this.trains.push(t);
    return t;
  }

  /** Index of the next stop ahead of the head (in the running direction), -1 when none (the end of the line is the stop then). */
  private nextStop(t: BogTrain): number {
    const st = t.route.stops;
    if (t.dir > 0) { for (let i = 0; i < st.length; i++) if (st[i].s > t.s + 5) return i; }
    else for (let i = st.length - 1; i >= 0; i--) if (st[i].s < t.s - 5) return i;
    return -1;
  }

  /** Length of the whole train (m). */
  trainLen(t: BogTrain): number {
    let m = 0;
    for (const c of t.cars) m = Math.max(m, c.off + c.len);
    return m;
  }

  /** Route interval [lo, hi] the train's body covers. */
  private span(t: BogTrain): [number, number] {
    const tail = t.s - t.dir * this.trainLen(t);
    return [Math.min(t.s, tail), Math.max(t.s, tail)];
  }

  /** Free track (m) ahead of train t before another train's body on the same route (Infinity = none within 3 km). */
  private gapAhead(t: BogTrain, only?: (o: BogTrain) => boolean): number {
    let g = Infinity;
    for (const o of this.trains) {
      if (o === t || o.route !== t.route || (only && !only(o))) continue;
      const [lo, hi] = this.span(o);
      const d = t.dir > 0 ? lo - t.s : t.s - hi;
      if (d > -5 && d < 3000) g = Math.min(g, Math.max(0, d));
    }
    return g;
  }

  update(dt: number, px: number, pz: number): void {
    if (!this.built) this.build();
    dt = Math.min(dt, 0.1);
    for (const t of this.trains) {
      if (t.player) this.stepPlayer(t, dt);
      else this.step(t, dt, px, pz);
      this.place(t, px, pz);
    }
  }

  private step(t: BogTrain, dt: number, px: number, pz: number): void {
    const r = t.route;
    const len = this.trainLen(t);
    if (t.wait > 0) {
      t.wait -= dt;
      if (t.wait <= 0) {
        t.horn = true;
        t.next = this.nextStop(t);
      }
      return;
    }
    if (t.horn) { t.horn = false; this.hornNear(t, px, pz); }
    // the stop point for the head: the platform middle + half the train (the train stands centred on the platform); the line end otherwise
    const end = t.dir > 0 ? r.len - 20 : 20 + len;
    let target = end, dwell = 70;
    if (t.next >= 0) {
      const st = r.stops[t.next];
      target = st.s + t.dir * (len / 2);
      target = Math.max(len + 5, Math.min(r.len - 5, target));
      dwell = st.en === 'Bogura' || st.en.includes('Junction') ? 60 : 25;
    }
    const d = (target - t.s) * t.dir;
    // town speed limit near Bogura station
    let vmax = VMAX;
    const here = this.tmp;
    routeAt(r, t.s, here);
    if (Math.hypot(here.x + 600, here.z + 40) < 2500) vmax = 11;
    const vstop = Math.sqrt(Math.max(0, 2 * DEC * Math.max(0, d - 1)));
    let want = Math.min(vmax, vstop);
    // the player's own train on this track ahead: stop 60 m behind it (after 60 s of waiting the timetable train passes as before)
    const gap = this.gapAhead(t, (o) => o.player);
    if (gap > 900) { t.held = 0; t.ghost = false; }
    if (gap < 900 && !t.ghost) {
      want = Math.min(want, Math.sqrt(Math.max(0, 2 * DEC * Math.max(0, gap - 60))));
      if (t.v < 0.3) { t.held += dt; if (t.held > 60) t.ghost = true; }
    }
    if (t.v < want) t.v = Math.min(want, t.v + ACC * dt);
    else t.v = Math.max(want, t.v - DEC * 1.6 * dt);
    if (d <= 1.2 && t.v < 0.6) {
      t.v = 0;
      if (t.next >= 0) {
        t.wait = dwell;
        t.s = target;
        // move on to the following stop when the wait ends
        t.next = t.dir > 0 ? (t.next + 1 < r.stops.length ? t.next + 1 : -1) : t.next - 1;
        // skip a stop the train already stands at (two OSM stations close together)
        const n = t.next;
        if (n >= 0 && Math.abs(r.stops[n].s - r.stops[n - t.dir]?.s) < 200) t.next = t.dir > 0 ? (n + 1 < r.stops.length ? n + 1 : -1) : n - 1;
      } else {
        // end of the line: wait, then run back the other way (the loco runs round: the consist is the same, the head is now the other end)
        t.wait = 90;
        t.s = t.dir > 0 ? t.s - len : t.s + len;
        t.dir = t.dir > 0 ? -1 : 1;
        t.next = -2; // recomputed when the wait ends
      }
      return;
    }
    t.s += t.v * t.dir * dt;
    t.s = Math.max(0, Math.min(r.len, t.s));
  }

  // ------------------------------------------------------------------ the player's own train

  /**
   * A new train for the player at the station nearest to (x, z) (within 600 m of a station on a line): loco + 4 chair coaches, standing with
   * its middle at the platform, the loco towards the longer part of the line. null = no station near, or the platform track is taken.
   */
  spawnPlayer(x: number, z: number): { train: BogTrain; station: string } | 'far' | 'busy' {
    if (!this.built) this.build();
    let best: { r: RailRoute; i: number; d: number } | null = null;
    for (const r of this.routes) r.stops.forEach((st, i) => {
      routeAt(r, st.s, this.tmp);
      const d = Math.hypot(this.tmp.x - x, this.tmp.z - z);
      if (d < 600 && (!best || d < best.d)) best = { r, i, d };
    });
    if (!best) return 'far';
    const { r, i } = best as { r: RailRoute; i: number; d: number };
    const st = r.stops[i];
    const probe = buildTrainCars('train-01', { cars: 5, gauge: BG });
    const len = probe.length;
    for (const c of probe.cars) c.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    const dirs: (1 | -1)[] = st.s < r.len / 2 ? [1, -1] : [-1, 1];
    for (const dir of dirs) {
      const s = Math.max(len + 5, Math.min(r.len - len - 5, st.s + dir * (len / 2)));
      const lo = Math.min(s, s - dir * len), hi = Math.max(s, s - dir * len);
      const taken = this.trains.some((o) => {
        if (o.route !== r) return false;
        const [a, b] = this.span(o);
        return b > lo - 30 && a < hi + 30;
      });
      if (taken) continue;
      const t = this.add(r, s, dir, 'train-01', 5, 'Player train', 0, true);
      t.next = this.nextStop(t);
      return { train: t, station: st.en };
    }
    return 'busy';
  }

  /** Take the player's train off the line. */
  removePlayer(t: BogTrain): void {
    const i = this.trains.indexOf(t);
    if (i >= 0) this.trains.splice(i, 1);
    this.group.remove(t.group);
    for (const g of t.geos) g.dispose();
  }

  /**
   * Turn the player's train round while it stands (R): the head is now the other end. The cars stay where they are; each car model turns
   * 180 degrees on its own bogies (the loco has a cab at both ends), so the player inside does not jump.
   */
  reversePlayer(t: BogTrain): boolean {
    if (!t.player || t.v > 0.3) return false;
    const L = this.trainLen(t);
    t.s = t.s - t.dir * L;
    t.dir = t.dir > 0 ? -1 : 1;
    for (const c of t.cars) {
      c.off = L - c.off - c.len;
      c.bogieZ = [-c.bogieZ[1], -c.bogieZ[0]];
    }
    t.turned = !t.turned;
    t.next = this.nextStop(t);
    return true;
  }

  /** The stop the player's train stands at (its middle within 90 m of the station), or null. */
  stationAt(t: BogTrain): string | null {
    if (t.v > 0.3) return null;
    const mid = t.s - t.dir * (this.trainLen(t) / 2);
    for (const st of t.route.stops) if (Math.abs(st.s - mid) < 90) return st.en;
    return null;
  }

  /** Next stop ahead of the player's train and the distance (m) from the train's middle to it, or null (only the line end ahead). */
  nextStopInfo(t: BogTrain): { name: string; d: number } | null {
    const mid = t.s - t.dir * (this.trainLen(t) / 2);
    let best: { name: string; d: number } | null = null;
    for (const st of t.route.stops) {
      const d = (st.s - mid) * t.dir;
      if (d > 60 && (!best || d < best.d)) best = { name: st.en, d };
    }
    return best;
  }

  /** One frame of the player's train: throttle / brake from the driver, ATP over it. */
  private stepPlayer(t: BogTrain, dt: number): void {
    const P = PLAYER_TRAIN;
    const r = t.route;
    routeAt(r, t.s, this.tmp);
    t.limit = Math.hypot(this.tmp.x + 600, this.tmp.z + 40) < 2500 ? P.town : P.vmax;
    // ATP: line limit, the end of the line, another train ahead on the same track
    const toEnd = t.dir > 0 ? r.len - 8 - t.s : t.s - 8;
    const gap = this.gapAhead(t);
    let allowed = Math.min(t.limit * 1.08 + 0.4, Math.sqrt(Math.max(0, 2 * P.brake * 0.85 * toEnd)));
    if (gap < Infinity) allowed = Math.min(allowed, Math.sqrt(Math.max(0, 2 * P.brake * 0.85 * (gap - 40))));
    t.allowed = allowed;
    let a: number;
    if (t.emergency) a = -P.emergency;
    else if (t.throttle > 0.02) a = t.throttle * P.acc * Math.max(0.3, 1 - t.v / (P.vmax * 1.2));
    else if (t.throttle < -0.02) a = t.throttle * P.brake;
    else a = -0.03 - t.v * 0.001;
    t.atp = t.v > allowed + 0.05;
    if (t.atp) a = Math.min(a, -P.brake);
    else if (t.v + a * dt > allowed) a = Math.max(-P.emergency, Math.min(a, (allowed - t.v) / dt));
    t.v = Math.max(0, t.v + a * dt);
    if (t.v === 0 && t.emergency) t.emergency = false;
    t.s = Math.max(0, Math.min(r.len, t.s + t.v * t.dir * dt));
  }

  private place(t: BogTrain, px: number, pz: number): void {
    const r = t.route;
    const a = this.tmp, b = this.tmp2;
    routeAt(r, t.s, a);
    const near = t.player || Math.hypot(a.x - px, a.z - pz) < SHOW + this.trainLen(t);
    t.group.visible = near;
    if (!near) return;
    for (const c of t.cars) {
      // both bogie pivots on the track centre line (car frame: +z forward, z = 0 at the middle of the body)
      const mid = t.s - t.dir * (c.off + c.len / 2);
      routeAt(r, mid - t.dir * -c.bogieZ[0], a);
      routeAt(r, mid - t.dir * -c.bogieZ[1], b);
      c.obj.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      // local +z at the front bogie. Not Object3D.lookAt: that wants a target in render coordinates (world - floating origin), so far from
      // the origin (Sonatala, Santahar...) the cars were turned the wrong way. Matrix4.lookAt only uses the direction.
      this.va.set(a.x, a.y, a.z);
      this.vb.set(c.obj.position.x, c.obj.position.y, c.obj.position.z);
      this.mat.lookAt(this.va, this.vb, UP);
      c.obj.quaternion.setFromRotationMatrix(this.mat);
    }
  }

  /** Two-tone diesel horn when a train leaves within 700 m of the player (also the player's own horn: H in the cab). */
  hornNear(t: BogTrain, px: number, pz: number): void {
    const p = this.tmp;
    routeAt(t.route, t.s, p);
    const d = Math.hypot(p.x - px, p.z - pz);
    if (d > 700) return;
    try {
      this.audio ??= new AudioContext();
      const ac = this.audio;
      const vol = 0.22 * Math.max(0.1, 1 - d / 700);
      const g = ac.createGain();
      g.gain.setValueAtTime(0, ac.currentTime);
      g.gain.linearRampToValueAtTime(vol, ac.currentTime + 0.08);
      g.gain.setValueAtTime(vol, ac.currentTime + 1.3);
      g.gain.linearRampToValueAtTime(0, ac.currentTime + 1.6);
      g.connect(ac.destination);
      for (const f of [311, 370]) {
        const o = ac.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        const lp = ac.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1400;
        o.connect(lp).connect(g);
        o.start();
        o.stop(ac.currentTime + 1.7);
      }
    } catch {
      /* no audio */
    }
  }

  /** Nearest train to (x, z): name, distance, speed (km/h), next stop. For the HUD / tests. */
  nearest(x: number, z: number): { name: string; d: number; kmh: number; next: string; waiting: boolean } | null {
    let best: { name: string; d: number; kmh: number; next: string; waiting: boolean } | null = null;
    for (const t of this.trains) {
      routeAt(t.route, t.s, this.tmp);
      const d = Math.hypot(this.tmp.x - x, this.tmp.z - z);
      if (!best || d < best.d) best = { name: t.name, d, kmh: t.v * 3.6, next: t.next >= 0 ? t.route.stops[t.next].en : '-', waiting: t.wait > 0 };
    }
    return best;
  }

  dispose(): void {
    this.root.remove(this.group);
    for (const t of this.trains) for (const g of t.geos) g.dispose();
    void this.audio?.close();
  }
}
