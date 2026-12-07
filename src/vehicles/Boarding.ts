import * as THREE from 'three';
import { ENGINEER_LOOK, PersonModel } from '../people/PersonModel';
import { groundY } from './VehicleSpec';
import type { Vehicle } from './Vehicle';

/**
 * REAL GETTING IN / OUT OF A CAR (Roktim 2026-12-07: "real life a jevabe gari te uthe chole").
 * Instead of jumping into the seat, the player's body walks to the driver's door, turns to the car, the door swings open, he steps in
 * and sits down turning to the front, then the door shuts. Getting out is the same backwards. The animation is a stand-in person
 * (the player's look) parented to the car, so it moves with the car; the real player capsule is hidden meanwhile.
 *
 * Car-local frame (the car model root): nose = +Z, the driver's door is on the -X side (right-hand drive), ground = groundY(spec).
 */

/** Anything you can get into with this animation: a car, a helicopter. */
export interface BoardTarget {
  model: { root: THREE.Object3D };
  openDoor(hold: number, side?: number): void;
}
/** Where the door, ground and seat are (model-local). Cars take it from their spec; others pass it. */
export interface BoardGeo {
  g: number;
  hx: number;
  seat: { x: number; y: number; z: number; scale: number };
}

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const lerpAngle = (a: number, b: number, t: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

export class Boarding<T extends BoardTarget = Vehicle> {
  readonly actor = new PersonModel(ENGINEER_LOOK);
  private t = 0;
  private phase = 0;
  private readonly durs: number[];
  private readonly g: number;
  /** door point (standing outside, beside the door), inside point (one step in), seat */
  private readonly door: THREE.Vector3;
  private readonly inside: THREE.Vector3;
  private readonly seat: THREE.Vector3;
  private readonly seatScale: number;
  private doorAsked = false;
  /** heading that faces the car from the door point */
  private readonly face: number;

  /**
   * `mode` in = from `start` (car-local feet position) to the seat; out = from the seat to the door point.
   * `startHeading` = the walker's facing (car-local rotation.y) at the start of "in".
   */
  constructor(readonly v: T, readonly mode: 'in' | 'out', private start: THREE.Vector3, startHeading = 0, readonly side = -1, geo?: BoardGeo) {
    const s = geo
      ? { seat: geo.seat }
      : (() => {
          const sp = (v as unknown as Vehicle).spec;
          return { seat: sp.seat };
        })();
    this.g = geo ? geo.g : groundY((v as unknown as Vehicle).spec);
    const hx = geo ? geo.hx : (v as unknown as Vehicle).spec.half.x;
    // `side` -1 = the driver's door (-X), +1 = the passenger's door (+X): from there he slides across to the driver's seat
    this.face = -side * (Math.PI / 2); // facing the car from the door point
    this.door = new THREE.Vector3(side * (hx + 0.5), this.g, s.seat.z + 0.2);
    this.inside = new THREE.Vector3(side * (hx - 0.05), Math.max(this.g + 0.05, s.seat.y - 0.55), s.seat.z + 0.1); // (a truck cab: one step up)
    this.seat = new THREE.Vector3(s.seat.x, s.seat.y, s.seat.z);
    this.seatScale = s.seat.scale * ENGINEER_LOOK.scale;
    const walk = Math.min(2.2, Math.max(0.25, Math.hypot(start.x - this.door.x, start.z - this.door.z) / 1.5));
    // in: walk to the door, turn to the car (door opens), step in, sit down and turn to the front
    // out: turn to the door and stand up (door opens), step out, turn away from the car
    this.durs = mode === 'in' ? [walk, 0.4, 0.45, 0.55] : [0.35, 0.55, 0.45, 0.3];
    v.model.root.add(this.actor.root);
    if (mode === 'out') {
      this.actor.setSeated(true);
      this.placeSeat(0, 1);
    } else {
      this.actor.root.position.copy(start);
      this.actor.root.rotation.y = startHeading;
    }
  }

  /** Seated pose between the inside point (k = 0) and the seat (k = 1); `turn` 0 = facing the door side (+X in / -X out), 1 = to the front. */
  private placeSeat(k: number, turn: number): void {
    const r = this.actor.root;
    const hipsStand = this.inside.y + 0.9 * 0.92; // hips a little lower than standing: he is half sitting
    r.position.set(this.inside.x + (this.seat.x - this.inside.x) * k, hipsStand + (this.seat.y - hipsStand) * k, this.inside.z + (this.seat.z - this.inside.z) * k);
    r.rotation.y = lerpAngle(this.mode === 'in' ? this.face : -this.face, 0, turn);
    r.scale.setScalar(1 + (this.seatScale - 1) * k);
  }

  /** Advance; returns true when finished. */
  update(dt: number): boolean {
    this.t += dt;
    while (this.phase < this.durs.length && this.t >= this.durs[this.phase]) {
      this.t -= this.durs[this.phase];
      this.phase++;
      this.onPhase();
    }
    if (this.phase >= this.durs.length) return true;
    const u = smooth(this.t / this.durs[this.phase]);
    const a = this.actor;
    const r = a.root;
    if (this.mode === 'in') {
      if (this.phase === 0) {
        r.position.lerpVectors(this.start, this.door, this.t / this.durs[0]);
        const want = Math.atan2(this.door.x - this.start.x, this.door.z - this.start.z);
        r.rotation.y = lerpAngle(r.rotation.y, want, Math.min(1, 10 * dt));
        a.update(dt, 1.5, 'walk');
      } else if (this.phase === 1) {
        r.rotation.y = lerpAngle(r.rotation.y, this.face, Math.min(1, 9 * dt)); // face the car
        a.update(dt, 0, 'idle');
        if (!this.doorAsked && this.t > 0.1) { this.v.openDoor(1.3, this.side); this.doorAsked = true; }
      } else if (this.phase === 2) {
        r.position.lerpVectors(this.door, this.inside, u);
        r.rotation.y = this.face;
        a.update(dt, 1.0, 'walk');
      } else {
        this.placeSeat(u, u); // sits down and turns to the front
      }
    } else {
      if (this.phase === 0) {
        this.placeSeat(1 - u, 1 - u); // turns to the door, slides to the edge of the seat
        if (!this.doorAsked) { this.v.openDoor(1.2, this.side); this.doorAsked = true; }
      } else if (this.phase === 1) {
        r.position.lerpVectors(this.inside, this.door, u);
        r.rotation.y = -this.face;
        a.update(dt, 1.0, 'walk');
      } else if (this.phase === 2) {
        a.update(dt, 0, 'idle'); // stands beside the car while the door shuts
      } else {
        r.rotation.y = lerpAngle(-this.face, Math.PI, u * 0.5); // turns away from the car a little
        a.update(dt, 0, 'idle');
      }
    }
    return false;
  }

  private onPhase(): void {
    const a = this.actor;
    if (this.mode === 'in' && this.phase === 3) {
      a.setSeated(true); // from here he sits (placeSeat moves him to the seat)
      this.placeSeat(0, 0);
    }
    if (this.mode === 'out' && this.phase === 1) {
      a.setSeated(false);
      a.root.scale.setScalar(1);
      a.root.position.copy(this.inside);
    }
  }

  /** World position (scene-local) of the actor's feet: where the player stands after getting out. */
  feetScene(out: THREE.Vector3): THREE.Vector3 {
    this.actor.root.updateWorldMatrix(true, false);
    return this.actor.root.getWorldPosition(out);
  }

  /** Facing of the actor in the scene (rotation about Y). */
  headingScene(): number {
    const q = new THREE.Quaternion();
    this.actor.root.getWorldQuaternion(q);
    const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    return Math.atan2(f.x, f.z);
  }

  dispose(): void {
    this.actor.root.removeFromParent();
    this.actor.dispose();
  }
}
