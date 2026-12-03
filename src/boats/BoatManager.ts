import * as THREE from 'three';
import type { OrbitCamera } from '../camera/OrbitCamera';
import type { Player } from '../characters';
import { Config } from '../core/Config';
import type { InputManager } from '../input/InputManager';
import { PhysicsConfig } from '../physics/PhysicsConfig';
import type { TerrainGenerator, TerrainPhysics } from '../terrain';
import type { BoatHUD } from '../ui/BoatHUD';
import type { HUD } from '../ui/HUD';
import { Boat, type BoatDeps, type BoatInput } from './Boat';
import { BoatAudio } from './BoatAudio';
import { BoatDriver, openRun } from './BoatAI';
import { randomAppearance } from '../people/PersonModel';

export interface BoatManagerDeps {
  boat: BoatDeps;
  terrainPhysics: TerrainPhysics;
  input: InputManager;
  player: Player;
  orbit: OrbitCamera;
  hud: HUD;
  boatHud: BoatHUD;
  /** True while the player drives a car or flies a helicopter (the boat must not be entered then). */
  busy: () => boolean;
  /** World position -> screen pixels (null if behind the camera). */
  project: (world: THREE.Vector3) => { x: number; y: number } | null;
}

/** People in speedboats in the open sea (spawned around the player, removed when far away). */
const MAX_AI = 4;
const AI_SPAWN_MIN = 120;
const AI_SPAWN_MAX = 250;
const AI_REMOVE = 700;

const ENTER_DIST = 7;
/** Only get out when (almost) stopped. */
const EXIT_SPEED = 3.5;

/** A spot of open water: world position, water level and a heading that points away from the shore. */
export interface WaterSpot {
  x: number;
  z: number;
  level: number;
  yaw: number;
}

/**
 * Looks for the nearest water that is deep enough (>= minDepth) and has open water around it,
 * searching in growing rings around (cx, cz). Returns null if there is none within maxRadius.
 */
export function findWaterSpot(terrain: TerrainGenerator, cx: number, cz: number, maxRadius = 4000, minDepth = 2.5): WaterSpot | null {
  const sc = terrain.makeSample();
  const deep = (x: number, z: number, d: number): boolean => {
    terrain.sample(x, z, sc);
    return !Number.isNaN(sc.water) && sc.water - sc.h >= d;
  };
  const STEP = 25;
  for (let r = 0; r <= maxRadius; r += STEP) {
    const n = r === 0 ? 1 : Math.max(8, Math.ceil((Math.PI * 2 * r) / STEP));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!deep(x, z, minDepth)) continue;
      // needs room for the hull: shallow-but-wet water all around within 10 m
      let room = true;
      for (let k = 0; k < 8 && room; k++) {
        const b = (k / 8) * Math.PI * 2;
        room = deep(x + Math.cos(b) * 10, z + Math.sin(b) * 10, 1.2);
      }
      if (!room) continue;
      terrain.sample(x, z, sc);
      const level = sc.water;
      // face the direction with the most open water
      let bestYaw = 0;
      let bestScore = -1;
      for (let k = 0; k < 16; k++) {
        const yaw = (k / 16) * Math.PI * 2;
        let score = 0;
        for (let s = 1; s <= 8; s++) {
          if (!deep(x + Math.sin(yaw) * s * 25, z + Math.cos(yaw) * s * 25, 1.2)) break;
          score++;
        }
        if (score > bestScore) {
          bestScore = score;
          bestYaw = yaw;
        }
      }
      return { x, z, level, yaw: bestYaw };
    }
  }
  return null;
}

/**
 * Owns all boats: spawning, freezing parked ones that are far from the player, getting in/out (F),
 * the keyboard -> helm mapping, the HUD and sound.
 * Keys while driving: W throttle, S reverse, A/D steer, Shift turbo, Space anchor brake, R level the boat, F get out.
 */
export class BoatManager {
  readonly boats: Boat[] = [];
  skipper: Boat | null = null;
  private audio = new BoatAudio();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private helm: BoatInput = { throttle: 0, steer: 0, boost: false, anchor: false };

  constructor(private d: BoatManagerDeps) {}

  /** Float a boat on the water at (x, z); `level` is the water surface height. */
  spawn(x: number, z: number, level: number, yaw: number): Boat {
    const b = new Boat(this.d.boat, new THREE.Vector3(x, level + 0.25, z), yaw);
    this.boats.push(b);
    return b;
  }

  /** Boats called with the N key (the world boats stay where they are). At most two; older empty ones are removed. */
  private called: Boat[] = [];

