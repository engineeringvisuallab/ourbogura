import * as THREE from 'three';
import type { OrbitCamera } from '../camera/OrbitCamera';
import type { Player } from '../characters';
import { Config } from '../core/Config';
import type { InputManager } from '../input/InputManager';
import { PhysicsConfig } from '../physics/PhysicsConfig';
import type { TerrainGenerator, TerrainPhysics } from '../terrain';
import type { HUD } from '../ui/HUD';
import type { HelicopterHUD } from '../ui/HelicopterHUD';
import type { VehicleManager } from '../vehicles';
import { Helicopter, type FlightInput, type HelicopterDeps } from './Helicopter';
import { HelicopterAudio } from './HelicopterAudio';
import { HelicopterModel } from './HelicopterModel';
import { Boarding } from '../vehicles/Boarding';
import { AircraftWreck, ejectPoint, type CrashFx } from '../combat/AircraftWreck';

export interface HelicopterManagerDeps {
  heli: HelicopterDeps;
  terrainPhysics: TerrainPhysics;
  input: InputManager;
  player: Player;
  orbit: OrbitCamera;
  hud: HUD;
  vehicles: VehicleManager;
  helicopterHud: HelicopterHUD;
  /** World position -> screen pixels (null if behind the camera). */
  project: (world: THREE.Vector3) => { x: number; y: number } | null;
  /** Explosion / fire / smoke for a crash. */
  crashFx?: () => CrashFx | null;
  toast?: (text: string, ms?: number) => void;
}

const ENTER_DIST = 6;

/**
 * Owns all helicopters: spawning, freezing parked ones that are far from the player, getting in/out (F),
 * the keyboard -> flight controls mapping, flight HUD and sound.
 * Keys while flying: H engine, Space up, C down, W/S pitch, A/D bank, Q/E yaw, Shift boost, X assist, R level.
 */
export class HelicopterManager {
  readonly helis: Helicopter[] = [];
  pilot: Helicopter | null = null;
  private audio = new HelicopterAudio();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private flight: FlightInput = { pitch: 0, roll: 0, yaw: 0, up: false, down: false, boost: false };
  private tourTargets = new Map<Helicopter, { target: THREE.Vector3; landingApproach: boolean }>();

  /** Burning wrecks (one per crashed helicopter) and the time until the helicopter is repaired. */
  private wrecks = new Map<Helicopter, { w: AircraftWreck; t: number }>();
  private ejectVel = new THREE.Vector3();
  private sample: ReturnType<TerrainGenerator['makeSample']> | null = null;

  constructor(private d: HelicopterManagerDeps) {}

  /**
   * CRASH (Roktim 2026-12-08: "bust hoye jabe, player beriye jabe, agun dhore jabe"): the flown helicopter blows up where it hit the ground,
   * the pilot is thrown out alive, the blackened wreck burns; after ~40 s the helicopter is repaired where it lies (paint back, upright).
   */
  private crash(h: Helicopter): void {
    const impact = h.crashImpact;
    h.crashImpact = 0;
    h.wrecked = true;
    h.engineOn = false;
    h.getWorldPosition(this.tmp);
    const sm = (this.sample ??= this.d.heli.terrain.makeSample());
    this.d.heli.terrain.sample(this.tmp.x, this.tmp.z, sm);
    const wl = Number.isNaN(sm.water) ? -Infinity : sm.water;
    const water = wl > sm.h + 0.3 || sm.h < Config.terrain.seaLevel + 0.2;
    const gy = Math.max(sm.h, wl);
    h.forwardVector(this.tmp2);
    const fl = Math.hypot(this.tmp2.x, this.tmp2.z) || 1;
    const dirX = this.tmp2.x / fl, dirZ = this.tmp2.z / fl;
    const w = new AircraftWreck(() => this.d.crashFx?.() ?? null);
    const at = new THREE.Vector3(this.tmp.x, Math.max(gy, Config.terrain.seaLevel), this.tmp.z);
    w.start({ at, dirX, dirZ, length: 10, speed: impact * 3, water, model: h.model.root, debrisParent: null, burn: water ? 8 : 32 });
    this.wrecks.set(h, { w, t: water ? 12 : 40 });
    h.knockOver(dirX, dirZ, impact);
    if (this.pilot === h) {
      this.pilot = null;
      h.occupied = false;
      this.d.helicopterHud.hide();
      this.audio.stop();
      this.d.player.setInVehicle(false);
      ejectPoint(at, dirX, dirZ, (x, z) => this.d.heli.terrain.heightAt(x, z), this.tmp, this.ejectVel);
      this.d.player.teleportTo(this.tmp);
      this.d.player.vel.copy(this.ejectVel);
      this.d.orbit.setTarget(this.d.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance);
    }
    this.d.toast?.(water ? '💥 হেলিকপ্টার পানিতে আছড়ে পড়ে বিস্ফোরিত! পাইলট ছিটকে বেরিয়ে এসেছেন' : '💥 হেলিকপ্টার বিধ্বস্ত! আগুন লেগে গেছে, পাইলট ছিটকে বেরিয়ে এসেছেন', 4200);
  }

