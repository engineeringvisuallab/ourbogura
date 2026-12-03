import type { Noise2D } from './Noise';
import { SEA_ALL_ISLAND_DEFS } from './SeaAllIslands';

/**
 * THE SOUTH SEA ISLANDS (HANDOFF_SEA_SOUTH_BN.md). Pure functions of (x, z) like the rest of the terrain, so chunks, LODs, colliders and workers agree.
 *
 * Every island is a set of "spine" paths (polylines of x, z, radius): the shape is the union of the capsules along the spines (a thin ribbon,
 * a crescent, a ring, a blob ...), bent by coast noise. Seen from the spine: `sd` = distance to the shore in metres (< 0 = land).
 *   land   : sand beach -> (kind specific) low flat ground / hills / dunes / cliffs, creeks and lagoons carved in
 *   sea    : a shallow shelf that slopes down to the natural sea floor (shallow, bright water round every island: boats run aground there)
 * Shapes are natural island shapes (long ribbon, hilly ridge, crescent, hook, atoll, scatter ...) fitted into the 10 km x 10 km sea. No real names: the islands are called Island 1, 2, 3 ...
 */
export type IslandKind = 'flat' | 'hilly' | 'dune' | 'coral' | 'rock' | 'mangrove' | 'cliff';
type Spine = ReadonlyArray<readonly [number, number, number]>;
type Disc = readonly [number, number, number, number]; // x, z, radius, floor height

export interface IslandDef {
  id: string;
  nameBn: string;
  nameEn: string;
  kind: IslandKind;
  /** polylines (x, z, radius): a single point = a round islet */
  paths: ReadonlyArray<Spine>;
  /** the shore is bent by up to +-wobble metres of noise */
  wobble: number;
  /** highest ground above sea (m) */
  peak: number;
  /** sand beach: width (m) and the height it reaches (m above the shore) */
  beachW: number;
  beachH: number;
  /** inland distance (m) at which the ground reaches its full height */
  coreW: number;
  /** kind 'cliff' only: horizontal width (m) of the sheer rock wall at the coast (default 26 m: a 190 m wall is about 82 degrees) */
  wallW?: number;
  /** width (m) of the underwater shelf round the island */
  shelf: number;
  /** shallow flats (tidal flats, lagoons): [x, z, r, floor] - the sea floor is RAISED to `floor` (m) there */
  shallows?: ReadonlyArray<Disc>;
  /** creeks cut through the land: polylines of [x, z], all `creekW` wide (m) */
  creeks?: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
  creekW?: number;
  /** lakes inside the island: [x, z, r, floor] - the LAND is lowered to `floor` there */
  lakes?: ReadonlyArray<Disc>;
}

/** An arc of a circle as a spine (angles in degrees, 0 = east, 90 = south since +z is south). */
function arc(cx: number, cz: number, R: number, a0: number, a1: number, n: number, rOf: (t: number) => number): Spine {
  const out: [number, number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = ((a0 + (a1 - a0) * t) * Math.PI) / 180;
    out.push([cx + R * Math.cos(a), cz + R * Math.sin(a), rOf(t)]);
  }
  return out;
}
const bump = (t: number, lo: number, hi: number): number => lo + (hi - lo) * Math.sin(Math.PI * t);

