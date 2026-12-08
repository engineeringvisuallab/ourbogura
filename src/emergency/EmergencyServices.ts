import * as THREE from 'three';
import type { PeopleManager } from '../people';
import type { Person } from '../people/Person';
import type { TerrainGenerator } from '../terrain';
import type { Vehicle } from '../vehicles/Vehicle';
import type { DriveInput } from '../vehicles/Vehicle';
import type { VehicleManager } from '../vehicles/VehicleManager';
import { AMBULANCE, FIRETRUCK } from '../vehicles/VehicleSpec';

/**
 * EMERGENCY SERVICES (Roktim 2026-12-07: "keu morle ambulance a kore hospital a niye jabe. fire gari banaw. agun lagle fire gari ase agun nivabe").
 *  - AMBULANCE: somebody dies near the player -> an ambulance comes (siren, lights), stops next to the body, the paramedics load it (the body
 *    goes), then it drives off towards the hospital (Shaheed Ziaur Rahman Medical College) and leaves the scene.
 *  - FIRE SERVICE: a vehicle burns near the player -> a fire engine comes, stops 12 m from the fire, sprays water from its cannon (a real
 *    arcing water jet with spray) until the fire is out, then drives off.
 * The vehicles drive themselves with the normal vehicle physics (Vehicle.tourInput): steer at the target, slow down near it.
 */
export interface EmergencyDeps {
  vehicles: VehicleManager;
  people: PeopleManager;
  terrain: TerrainGenerator;
  root: THREE.Object3D; // world.root: children use ABSOLUTE world coordinates
  playerWorld: (out: THREE.Vector3) => THREE.Vector3;
  toast: (text: string, ms?: number) => void;
  hospital: { x: number; z: number };
  /** The floating origin (world position of the physics / scene zero). */
  origin: () => { x: number; z: number };
}

type Phase = 'go' | 'work' | 'leave';
interface Job {
  kind: 'ambulance' | 'fire';
  v: Vehicle;
  input: DriveInput;
  phase: Phase;
  t: number;
  /** The body to collect / the burning vehicle. */
  body: Person | null;
  burning: Vehicle | null;
  tx: number;
  tz: number;
  /** Stuck against something: seconds without progress, seconds left of backing up, how many times it had to back up. */
  stuckT: number;
  backT: number;
  tries: number;
}

const SEARCH = 230;
const SPAWN_DIST = 140;

export class EmergencyServices {
  private jobs: Job[] = [];
  private claimed = new WeakSet<object>();
  private scanT = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private siren = new Siren();
  private jet: WaterJet;

  constructor(private d: EmergencyDeps) {
    this.jet = new WaterJet(d.root);
  }

  update(dt: number): void {
    this.scanT -= dt;
    if (this.scanT <= 0) {
      this.scanT = 1.5;
      this.scan();
    }
    for (const j of this.jobs) this.step(j, dt);
    this.jet.tick(dt);
    this.jobs = this.jobs.filter((j) => this.d.vehicles.vehicles.includes(j.v));
    // siren: the loudest (nearest) emergency vehicle that is still on its way
    this.d.playerWorld(this.tmp);
    let near = Infinity;
    for (const j of this.jobs) if (j.phase !== 'leave' || j.t < 12) { j.v.physWorld(this.tmp2); near = Math.min(near, this.tmp.distanceTo(this.tmp2)); }
    this.siren.update(dt, near);
  }

