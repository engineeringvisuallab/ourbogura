import * as THREE from 'three';
import type { TerrainGenerator } from '../terrain';
import type { Boat, BoatInput } from './Boat';

const TAU = Math.PI * 2;
const wrap = (a: number): number => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

type Sample = ReturnType<TerrainGenerator['makeSample']>;

/**
 * How far (m) the water is deep enough in direction `yaw` (0 = +Z, like the boat model) from (x, z), checked on three parallel lanes
 * (centre and +-`lane` m) so a narrow sand bar cannot hide between the samples.
 */
export function openRun(terrain: TerrainGenerator, sc: Sample, x: number, z: number, yaw: number, maxD: number, minDepth = 3.5, step = 20, lane = 8): number {
  const sx = Math.sin(yaw);
  const cz = Math.cos(yaw);
  let run = 0;
  for (let d = step; d <= maxD; d += step) {
    for (const l of [0, -lane, lane]) {
      terrain.sample(x + sx * d + cz * l, z + cz * d - sx * l, sc);
      if (Number.isNaN(sc.water) || sc.water - sc.h < minDepth) return run;
    }
    run = d;
  }
  return run;
}

/**
 * A computer pilot for a speedboat (a person in the sea): cruises in open water, looks ahead for the shore / shallows,
 * turns to the clearest direction, slows down before it, backs off if it ever gets stuck. `cruise` = throttle 0..1 (each pilot is different).
 */
export class BoatDriver {
  readonly input: BoatInput = { throttle: 0, steer: 0, boost: false, anchor: false };
  private sc: Sample;
  private pos = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private timer = 0;
  private targetYaw = Number.NaN;
  private run = 1000;
  private stuck = 0;
  private backing = 0;

  constructor(private boat: Boat, private terrain: TerrainGenerator, readonly cruise: number) {
    this.sc = terrain.makeSample();
  }

  /** 60 Hz, only while the boat is simulated. */
  update(dt: number): void {
    const b = this.boat;
    const inp = this.input;
    b.getWorldPosition(this.pos);
    b.forwardVector(this.fwd);
    const yaw = Math.atan2(this.fwd.x, this.fwd.z);
    const speed = b.fSpeedNow();

    if (this.backing > 0) {
      this.backing -= dt;
      inp.throttle = -1;
      inp.steer = 1;
      if (this.backing <= 0) {
        this.targetYaw = Number.NaN;
        this.timer = 0;
      }
      return;
    }

    this.timer -= dt;
    if (this.timer <= 0 || Number.isNaN(this.targetYaw)) {
      this.timer = 0.35;
      const look = clamp(Math.abs(speed) * 4, 90, 450);
      this.run = openRun(this.terrain, this.sc, this.pos.x, this.pos.z, yaw, look);
      const blocked = this.run < look;
      if (Number.isNaN(this.targetYaw) || blocked) {
        // choose the clearest heading, with a small preference for going straight on
        let best = yaw;
        let bestScore = -1e9;
        for (let k = 0; k < 16; k++) {
          const dev = wrap((k / 16) * TAU);
          const run = k === 0 ? this.run : openRun(this.terrain, this.sc, this.pos.x, this.pos.z, yaw + dev, 600);
          const score = Math.min(run, 600) - Math.abs(dev) * 40;
          if (score > bestScore) {
            bestScore = score;
            best = yaw + dev;
          }
        }
        this.targetYaw = best;
      } else if (Math.random() < 0.06) {
        // now and then wander a little (a real person does not drive a ruler-straight line)
        const cand = yaw + (Math.random() - 0.5) * 1.1;
        if (openRun(this.terrain, this.sc, this.pos.x, this.pos.z, cand, look) >= look) this.targetYaw = cand;
      }
    }

    const diff = wrap(this.targetYaw - yaw);
    inp.steer = clamp(diff * 2.5, -1, 1);
    // slow down before the shore, and in a sharp turn
    const room = clamp(this.run / (Math.max(10, Math.abs(speed)) * 5), 0.15, 1);
    const turn = 1 - 0.5 * clamp(Math.abs(diff) / 1.2, 0, 1);
    inp.throttle = this.cruise * room * turn;
    inp.boost = false;
    inp.anchor = false;

    // stuck (aground / against something): back off for a moment
    if (Math.abs(speed) < 1.5 && inp.throttle > 0.2) this.stuck += dt;
    else this.stuck = 0;
    if (this.stuck > 3) {
      this.stuck = 0;
      this.backing = 2.5;
    }
  }
}