const RAW_ISLANDS: ReadonlyArray<IslandDef> = [
  {
    // Island 1: a long thin north-south island with a lighthouse spot at the north end
    id: 'island1', nameBn: 'দ্বীপ ১', nameEn: 'Island 1', kind: 'flat',
    paths: [[[-7700, 6300, 300], [-7580, 7150, 420], [-7350, 8000, 400], [-7450, 8900, 360], [-7250, 9800, 270]]],
    wobble: 110, peak: 6, beachW: 90, beachH: 1.1, coreW: 260, shelf: 520,
  },
  {
    // Island 2: the hilly island, a ridge of green hills with bays and headlands
    id: 'island2', nameBn: 'দ্বীপ ২', nameEn: 'Island 2', kind: 'hilly',
    paths: [[[-4900, 8000, 650], [-4000, 7750, 900], [-3100, 8200, 850], [-2400, 8950, 620], [-2300, 9500, 300]]],
    wobble: 260, peak: 62, beachW: 110, beachH: 1.3, coreW: 600, shelf: 700,
  },
  {
    // Island 3: a crescent of sand dunes with a shallow lagoon behind it
    id: 'island3', nameBn: 'দ্বীপ ৩', nameEn: 'Island 3', kind: 'dune',
    paths: [arc(-3300, 10300, 1450, 22, 158, 14, (t) => bump(t, 120, 210))],
    wobble: 55, peak: 5, beachW: 70, beachH: 1.0, coreW: 120, shelf: 430,
    shallows: [[-3300, 10900, 900, -0.9]],
  },
  {
    // Island 4: the big long lens-shaped island of the north-east, curving along the NE-SW axis, creeks cut into it
    id: 'island4', nameBn: 'দ্বীপ ৪', nameEn: 'Island 4', kind: 'flat',
    paths: [[[700, 9300, 330], [1700, 8700, 760], [2900, 8000, 1150], [4100, 7300, 1250], [5200, 6800, 950], [6100, 6450, 420]]],
    wobble: 190, peak: 7.5, beachW: 120, beachH: 1.2, coreW: 520, shelf: 650,
    creeks: [[[2100, 8750], [2500, 8300], [2700, 7900]], [[4600, 7000], [4300, 7500], [4350, 7850]], [[3400, 7150], [3300, 7600]]],
    creekW: 55,
  },
  {
    // Island 5: a broad flat delta island with creeks and mud flats
    id: 'island5', nameBn: 'দ্বীপ ৫', nameEn: 'Island 5', kind: 'mangrove',
    paths: [[[6900, 8350, 800], [7700, 8800, 950], [8350, 9350, 700]]],
    wobble: 230, peak: 4.5, beachW: 80, beachH: 0.9, coreW: 400, shelf: 600,
    shallows: [[7600, 9900, 500, -0.6]],
    creeks: [[[7200, 8000], [7500, 8600], [7650, 9000]], [[8300, 9000], [8000, 9100], [7800, 9300]]], creekW: 45,
  },
  {
    // Island 6: a round island of mangrove forest, low and green
    id: 'island6', nameBn: 'দ্বীপ ৬', nameEn: 'Island 6', kind: 'mangrove',
    paths: [[[-6350, 11200, 800], [-5600, 11500, 900]]],
    wobble: 170, peak: 4, beachW: 70, beachH: 0.9, coreW: 380, shelf: 560,
    creeks: [[[-6600, 11000], [-6200, 11300], [-5900, 11550]], [[-5300, 11100], [-5600, 11450]]], creekW: 40,
    shallows: [[-5800, 12250, 450, -0.5]],
  },
  {
    // Island 7: the only coral island, a long hook from the north-west to the south-east, narrow neck, a small islet at the tip
    id: 'island7', nameBn: 'দ্বীপ ৭', nameEn: 'Island 7', kind: 'coral',
    paths: [
      [[4400, 10900, 420], [4950, 11350, 400], [5450, 11800, 330], [5800, 12250, 210], [6050, 12650, 130], [6200, 13000, 105], [6350, 13350, 120]],
      [[6650, 13650, 170]], // small islet at the tip: separated by a shallow channel
    ],
    wobble: 80, peak: 7.5, beachW: 70, beachH: 1.3, coreW: 230, shelf: 520,
    shallows: [[6500, 13500, 260, -1.2]],
  },
  {
    // Island 8: a scatter of low sand islets on a shoal
    id: 'island8', nameBn: 'দ্বীপ ৮', nameEn: 'Island 8', kind: 'mangrove',
    paths: [[[800, 11500, 230]], [[1450, 11800, 160]], [[400, 12100, 130]], [[1100, 12250, 190]], [[1900, 11300, 110]], [[1700, 12400, 90]], [[100, 11300, 100]]],
    wobble: 60, peak: 2.2, beachW: 40, beachH: 0.9, coreW: 140, shelf: 420,
    shallows: [[1000, 11900, 1100, -3.2]],
  },
  {
    // Island 9: a coral atoll: a broken ring of reef islets round a shallow turquoise lagoon, one sand cay in the middle
    id: 'island9', nameBn: 'দ্বীপ ৯', nameEn: 'Island 9', kind: 'coral',
    paths: [
      arc(-1500, 12700, 950, -35, 70, 9, (t) => bump(t, 60, 120)),
      arc(-1500, 12700, 950, 100, 190, 8, (t) => bump(t, 55, 100)),
      arc(-1500, 12700, 950, 215, 320, 9, (t) => bump(t, 70, 125)),
      [[-1470, 12730, 130]],
    ],
    wobble: 40, peak: 2.4, beachW: 35, beachH: 0.9, coreW: 90, shelf: 480,
    shallows: [[-1500, 12700, 820, -4]],
  },
  {
    // Island 10: three sea stacks: steep rocks with cliffs
    id: 'island10', nameBn: 'দ্বীপ ১০', nameEn: 'Island 10', kind: 'rock',
    paths: [[[-300, 13800, 105]], [[-80, 13620, 70]], [[210, 13900, 85]]],
    wobble: 25, peak: 38, beachW: 12, beachH: 1.4, coreW: 55, shelf: 260,
  },
  {
    // Island 11: a low spit of sand and scrub
    id: 'island11', nameBn: 'দ্বীপ ১১', nameEn: 'Island 11', kind: 'dune',
    paths: [[[7450, 11000, 150], [7650, 11450, 190], [7900, 11950, 120]]],
    wobble: 50, peak: 4.5, beachW: 55, beachH: 1.0, coreW: 130, shelf: 400,
  },
  {
    // Island 12: a round island with a lagoon (a lake) in the middle
    id: 'island12', nameBn: 'দ্বীপ ১২', nameEn: 'Island 12', kind: 'flat',
    paths: [[[-8350, 13000, 520], [-7900, 13350, 560]]],
    wobble: 120, peak: 9, beachW: 80, beachH: 1.2, coreW: 330, shelf: 500,
    lakes: [[-8150, 13200, 230, -1.6]],
  },
  {
    // Island 13: three tiny sand chars (sand banks) in the middle of the sea
    id: 'island13', nameBn: 'দ্বীপ ১৩', nameEn: 'Island 13', kind: 'dune',
    paths: [[[-300, 8750, 120], [-150, 8950, 80]], [[2500, 10450, 130]], [[-2000, 10750, 110], [-1850, 10950, 80]]],
    wobble: 40, peak: 2.6, beachW: 40, beachH: 0.9, coreW: 90, shelf: 360,
  },
];

