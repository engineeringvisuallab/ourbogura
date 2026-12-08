import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Config } from '../core/Config';
import type { InputManager } from '../input/InputManager';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { TerrainGenerator } from '../terrain';
import { clamp } from '../utils/math';
import type { FloatingOrigin } from '../world/FloatingOrigin';
import type { CameraMode } from './CameraController';

/** Anything the orbit camera can follow: the player or a vehicle. */
export interface OrbitTarget {
  readonly body: RAPIER.RigidBody;
  /** Point to look at (floating-origin local coordinates). */
  getFocus(out: THREE.Vector3): THREE.Vector3;
  /** Optional: camera yaw that puts the camera behind the target (null = do not auto-follow). */
  followYaw?(): number | null;
  /** Optional: over-the-shoulder offset (m, + = camera and view move to the right) so the target is not behind the crosshair. */
  readonly shoulderOffset?: number;
  /** Optional (vehicles): ground speed in m/s: the chase camera drops low behind it, looks ahead and widens the view with speed. */
  chaseSpeed?(): number;
}

/**
 * Third-person orbit camera: mouse orbits around the player, wheel zooms.
 * The camera never goes through the ground: a Rapier ray from the player towards the camera
 * pulls it in, and the analytic terrain/water height keeps it above the surface.
 */
export class OrbitCamera implements CameraMode {
  yaw: number = Config.orbit.startYaw;
  elevation: number = Config.orbit.startElevation;
  distance: number = Config.orbit.distance;
  /** 1 = normal; < 1 pulls the camera closer (aiming a gun). */
  aimFactor = 1;
  /** true while the player swims: the camera may go under the water surface (and look up from below). */
  allowUnderwater = false;
  private current: number = Config.orbit.distance;
  private minDistance: number = Config.orbit.minDistance;
  private maxDistance: number = Config.orbit.maxDistance;
  private idle = 0;
  /** Chase camera: the field of view we set (null = not touched), the lookahead (m) and the extra distance with speed. */
  private baseFov: number | null = null;
  private ahead = 0;
  private pull = 1;
  /** Current sideways shift (m): eased towards the target's shoulderOffset, shortened by walls. */
  private shoulder = 0;
  /**
   * SHOULDER SWAP (2026-12-08, Roktim: "cross point ta player er 2 pase thakbe. jokhon player dane ghurbe tokhon dane, jokhon bame ghurbe
   * tokhon bame"): +1 = camera over the right shoulder (crosshair right of the player), -1 = over the left. A clear turn to the left or right
   * (mouse / touch look) swaps it; small wobbles do not. `turnAcc` = the recent turning (px, decays).
   */
  shoulderSide = 1;
  private turnAcc = 0;
  private target = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private sc;

  constructor(
    private camera: THREE.PerspectiveCamera,
    private input: InputManager,
    private target_: OrbitTarget,
    private physics: PhysicsWorld,
    private terrain: TerrainGenerator,
    private origin: FloatingOrigin,
  ) {
    this.sc = terrain.makeSample();
  }

  /** Follow something else (e.g. a vehicle) with its own zoom range. */
  setTarget(t: OrbitTarget, distance: number, min: number, max: number): void {
    this.target_ = t;
    this.distance = distance;
    this.current = Math.max(min, Math.min(distance, this.current));
    this.minDistance = min;
    this.maxDistance = max;
    this.idle = 0;
  }