  /**
   * N key: a new speedboat on the water next to (x, z), heading the way (fx, fz) points. Looks for wet ground 4.5 m ahead / right / left / behind
   * (then 8 m ahead); returns null if there is no water there.
   */
  callNear(x: number, z: number, fx: number, fz: number): Boat | null {
    const T = this.d.boat.terrain;
    const sc = T.makeSample();
    const wet = (px: number, pz: number, d: number): boolean => {
      T.sample(px, pz, sc);
      return !Number.isNaN(sc.water) && sc.water - sc.h >= d;
    };
    const rx = -fz, rz = fx;
    const spots: [number, number][] = [[4.5, 0], [0, 4.5], [0, -4.5], [-4.5, 0], [8, 0], [0, 8], [0, -8]];
    for (const minD of [1.0, 0.5]) {
      for (const [a, r] of spots) {
        const px = x + fx * a + rx * r, pz = z + fz * a + rz * r;
        if (!wet(px, pz, minD) || !wet(px + fx * 2.5, pz + fz * 2.5, minD) || !wet(px - fx * 2.5, pz - fz * 2.5, minD)) continue;
        T.sample(px, pz, sc);
        return this.addCalled(px, pz, sc.water, Math.atan2(fx, fz));
      }
    }
    return null;
  }

  /** N key from the shore: a boat on the nearest open water within `radius` m. Returns the boat and its distance, or null. */
  callFromShore(x: number, z: number, radius = 120): { boat: Boat; dist: number } | null {
    const spot = findWaterSpot(this.d.boat.terrain, x, z, radius, 1.5);
    if (!spot) return null;
    return { boat: this.addCalled(spot.x, spot.z, spot.level, spot.yaw), dist: Math.hypot(spot.x - x, spot.z - z) };
  }

  private addCalled(x: number, z: number, level: number, yaw: number): Boat {
    const b = this.spawn(x, z, level, yaw);
    this.called.push(b);
    while (this.called.length > 2) {
      const old = this.called.shift()!;
      if (old.occupied) {
        this.called.push(old);
        break;
      }
      const i = this.boats.indexOf(old);
      if (i >= 0) this.boats.splice(i, 1);
      old.dispose();
    }
    return b;
  }

  private aiBoats: Boat[] = [];
  private aiTimer = 0;

  /**
   * People in the sea: every 2.5 s, if the player is near open sea, a speedboat with a computer pilot appears on deep sea water
   * 120..250 m away (out of the way of the player), at most MAX_AI at a time; boats far away are removed.
   */
  private ambient(dt: number, focus: THREE.Vector3): void {
    this.aiTimer -= dt;
    if (this.aiTimer > 0) return;
    this.aiTimer = 2.5;
    const T = this.d.boat.terrain;
    for (let i = this.aiBoats.length - 1; i >= 0; i--) {
      const b = this.aiBoats[i];
      b.getWorldPosition(this.tmp);
      if (Math.hypot(this.tmp.x - focus.x, this.tmp.z - focus.z) > AI_REMOVE) {
        this.aiBoats.splice(i, 1);
        const j = this.boats.indexOf(b);
        if (j >= 0) this.boats.splice(j, 1);
        b.dispose();
      }
    }
    if (this.aiBoats.length >= MAX_AI || this.skipper === null && this.d.player.inVehicle) return;
    const sc = T.makeSample();
    for (let tries = 0; tries < 10; tries++) {
      const a = Math.random() * Math.PI * 2;
      const r = AI_SPAWN_MIN + Math.random() * (AI_SPAWN_MAX - AI_SPAWN_MIN);
      const x = focus.x + Math.cos(a) * r;
      const z = focus.z + Math.sin(a) * r;
      T.sample(x, z, sc);
      if (Number.isNaN(sc.water) || Math.abs(sc.water) > 1.5 || sc.water - sc.h < 6) continue; // open sea only (not lakes, rivers)
      const level = sc.water;
      if (this.boats.some((o) => { o.getWorldPosition(this.tmp); return Math.hypot(this.tmp.x - x, this.tmp.z - z) < 60; })) continue;
      let yaw = 0;
      let best = -1;
      for (let k = 0; k < 8; k++) {
        const y = (k / 8) * Math.PI * 2;
        const run = openRun(T, sc, x, z, y, 300);
        if (run > best) {
          best = run;
          yaw = y;
        }
      }
      if (best < 150) continue;
      const boat = this.spawn(x, z, level, yaw);
      boat.ai = new BoatDriver(boat, T, 0.45 + Math.random() * 0.55);
      boat.seatPlayer(true, randomAppearance(Math.random));
      this.aiBoats.push(boat);
      return;
    }
  }

  /** Get into a boat from anywhere (used right after it was called while swimming). */
  board(b: Boat): void {
    if (!this.skipper) this.enter(b);
  }

  setMuted(m: boolean): void {
    this.audio.setMuted(m);
  }