/**
 * LAYOUT (10 km x 10 km sea, x -5000..5000): the islands were first drawn for a 20 km wide sea. Each one is now scaled by LAYOUT_SCALE
 * and moved so its bounding-box centre sits at the given (x, z); island 13 (three tiny chars) is already written in final coordinates.
 */
const LAYOUT_SCALE = 0.6;
const LAYOUT: Readonly<Record<string, readonly [number, number]>> = {
  island1: [-3600, 7050],
  island4: [-500, 6900],
  island5: [3150, 7000],
  island2: [-2700, 9300],
  island3: [400, 9900],
  island8: [3000, 9300],
  island6: [-3400, 11700],
  island9: [-1000, 12100],
  island7: [3200, 12000],
  island11: [1400, 11800],
  island12: [-3300, 13700],
  island10: [-100, 14000],
};

function placeIsland(d: IslandDef): IslandDef {
  const at = LAYOUT[d.id];
  if (!at) return d;
  const s = LAYOUT_SCALE;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const grow = (x: number, z: number, r: number): void => {
    minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r);
    minZ = Math.min(minZ, z - r); maxZ = Math.max(maxZ, z + r);
  };
  for (const path of d.paths) for (const [x, z, r] of path) grow(x, z, r);
  for (const [x, z, r] of d.shallows ?? []) grow(x, z, r);
  const ocx = (minX + maxX) / 2, ocz = (minZ + maxZ) / 2;
  const X = (x: number): number => Math.round((x - ocx) * s + at[0]);
  const Z = (z: number): number => Math.round((z - ocz) * s + at[1]);
  return {
    ...d,
    paths: d.paths.map((pa) => pa.map(([x, z, r]) => [X(x), Z(z), Math.round(r * s)] as const)),
    wobble: d.wobble * s,
    coreW: d.coreW * s,
    shelf: d.shelf * s,
    shallows: d.shallows?.map(([x, z, r, f]) => [X(x), Z(z), Math.round(r * s), f] as const),
    creeks: d.creeks?.map((l) => l.map(([x, z]) => [X(x), Z(z)] as const)),
    creekW: d.creekW === undefined ? undefined : Math.max(30, d.creekW * s),
    lakes: d.lakes?.map(([x, z, r, f]) => [X(x), Z(z), Math.round(r * s), f] as const),
  };
}

