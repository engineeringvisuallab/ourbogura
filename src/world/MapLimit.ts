import { Config } from '../core/Config';
import { playableOvershoot } from './WorldGrid';

/**
 * THE WALL ROUND THE WHOLE MAP (2026-11-30, HANDOFF_SEA_ALL_BN.md S5-4): nothing leaves the playable area (x / z of Config.world.seaAll, 20 km x 30 km)
 * and nothing goes above Config.world.maxAltitude (1500 m). One place for every body (car, Suprim flight, helicopter, boat): the body is put back inside,
 * and only the velocity that points OUT is removed (it slides along the wall, no bounce).
 */
interface LimitBody {
  translation(): { x: number; y: number; z: number };
  linvel(): { x: number; y: number; z: number };
  setTranslation(v: { x: number; y: number; z: number }, wake: boolean): void;
  setLinvel(v: { x: number; y: number; z: number }, wake: boolean): void;
}
const tmp = { x: 0, z: 0 };

/** Highest allowed height (m) of anything: bodies and the free camera. */
export function maxAltitude(): number {
  return Config.world.maxAltitude;
}

/** Put the physics body back inside the map and under the ceiling. `ox`, `oz` = floating origin (world = local + origin). Returns true when it had to move it. */
export function enforceMapLimit(body: LimitBody, ox: number, oz: number, margin = 40): boolean {
  const t = body.translation();
  const bo = playableOvershoot(t.x + ox, t.z + oz, margin, tmp);
  const top = Config.world.maxAltitude;
  const over = t.y > top;
  if (bo.x === 0 && bo.z === 0 && !over) return false;
  body.setTranslation({ x: t.x - bo.x, y: over ? top : t.y, z: t.z - bo.z }, true);
  const v = body.linvel();
  body.setLinvel({
    x: bo.x !== 0 && Math.sign(v.x) === Math.sign(bo.x) ? 0 : v.x,
    y: over && v.y > 0 ? 0 : v.y,
    z: bo.z !== 0 && Math.sign(v.z) === Math.sign(bo.z) ? 0 : v.z,
  }, true);
  return true;
}
