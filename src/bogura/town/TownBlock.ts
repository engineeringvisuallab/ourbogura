import { BUILDING_PLACEMENTS } from '../../buildings/Placements';
import { DRAWN_FILL_PLACEMENTS } from '../../buildings/PlacementsResidential';

/**
 * OUR BOGURA: ground taken by a building (the town rows of BoguraTownData + the landmarks): no tree, bush or grass grows there.
 * Pure numbers, worker-safe (the chunk worker plants the trees). A 32 m grid of turned footprints.
 */
interface Foot { x: number; z: number; c: number; s: number; hw: number; hd: number }
const CELL = 32;
let grid: Map<number, Foot[]> | null = null;
const key = (i: number, j: number): number => (i + 8192) * 16384 + (j + 8192);

function build(): Map<number, Foot[]> {
  const g = new Map<number, Foot[]>();
  for (const list of [BUILDING_PLACEMENTS, DRAWN_FILL_PLACEMENTS]) {
    for (const p of list) {
      const f: Foot = { x: p.x, z: p.z, c: Math.cos(p.yaw), s: Math.sin(p.yaw), hw: p.W / 2, hd: p.D / 2 };
      const R = Math.hypot(f.hw, f.hd) + 4;
      for (let i = Math.floor((p.x - R) / CELL); i <= Math.floor((p.x + R) / CELL); i++)
        for (let j = Math.floor((p.z - R) / CELL); j <= Math.floor((p.z + R) / CELL); j++) {
          const k = key(i, j);
          const l = g.get(k);
          if (l) l.push(f);
          else g.set(k, [f]);
        }
    }
  }
  return g;
}

/** True on (or within `margin` m of) a building footprint. */
export function townBuiltAt(x: number, z: number, margin = 1): boolean {
  grid ??= build();
  const l = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!l) return false;
  for (const f of l) {
    const dx = x - f.x, dz = z - f.z;
    // model local x / z (three.js rotation.y = yaw: local +x -> (cos, -sin), local +z -> (sin, cos))
    const lx = dx * f.c - dz * f.s, lz = dx * f.s + dz * f.c;
    if (Math.abs(lx) <= f.hw + margin && Math.abs(lz) <= f.hd + margin) return true;
  }
  return false;
}