export const SEA_ISLANDS: ReadonlyArray<IslandDef> = RAW_ISLANDS.map(placeIsland);

/** Where the shore sits in height (m above sea): the ground is a little above the water here, so the shoreline is where the ground falls under 0.6 m. */
const SHORE = 0.9;
const smoothstep = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};

interface Prepared {
  def: IslandDef;
  /** bounding circle (island + shelf), squared radius */
  bx: number;
  bz: number;
  r2: number;
  /** noise offsets, different per island */
  ox: number;
  oz: number;
}

function prepareIslands(defs: ReadonlyArray<IslandDef>, seedShift: number): Prepared[] {
  return defs.map((def, k) => {
  const i = k + seedShift;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const grow = def.wobble + def.shelf + 60;
  for (const path of def.paths) for (const [x, z, r] of path) {
    minX = Math.min(minX, x - r - grow);
    maxX = Math.max(maxX, x + r + grow);
    minZ = Math.min(minZ, z - r - grow);
    maxZ = Math.max(maxZ, z + r + grow);
  }
  for (const [x, z, r] of def.shallows ?? []) {
    minX = Math.min(minX, x - r - 80);
    maxX = Math.max(maxX, x + r + 80);
    minZ = Math.min(minZ, z - r - 80);
    maxZ = Math.max(maxZ, z + r + 80);
  }
  const bx = (minX + maxX) / 2;
  const bz = (minZ + maxZ) / 2;
  const R = Math.hypot(maxX - minX, maxZ - minZ) / 2;
  return { def, bx, bz, r2: R * R, ox: 37.1 * (i + 1), oz: -21.7 * (i + 3) };
  });
}

const PREPARED: Prepared[] = prepareIslands(SEA_ISLANDS, 0);

/** Quick test: could this point be near any island? (used to skip all the work over open sea) */
export function nearSeaIslands(x: number, z: number): boolean {
  if (z < 5500) return false;
  for (const p of PREPARED) {
    const dx = x - p.bx, dz = z - p.bz;
    if (dx * dx + dz * dz <= p.r2) return true;
  }
  return false;
}