  /** 60 Hz, before the physics step. */
  fixedUpdate(dt: number): void {
    const k = (c: string) => this.d.input.isDown(c);
    const h = this.helm;
    h.throttle = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0);
    h.steer = (k('KeyA') ? 1 : 0) - (k('KeyD') ? 1 : 0);
    h.boost = k('ShiftLeft') || k('ShiftRight');
    h.anchor = k('Space');
    for (const b of this.boats) {
      if (b.ai && b.enabled) b.ai.update(dt);
      b.fixedUpdate(dt, b === this.skipper ? h : b.ai ? b.ai.input : null);
    }
  }

  afterStep(): void {
    for (const b of this.boats) b.afterStep();
  }

  /** Key presses (once per frame). Returns true if the key was used here (so the car / helicopter logic must ignore it). */
  handleKeys(): boolean {
    const inp = this.d.input;
    const skipper = this.skipper;
    if (skipper) {
      if (inp.wasPressed('KeyR')) skipper.reset();
      if (inp.wasPressed('KeyF')) this.exit();
      return true;
    }
    if (inp.wasPressed('KeyF') && !this.d.busy()) {
      const near = this.nearest(ENTER_DIST);
      if (near) {
        this.enter(near);
        return true;
      }
    }
    return false;
  }

  /** Every frame. `focus` = world position of the camera (decides which boats are simulated). */
  update(dt: number, alpha: number, focus: THREE.Vector3): void {
    this.ambient(dt, focus);
    for (const b of this.boats) {
      b.getWorldPosition(this.tmp);
      const dist = Math.hypot(this.tmp.x - focus.x, this.tmp.z - focus.z);
      const near = dist < PhysicsConfig.activeRadius * 0.9 && this.d.terrainPhysics.hasColliderAt(this.tmp.x, this.tmp.z);
      if (b.occupied || near) b.setEnabled(true);
      else if (dist > PhysicsConfig.activeRadius * 1.1) b.setEnabled(false);
      b.update(alpha, dt);
    }

    const skipper = this.skipper;
    if (skipper) {
      this.d.hud.hideMarker();
      const tel = skipper.telemetry();
      this.d.boatHud.update(tel, dt);
      this.audio.update(tel.lever, tel.speed, tel.propInWater);
    } else if (!this.d.busy() && this.d.player.active && this.d.player.ready && !this.d.player.inVehicle) {
      // an icon over the boat you can get into (no text)
      const near = this.nearest(ENTER_DIST);
      if (near) {
        near.getWorldPosition(this.tmp);
        this.tmp.y += 2.6;
        this.d.hud.setMarker(this.d.project(this.tmp), 'boat');
      }
    }
  }

  private nearest(maxDist: number): Boat | null {
    this.d.player.getWorldPosition(this.tmp2);
    let best: Boat | null = null;
    let bd = maxDist;
    for (const b of this.boats) {
      b.getWorldPosition(this.tmp);
      const dd = Math.hypot(this.tmp.x - this.tmp2.x, this.tmp.z - this.tmp2.z);
      if (!b.ai && dd < bd && Math.abs(this.tmp.y - this.tmp2.y) < 4.5) {
        bd = dd;
        best = b;
      }
    }
    return best;
  }

  private enter(b: Boat): void {
    this.skipper = b;
    b.occupied = true;
    b.setEnabled(true);
    b.lever = 0;
    b.seatPlayer(true);
    this.d.player.setInVehicle(true);
    this.d.orbit.setTarget(b, 13, 5, 40);
    this.d.boatHud.show();
    this.audio.start();
  }

  private exit(): void {
    const b = this.skipper!;
    const t = b.telemetry();
    if (Math.abs(t.speed) > EXIT_SPEED) return; // only when (almost) stopped
    // step out on whichever side is dry land (a dock / the shore); otherwise into the water on the left
    const terrain = this.d.boat.terrain;
    const sc = terrain.makeSample();
    let spot: THREE.Vector3 | null = null;
    outer: for (const dist of [1.9, 3.2]) {
      for (const side of [1, -1]) {
        b.sidePosition(side, dist, this.tmp);
        terrain.sample(this.tmp.x, this.tmp.z, sc);
        if (Number.isNaN(sc.water) || sc.h >= sc.water) {
          spot = this.tmp.clone();
          break outer;
        }
      }
    }
    if (!spot) spot = b.sidePosition(1, 1.9, this.tmp).clone();
    terrain.sample(spot.x, spot.z, sc);
    const surface = Number.isNaN(sc.water) ? sc.h : Math.max(sc.h, sc.water);
    spot.y = surface + Config.player.height / 2 + 0.3;
    this.skipper = null;
    b.occupied = false;
    b.seatPlayer(false);
    this.d.player.setInVehicle(false);
    this.d.player.teleportTo(spot);
    this.d.orbit.setTarget(this.d.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance);
    this.d.boatHud.hide();
    this.audio.stop();
  }

  dispose(): void {
    this.audio.dispose();
    for (const b of this.boats) b.dispose();
    this.boats.length = 0;
  }
}