  update(dt: number): void {
    const O = Config.orbit;
    const m = this.input.consumeMouseDelta();
    this.yaw -= m.x * Config.camera.mouseSensitivity;
    this.elevation = clamp(this.elevation + m.y * Config.camera.mouseSensitivity, this.allowUnderwater ? -1.25 : O.minElevation, O.maxElevation);
    const wheel = this.input.consumeWheel();
    if (wheel !== 0) this.distance = clamp(this.distance * Math.exp(wheel * 0.0012), this.minDistance, this.maxDistance);

    // Chase-camera: when driving and the mouse is idle, swing round behind the vehicle.
    this.turnAcc = this.turnAcc * Math.exp(-3 * dt) + m.x;
    if (this.turnAcc > 140) this.shoulderSide = 1;
    else if (this.turnAcc < -140) this.shoulderSide = -1;
    if (Math.abs(m.x) + Math.abs(m.y) > 0.5) this.idle = 0;
    else this.idle += dt;
    const follow = this.target_.followYaw?.() ?? null;
    // REAL CHASE CAMERA (Roktim 2026-12-07: "gari ... bises kore player camera"): behind a moving vehicle the camera swings round sooner
    // and faster the faster it goes, drops to a low chase angle, looks a little ahead of the bonnet, pulls back a bit and widens the
    // view with speed (the sense of speed of a racing game). The mouse still takes over at once.
    const v = this.target_.chaseSpeed ? Math.abs(this.target_.chaseSpeed()) : -1;
    const chasing = v >= 0;
    if (follow !== null && this.idle > (chasing ? 0.45 : 1.0)) {
      const diff = Math.atan2(Math.sin(follow - this.yaw), Math.cos(follow - this.yaw));
      const rate = chasing ? 2.2 + Math.min(4, v * 0.09) : 1.8;
      this.yaw += diff * (1 - Math.exp(-rate * dt));
      if (chasing) this.elevation += (0.19 - this.elevation) * (1 - Math.exp(-1.2 * dt));
    }
    this.ahead += ((chasing && follow !== null ? Math.min(3.5, v * 0.07) : 0) - this.ahead) * (1 - Math.exp(-2 * dt));
    this.pull += ((chasing ? 1 + Math.min(0.15, v / 260) : 1) - this.pull) * (1 - Math.exp(-1.5 * dt));
    {
      if (this.baseFov === null) this.baseFov = this.camera.fov;
      const want = chasing ? this.baseFov + Math.min(9, v * 0.18) : this.baseFov;
      const f = this.camera.fov + (want - this.camera.fov) * (1 - Math.exp(-2.5 * dt));
      if (Math.abs(f - this.camera.fov) > 0.01) { this.camera.fov = f; this.camera.updateProjectionMatrix(); }
      else if (!chasing && this.camera.fov !== this.baseFov && Math.abs(f - this.baseFov) < 0.02) { this.camera.fov = this.baseFov; this.camera.updateProjectionMatrix(); this.baseFov = null; }
    }

    this.target_.getFocus(this.target);
    if (this.ahead > 0.01) { this.target.x -= Math.sin(this.yaw) * this.ahead; this.target.z -= Math.cos(this.yaw) * this.ahead; }
    // Over the shoulder (on foot): camera and look-at point move to the right of the player, so the player stands left of the screen centre and
    // the crosshair points at the world ahead, not at his back. A short ray sideways keeps the camera out of walls.
    {
      const sgn = this.shoulderSide;
      const wantSide = this.target_.shoulderOffset ?? 0;
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      let side = wantSide;
      if (side > 0.05) {
        const Rr = this.physics.RAPIER;
        const h = this.physics.world.castRay(new Rr.Ray(this.target, { x: rx * sgn, y: 0, z: rz * sgn }), side + 0.35, true, undefined, undefined, undefined, this.target_.body);
        if (h) side = Math.max(0, h.timeOfImpact - 0.35);
      }
      side *= sgn; // signed: + = right, - = left
      // a wall on the same side pulls the camera in at once; a swap to the other shoulder glides across
      if (Math.sign(side) === Math.sign(this.shoulder) && Math.abs(side) < Math.abs(this.shoulder)) this.shoulder = side;
      else this.shoulder += (side - this.shoulder) * (1 - Math.exp(-6 * dt));
      this.target.x += rx * this.shoulder;
      this.target.z += rz * this.shoulder;
    }
    const ce = Math.cos(this.elevation);
    this.dir.set(Math.sin(this.yaw) * ce, Math.sin(this.elevation), Math.cos(this.yaw) * ce);

    // Collision: pull the camera in if terrain (or anything solid) is between the player and the camera.
    const want = this.distance * this.aimFactor * this.pull;
    let allowed = want;
    const R = this.physics.RAPIER;
    const hit = this.physics.world.castRay(
      new R.Ray(this.target, this.dir),
      want + 0.4,
      true,
      undefined,
      undefined,
      undefined,
      this.target_.body,
    );
    if (hit) allowed = Math.max(0.8, hit.timeOfImpact - 0.4);
    if (allowed < this.current) this.current = allowed; // snap in at once
    else this.current += (allowed - this.current) * (1 - Math.exp(-4 * dt)); // ease back out

    this.camera.position.copy(this.target).addScaledVector(this.dir, this.current);

    // Never below the ground or the water surface (analytic, works even if the collider is not there yet).
    const wx = this.camera.position.x + this.origin.origin.x;
    const wz = this.camera.position.z + this.origin.origin.z;
    this.terrain.sample(wx, wz, this.sc);
    let minY = this.sc.h + 0.6;
    if (!this.allowUnderwater && !Number.isNaN(this.sc.water) && this.sc.h < this.sc.water) minY = Math.max(minY, this.sc.water + 0.35);
    if (this.camera.position.y < minY) this.camera.position.y = minY;

    this.camera.lookAt(this.target);
  }
}
