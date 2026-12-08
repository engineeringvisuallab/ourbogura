import * as THREE from 'three';
import { buildRoute, routeAt, type RailRoute } from './RailRoute';
import { flattenByMaterial } from './Flatten';
import { buildTrainCars, BG } from './railkit/rail';

/**
 * OUR BOGURA trains (2026-12-07, Roktim: "railway te rail nai ... train niye ase bosaw"): passenger trains run on the real lines
 * (Santahar - Bogura - Bonarpara, Santahar - Joypurhat), stop at every station on the way (longer at Bogura and the junctions),
 * turn round at the end of the line, sound the horn when they leave near the player. The cars are drawn within SHOW m of the camera.
 * The cars are the structures thread's rail kit (src/bogura/railkit, built in code). They sit on the levelled track profile (RailRoute) with both bogies on the rails, so they follow curves and grades.
 */
const SHOW = 3500;
const VMAX = 22; // m/s (~80 km/h)
const ACC = 0.45;
const DEC = 0.6;

/** off = from the train head to the front of this car body; bogieZ = the two bogie pivots in the car frame (front, rear). */
interface Car { obj: THREE.Object3D; off: number; len: number; bogieZ: [number, number] }
interface Train {
  route: RailRoute;
  s: number; // head position along the route
  dir: 1 | -1;
  v: number;
  wait: number;
  next: number; // index into route.stops
  cars: Car[];
  group: THREE.Group;
  lamps: THREE.Mesh | null;
  name: string;
  horn: boolean;
}

export class BoguraTrains {
  readonly group = new THREE.Group();
  readonly trains: Train[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private audio: AudioContext | null = null;
  private readonly tmp = { x: 0, y: 0, z: 0 };
  private readonly tmp2 = { x: 0, y: 0, z: 0 };
  private built = false;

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
      const bog = main.stops.find((q) => q.en === 'Bogura');
      const sB = bog ? bog.s : main.len / 2;
      // one train standing at Bogura, others on both sides running the other way
      this.add(main, sB + 120, 1, 'train-01', 9, 'Rangpur Express', 40);
      this.add(main, Math.max(600, sB - 9000), 1, 'train-04', 8, 'Karatoya Express (night)', 0);
      this.add(main, Math.min(main.len - 400, sB + 14000), -1, 'train-05', 6, 'Lalmoni Express (double decker)', 0);
    }
    if (west) this.add(west, west.len * 0.4, 1, 'train-01', 7, 'Uttarbanga Express', 0);
  }

  private add(route: RailRoute, s: number, dir: 1 | -1, id: string, n: number, name: string, wait: number): void {
    const set = buildTrainCars(id, { cars: n, gauge: BG });
    const group = new THREE.Group();
    group.name = `train-${name}`;
    const cars: Car[] = [];
    let off = 0;
    for (const c of set.cars) {
      const obj = flattenByMaterial(c.group, this.geos);
      group.add(obj);
      cars.push({ obj, off, len: c.length, bogieZ: [c.bogieZ[0], c.bogieZ[1]] });
      off += c.length + set.gap;
    }
    this.group.add(group);
    const t: Train = { route, s, dir, v: 0, wait, next: 0, cars, group, lamps: null, name, horn: false };
    t.next = this.nextStop(t);
    this.trains.push(t);
  }

  /** Index of the next stop ahead of the head (in the running direction), -1 when none (the end of the line is the stop then). */
  private nextStop(t: Train): number {
    const st = t.route.stops;
    if (t.dir > 0) { for (let i = 0; i < st.length; i++) if (st[i].s > t.s + 5) return i; }
    else for (let i = st.length - 1; i >= 0; i--) if (st[i].s < t.s - 5) return i;
    return -1;
  }

  /** Length of the whole train (m). */
  private trainLen(t: Train): number {
    const c = t.cars[t.cars.length - 1];
    return c.off + c.len;
  }

  update(dt: number, px: number, pz: number): void {
    if (!this.built) this.build();
    dt = Math.min(dt, 0.1);
    for (const t of this.trains) {
      this.step(t, dt, px, pz);
      this.place(t, px, pz);
    }
  }

  private step(t: Train, dt: number, px: number, pz: number): void {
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
    const want = Math.min(vmax, vstop);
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

  private place(t: Train, px: number, pz: number): void {
    const r = t.route;
    const a = this.tmp, b = this.tmp2;
    routeAt(r, t.s, a);
    const near = Math.hypot(a.x - px, a.z - pz) < SHOW + this.trainLen(t);
    t.group.visible = near;
    if (!near) return;
    for (const c of t.cars) {
      // both bogie pivots on the track centre line (car frame: +z forward, z = 0 at the middle of the body)
      const mid = t.s - t.dir * (c.off + c.len / 2);
      routeAt(r, mid - t.dir * -c.bogieZ[0], a);
      routeAt(r, mid - t.dir * -c.bogieZ[1], b);
      c.obj.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      c.obj.lookAt(a.x, a.y, a.z); // Object3D.lookAt points local +z at the target (the front bogie)
    }
  }

  /** Two-tone diesel horn when a train leaves within 700 m of the player. */
  private hornNear(t: Train, px: number, pz: number): void {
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
    for (const g of this.geos) g.dispose();
    void this.audio?.close();
  }
}
