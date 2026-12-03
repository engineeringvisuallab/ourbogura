import type * as THREE from 'three';
import type { HullResult } from './HullGeometry';
import type { ShipInterior } from './ShipInterior';
import type { ShipDoor } from './ShipModel';
import type { ShipSpec } from './ShipSpec';

/** What the ship systems (physics, traffic, manager) need of a ship model: the passenger ship and the container ship both fit. */
export interface ShipLike {
  readonly root: THREE.Group;
  readonly spec: ShipSpec;
  readonly hull: HullResult;
  readonly doors: ShipDoor[];
  interior: ShipInterior | null;
  /** Top of the highest structure (m above the waterline). */
  readonly topY: number;
  dispose(): void;
}