/** distance from (x, z) to the segment A-B minus the radius there (negative inside) */
function capsule(x: number, z: number, a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const abx = b[0] - a[0], abz = b[1] - a[1];
  const l2 = abx * abx + abz * abz;
  let t = l2 > 1e-6 ? ((x - a[0]) * abx + (z - a[1]) * abz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const px = a[0] + abx * t, pz = a[1] + abz * t;
  return Math.hypot(x - px, z - pz) - (a[2] + (b[2] - a[2]) * t);
}

function creekDist(x: number, z: number, line: ReadonlyArray<readonly [number, number]>): number {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i];
    const [bx, bz] = line[i + 1];
    const abx = bx - ax, abz = bz - az;
    const l2 = abx * abx + abz * abz;
    let t = l2 > 1e-6 ? ((x - ax) * abx + (z - az) * abz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    best = Math.min(best, Math.hypot(x - (ax + abx * t), z - (az + abz * t)));
  }
  return best;
}

/** kind 'cliff': one or two smooth gaussian hills along the spine (35 % and 70 % of the way), height `rel` (peak minus wall height) */
function cliffBumps(p: Prepared, x: number, z: number, rel: number): number {
  const path = p.def.paths[0];
  const a = path[0], b = path[path.length - 1];
  const sig = Math.max(260, Math.min(a[2], b[2]) * 0.55);
  let v = 0;
  for (const t of [0.35, 0.7]) {
    const bx = a[0] + (b[0] - a[0]) * t, bz = a[1] + (b[1] - a[1]) * t;
    const r2 = ((x - bx) * (x - bx) + (z - bz) * (z - bz)) / (sig * sig);
    v = Math.max(v, rel * (t < 0.5 ? 1 : 0.75) * Math.exp(-r2 * 0.5));
  }
  return v;
}