  private scan(): void {
    const P = this.d.playerWorld(this.tmp);
    // a dead person near the player, nobody coming for him yet
    if (!this.jobs.some((j) => j.kind === 'ambulance' && j.phase !== 'leave')) {
      for (const p of this.d.people.onFoot) {
        if (!p.dead || this.claimed.has(p) || p.deadT < 3) continue;
        if (Math.hypot(p.world.x - P.x, p.world.z - P.z) > SEARCH) continue;
        if (this.dispatch('ambulance', p.world.x, p.world.z, p, null)) { this.claimed.add(p); p.deadT = -80; this.d.toast('🚑 অ্যাম্বুলেন্স আসছে', 2600); }
        break;
      }
    }
    // a burning vehicle near the player
    if (!this.jobs.some((j) => j.kind === 'fire' && j.phase !== 'leave')) {
      for (const v of this.d.vehicles.vehicles) {
        if (v.state !== 'burning' || this.claimed.has(v)) continue;
        v.physWorld(this.tmp2);
        if (Math.hypot(this.tmp2.x - P.x, this.tmp2.z - P.z) > SEARCH) continue;
        if (this.dispatch('fire', this.tmp2.x, this.tmp2.z, null, v)) { this.claimed.add(v); this.d.toast('🚒 ফায়ার সার্ভিস আসছে', 2600); }
        break;
      }
    }
  }

  /** Bring an emergency vehicle onto dry land ~SPAWN_DIST m from the scene, facing it. */
  private dispatch(kind: Job['kind'], tx: number, tz: number, body: Person | null, burning: Vehicle | null): boolean {
    const T = this.d.terrain;
    const P = this.d.playerWorld(this.tmp2);
    const away = Math.atan2(tz - P.z, tx - P.x); // prefer to come from beyond the scene, not from behind the player
    for (let k = 0; k < 12; k++) {
      const a = away + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.5;
      const x = tx + Math.cos(a) * SPAWN_DIST, z = tz + Math.sin(a) * SPAWN_DIST;
      if (!this.dry(x, z) || !this.dry((x + tx) / 2, (z + tz) / 2)) continue;
      if (Math.abs(T.heightAt(x, z) - T.heightAt(tx, tz)) > 12) continue;
      const yaw = Math.atan2(tx - x, tz - z);
      const v = this.d.vehicles.park(kind === 'ambulance' ? AMBULANCE : FIRETRUCK, x, z, yaw);
      const input: DriveInput = { throttle: false, brake: false, steer: 0, handbrake: false, throttleAmt: 0, brakeAmt: 0 };
      v.tourInput = input;
      this.jobs.push({ kind, v, input, phase: 'go', t: 0, body, burning, tx, tz, stuckT: 0, backT: 0, tries: 0 });
      return true;
    }
    return false;
  }

