// Rapier's KinematicCharacterController can STALL: when the capsule rests exactly at the contact offset (0.02 m) over a floor, float32 rounding (worse high up, e.g. on the
// upper mall floors) makes every sub-step "hit" the floor at time 0; it reports 20 collisions and ZERO movement, so the player stands still while the key is held (the mall's
// "atke atke"). Retrying once with the capsule asked to rise 3 mm gets it moving again (headless scan: fixes every stall on the ground and on a floor at y = 35).
// One helper for Player.ts and scripts/mall-test.ts, so the game and the test move the same way. No three.js, no Rapier import (structural types).
interface V3 { x: number; y: number; z: number }
export interface StallController {
  computeColliderMovement(collider: any, desired: V3): void;
  computedMovement(): V3;
  numComputedCollisions(): number;
}

/** Same as computeColliderMovement + computedMovement, with the one-shot stall retry. Returns the movement to apply. */
export function moveWithStallRetry(cc: StallController, collider: any, desired: V3): V3 {
  cc.computeColliderMovement(collider, desired);
  const m = cc.computedMovement();
  const wants = Math.hypot(desired.x, desired.z) > 1e-4;
  if (wants && Math.hypot(m.x, m.z) < 1e-5 && cc.numComputedCollisions() >= 8 && Math.abs(desired.y) < 0.5) {
    for (const up of [0.003, 0.03, 0.08]) { // 3 mm frees a flat floor; 3 / 8 cm frees a stall at a 6 cm lip (cabin floor -> door sill)
      cc.computeColliderMovement(collider, { x: desired.x, y: up, z: desired.z });
      const m2 = cc.computedMovement();
      if (Math.hypot(m2.x, m2.z) > 1e-5) return m2;
    }
    cc.computeColliderMovement(collider, desired); // the retry did not help (a real wall): back to the normal result
  }
  return m;
}
