import { Config } from '../core/Config';

/** OUR BOGURA: the ground of the parked start fleet (Engine.fleetSlot: the row runs lat -20..8 m, the helicopter at lat 30) is kept free of trees. Pure, worker-safe. */
export function nearFleet(x: number, z: number): boolean {
  const F = Config.bogura.fleet;
  const fx = F.X, fz = -F.Y;
  const b = (F.headingDeg * Math.PI) / 180;
  // nose (sin b, -cos b); the row axis of fleetSlot = (-cos b, -sin b)
  const nx = Math.sin(b), nz = -Math.cos(b), rx = -Math.cos(b), rz = -Math.sin(b);
  const dx = x - fx, dz = z - fz;
  const lat = dx * rx + dz * rz, fwd = dx * nx + dz * nz;
  return lat > -26 && lat < 38 && fwd > -12 && fwd < 9;
}