function evalIsland(noise: Noise2D, p: Prepared, x: number, z: number, h: number): number {
  const d = p.def;
  const lx = x - p.bx, lz = z - p.bz;

  // shallow flats (tidal flats, lagoons) raise the sea floor
  if (d.shallows) {
    for (const [sx, sz, sr, floor] of d.shallows) {
      const dd = Math.hypot(x - sx, z - sz);
      if (dd >= sr) continue;
      const w = 1 - smoothstep(sr * 0.5, sr, dd);
      h = Math.max(h, h + (floor - h) * w);
    }
  }

  // signed distance to the shore (m): union of the capsules along the spines, bent by coast noise
  let sd = Infinity;
  for (const path of d.paths) {
    if (path.length === 1) sd = Math.min(sd, Math.hypot(x - path[0][0], z - path[0][1]) - path[0][2]);
    else for (let i = 0; i < path.length - 1; i++) sd = Math.min(sd, capsule(x, z, path[i], path[i + 1]));
  }
  if (sd > d.shelf) return h;
  const w = noise.fbm(lx * 0.0024 + p.ox, lz * 0.0024 + p.oz, 3) * 0.7 + noise.fbm(lx * 0.012 - p.oz, lz * 0.012 + p.ox, 2) * 0.3;
  sd -= w * d.wobble;

  if (sd > 0) {
    // underwater shelf: from the shore down to the natural sea floor (it only ever RAISES the floor)
    if (sd >= d.shelf) return h;
    const k = smoothstep(0, d.shelf, sd);
    return Math.max(h, SHORE + (Math.min(h, -2) - SHORE) * Math.pow(k, d.kind === 'cliff' ? 0.7 : 2.6)); // gentle at the shore, steeper further out (a cliff plunges straight into deep water)
  }

  // land
  const s = -sd; // inland distance (m)
  if (d.kind === 'cliff') {
    // REAL ROCK MOUNTAIN (limestone sea cliff): a sheer wall rises straight out of the sea (wallW m wide), the lip of the wall wavers along the coast,
    // behind it the top is a GENTLY ROLLING plateau (S6-2b: walkable, < 20 deg) with one or two smooth hills up to `peak`. No beach, no creeks:
    // the foot of the wall is in deep water (see the shelf above).
    const wallW = d.wallW ?? 26;
    const edgeH = d.peak * 0.8;
    const rel = d.peak - edgeH;
    const wall = smoothstep(0, wallW, s);
    const lipFade = 1 - smoothstep(wallW, wallW + 220, s); // the lip noise dies out inland (it was the source of the steep, broken top)
    const lip = edgeH * (0.94 + 0.06 * noise.fbm(x * 0.012 + p.ox, z * 0.012 - p.oz, 2) * (0.35 + 0.65 * lipFade));
    const plateau = smoothstep(wallW, wallW + 260, s);
    const roll = 0.5 + 0.5 * noise.fbm(lx * 0.0011 + p.ox, lz * 0.0011 + p.oz, 3); // 0..1, long wavelength, soft (no ridged noise)
    const top = roll * rel * 0.22 + cliffBumps(p, x, z, rel);
    const ledge = noise.fbm(x * 0.06, z * 0.06, 2) * 3.5 * wall * (1 - smoothstep(wallW, wallW + 40, s)); // small ledges and grooves on the wall only
    return Math.max(h, SHORE + (lip - SHORE) * Math.pow(wall, 0.55) + plateau * top + ledge);
  }
  const beach = smoothstep(0, d.beachW, s);
  const core = smoothstep(d.beachW * 0.45, d.coreW, s);
  let hill: number;
  switch (d.kind) {
    case 'hilly': hill = 0.16 + 0.84 * Math.pow(noise.ridged(lx * 0.0031 + p.ox, lz * 0.0031 + p.oz, 4), 1.1); break;
    case 'dune': hill = 0.35 + 0.65 * (0.5 + 0.5 * noise.fbm(lx * 0.012 + p.ox, lz * 0.012 + p.oz, 3)); break;
    case 'rock': hill = 0.55 + 0.45 * noise.ridged(lx * 0.02 + p.ox, lz * 0.02 + p.oz, 3); break;
    case 'coral': hill = 0.3 + 0.7 * (0.5 + 0.5 * noise.fbm(lx * 0.01 + p.ox, lz * 0.01 + p.oz, 3)); break;
    case 'mangrove': hill = 0.25 + 0.75 * (0.5 + 0.5 * noise.fbm(lx * 0.0045 + p.ox, lz * 0.0045 + p.oz, 3)); break;
    default: hill = 0.45 + 0.55 * (0.5 + 0.5 * noise.fbm(lx * 0.0035 + p.ox, lz * 0.0035 + p.oz, 4)); break;
  }
  const detail = noise.fbm(x * 0.013, z * 0.013, 3) * (d.kind === 'rock' ? 2.2 : 1.1) * smoothstep(0.0, 60, s);
  let hl = SHORE + d.beachH * beach + (d.peak - SHORE - d.beachH) * Math.pow(core, d.kind === 'rock' ? 0.7 : 1.25) * hill + detail;

  // creeks and lakes cut into the land
  if (d.creeks && d.creekW) {
    for (const line of d.creeks) {
      const cd = creekDist(x, z, line);
      if (cd < d.creekW * 1.3) hl = Math.min(hl, hl + (-1.6 - hl) * (1 - smoothstep(d.creekW * 0.35, d.creekW * 1.3, cd)));
    }
  }
  if (d.lakes) {
    for (const [kx, kz, kr, floor] of d.lakes) {
      const dd = Math.hypot(x - kx, z - kz);
      if (dd < kr * 1.25) hl = Math.min(hl, hl + (floor - hl) * (1 - smoothstep(kr * 0.55, kr * 1.25, dd)));
    }
  }
  return Math.max(h, hl);
}

/** Ground height with the south-sea islands added; `h` is the natural sea floor here (returned unchanged far from every island). */
export function seaIslandsHeight(noise: Noise2D, x: number, z: number, h: number): number {
  if (z < 5500) return h;
  for (const p of PREPARED) {
    const dx = x - p.bx, dz = z - p.bz;
    if (dx * dx + dz * dz > p.r2) continue;
    h = evalIsland(noise, p, x, z, h);
  }
  return h;
}

