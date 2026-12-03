import type RAPIER from '@dimforge/rapier3d-compat';
import type { ShipLike } from './ShipTypes';

/** The gangway from the ship's door to the quay, in the ship frame (starboard = -X): it runs along -X from `fromX` (door sill) to `toX` (a bit onto the quay). */
export interface Gangway {
  fromX: number;
  toX: number;
  /** Floor height at the door and at the quay (m above the waterline). */
  y0: number;
  y1: number;
  z: number;
  width: number;
}

const quatX = (a: number): { x: number; y: number; z: number; w: number } => ({ x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) });
const quatY = (a: number): { x: number; y: number; z: number; w: number } => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
const quatZ = (a: number): { x: number; y: number; z: number; w: number } => ({ x: 0, y: 0, z: Math.sin(a / 2), w: Math.cos(a / 2) });

/**
 * SH-3b: the ship in the Rapier world: ONE kinematic body (moved with setNextKinematicTranslation / Rotation, like the mall lifts and the trains) carrying
 *  - the interior solids of ShipInterior (floors, walls, partitions, furniture, stair rails),
 *  - a ramp collider for every stair (a tilted slab; the visible steps are only a picture),
 *  - the main deck strip along the hull,
 *  - the gangway (enabled only while the ship is at the quay).
 * Rapier works in floating-origin local coordinates: body position = world - origin.
 */
export class ShipBody {
  readonly body: RAPIER.RigidBody;
  private gang: RAPIER.Collider | null = null;
  colliders = 0;

  constructor(R: typeof RAPIER, private readonly W: RAPIER.World, model: ShipLike, gw: Gangway | null) {
    this.body = W.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
    const cub = (hx: number, hy: number, hz: number, cx: number, cy: number, cz: number, rot?: { x: number; y: number; z: number; w: number }, friction = 0.8): RAPIER.Collider => {
      const d = R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setFriction(friction);
      if (rot) d.setRotation(rot);
      this.colliders++;
      return W.createCollider(d, this.body);
    };
    const it = model.interior;
    if (it) {
      for (const b of it.solids) cub((b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2, (b.z1 - b.z0) / 2, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
      // stair ramps: the surface runs from (z0, floor of deck k) to (z1, floor of deck k+1); rises towards +Z
      for (const st of it.stairs) {
        const dy = it.floorY(st.deck + 1) - it.floorY(st.deck);
        const dz = st.z1 - st.z0;
        const len = Math.hypot(dy, dz);
        const nx = 0, ny = dz / len, nz = -dy / len; // up-normal of the surface
        const th = 0.1;
        const mx = (st.x0 + st.x1) / 2, my = (it.floorY(st.deck) + it.floorY(st.deck + 1)) / 2, mz = (st.z0 + st.z1) / 2;
        cub((st.x1 - st.x0) / 2, th, len / 2 + 0.05, mx + nx * -th, my + ny * -th, mz + nz * -th, quatX(-Math.atan2(dy, dz)), 1.0);
      }
    }
    // solid hull (below the deck) so that boats, the player in the water and the quay do not pass through it, and the main deck strip on top
    const spec = model.spec;
    for (let z = -spec.L / 2; z < spec.L / 2 - 0.1; z += 4) {
      const zm = z + 2;
      const hb = model.hull.halfBeamAt(zm) * 0.9;
      const top = model.hull.deckY(zm) - 0.6;
      const bot = -spec.draft * 0.8;
      if (hb < 0.5 || top <= bot) continue;
      cub(hb, (top - bot) / 2, 2, 0, (top + bot) / 2, zm);
    }
    for (let z = -spec.L / 2; z < spec.L / 2 - 0.1; z += 3) {
      const zm = z + 1.5;
      const hb = model.hull.halfBeamAt(zm) * 0.97;
      const y = model.hull.deckY(zm);
      if (hb < 0.3) continue;
      cub(hb, 0.3, 1.5, 0, y - 0.3, zm);
    }
    if (gw) {
      const dx = gw.toX - gw.fromX; // negative (towards the quay on the starboard side)
      const dy = gw.y1 - gw.y0;
      const len = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const nx = dy / len, ny = -dx / len; // up-normal
      const th = 0.1;
      const mx = (gw.fromX + gw.toX) / 2, my = (gw.y0 + gw.y1) / 2;
      this.gang = cub(len / 2, th, gw.width / 2, mx - nx * th, my - ny * th, gw.z, quatZ(ang), 1.0);
      this.gang.setEnabled(false);
    }
  }

  /**
   * Pose in physics (local) coordinates, `yaw` = three.js rotation.y. The pose is SET (not "next kinematic"): Rapier's character controller carries a character
   * standing on a body it sees moving (translation fully, rotation only partly), and ShipManager already carries the player exactly (translation AND turn),
   * so the body must not look like it has a velocity.
   */
  setPose(x: number, z: number, yaw: number, ox: number, oz: number): void {
    const p = { x: x - ox, y: 0, z: z - oz };
    const q = quatY(yaw);
    this.body.setTranslation(p, true);
    this.body.setRotation(q, true);
    this.body.setNextKinematicTranslation(p);
    this.body.setNextKinematicRotation(q);
  }

  /** Put the ship at a pose at once. */
  place(x: number, z: number, yaw: number, ox: number, oz: number): void {
    this.setPose(x, z, yaw, ox, oz);
  }

  setGangway(on: boolean): void {
    this.gang?.setEnabled(on);
  }

  dispose(): void {
    this.W.removeRigidBody(this.body);
  }
}