  private updateWrecks(dt: number): void {
    for (const h of this.helis) if (h.crashImpact > 0 && !h.wrecked) this.crash(h);
    for (const [h, r] of this.wrecks) {
      h.getWorldPosition(this.tmp);
      r.w.moveTo(this.tmp.x, this.tmp.y - 0.8, this.tmp.z);
      r.w.update(dt);
      r.t -= dt;
      if (r.t <= 0 || !this.helis.includes(h)) {
        r.w.clear();
        this.wrecks.delete(h);
        h.wrecked = false;
        h.crashImpact = 0;
        if (this.helis.includes(h)) h.reset();
      }
    }
  }

  spawn(world: THREE.Vector3, yaw: number): Helicopter {
    const h = new Helicopter(this.d.heli, world, yaw);
    this.helis.push(h);
    return h;
  }

  private summoned: Helicopter[] = [];

  /** The N menu: a parked helicopter at `world`. Only the last two are kept (the oldest unused one is removed). */
  summon(world: THREE.Vector3, yaw: number): Helicopter {
    const h = this.spawn(world, yaw);
    this.summoned = this.summoned.filter((s) => this.helis.includes(s));
    this.summoned.push(h);
    while (this.summoned.length > 2) {
      const old = this.summoned.shift()!;
      if (old === this.pilot) continue;
      this.tourTargets.delete(old);
      const i = this.helis.indexOf(old);
      if (i >= 0) { this.helis.splice(i, 1); old.dispose(); }
    }
    return h;
  }

  /** Police helicopters use the same stable autopilot but hold altitude instead of landing. */
  setPolicePursuitTarget(h: Helicopter, target: THREE.Vector3): void {
    h.policeAircraft = true;
    h.engineOn = true;
    h.assist = true;
    h.releaseAutopilot();
    h.setEnabled(true);
    this.tourTargets.set(h, { target: target.clone(), landingApproach: false });
  }

  /** Move the point a police helicopter flies to (in place: no allocation, no physics calls; the helicopter was set up by setPolicePursuitTarget). */
  movePolicePursuitTarget(h: Helicopter, x: number, y: number, z: number): void {
    const t = this.tourTargets.get(h);
    if (t) t.target.set(x, y, z);
  }

  clearTourTarget(h: Helicopter): void {
    this.tourTargets.delete(h);
  }

  removePolicePursuit(h: Helicopter): boolean {
    if (!h.policeAircraft || h === this.pilot) return false;
    this.tourTargets.delete(h);
    const i = this.helis.indexOf(h);
    if (i < 0) return false;
    this.helis.splice(i, 1);
    h.dispose();
    return true;
  }

  setMuted(m: boolean): void {
    this.audio.setMuted(m);
  }