  /** Put the vehicle on free ground ~18 m from the scene, facing it. */
  private bringRound(j: Job): void {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = j.tx + Math.cos(a) * 18, z = j.tz + Math.sin(a) * 18;
      if (!this.dry(x, z)) continue;
      if (this.d.vehicles.vehicles.some((o) => o !== j.v && o.physWorld(this.tmp).distanceTo(this.tmp2.set(x, this.tmp.y, z)) < 6)) continue;
      const y = this.d.terrain.heightAt(x, z) + 1.2;
      const yaw = Math.atan2(j.tx - x, j.tz - z);
      j.v.body.setTranslation({ x: x - this.originX(), y, z: z - this.originZ() }, true);
      j.v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
      j.v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      j.v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      j.tries = 0;
      return;
    }
  }

  private originX(): number { return this.d.origin().x; }
  private originZ(): number { return this.d.origin().z; }

  private dry(x: number, z: number): boolean {
    const s = { h: 0, water: NaN } as { h: number; water: number };
    this.d.terrain.sample(x, z, s as never);
    return Number.isNaN(s.water) || s.h > s.water + 0.4;
  }

  /** Steer the vehicle at (x, z) and hold `speed` m/s (0 = stop). Returns the distance. */
  private drive(j: Job, x: number, z: number, speed: number): number {
    const v = j.v;
    v.physWorld(this.tmp);
    v.forwardVector(this.fwd);
    const dx = x - this.tmp.x, dz = z - this.tmp.z, dist = Math.hypot(dx, dz) || 1;
    const fx = this.fwd.x, fz = this.fwd.z;
    const lx = fz, lz = -fx; // left of the vehicle
    const ang = Math.atan2((dx * lx + dz * lz) / dist, (dx * fx + dz * fz) / dist);
    const inp = j.input;
    inp.steer = Math.max(-1, Math.min(1, ang * 1.8));
    const want = Math.min(speed, 2 + dist * 0.45) * (Math.abs(ang) > 1.2 ? 0.5 : 1);
    const sp = v.forwardSpeed;
    inp.throttle = sp < want - 0.5;
    inp.throttleAmt = Math.min(1, Math.max(0.25, (want - sp) * 0.25));
    inp.brake = sp > want + 1.5 || speed === 0;
    inp.brakeAmt = speed === 0 ? 1 : 0.6;
    inp.handbrake = speed === 0 && Math.abs(sp) < 0.5;
    return dist;
  }

  private step(j: Job, dt: number): void {
    j.t += dt;
    const v = j.v;
    if (v.state !== 'ok') { j.v.tourInput = null; return; } // the ambulance itself got hit / burnt: it stays as a wreck
    if (j.phase === 'go') {
      if (j.burning) { j.burning.physWorld(this.tmp2); j.tx = this.tmp2.x; j.tz = this.tmp2.z; }
      const stopAt = j.kind === 'fire' ? 12 : 6;
      // stuck against a wall, a kerb or a parked car: back up with the wheel the other way, then try again; after 3 tries it is
      // brought round to the scene (the crew would have found another way)
      if (j.backT > 0) {
        j.backT -= dt;
        const inp = j.input;
        inp.throttle = false; inp.brake = true; inp.brakeAmt = 0.7; inp.handbrake = false; // brake held at a stop = reverse
        inp.steer = j.tries % 2 ? 1 : -1;
        if (j.backT <= 0) j.stuckT = 0;
        return;
      }
      const d = this.drive(j, j.tx, j.tz, 15);
      j.stuckT = Math.abs(v.forwardSpeed) < 1 && d > stopAt ? j.stuckT + dt : 0;
      if (j.stuckT > 2) {
        j.tries++;
        if (j.tries > 3) this.bringRound(j);
        else j.backT = 1.8;
        j.stuckT = 0;
      }
      if (d < stopAt || j.t > 70) {
        j.phase = 'work';
        j.t = 0;
        if (j.kind === 'ambulance') this.d.toast('🚑 প্যারামেডিকরা লাশ তুলছে', 2400);
        else this.d.toast('🚒 পানি দিয়ে আগুন নেভানো হচ্ছে', 2400);
      }
      return;
    }
    if (j.phase === 'work') {
      this.drive(j, j.tx, j.tz, 0);
      if (j.kind === 'ambulance') {
        if (j.t > 5) {
          if (j.body) j.body.deadT = 1e9; // loaded: the body is taken away (PeopleManager removes it)
          j.phase = 'leave';
          j.t = 0;
          this.d.toast('🚑 অ্যাম্বুলেন্স হাসপাতালে যাচ্ছে', 2600);
        }
      } else {
        const b = j.burning;
        const burning = !!b && b.state === 'burning' && this.d.vehicles.vehicles.includes(b);
        if (burning) {
          v.physWorld(this.tmp);
          v.forwardVector(this.fwd);
          b!.physWorld(this.tmp2);
          this.jet.spray(this.tmp.x + this.fwd.x * 0.2, this.tmp.y + 2.4, this.tmp.z + this.fwd.z * 0.2, this.tmp2.x, this.tmp2.y + 0.8, this.tmp2.z, dt);
        }
        if (burning && j.t > 6) { b!.extinguish(); this.d.toast('🚒 আগুন নিভে গেছে', 2400); }
        if (!burning || j.t > 6) {
          j.phase = 'leave';
          j.t = 0;
        }
      }
      return;
    }
    // leave: drive towards the hospital (ambulance) or away (fire engine); gone when far from the player or after a while
    v.physWorld(this.tmp);
    const P = this.d.playerWorld(this.tmp2);
    const goal = j.kind === 'ambulance' ? this.d.hospital : { x: this.tmp.x + (this.tmp.x - P.x) * 10, z: this.tmp.z + (this.tmp.z - P.z) * 10 };
    this.drive(j, goal.x, goal.z, 16);
    if (j.t > 40 || Math.hypot(this.tmp.x - P.x, this.tmp.z - P.z) > 260) {
      v.tourInput = null;
      this.d.vehicles.remove(v);
    }
  }

  dispose(): void {
    this.siren.dispose();
    this.jet.dispose();
    for (const j of this.jobs) this.d.vehicles.remove(j.v);
    this.jobs = [];
  }
}

