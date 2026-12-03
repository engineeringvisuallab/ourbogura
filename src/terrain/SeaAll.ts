import { Config } from '../core/Config';
import type { Noise2D } from './Noise';

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * SEA ALL (HANDOFF_SEA_ALL_BN.md, step S5-1): 5 km of new sea on every side of the map (x -10000..10000, z -10000..20000).
 * A pure function of (x, z): chunks, LODs, colliders and workers all see the same ground.
 *
 * The CORE = the old land square + the south sea rectangle (Config.world.southSea). The core is NEVER changed (weight 0).
 * Outside it the old ground (mountain rim, old south-sea floor) slopes down to the flat sea floor over `blend` metres.
 * baseHeightAt() is not touched, so the river network (planned on it) is exactly the old one.
 */
export function seaAllActive(): boolean {
  return Config.world.seaAll.enabled && Config.world.southSea.enabled;
}

/** Distance (m) from (x, z) to the core (0 inside it). */
export function seaAllDistance(x: number, z: number): number {
  const H = Config.world.size / 2;
  const S = Config.world.southSea;
  const dSq = (x0: number, x1: number, z0: number, z1: number): number => {
    const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
    const dz = z < z0 ? z0 - z : z > z1 ? z - z1 : 0;
    return dx * dx + dz * dz;
  };
  return Math.sqrt(Math.min(dSq(-H, H, -H, H), dSq(S.x0, S.x1, S.z0, S.z1)));
}

/** 0 inside the core, 1 `blend` metres (or more) outside it. */
export function seaAllWeight(x: number, z: number): number {
  const d = seaAllDistance(x, z);
  if (d <= 0) return 0;
  return smoothstep(0, Config.world.seaAll.blend, d);
}

const sm = (a: number, b: number, x: number): number => smoothstep(a, b, x);

/**
 * The SEABED of the new sea (S5-2): never one slope. Everything is a pure function of (x, z) and the world seed (the noise), so chunks, LODs, colliders and workers see the same floor.
 * Returns the floor height (m, always <= -1: islands come in S5-3, so no land here). Depth 1..5 m = shallow bank / sandbar, 5..30 m = shelf, 60..140 m = deep sea and trench.
 *   regional depth : slow noise, about 25 m .. 130 m
 *   shelf          : patches where the floor comes up to a flat 6..20 m shelf (boats can go there)
 *   shallow bank   : inside some shelves 1.5..5 m (shoal)
 *   ridge          : long raised ridges (up to ~45 m high) in the deep sea
 *   trench         : narrow deep cuts (down to 140 m)
 *   sandbar        : long thin bars (2..5 m deep) along the shelves, with gaps
 */
export function seabedHeight(n: Noise2D, x: number, z: number): number {
  // regional depth
  const reg = n.fbm(x * 0.00021 + 311.7, z * 0.00021 - 87.3, 3);
  let depth = 28 + 102 * sm(-0.3, 0.38, reg);
  // slow undulation, so even a "flat" deep area is not a plane
  depth += 9 * n.fbm(x * 0.0011 + 5.5, z * 0.0011 + 71.2, 2);
  // ridges (raise) and trenches (cut)
  const rg = n.ridged(x * 0.00055 + 40.1, z * 0.00055 + 12.9, 3);
  depth -= 40 * sm(0.45, 0.95, rg) * sm(40, 90, depth);
  const tr = n.ridged(x * 0.0007 - 140.4, z * 0.0007 + 66.6, 2);
  depth += 45 * sm(0.5, 0.95, tr) * sm(35, 80, depth);
  // shelves
  const shelfN = n.fbm(x * 0.00034 - 55.5, z * 0.00034 + 9.1, 3);
  const shelf = sm(-0.06, 0.3, shelfN);
  const shelfDepth = 8 + 12 * (0.5 + 0.5 * n.fbm(x * 0.0016 + 3.3, z * 0.0016 - 8.8, 2));
  depth += (shelfDepth - depth) * shelf;
  // shallow banks inside the shelves
  const bankN = n.fbm(x * 0.0011 + 90.9, z * 0.0011 - 21.4, 3);
  const bank = sm(0.12, 0.3, bankN) * shelf;
  const bankDepth = 1.5 + 3.5 * (0.5 + 0.5 * n.fbm(x * 0.004 + 1.1, z * 0.004 + 2.2, 2));
  depth += (bankDepth - depth) * bank;
  // sandbars: long and thin (stretched noise), only near shelves, with gaps; a bar lifts the floor by at most 20 m so its sides stay gentle
  const bx = x * 0.0009 + 0.35 * n.fbm(x * 0.0007, z * 0.0007, 2), bz = z * 0.0003;
  const bar = sm(0.4, 0.97, n.ridged(bx + 17.7, bz + 4.4, 1)) * sm(0.05, 0.25, shelfN) * sm(-0.1, 0.2, n.fbm(x * 0.0015 - 9.9, z * 0.0015 + 6.1, 2));
  const barDepth = 2 + 3 * (0.5 + 0.5 * n.fbm(x * 0.005, z * 0.005, 2));
  depth -= Math.min(20, Math.max(0, depth - barDepth)) * bar;
  return -Math.min(140, Math.max(1, depth));
}

/** The floor the old ground slopes down to outside the core: the seabed (or, with seabed = false, the flat S5-1 floor). */
export function seaAllTarget(n: Noise2D, x: number, z: number): number {
  const SA = Config.world.seaAll;
  return SA.seabed ? seabedHeight(n, x, z) : SA.flatFloor;
}