  /** 60 Hz, before the physics step. */
  fixedUpdate(dt: number): void {
    const k = (c: string) => this.d.input.isDown(c);
    const f = this.flight;
    f.pitch = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0);
    f.roll = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0);
    f.yaw = (k('KeyQ') ? 1 : 0) - (k('KeyE') ? 1 : 0);
    f.up = k('Space');
    f.down = k('KeyC');
    f.boost = k('ShiftLeft') || k('ShiftRight');
    for (const h of this.helis) {
      const autopilot = this.tourTargets.get(h);
      if (autopilot) h.tourFixedUpdate(dt, autopilot.target, autopilot.landingApproach);
      else h.fixedUpdate(dt, h === this.pilot ? f : null);
    }
  }

  afterStep(): void {
    for (const h of this.helis) h.afterStep();
  }

  /** Key presses (once per frame). Returns true if F was used here (so the car logic must ignore it). */
  handleKeys(): boolean {
    const inp = this.d.input;
    if (this.anim) return inp.wasPressed('KeyF'); // getting in / out: F does nothing else meanwhile
    const pilot = this.pilot;
    if (pilot) {
      if (inp.wasPressed('KeyH')) pilot.engineOn = !pilot.engineOn;
      if (inp.wasPressed('KeyX')) pilot.assist = !pilot.assist;
      if (inp.wasPressed('KeyR')) pilot.reset();
      if (inp.wasPressed('KeyF')) {
        this.startExit();
        return true;
      }
      return false;
    }
    if (inp.wasPressed('KeyF') && !this.d.vehicles.driver) {
      const near = this.nearest(ENTER_DIST);
      if (near && near.dist <= this.carDistance()) {
        this.startEnter(near.heli);
        return true;
      }
    }
    return false;
  }

  // ---- REAL GETTING IN / OUT (2026-12-07, Roktim: "helicopter a uthar system"): walk to the cabin door, it opens, step in, sit down ----
  private anim: Boarding<Helicopter> | null = null;
  private readonly geo = { g: HelicopterModel.GROUND_Y, hx: HelicopterModel.HALF_X, seat: HelicopterModel.SEAT };

  private startEnter(h: Helicopter): void {
    const pm = this.d.player.model.root;
    pm.updateWorldMatrix(true, false);
    const start = pm.getWorldPosition(new THREE.Vector3());
    h.model.root.updateWorldMatrix(true, false);
    h.model.root.worldToLocal(start);
    const q = h.model.root.getWorldQuaternion(new THREE.Quaternion());
    const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const heading = pm.rotation.y - Math.atan2(f.x, f.z);
    const side = start.x > 0 ? 1 : -1; // the nearer door
    this.clearTourTarget(h);
    h.releaseAutopilot();
    h.occupied = true; // nobody else takes it meanwhile
    h.boardingNow = true;
    this.d.player.setInVehicle(true);
    this.anim = new Boarding(h, 'in', start, heading, side, this.geo);
  }

  private startExit(): void {
    const h = this.pilot!;
    const t = h.telemetry();
    if (t.agl > 1.5 || t.speed > 3) return; // only when landed and stopped
    this.pilot = null;
    h.engineOn = false;
    h.boardingNow = true;
    this.d.helicopterHud.hide();
    this.audio.stop();
    this.anim = new Boarding(h, 'out', new THREE.Vector3(), 0, -1, this.geo);
  }

  private tickAnim(dt: number): void {
    const a = this.anim;
    if (!a) return;
    const h = a.v;
    const alive = this.helis.includes(h);
    if (!alive || a.update(dt)) {
      this.anim = null;
      h.boardingNow = false;
      if (a.mode === 'in') {
        a.dispose();
        h.occupied = false;
        if (alive) this.enter(h);
        else this.d.player.setInVehicle(false);
        return;
      }
      const p = a.feetScene(new THREE.Vector3());
      a.dispose();
      this.d.heli.origin.toWorld(p, this.tmp);
      this.tmp.y = this.d.heli.terrain.heightAt(this.tmp.x, this.tmp.z) + Config.player.height / 2 + 0.3;
      h.occupied = false;
      this.d.player.setInVehicle(false);
      this.d.player.teleportTo(this.tmp);
      this.d.orbit.setTarget(this.d.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance);
    }
  }

  /** Every frame. `focus` = world position of the camera (decides which helicopters are simulated). */
  update(dt: number, alpha: number, focus: THREE.Vector3): void {
    this.tickAnim(dt);
    this.updateWrecks(dt);
    for (const h of this.helis) {
      h.getWorldPosition(this.tmp);
      const dist = Math.hypot(this.tmp.x - focus.x, this.tmp.z - focus.z);
      const near = dist < PhysicsConfig.activeRadius * 0.9 && this.d.terrainPhysics.hasColliderAt(this.tmp.x, this.tmp.z);
      if (h.occupied || near) h.setEnabled(true);
      else if (dist > PhysicsConfig.activeRadius * 1.1) h.setEnabled(false);
      h.update(alpha, dt);
    }

    const pilot = this.pilot;
    if (pilot) {
      this.d.hud.hideMarker();
      const tel = pilot.telemetry();
      this.d.helicopterHud.update(tel, dt);
      this.audio.update(tel.rpm, tel.collective, tel.speed);
    } else if (!this.d.vehicles.driver && this.d.player.active && this.d.player.ready && !this.d.player.inVehicle) {
      // an icon over the helicopter you can get into (no text); it wins over a car marker when it is the closer one
      const near = this.nearest(ENTER_DIST);
      if (near && near.dist <= this.carDistance()) {
        near.heli.getWorldPosition(this.tmp);
        this.tmp.y += 3.6;
        this.d.hud.setMarker(this.d.project(this.tmp), 'heli');
      }
    }
  }

  private carDistance(): number {
    const car = this.d.vehicles.nearest(4);
    if (!car) return Infinity;
    this.d.player.getWorldPosition(this.tmp2);
    car.getWorldPosition(this.tmp);
    return Math.hypot(this.tmp.x - this.tmp2.x, this.tmp.z - this.tmp2.z);
  }

  private nearest(maxDist: number): { heli: Helicopter; dist: number } | null {
    this.d.player.getWorldPosition(this.tmp2);
    let best: { heli: Helicopter; dist: number } | null = null;
    let bd = maxDist;
    for (const h of this.helis) {
      if (h.wrecked) continue;
      h.getWorldPosition(this.tmp);
      const dd = Math.hypot(this.tmp.x - this.tmp2.x, this.tmp.z - this.tmp2.z);
      if (dd < bd && Math.abs(this.tmp.y - this.tmp2.y) < 5) {
        bd = dd;
        best = { heli: h, dist: dd };
      }
    }
    return best;
  }

  private enter(h: Helicopter): void {
    this.clearTourTarget(h);
    h.releaseAutopilot();
    this.pilot = h;
    h.occupied = true;
    h.setEnabled(true);
    h.engineOn = false;
    h.assist = true;
    this.d.player.setInVehicle(true);
    this.d.orbit.setTarget(h, 22, 8, 90);
    this.d.helicopterHud.show();
    this.audio.start();
  }

  /** Old instant exit (kept for reference / emergencies). */
  exit(): void {
    const h = this.pilot!;
    const t = h.telemetry();
    if (t.agl > 1.5 || t.speed > 3) return; // only when landed and stopped
    h.doorPosition(this.tmp);
    const ground = this.d.heli.terrain.heightAt(this.tmp.x, this.tmp.z);
    this.tmp.y = ground + Config.player.height / 2 + 0.3;
    this.pilot = null;
    h.occupied = false;
    h.engineOn = false;
    this.d.player.setInVehicle(false);
    this.d.player.teleportTo(this.tmp);
    this.d.orbit.setTarget(this.d.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance);
    this.d.helicopterHud.hide();
    this.audio.stop();
  }

  dispose(): void {
    this.audio.dispose();
    for (const h of this.helis) h.dispose();
    this.helis.length = 0;
  }
}