/** The two-tone siren (Web Audio, no sound files): volume by the distance of the nearest emergency vehicle. */
class Siren {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private t = 0;

  update(dt: number, dist: number): void {
    const vol = dist < 400 ? Math.min(0.12, 9 / Math.max(dist, 20)) : 0;
    if (vol <= 0 && !this.osc) return;
    if (!this.ctx) {
      try { this.ctx = new AudioContext(); } catch { return; }
      this.osc = this.ctx.createOscillator();
      this.osc.type = 'sawtooth';
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1800;
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0;
      this.osc.connect(lp).connect(this.gain).connect(this.ctx.destination);
      this.osc.start();
    }
    this.t += dt;
    const hi = Math.floor(this.t / 0.55) % 2 === 0; // Bangladeshi ambulance / fire service: hi-lo two-tone
    this.osc!.frequency.setTargetAtTime(hi ? 960 : 720, this.ctx.currentTime, 0.02);
    this.gain!.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.1);
  }

  dispose(): void {
    try { this.osc?.stop(); void this.ctx?.close(); } catch { /* already closed */ }
  }
}

/** The fire engine's water jet: drops on a ballistic arc from the cannon to the fire, with spray where they land. */
class WaterJet {
  private readonly N = 260;
  private pts: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private next = 0;

  constructor(private root: THREE.Object3D) {
    this.pos = new Float32Array(this.N * 3);
    this.vel = new Float32Array(this.N * 3);
    this.life = new Float32Array(this.N);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    const m = new THREE.PointsMaterial({ color: 0xdcecff, size: 0.45, transparent: true, opacity: 0.75, depthWrite: false });
    this.pts = new THREE.Points(g, m);
    this.pts.frustumCulled = false;
    this.pts.visible = false;
    root.add(this.pts);
  }

  /** One frame of spraying from (x0, y0, z0) at (x1, y1, z1). */
  spray(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, dt: number): void {
    this.pts.visible = true;
    const g = 9.81, T = 1.1; // time of flight
    const vx = (x1 - x0) / T, vz = (z1 - z0) / T, vy = (y1 - y0 + 0.5 * g * T * T) / T;
    for (let k = 0; k < 8; k++) {
      const i = this.next++ % this.N;
      this.pos[i * 3] = x0; this.pos[i * 3 + 1] = y0; this.pos[i * 3 + 2] = z0;
      const j = 0.06;
      this.vel[i * 3] = vx * (1 + (Math.random() - 0.5) * j); this.vel[i * 3 + 1] = vy * (1 + (Math.random() - 0.5) * j); this.vel[i * 3 + 2] = vz * (1 + (Math.random() - 0.5) * j);
      this.life[i] = T + 0.25 + Math.random() * 0.2;
    }
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) { this.pos[i * 3 + 1] = -1e5; continue; }
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= g * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.life[i] < 0.3) { this.vel[i * 3] *= 0.9; this.vel[i * 3 + 2] *= 0.9; this.vel[i * 3 + 1] = Math.max(this.vel[i * 3 + 1], -2); } // spray where it hits
    }
    (this.pts.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.idleT = 0;
  }
  private idleT = 0;

  /** Every frame: the jet disappears a moment after the spraying stops. */
  tick(dt: number): void {
    this.idleT += dt;
    if (this.idleT > 1.5) this.pts.visible = false;
  }

  dispose(): void {
    this.root.remove(this.pts);
    this.pts.geometry.dispose();
    (this.pts.material as THREE.Material).dispose();
  }
}