/**
 * The natural sea floor of the SOUTH SEA (z > 5200): deeper towards the south, slow undulation and a few shallow banks (sand shoals, 8-20 m deep).
 * `floor` is the floor the old coast code gives (about -90 m). Over the old 10 km square (z < 5200) it is returned unchanged.
 */
export function southSeaFloor(noise: Noise2D, x: number, z: number, floor: number): number {
  const w = smoothstep(5200, 6200, z);
  if (w <= 0) return floor;
  let f = floor - 45 * smoothstep(7500, 14500, z) + 7 * noise.fbm(x * 0.0004 + 12.3, z * 0.0004 - 8.1, 3);
  const bank = smoothstep(0.3, 0.5, noise.fbm(x * 0.0007 + 50.2, z * 0.0007 - 30.7, 3));
  f += (-14 - f) * bank * 0.9;
  return floor + (f - floor) * w;
}

/**
 * SEA ALL ISLANDS (S5-3, SeaAllIslands.ts): the islands of the NEW sea. Same island code as above, no z guard, own noise offsets (index + 100).
 * Called after the new sea floor is laid (TerrainGenerator.applySeaAllIslands), so they stand on the seabed of S5-2.
 */
export const SEA_ALL_ISLANDS: ReadonlyArray<IslandDef> = SEA_ALL_ISLAND_DEFS;
const PREPARED_ALL: Prepared[] = prepareIslands(SEA_ALL_ISLANDS, 100);

export function nearSeaAllIslands(x: number, z: number): boolean {
  for (const p of PREPARED_ALL) {
    const dx = x - p.bx, dz = z - p.bz;
    if (dx * dx + dz * dz <= p.r2) return true;
  }
  return false;
}

export function seaAllIslandsHeight(noise: Noise2D, x: number, z: number, h: number): number {
  for (const p of PREPARED_ALL) {
    const dx = x - p.bx, dz = z - p.bz;
    if (dx * dx + dz * dz > p.r2) continue;
    h = evalIsland(noise, p, x, z, h);
  }
  return h;
}

/** Test helper: the ids of the new islands that change the height at (x, z) (over a given sea floor `h`). */
export function seaAllIslandIdsAt(noise: Noise2D, x: number, z: number, h: number): string[] {
  const ids: string[] = [];
  for (const p of PREPARED_ALL) {
    const dx = x - p.bx, dz = z - p.bz;
    if (dx * dx + dz * dz > p.r2) continue;
    if (evalIsland(noise, p, x, z, h) !== h) ids.push(p.def.id);
  }
  return ids;
}

/**
 * Which island's bounding circle (island + shelf) holds this point? null = open sea. Used by the wildlife (src/animals): the circle only says "an island is near",
 * the animals still check the real ground (dry, gentle) themselves. If two circles overlap the island whose centre is nearer wins. Old Island 1..13 + new Island 14 ... 29.
 */
export function seaIslandDefAt(x: number, z: number): IslandDef | null {
  let best: IslandDef | null = null;
  let bd = Infinity;
  const test = (p: Prepared): void => {
    const dx = x - p.bx, dz = z - p.bz;
    if (dx * dx + dz * dz > p.r2) return;
    // the nearest SHORE wins (not the nearest centre: a long island's centre can be far from its own coast)
    let sd = Infinity;
    for (const path of p.def.paths) {
      if (path.length === 1) sd = Math.min(sd, Math.hypot(x - path[0][0], z - path[0][1]) - path[0][2]);
      else for (let i = 0; i < path.length - 1; i++) sd = Math.min(sd, capsule(x, z, path[i], path[i + 1]));
    }
    if (sd < bd) { bd = sd; best = p.def; }
  };
  if (z >= 5500) for (const p of PREPARED) test(p);
  for (const p of PREPARED_ALL) test(p);
  return best;
}
