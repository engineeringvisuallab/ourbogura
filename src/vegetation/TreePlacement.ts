import { onOsmRoad } from '../bogura/OsmRoads';
import { nearFleet } from '../bogura/Fleet';
import { townBuiltAt } from '../bogura/town/TownBlock';
import { Land, landAt, landBlocked, onHouse } from '../bogura/land/Land';
import { boguraGreenCharLand, boguraWaterAt, makeWaterHit, type WaterHit } from '../bogura/water/BoguraWater';
import { roadsideTrees } from '../bogura/RoadsideTrees';
import { railKeepClear } from '../bogura/RailRoute';
import { inPark, parkTreesInChunk } from '../park/CentralPark';
import { hkLoopTrees, inHkGarden, inHkInfield } from '../roads/ring/HkInfieldData';
import { hkFrame, hkRamps } from '../roads/ring/HkRamps';
import { Config } from '../core/Config';
import type { CityPlan } from '../city/CityPlan';
import type { TerrainGenerator } from '../terrain/TerrainGenerator';
import { Noise2D } from '../terrain/Noise';
import type { TerrainSample } from '../terrain/Lakes';
import { chunkOriginX, chunkOriginZ } from '../world/WorldGrid';
import { hash2D, mulberry32 } from '../world/Seed';
import { placementContains } from '../buildings/Placements';
import { farmCovers } from '../farm/FarmFields';
import { farmAreaAt } from '../farm/FarmAreas';
import { streetTreesInChunk } from '../roads/Roadside';
import { plotTreesInChunk } from './PlotTrees';
import { TREE_KIND_COUNT, TREE_STRIDE, TREE_TRUNK, TreeKind, isGum, type TreeChunkData } from './TreeTypes';
import { homesteadFactor } from './Homesteads';
import { WORLD_REGIONS } from '../city/WorldRegions';

/**
 * STAGE 7 (step 1): where do forest trees stand?  Pure function of (seed, chunk): runs in the chunk worker.
 *
 * - The world is cut into a fixed grid of `cellSize` metres (global, NOT per chunk and NOT per LOD), every cell has its
 *   own random stream. So a tree is always at the same place, whatever chunk or LOD asks for it.
 * - A smooth noise field makes forests (patches) with a few scattered trees in between.
 * - Big forest trees (sal, segun, koroi, bot, shimul) grow in the heart of a forest, by height (lowland: koroi / banyan too, hills: sal, segun, shimul).
 * - Villages: coconut, date, palmyra palms and banana clumps stand around rural houses (Homesteads.ts) and on pond / lake / river banks (`homeTree`).
 * - On a slope the foot of a tree is lowered by slope x trunk radius, so the downhill side of a thick trunk never floats.
 * - A tree is dropped when it would stand in water, on a beach, on a steep slope, near a road / junction pad, above the
 *   tree line or inside a planned city area (except green / recreation zones, see Config.vegetation.cityZoneChance).
 */

const V = Config.vegetation;
const B = V.bamboo;
const D = V.dense;
const SPOTS = V.jungleSpots;
/** The forest districts of the world map: the dense jungle (ghono bon) grows here. */
const FOREST_REGIONS = WORLD_REGIONS.filter((r) => r.kind === 'forest');

/** One placed tree (world coordinates; y = foot height). */
type PlacedTree = { kind: number; x: number; y: number; z: number; scale: number; yaw: number; tint: number };

const smooth = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};

/** Which big forest tree grows at height `h` (m)? Lowland forest: all five (koroi and banyan are wide: at most one per 3 x 3 cells); hills: sal, segun, shimul; high hills mostly sal. */
function bigKind(h: number, u: number, gi: number, gj: number): number {
  // GUM (eucalyptus): about about 2 in 5 big trees, picked from a second hash of `u` so the other species keep their order
  if ((u * 7.31) % 1 < 0.42) return (u * 13.7) % 1 < 0.5 ? TreeKind.gum : TreeKind.gum2;
  const wideOk = (((gi % 3) + 3) % 3 === 0) && (((gj % 3) + 3) % 3 === 0);
  if (h < 25) {
    if (u < 0.26) return wideOk ? TreeKind.koroi : TreeKind.segun;
    if (u < 0.38) return wideOk ? TreeKind.bot : TreeKind.sal;
    if (u < 0.62) return TreeKind.segun;
    if (u < 0.78) return TreeKind.shimul;
    return TreeKind.sal;
  }
  if (h < 90) {
    if (u < 0.42) return TreeKind.sal;
    if (u < 0.7) return TreeKind.segun;
    if (u < 0.9) return TreeKind.shimul;
    return wideOk ? TreeKind.koroi : TreeKind.sal;
  }
  if (u < 0.55) return TreeKind.sal;
  if (u < 0.8) return TreeKind.shimul;
  return TreeKind.segun;
}

/** Reusable per-worker state (noise tables are built once). */
export class TreePlacer {
  private forestNoise: Noise2D;
  private kindNoise: Noise2D;
  private bambooNoise: Noise2D;
  private denseNoise: Noise2D;
  private sample: TerrainSample;
  private sx: TerrainSample;
  private sz: TerrainSample;
  private mask = new Float32Array(2);
  private tanMax = Math.tan((V.maxSlopeDeg * Math.PI) / 180);
  /** Quality preset: chance multiplier (1 = the full forest). The same roll is used, so a lower value only removes trees, never moves them. */
  mul = 1;

  constructor(private gen: TerrainGenerator, private plan: CityPlan, private seed: number) {
    this.forestNoise = new Noise2D((seed ^ 0x7e3d1a5b) >>> 0);
    this.kindNoise = new Noise2D((seed ^ 0x2c9f4e67) >>> 0);
    this.bambooNoise = new Noise2D((seed ^ 0x51b0a3d9) >>> 0);
    this.denseNoise = new Noise2D((seed ^ 0x6d1e5c27) >>> 0);
    this.sample = gen.makeSample();
    this.sx = gen.makeSample();
    this.sz = gen.makeSample();
    this.sw = gen.makeSample();
  }

  /** Forest density 0..1 at a point (before terrain tests): the forest patches; in the dense jungle (ghono bon) it is pushed to 1. */
  forestAt(x: number, z: number): number {
    const f = this.forestBase(x, z);
    const dz = this.denseAt(x, z);
    return dz > 0 ? f + (1 - f) * dz : f;
  }

  /** The forest patches alone (noise). */
  private forestBase(x: number, z: number): number {
    const k = 1 / V.forestScale;
    const n = this.forestNoise.fbm(x * k, z * k, 3) + this.forestNoise.noise(x / 55, z / 55) * 0.12;
    return Config.bogura.enabled ? smooth(0.12, 0.34, n) : smooth(-0.12, 0.3, n); // OUR BOGURA: open crop land, trees in village groves (bari) only
  }

  /**
   * DENSE FOREST (ghono bon) 0..1 at a point: 1 deep inside a forest district of the world map, fading out over `dense.fade` m towards its edge
   * (the edge is made ragged by noise, so it is not a straight line). 0 everywhere else (cheap: 4 rectangle tests, noise only near a district).
   */
  denseAt(x: number, z: number): number {
    if (Config.bogura.enabled) return 0; // OUR BOGURA: no jungle
    let best = -1e9;
    for (const r of FOREST_REGIONS) {
      const d = Math.min(x - r.minX, r.maxX - x, z - r.minZ, r.maxZ - z); // > 0 inside, < 0 outside
      if (d > best) best = d;
    }
    let out = 0;
    if (best >= -D.fade * 0.9) {
      const d = best + this.denseNoise.noise(x / 110, z / 110) * D.fade * 0.45;
      out = smooth(-D.fade * 0.4, D.fade, d);
    }
    // extra round jungle spots (Config.vegetation.jungleSpots): the same ragged-edge maths, d = r - distance to the centre
    for (const sp of SPOTS) {
      const dist = Math.hypot(x - sp.x, z - sp.z);
      if (dist > sp.r + sp.fade * 0.9) continue;
      const d = sp.r - dist + this.denseNoise.noise(x / 110, z / 110) * sp.fade * 0.45;
      const v = smooth(-sp.fade * 0.4, sp.fade, d);
      if (v > out) out = v;
    }
    return out;
  }

  /** BAMBOO GROVE density 0..1 (patches of the noise field, see Config.vegetation.bamboo). */
  private bambooAt(x: number, z: number): number {
    return smooth(B.from, B.full, this.bambooNoise.fbm(x / B.scale, z / B.scale, 2));
  }

  /** Which global cell, and where is its chunk: the same maths as cellTree. */
  private cellOf(gi: number, gj: number): { ox: number; oz: number; i: number; j: number } {
    const perSide = Math.round(Config.world.chunkSize / V.cellSize);
    const cx = Math.floor(gi / perSide);
    const cz = Math.floor(gj / perSide);
    return { ox: chunkOriginX(cx), oz: chunkOriginZ(cz), i: gi - cx * perSide, j: gj - cz * perSide };
  }

  /** 0..1 multiplier from city plans: 1 far from cities, 0 in built-up areas, `cityZoneChance` in green zones. */
  cityFactor(x: number, z: number): number {
    const sites = this.gen.sites;
    for (let i = 0; i < sites.length; i++) {
      const d = Math.hypot(x - sites[i].x, z - sites[i].z);
      const R = this.plan.maxRadius(i);
      if (d >= R + V.cityFadeOut) continue;
      if (d >= R) return smooth(R, R + V.cityFadeOut, d);
      const area = this.plan.areaAt(x, z);
      return area ? V.cityZoneChance[area.kind] ?? 0 : 0;
    }
    return 1;
  }

  /** HK-fix4: the 4 loop ramps of the Hatikamrul interchange are NOT roads of the network (no road mask), so trees grew on them: their centre line as segments (built once, null = off / no node). */
  private hkLoopSegs: Float64Array | null | undefined;
  private nearHkLoop(x: number, z: number): boolean {
    if (this.hkLoopSegs === undefined) {
      this.hkLoopSegs = null;
      if (Config.roads.hatikamrul.enabled) {
        const f = hkFrame(this.gen.roads);
        if (f) {
          const a: number[] = [];
          for (const rp of hkRamps(f)) for (let i = 0; i + 1 < rp.xs.length; i++) a.push(rp.xs[i], rp.zs[i], rp.xs[i + 1], rp.zs[i + 1]);
          this.hkLoopSegs = Float64Array.from(a);
        }
      }
    }
    const S = this.hkLoopSegs;
    if (!S) return false;
    const lim = 4.2 + V.roadClear + 1;   // loop half width + the tree clearance of the roads + 1 m
    for (let i = 0; i < S.length; i += 4) {
      const ax = S[i], az = S[i + 1], bx = S[i + 2] - ax, bz = S[i + 3] - az;
      if (x < Math.min(ax, ax + bx) - lim || x > Math.max(ax, ax + bx) + lim || z < Math.min(az, az + bz) - lim || z > Math.max(az, az + bz) + lim) continue;
      const l2 = bx * bx + bz * bz || 1, t = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / l2));
      if (Math.hypot(x - ax - bx * t, z - az - bz * t) < lim) return true;
    }
    return false;
  }

  /** OUR BOGURA: the EVCity places at their real Bogura spots (airports, army camp, mall, library, thana): no trees on them. */
  private onEvcPlace(x: number, z: number): boolean {
    const g = this.gen;
    return g.airport.contains(x, z, 6) || g.airportSea.contains(x, z, 6) || g.army.contains(x, z, 4) || g.mall.contains(x, z, 4) || g.library.contains(x, z, 3) || g.protoBuilding.contains(x, z, 3);
  }

  private nearRoad(x: number, z: number): boolean {
    if (Config.bogura.enabled) return onOsmRoad(x, z, 2.5) || nearFleet(x, z) || landBlocked(x, z) || townBuiltAt(x, z, 2) || this.onEvcPlace(x, z) || railKeepClear(x, z); // OUR BOGURA (+ railway bed / stations): the OSM roads + the real areas + the town buildings + the EVCity places
    // STAGE 12: nothing grows in the railway corridor (embankment / cutting slopes, viaduct footprint, railway land)
    if (this.gen.railForm.inCorridor(x, z, 3)) return true;
    if (inPark(x, z, 1)) return true; // the Central station park has its own planted trees (parkTreesInChunk)
    if (inHkGarden(x, z, 1)) return true; // STEP HK-10c: the HK pond gardens have their own planted trees (below)
    if (inHkInfield(x, z, 1)) return true; // STEP HK-10d: the whole infield of the four HK loops is planted by hkLoopTrees (no random jungle tree)
    if (this.nearHkLoop(x, z)) return true; // HK-fix4: no tree on the loop ramps
    if (this.gen.portForm.inFootprint(x, z, 4)) return true; // STAGE 14: sea port
    if (this.gen.airport.contains(x, z, 4)) return true; // airport pad
    if (this.gen.airportSea.contains(x, z, 4)) return true; // sea airport pad + causeway
    if (this.gen.army.contains(x, z, 4)) return true; // army camp
    if (this.gen.mall.contains(x, z, 4)) return true; // City Mall plot
    if (this.gen.library.contains(x, z, 4)) return true; // City Library plot
    if (this.gen.protoBuilding.contains(x, z, 4)) return true; // prototype building plot
    if (placementContains(x, z, 4)) return true; // placed buildings
    if (farmCovers(x, z, 3)) return true; // crop fields
    if (farmAreaAt(x, z, V.farmTreeClear)) return true; // 2026-11-23: the whole agriculture area (circle) is tree-free
    const r = this.gen.roads;
    const m = this.mask;
    const c = V.roadClear;
    r.vegMaskAt(x, z, 1, m);
    if (m[1] > 0.01) return true;
    r.vegMaskAt(x + c, z, 1, m);
    if (m[1] > 0.01) return true;
    r.vegMaskAt(x - c, z, 1, m);
    if (m[1] > 0.01) return true;
    r.vegMaskAt(x, z + c, 1, m);
    if (m[1] > 0.01) return true;
    r.vegMaskAt(x, z - c, 1, m);
    return m[1] > 0.01;
  }

  /** Road ground only (road + kerb + junction pad, J1 pad / lane zones, with the tree clearance around it). Plot garden trees use it: they are fixed data and know nothing of roads. */
  private onRoadGround(x: number, z: number): boolean {
    const r = this.gen.roads;
    const m = this.mask;
    const c = V.roadClear;
    r.vegMaskAt(x, z, 1, m);
    if (m[1] > 0.01) return true;
    r.vegMaskAt(x + c, z, 1, m);
    if (m[1] > 0.01) return true;
    r.vegMaskAt(x - c, z, 1, m);
    if (m[1] > 0.01) return true;
    r.vegMaskAt(x, z + c, 1, m);
    if (m[1] > 0.01) return true;
    r.vegMaskAt(x, z - c, 1, m);
    return m[1] > 0.01;
  }

  /** The random numbers of the cell being built (one stream per cell; older values first, so no tree position ever moves when a draw is added at the end). */
  private rr = { roll: 0, jx: 0, jz: 0, rScale: 0, rYaw: 0, rTint: 0, rKind: 0, rVar: 0, rBig: 0, rHome: 0, rHx: 0, rHz: 0, rHKind: 0, rHScale: 0, rHYaw: 0 };
  private sw: TerrainSample;

  /**
   * The tree of ONE global cell (gi, gj) of the `cellSize` grid, or null. All the logic of `place` lives here, so `place` (per chunk) and
   * `treesInRect` (per area, used by the grass placer for the clumps at tree bases) can never disagree about where a tree stands.
   * A forest tree wins; a cell without one may still get a village tree (homestead / bank palm, `homeTree`).
   */
  private cellTree(gi: number, gj: number): { kind: number; x: number; y: number; z: number; scale: number; yaw: number; tint: number } | null {
    const S = Config.world.chunkSize;
    const cell = V.cellSize;
    const perSide = Math.round(S / cell);
    const cx = Math.floor(gi / perSide);
    const cz = Math.floor(gj / perSide);
    const i = gi - cx * perSide;
    const j = gj - cz * perSide;
    const ox = chunkOriginX(cx);
    const oz = chunkOriginZ(cz);
    const rng = mulberry32(hash2D(this.seed ^ 0x5eed7, gi, gj));
    const R = this.rr;
    R.roll = rng();
    R.jx = rng();
    R.jz = rng();
    R.rScale = rng();
    R.rYaw = rng();
    R.rTint = rng();
    R.rKind = rng();
    R.rVar = rng(); // which broadleaf shape (drawn last of the old values, so every older value - and every tree position - stays the same)
    R.rBig = rng(); // big forest tree or not
    R.rHome = rng(); // village trees: chance roll, position, kind, size, yaw
    R.rHx = rng();
    R.rHz = rng();
    R.rHKind = rng();
    R.rHScale = rng();
    R.rHYaw = rng();
    return this.thinSmall(this.bambooTree(gi, gj, ox, oz, i, j) ?? this.forestTree(gi, gj, ox, oz, i, j) ?? this.homeTree(ox, oz, i, j));
  }

  /** Foot height of a tree: the ground minus the sink, and on a slope a bit more for thick trunks (slope = rise / run). */
  private footY(h: number, slope: number, kind: number, scale: number): number {
    if (kind === TreeKind.leafLitter) return h + 0.02; // lies on the ground, never sunk like a trunk
    if (kind === TreeKind.deadLog) return h - 0.05 - Math.min(0.5, slope * 2 * scale); // a fallen tree: a little in the ground, more on a slope (it lies across, so the low side must not float)
    return h - V.sink - Math.min(1.4, slope * TREE_TRUNK[kind].r * scale);
  }

  private forestTree(gi: number, gj: number, ox: number, oz: number, i: number, j: number): { kind: number; x: number; y: number; z: number; scale: number; yaw: number; tint: number } | null {
    const cell = V.cellSize;
    const s = this.sample;
    const { roll, jx, jz, rScale, rYaw, rTint, rKind, rVar, rBig } = this.rr;
    const x = ox + (i + jx) * cell;
    const z = oz + (j + jz) * cell;

    // 1. cheap chance test first (noise only): most cells stop here
    const dz = this.denseAt(x, z); // dense jungle (ghono bon) 0..1
    const f0 = this.forestBase(x, z);
    const f = dz > 0 ? f0 + (1 - f0) * dz : f0;
    const base = V.scatterChance + (V.forestChance - V.scatterChance) * f;
    let chance = (dz > 0 ? base + (D.chance - base) * dz : base) * this.mul;
    // OUR BOGURA real land (satellite patch): a tree in nearly every cell of the tree class, none on fields / ponds / yards
    const lc = Config.bogura.enabled ? landAt(x, z) : -1;
    if (lc > 0) chance = lc === Land.Tree ? 0.95 * this.mul : lc === Land.Built ? 0.12 * this.mul : 0;
    if (roll >= chance) return null;

    // 2. terrain tests
    this.gen.sample(x, z, s);
    const h = s.h;
    if (h < V.seaMargin) return null;
    if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) return null;
    const line = 1 - smooth(V.treeLineStart, V.treeLineEnd, h);
    if (line <= 0) return null;

    // slope from two neighbours 2 m away
    this.gen.sample(x + 2, z, this.sx);
    this.gen.sample(x, z + 2, this.sz);
    const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
    if (slope > this.tanMax) return null;
    const slopeFactor = 1 - smooth(this.tanMax * 0.6, this.tanMax, slope);

    // 3. fade by tree line, slope and city plan: re-use the same roll so the tree set only ever shrinks
    const cf = this.cityFactor(x, z);
    chance *= line * slopeFactor * cf;
    if (roll >= chance) return null;
    if (this.nearRoad(x, z)) return null;

    // 4. which tree?
    let kind: number = TreeKind.broadleaf;
    const pineChance = V.pineMax * smooth(V.pineFrom, V.pineFull, h);
    const palmChance = h < V.palmBelow ? 0.45 * smooth(-0.1, 0.35, this.kindNoise.fbm(x / 260 + 40, z / 260, 2)) : 0;
    // BIG forest trees only in the heart of a forest and on ground that is not too steep (their trunks and buttresses need room)
    const bigChance = (V.bigTreeChance + (D.bigChance - V.bigTreeChance) * dz) * smooth(0.25, 0.75, f) * (1 - pineChance) * (1 - smooth(this.tanMax * 0.45, this.tanMax * 0.75, slope));
    if (rKind < pineChance) kind = TreeKind.pine;
    else if (rKind > 1 - palmChance) kind = TreeKind.palm;
    else if (rBig < bigChance) kind = bigKind(h, rVar, gi, gj);
    else if (cf < 0.999 && h < 150 && rVar < 0.14) kind = TreeKind.krishnachura; // parks and green zones of the city: the flowering umbrella tree
    else if (h > V.hill.from && (rVar * 53) % 1 < V.hill.debdaru) kind = TreeKind.debdaru; // HILLS: a tall slim evergreen among the broadleaf trees (the hills were nearly all one kind)
    else kind = rVar < 0.3 ? TreeKind.broadleaf : rVar < 0.58 ? TreeKind.oak : rVar < 0.82 ? TreeKind.vase : TreeKind.slender;

    // REAL FOREST SIZES: many young / small trees, a fair number of middle-aged ones, a few old giants (skewed, not uniform).
    // The big species are given as mature trees (scale 1 = 20-30 m): a narrow range, so a banyan never becomes 60 m tall.
    const big = (kind >= TreeKind.sal && kind <= TreeKind.shimul) || isGum(kind);
    const wide = kind === TreeKind.koroi || kind === TreeKind.bot;
    const giant = 1 + 0.4 * dz; // deep jungle: the canopy giants grow up to 40 % taller (35-45 m)
    const scale0 = big
      ? (V.bigTreeScale[0] + (V.bigTreeScale[1] - (wide ? 0.15 : 0) - V.bigTreeScale[0]) * rScale ** 1.2) * giant
      : kind === TreeKind.krishnachura ? 1.0 + 0.45 * rScale
      // 2026-11-21: NO SMALL TREES: the smallest of every kind was ~0.35-0.6 (4-6 m); now the floor is 0.8-1.1 (palm 1.1) and the top end stays about the same
      : kind === TreeKind.palm ? 1.1 + 0.85 * rScale ** 1.3 : kind === TreeKind.pine ? 0.95 + 0.8 * rScale ** 1.3 : kind === TreeKind.slender ? 0.9 + 1.2 * rScale ** 1.4 : 0.85 + 1.4 * rScale ** 1.6;
    // 2026-11-20: trees OUTSIDE the dense jungle are bigger (`treeSizeOutside`, the big species `treeSizeOutsideBig`); the jungle (dz = 1) keeps its size, the edge blends
    let scale = scale0 * (1 + ((big ? V.treeSizeOutsideBig : V.treeSizeOutside) - 1) * (1 - dz));
    // MEGA TREES (2026-11-23): here and there a big forest species is an old giant - the SAME model scaled up (trunk and crown together), so it is thick and tall like a real
    // jungle emergent. More of them inside noise patches (`mega.patchScale` m), a few anywhere. Own random stream: no other tree changes.
    if (big && V.mega.chance > 0) {
      const inPatch = this.kindNoise.fbm(x / V.mega.patchScale + 11, z / V.mega.patchScale - 7, 2) > V.mega.patchFrom;
      const mr = mulberry32(hash2D(this.seed ^ 0x6e9a1, gi, gj));
      if (mr() < (inPatch ? V.mega.patchChance : V.mega.chance) * this.mul && slope < this.tanMax * 0.5) scale = V.mega.scale[0] + (V.mega.scale[1] - V.mega.scale[0]) * mr();
    }
    return { kind, x, y: this.footY(h, slope, kind, scale), z, scale, yaw: rYaw * Math.PI * 2, tint: (0.86 + rTint * 0.3) * (1 - 0.12 * dz) };
  }

  /**
   * VILLAGE trees of a cell that has no forest tree: next to a rural house (Homesteads.ts) coconut / banana / date / palmyra palms and some shade
   * trees; on low land beside water (pond, lake, river) palms and banana. One more tree per cell at most, at its own jittered spot.
   */
  private homeTree(ox: number, oz: number, i: number, j: number): { kind: number; x: number; y: number; z: number; scale: number; yaw: number; tint: number } | null {
    const cell = V.cellSize;
    const R = this.rr;
    const x = ox + (i + R.rHx) * cell;
    const z = oz + (j + R.rHz) * cell;
    let hf = homesteadFactor(x, z);
    if (Config.bogura.enabled) {
      const lc = landAt(x, z);
      if (lc > 0) hf = lc === Land.Tree ? 1 : lc === Land.Built ? 0.5 : -1; // real land: palms / banana in the bari groves and yards, none in fields
      if (hf < 0) return null;
    }
    let bank = false;
    if (hf > 0) {
      if (R.rHome >= V.homestead.chance * hf * this.mul) return null;
    } else if (R.rHome < V.bank.chance * this.mul) bank = true; // a bank candidate: the terrain decides below
    else return null;

    const s = this.sample;
    this.gen.sample(x, z, s);
    const h = s.h;
    if (h < V.seaMargin) return null;
    if (bank) {
      if (h > V.bank.maxHeight) return null;
      if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) return null;
      if (!this.waterNear(x, z, V.bank.reach * 0.75)) return null;
    } else if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) return null;
    if (this.cityFactor(x, z) <= 0) return null; // houses inside a planned built-up area keep their own streets and gardens: no village trees there

    this.gen.sample(x + 2, z, this.sx);
    this.gen.sample(x, z + 2, this.sz);
    const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
    if (slope > this.tanMax * 0.6) return null; // village trees only on gentle ground
    if (this.nearRoad(x, z)) return null;

    const u = R.rHKind;
    let kind: number;
    if (R.rYaw < (bank ? B.bankShare : B.homestead)) kind = TreeKind.bamboo; // a bamboo clump behind the house / on the pond bank
    else if (bank) kind = u < 0.4 ? TreeKind.coconut : u < 0.62 ? TreeKind.banana : u < 0.8 ? TreeKind.datePalm : TreeKind.palmyra;
    else if (u < 0.36) kind = TreeKind.coconut;
    else if (u < 0.58) kind = TreeKind.banana;
    else if (u < 0.72) kind = TreeKind.datePalm;
    else if (u < 0.82) kind = TreeKind.palmyra;
    else kind = R.rVar < 0.1 ? TreeKind.krishnachura : R.rVar < 0.5 ? TreeKind.broadleaf : R.rVar < 0.8 ? TreeKind.vase : TreeKind.oak; // shade trees (krishnachura, mango, jackfruit ...)
    const t = R.rHScale;
    const scale = (kind === TreeKind.bamboo ? 1 : V.treeSizeOutside) * (
      kind === TreeKind.bamboo ? B.clumpScale[0] + (B.clumpScale[1] - B.clumpScale[0]) * t
      // 2026-11-21: bigger village trees (coconut / date / palmyra from 1.1 instead of 0.65-0.75, shade trees from 0.9 instead of 0.5)
      : kind === TreeKind.coconut ? 1.1 + 0.5 * t
      : kind === TreeKind.banana ? 0.95 + 0.4 * t
      : kind === TreeKind.datePalm ? 1.1 + 0.5 * t
      : kind === TreeKind.palmyra ? 1.1 + 0.5 * t
      : kind === TreeKind.krishnachura ? 1.0 + 0.4 * t
      : 0.9 + 0.7 * t ** 1.5);
    return { kind, x, y: this.footY(h, slope, kind, scale), z, scale, yaw: R.rHYaw * Math.PI * 2, tint: 0.85 + R.rTint * 0.3 };
  }

  /**
   * BAMBOO GROVE clump of one cell (bash jhar): low, damp land with a high bamboo noise value. Its own random stream (independent of the forest trees, so no
   * other tree moves). A grove cell tries to put a clump first; inside the dense jungle groves are rare (the jungle has its own bamboo thickets).
   */
  private bambooTree(gi: number, gj: number, ox: number, oz: number, i: number, j: number): PlacedTree | null {
    const rng = mulberry32(hash2D(this.seed ^ 0xba3b00, gi, gj));
    const roll = rng(), jx = rng(), jz = rng(), rs = rng(), ry = rng(), rt = rng();
    const cell = V.cellSize;
    const x = ox + (i + jx) * cell;
    const z = oz + (j + jz) * cell;
    const f = this.bambooAt(x, z);
    if (f <= 0) return null;
    if (Config.bogura.enabled) { const lc = landAt(x, z); if (lc > 0 && lc !== Land.Tree) return null; } // real land: bamboo only in the groves
    let chance = B.chance * f * this.mul;
    if (roll >= chance) return null;
    const dz = this.denseAt(x, z);
    if (dz > 0) chance *= 1 - 0.75 * dz;
    if (roll >= chance) return null;

    const s = this.sample;
    this.gen.sample(x, z, s);
    const h = s.h;
    if (h < V.seaMargin || h > B.maxHeight) return null;
    if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) return null;
    this.gen.sample(x + 2, z, this.sx);
    this.gen.sample(x, z + 2, this.sz);
    const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
    if (slope > this.tanMax * B.slopeMax) return null;
    chance *= this.cityFactor(x, z);
    if (roll >= chance) return null;
    if (this.nearRoad(x, z)) return null;
    // inside the dense jungle (ghono jangal) the clumps are 3-5x taller, the more the denser the jungle; outside it they stay as before
    const tall = B.jungleTall[0] + (B.jungleTall[1] - B.jungleTall[0]) * ((rs * 13.37 + 0.31) % 1);
    const scale = (B.clumpScale[0] + (B.clumpScale[1] - B.clumpScale[0]) * rs ** 1.1) * (1 + (tall - 1) * smooth(0.1, 0.6, dz));
    return { kind: TreeKind.bamboo, x, y: this.footY(h, slope, TreeKind.bamboo, scale), z, scale, yaw: ry * Math.PI * 2, tint: 0.88 + rt * 0.24 };
  }

  /**
   * DENSE FOREST UNDERSTORY (ghono bon): the SECOND tree of a cell, only inside the dense jungle. It stands on the opposite half of the cell from the canopy
   * tree (so the two trunks never overlap), is mostly young (small shade trees, some bamboo thickets on low land, a few young big trees), and so the forest
   * has layers: giants, middle trees, young trees. Own random stream: no other tree moves.
   */
  /** Understory tree of a jungle cell (small trees are thinned, see `thinSmall`). */
  private cellTree2(gi: number, gj: number): PlacedTree | null {
    return this.thinSmall(this.cellTree2Raw(gi, gj));
  }

  /** Height (m) of a broadleaf-family tree at scale 1 (crown top): round, oak, vase, slender. Other kinds are never thinned. */
  private static readonly SMALL_H: Record<number, number> = { [TreeKind.broadleaf]: 15, [TreeKind.oak]: 14, [TreeKind.vase]: 16, [TreeKind.slender]: 16.5 };

  /** True when this would-be tree is a SMALL broadleaf tree that the `smallTrees.keep` share drops. The choice only depends on the position (stable). */
  private dropSmall(kind: number, scale: number, x: number, z: number): boolean {
    const S = V.smallTrees;
    if (S.keep >= 1) return false;
    const h1 = TreePlacer.SMALL_H[kind];
    if (h1 === undefined || h1 * scale >= S.maxHeight) return false;
    return mulberry32(hash2D(this.seed ^ 0x5a11, Math.round(x * 4), Math.round(z * 4)))() >= S.keep;
  }

  private thinSmall<T extends { kind: number; x: number; z: number; scale: number }>(t: T | null): T | null {
    return t && this.dropSmall(t.kind, t.scale, t.x, t.z) ? null : t;
  }

  private cellTree2Raw(gi: number, gj: number): PlacedTree | null {
    const { ox, oz, i, j } = this.cellOf(gi, gj);
    const cell = V.cellSize;
    const r0 = mulberry32(hash2D(this.seed ^ 0x5eed7, gi, gj)); // the canopy tree's stream: roll, jx, jz
    r0();
    const pjx = r0(), pjz = r0();
    const rng = mulberry32(hash2D(this.seed ^ 0xd3a5e1, gi, gj));
    const roll = rng(), jx = rng(), jz = rng(), rk = rng(), rs = rng(), ry = rng(), rt = rng(), rb = rng(), rv = rng();
    const ux = (pjx + 0.5 + (jx - 0.5) * 0.3 + 1) % 1;
    const uz = (pjz + 0.5 + (jz - 0.5) * 0.3 + 1) % 1;
    const x = ox + (i + ux) * cell;
    const z = oz + (j + uz) * cell;
    let dz = this.denseAt(x, z);
    // OUR BOGURA real land: a second, younger tree in the bari groves (the photo shows a closed canopy there)
    if (Config.bogura.enabled && landAt(x, z) === Land.Tree) dz = 0.7;
    if (dz <= 0.02) return null;
    let chance = D.understory * dz * this.mul;
    if (roll >= chance) return null;

    const s = this.sample;
    this.gen.sample(x, z, s);
    const h = s.h;
    if (h < V.seaMargin) return null;
    if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) return null;
    const line = 1 - smooth(V.treeLineStart, V.treeLineEnd, h);
    if (line <= 0) return null;
    this.gen.sample(x + 2, z, this.sx);
    this.gen.sample(x, z + 2, this.sz);
    const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
    if (slope > this.tanMax) return null;
    chance *= line * (1 - smooth(this.tanMax * 0.6, this.tanMax, slope)) * this.cityFactor(x, z);
    if (roll >= chance) return null;
    if (this.nearRoad(x, z)) return null;

    let kind: number;
    const pineChance = V.pineMax * smooth(V.pineFrom, V.pineFull, h);
    const flat = slope < this.tanMax * 0.6;
    if (rk < pineChance) kind = TreeKind.pine;
    else if (h < B.maxHeight && rb < D.bambooShare && slope < this.tanMax * B.slopeMax) kind = TreeKind.bamboo;
    else if (rb > 1 - D.bigShare && flat) kind = bigKind(h, rv, gi, gj);
    else kind = rv < 0.3 ? TreeKind.slender : rv < 0.58 ? TreeKind.vase : rv < 0.84 ? TreeKind.broadleaf : TreeKind.oak;

    // jungle bamboo: 3-5x taller than a grove clump (random per clump), full inside the jungle
    const bambooScale = (B.clumpScale[0] + (B.clumpScale[1] - B.clumpScale[0]) * rs) * (1 + (B.jungleTall[0] + (B.jungleTall[1] - B.jungleTall[0]) * ((rs * 13.37 + 0.31) % 1) - 1) * smooth(0.1, 0.6, dz));
    const big = (kind >= TreeKind.sal && kind <= TreeKind.shimul) || isGum(kind);
    const young = D.understoryScale[0] + (D.understoryScale[1] - D.understoryScale[0]) * rs ** 1.4;
    const scale = big ? V.bigTreeScale[0] + 0.3 * rs : kind === TreeKind.bamboo ? bambooScale : kind === TreeKind.pine ? 0.35 + 0.5 * rs : young;
    return { kind, x, y: this.footY(h, slope, kind, scale), z, scale, yaw: ry * Math.PI * 2, tint: (0.84 + rt * 0.3) * (1 - 0.12 * dz) };
  }

  /**
   * JUNGLE THICKET (ghono jongol): `dense.thicket.layers` extra spots in a jungle cell, each with its own random stream (no other tree ever moves). Most are
   * lata-pata (fern, shrub, creeper mound: no colliders), the rest young trees. Pushed straight into the chunk lists (chunk origin ox, oz). Not part of
   * `treesInRect`: the grass rings of the canopy trees already cover the jungle floor, and 4x more trees there would only slow the grass placer.
   */
  private cellThicket(gi: number, gj: number, lists: number[][], cox: number, coz: number): void {
    const T = D.thicket;
    if (T.layers <= 0) return;
    const { ox, oz, i, j } = this.cellOf(gi, gj);
    const cell = V.cellSize;
    if (this.denseAt(ox + (i + 0.5) * cell, oz + (j + 0.5) * cell) <= 0.02) return; // most cells of the world stop here
    const s = this.sample;
    for (let l = 0; l < T.layers; l++) {
      const rng = mulberry32(hash2D((this.seed ^ 0x7a11c0) + l * 7919, gi, gj));
      const roll = rng(), jx = rng(), jz = rng(), rk = rng(), rs = rng(), ry = rng(), rt = rng(), rv = rng(), ru = rng();
      let chance = T.chance * this.mul;
      if (roll >= chance) continue;
      const x = ox + (i + jx) * cell;
      const z = oz + (j + jz) * cell;
      const dz = this.denseAt(x, z);
      if (dz <= 0.02) continue;
      chance *= dz;
      if (roll >= chance) continue;
      this.gen.sample(x, z, s);
      const h = s.h;
      if (h < V.seaMargin) continue;
      if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) continue;
      const line = 1 - smooth(V.treeLineStart, V.treeLineEnd, h);
      if (line <= 0) continue;
      this.gen.sample(x + 2, z, this.sx);
      this.gen.sample(x, z + 2, this.sz);
      const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
      if (slope > this.tanMax) continue;
      chance *= line * (1 - smooth(this.tanMax * 0.6, this.tanMax, slope)) * this.cityFactor(x, z);
      if (roll >= chance) continue;
      if (this.nearRoad(x, z)) continue;

      let kind: number;
      let scale: number;
      if (ru < T.undergrowth) {
        // lata-pata (fern, shrub, lata) are REMOVED: nothing is placed here any more (the kinds stay in the enum so the numbering does not change)
        continue;
      } else {
        const pineChance = V.pineMax * smooth(V.pineFrom, V.pineFull, h);
        if (rk < pineChance) kind = TreeKind.pine;
        else if (h < B.maxHeight && rv < B.thicketShare && slope < this.tanMax * B.slopeMax) kind = TreeKind.bamboo;
        else kind = rv < 0.3 ? TreeKind.slender : rv < 0.58 ? TreeKind.vase : rv < 0.84 ? TreeKind.broadleaf : TreeKind.oak;
        scale = kind === TreeKind.bamboo ? (B.clumpScale[0] + (B.clumpScale[1] - B.clumpScale[0]) * rs) * (1 + (B.jungleTall[0] + (B.jungleTall[1] - B.jungleTall[0]) * ((rs * 13.37 + 0.31) % 1) - 1) * smooth(0.1, 0.6, dz)) : T.scale[0] + (T.scale[1] - T.scale[0]) * rs ** 1.3;
      }
      if (this.dropSmall(kind, scale, x, z)) continue; // small trees: only `smallTrees.keep` of them
      lists[kind].push(x - cox, this.footY(h, slope, kind, scale), z - coz, scale, ry * Math.PI * 2, (0.86 + rt * 0.3) * (1 - 0.12 * dz));
    }
  }

  /**
   * JUNGLE VINES (2026-11-21): a liana curtain (hanging vines) and a tangle of slim leaning stems, each its own random stream per 10 m cell (`dense.vines`), so no other tree
   * ever moves. Same ground tests as the thicket (water, tree line, slope, roads, city). Pushed straight into the chunk lists; no colliders (TREE_TRUNK r 0.03).
   */
  private cellVines(gi: number, gj: number, lists: number[][], cox: number, coz: number): void {
    const VN = D.vines;
    if (VN.lianaChance <= 0 && VN.tangleChance <= 0) return;
    const { ox, oz, i, j } = this.cellOf(gi, gj);
    const cell = V.cellSize;
    if (this.denseAt(ox + (i + 0.5) * cell, oz + (j + 0.5) * cell) <= 0.02) return; // most cells of the world stop here
    const s = this.sample;
    for (let l = 0; l < 2; l++) {
      const rng = mulberry32(hash2D((this.seed ^ 0x71a4a0) + l * 104729, gi, gj));
      const roll = rng(), jx = rng(), jz = rng(), rs = rng(), ry = rng(), rt = rng();
      let chance = (l === 0 ? VN.lianaChance : VN.tangleChance) * this.mul;
      if (roll >= chance * VN.patch.boost) continue; // (the patch mask below only ever lowers it to <= boost x)
      const x = ox + (i + jx) * cell;
      const z = oz + (j + jz) * cell;
      // PATCHES: vines grow only in some places of the jungle (own noise field per kind: lianas and tangles do not always share a patch), x boost inside, 0 between
      const pn = smooth(VN.patch.from, VN.patch.full, this.bambooNoise.fbm(x / VN.patch.scale + (l ? 523 : 91), z / VN.patch.scale + (l ? 211 : 47), 2));
      if (pn <= 0) continue;
      chance *= pn * VN.patch.boost;
      const dz = this.denseAt(x, z);
      if (dz <= 0.02) continue;
      chance *= dz;
      if (roll >= chance) continue;
      this.gen.sample(x, z, s);
      const h = s.h;
      if (h < V.seaMargin) continue;
      if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) continue;
      const line = 1 - smooth(V.treeLineStart, V.treeLineEnd, h);
      if (line <= 0) continue;
      this.gen.sample(x + 2, z, this.sx);
      this.gen.sample(x, z + 2, this.sz);
      const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
      if (slope > this.tanMax) continue;
      chance *= line * (1 - smooth(this.tanMax * 0.6, this.tanMax, slope)) * this.cityFactor(x, z);
      if (roll >= chance) continue;
      if (this.nearRoad(x, z)) continue;
      const kind = l === 0 ? TreeKind.liana : TreeKind.tangle;
      const sr = l === 0 ? VN.lianaScale : VN.tangleScale;
      const scale = sr[0] + (sr[1] - sr[0]) * rs;
      lists[kind].push(x - cox, this.footY(h, slope, kind, scale), z - coz, scale, ry * Math.PI * 2, (0.88 + rt * 0.24) * (1 - 0.12 * dz));
    }
  }

  /**
   * JUNGLE DEADWOOD (sukno gach, sukno pata): a fallen dead tree (`dense.deadwood.logChance`) with leaf patches heaped along it, and loose dry-leaf patches. Own random
   * streams (no other tree ever moves), pushed straight into the chunk lists like the thicket. Same ground tests as the thicket (water, tree line, slope, roads, city);
   * a log wants gentler ground (half the slope limit). No colliders.
   */
  private cellDeadwood(gi: number, gj: number, lists: number[][], cox: number, coz: number): void {
    const W = D.deadwood;
    const { ox, oz, i, j } = this.cellOf(gi, gj);
    const cell = V.cellSize;
    const wood = (x: number, z: number): number => Math.max(this.denseAt(x, z), this.forestBase(x, z) * 0.6); // dense jungle full, ordinary forest less
    if (wood(ox + (i + 0.5) * cell, oz + (j + 0.5) * cell) <= 0.02) return;
    const s = this.sample;
    /** Ground height at the middle and both ends of a log lying at (x, z) along `yaw`: null when the ground is too uneven (the log would sink at one end or float), else the highest point. */
    const logGround = (x: number, z: number, yaw: number, sc: number): number | null => {
      let hMax = -1e9, hMin = 1e9;
      for (const q of [-1, -0.5, 0, 0.5, 1]) {
        this.gen.sample(x + Math.cos(yaw) * 3.4 * sc * q, z - Math.sin(yaw) * 3.4 * sc * q, this.sx);
        hMax = Math.max(hMax, this.sx.h);
        hMin = Math.min(hMin, this.sx.h);
      }
      return hMax - hMin > 0.45 * sc ? null : hMax;
    };
    /** Ground test of one spot: the dense-jungle density there and the slope, or null when nothing may lie there. */
    const spot = (x: number, z: number, slopeFrac: number): { h: number; slope: number; dz: number } | null => {
      const dz = wood(x, z);
      if (dz <= 0.02) return null;
      this.gen.sample(x, z, s);
      const h = s.h;
      if (h < V.seaMargin) return null;
      if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) return null;
      if (1 - smooth(V.treeLineStart, V.treeLineEnd, h) <= 0) return null;
      this.gen.sample(x + 2, z, this.sx);
      this.gen.sample(x, z + 2, this.sz);
      const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
      if (slope > this.tanMax * slopeFrac) return null;
      if (this.cityFactor(x, z) < 0.999) return null;
      if (this.nearRoad(x, z)) return null;
      return { h, slope, dz };
    };
    const litter = (x: number, z: number, rs: number, ry: number, rt: number, dz: number, h: number, slope: number): void => {
      const lx = x - cox, lz = z - coz, S = Config.world.chunkSize;
      if (lx < 0 || lz < 0 || lx >= S || lz >= S) return; // a patch heaped beside a log must stay in this chunk (the neighbour chunk makes its own)
      const sc = W.litterScale[0] + (W.litterScale[1] - W.litterScale[0]) * rs;
      lists[TreeKind.leafLitter].push(x - cox, this.footY(h, slope, TreeKind.leafLitter, sc), z - coz, sc, ry * Math.PI * 2, (0.85 + rt * 0.3) * (1 - 0.2 * dz));
    };
    // fallen dead tree
    {
      const rng = mulberry32(hash2D(this.seed ^ 0xdead10, gi, gj));
      const roll = rng(), jx = rng(), jz = rng(), rs = rng(), ry = rng(), rt = rng();
      const x = ox + (i + jx) * cell;
      const z = oz + (j + jz) * cell;
      if (roll < W.logChance * this.mul) {
        const g = spot(x, z, 0.5);
        const sc0 = W.logScale[0] + (W.logScale[1] - W.logScale[0]) * rs;
        const hLog = g ? logGround(x, z, ry * Math.PI * 2, sc0) : null;
        if (g && hLog !== null && roll < W.logChance * this.mul * g.dz) {
          const sc = sc0;
          const yaw = ry * Math.PI * 2;
          lists[TreeKind.deadLog].push(x - cox, hLog - 0.08, z - coz, sc, yaw, 0.85 + rt * 0.3);
          // dry leaves heaped along the fallen tree (the log lies along its local +x, turned by yaw)
          for (let k = 0; k < W.aroundLog; k++) {
            const t = (rng() - 0.5) * 6.4 * sc;
            const off = (rng() - 0.5) * 2.6 * sc;
            const px = x + Math.cos(yaw) * t + Math.sin(yaw) * off;
            const pz = z - Math.sin(yaw) * t + Math.cos(yaw) * off;
            const gg = spot(px, pz, 0.6);
            if (gg) litter(px, pz, rng(), rng(), rng(), gg.dz, gg.h, gg.slope);
          }
        }
      }
    }
    // 2026-11-21: fallen leaves lie TOGETHER: `litterLayers` heaps per cell (each its own random stream), a heap = `clusterLeaves` leaves thrown around its middle
    // (dense in the centre, thinning out to `clusterRadius` m, each leaf a little higher than the one below so they never flicker), plus a few lone leaves.
    for (let l = 0; l < W.litterLayers; l++) {
      const rng = mulberry32(hash2D((this.seed ^ 0xdead20) + l * 6151, gi, gj));
      const roll = rng(), jx = rng(), jz = rng();
      if (roll >= W.litterChance * this.mul) continue;
      const x = ox + (i + jx) * cell;
      const z = oz + (j + jz) * cell;
      const g = spot(x, z, 0.8);
      if (!g || roll >= W.litterChance * this.mul * g.dz) continue;
      const n = Math.round(W.clusterLeaves[0] + (W.clusterLeaves[1] - W.clusterLeaves[0]) * rng());
      const rad = W.clusterRadius[0] + (W.clusterRadius[1] - W.clusterRadius[0]) * rng();
      for (let k = 0; k < n; k++) {
        const a = rng() * Math.PI * 2;
        const d = rad * Math.pow(rng(), 0.8);
        const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
        const rs = rng(), ry = rng(), rt = rng();
        this.gen.sample(px, pz, s);
        const hh = s.h;
        if (hh < V.seaMargin || (!Number.isNaN(s.water) && hh < s.water + V.waterMargin)) continue;
        if (Math.abs(hh - g.h) > 0.6) continue; // the heap stays on one piece of ground
        litter(px, pz, rs, ry, rt, g.dz, hh + k * 0.004, g.slope);
      }
    }
    // lone leaves (a few, far from each other)
    {
      const rng = mulberry32(hash2D(this.seed ^ 0xdead30, gi, gj));
      const roll = rng(), jx = rng(), jz = rng(), rs = rng(), ry = rng(), rt = rng();
      if (roll < W.loneChance * this.mul) {
        const x = ox + (i + jx) * cell;
        const z = oz + (j + jz) * cell;
        const g = spot(x, z, 0.8);
        if (g && roll < W.loneChance * this.mul * g.dz) litter(x, z, rs, ry, rt, g.dz, g.h, g.slope);
      }
    }
  }

  private readonly pwHit: WaterHit = makeWaterHit();
  /**
   * POND RING (Roktim 2026-12-05, "pond gular charpase gach thakbe, bisesh kore narikel"): trees all round every pond (KMZ water with a low bank, not rivers):
   * a band from 1.5 to 11 m outside the water edge, about every second cell, coconut palms first (45 %), then banana, date palm, mango / jackfruit-like shade trees
   * and a few bamboo clumps. Own random stream; never on a road, a house or in the water.
   */
  private pondTree(gi: number, gj: number, ox: number, oz: number, i: number, j: number): PlacedTree | null {
    if (!Config.bogura.enabled) return null;
    const cell = V.cellSize;
    const rng = mulberry32(hash2D(this.seed ^ 0x90d77ee, gi, gj));
    const chance = rng(), jx = rng(), jz = rng(), u = rng(), sc = rng(), yaw = rng(), tint = rng(), v = rng();
    if (chance > 0.55) return null;
    const x = ox + (i + jx) * cell, z = oz + (j + jz) * cell;
    const w = this.pwHit;
    if (!boguraWaterAt(x, z, w) || w.bank > 3.6 || w.sd > -1.5 || w.sd < -11) return null; // a pond ring only (river banks are 4 - 8 m)
    if (landBlocked(x, z) || onHouse(x, z, 2.5) || this.nearRoad(x, z)) return null;
    const s = this.sample;
    this.gen.sample(x, z, s);
    const h = s.h;
    if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) return null;
    this.gen.sample(x + 2, z, this.sx);
    this.gen.sample(x, z + 2, this.sz);
    const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
    const kind = u < 0.45 ? TreeKind.coconut : u < 0.62 ? TreeKind.banana : u < 0.74 ? TreeKind.datePalm : u < 0.84 ? TreeKind.palmyra : u < 0.92 ? TreeKind.broadleaf : TreeKind.bamboo;
    const scale = V.treeSizeOutside * (kind === TreeKind.coconut ? 1.2 + 0.5 * sc : kind === TreeKind.banana ? 0.95 + 0.4 * sc : kind === TreeKind.bamboo ? 1 + 0.4 * sc : kind === TreeKind.broadleaf ? 1 + 0.6 * sc : 1.1 + 0.5 * sc);
    void v;
    return { kind, x, y: this.footY(h, slope, kind, scale), z, scale, yaw: yaw * Math.PI * 2, tint: 0.85 + tint * 0.3 };
  }

  /**
   * OUR BOGURA RIVER CHARS (2026-12-05, Roktim: "akta gachpala ase"): only on GREEN chars (tools/make_bogura_chars.py), on dry land. Denser on the high middle,
   * thin near the shore. Broadleaf, bamboo, banana, coconut, date and palmyra palms. Sand chars get nothing.
   */
  private charTree(gi: number, gj: number, ox: number, oz: number, i: number, j: number): PlacedTree | null {
    if (!Config.bogura.enabled) return null;
    const cell = V.cellSize;
    const rng = mulberry32(hash2D(this.seed ^ 0xc4a2b1, gi, gj));
    const chance = rng(), jx = rng(), jz = rng(), u = rng(), sc = rng(), yaw = rng(), tint = rng();
    const x = ox + (i + jx) * cell, z = oz + (j + jz) * cell;
    const hl = boguraGreenCharLand(x, z);
    if (hl < 0 || onHouse(x, z, 3) || townBuiltAt(x, z, 2)) return null;
    if (chance > 0.18 + 0.5 * Math.min(1, hl / 1.6)) return null;
    const s = this.sample;
    this.gen.sample(x, z, s);
    const h = s.h;
    if (!Number.isNaN(s.water) && h < s.water + V.waterMargin) return null;
    this.gen.sample(x + 2, z, this.sx);
    this.gen.sample(x, z + 2, this.sz);
    const slope = Math.hypot(this.sx.h - h, this.sz.h - h) / 2;
    const kind = u < 0.35 ? TreeKind.broadleaf : u < 0.5 ? TreeKind.bamboo : u < 0.65 ? TreeKind.banana : u < 0.8 ? TreeKind.coconut : u < 0.9 ? TreeKind.datePalm : TreeKind.palmyra;
    const scale = V.treeSizeOutside * (kind === TreeKind.coconut ? 1.1 + 0.5 * sc : kind === TreeKind.banana ? 0.9 + 0.4 * sc : kind === TreeKind.bamboo ? 1 + 0.4 * sc : kind === TreeKind.broadleaf ? 0.9 + 0.6 * sc : 1.0 + 0.5 * sc);
    return { kind, x, y: this.footY(h, slope, kind, scale), z, scale, yaw: yaw * Math.PI * 2, tint: 0.85 + tint * 0.3 };
  }

  /** Is there open water within `d` metres (4 compass points)? Used for the bank palms. */
  private waterNear(x: number, z: number, d: number): boolean {
    const s = this.sw;
    for (let k = 0; k < 4; k++) {
      this.gen.sample(x + (k === 0 ? d : k === 1 ? -d : 0), z + (k === 2 ? d : k === 3 ? -d : 0), s);
      if (!Number.isNaN(s.water) && s.h < s.water + 0.3) return true;
    }
    return false;
  }

  /** All trees of chunk (cx, cz), chunk-local coordinates. `lod` = the terrain LOD of the chunk: the jungle understory and thicket (lata-pata, young trees, hidden under the canopy from far away) are made only for LOD 0 (the near chunks). */
  place(cx: number, cz: number, lod = 0): TreeChunkData {
    const S = Config.world.chunkSize;
    const cell = V.cellSize;
    const perSide = Math.round(S / cell);
    const ox = chunkOriginX(cx);
    const oz = chunkOriginZ(cz);
    const gx0 = cx * perSide; // global cell index of the chunk's first cell
    const gz0 = cz * perSide;
    const lists: number[][] = [];
    for (let k = 0; k < TREE_KIND_COUNT; k++) lists.push([]);
    for (let j = 0; j < perSide; j++) {
      for (let i = 0; i < perSide; i++) {
        let t = this.cellTree(gx0 + i, gz0 + j) ?? this.pondTree(gx0 + i, gz0 + j, ox, oz, i, j) ?? this.charTree(gx0 + i, gz0 + j, ox, oz, i, j);
        // FAR jungle (chunks of LOD >= 1, beyond the near distance): only `dense.farKeep` of the canopy trees are drawn (a fixed random share per cell, so it never flickers)
        if (t && lod > 0 && this.denseAt(t.x, t.z) > 0.3 && mulberry32(hash2D(this.seed ^ 0xfa47, gx0 + i, gz0 + j))() >= D.farKeep) t = null;
        if (t) lists[t.kind].push(t.x - ox, t.y, t.z - oz, t.scale, t.yaw, t.tint);
        const u = lod === 0 ? this.cellTree2(gx0 + i, gz0 + j) : null; // dense jungle: the understory tree (near chunks only)
        if (u) lists[u.kind].push(u.x - ox, u.y, u.z - oz, u.scale, u.yaw, u.tint);
        if (lod === 0) this.cellThicket(gx0 + i, gz0 + j, lists, ox, oz); // jungle: lata-pata and young trees (near chunks only)
        if (lod === 0) this.cellDeadwood(gx0 + i, gz0 + j, lists, ox, oz); // jungle: fallen dead trees and dry leaves (near chunks only)
        if (lod === 0) this.cellVines(gx0 + i, gz0 + j, lists, ox, oz); // jungle: hanging vines and leaning stems (near chunks only)
      }
    }
    // GRASS 4: street trees in the kerbed pits of the city sidewalks (Roadside.ts) join the normal trees: same instancing, LOD and colliders
    for (const e of streetTreesInChunk(this.gen.roads, cx, cz, ox, oz, (x, z) => {
      this.gen.sample(x, z, this.sample);
      return this.sample.h;
    })) lists[e.kind].push(...e.v);
    // CITY PLOTS: a few garden trees inside the plots (game tree kinds only, PlotTrees.ts)
    for (const t of plotTreesInChunk(ox, oz, S)) {
      if (this.onRoadGround(t.x, t.z)) continue; // a garden tree never stands on a road or on the J1 junction
      this.gen.sample(t.x, t.z, this.sample);
      lists[t.kind].push(t.x - ox, this.footY(this.sample.h, 0, t.kind, t.scale), t.z - oz, t.scale, t.yaw, 0.95 + 0.1 * ((t.yaw * 7) % 1));
    }
    // CENTRAL STATION PARK: coconut palms round the fountain plaza, krishnachura / rain trees on the lawn (never in the rail corridor)
    for (const e of parkTreesInChunk(ox, oz, S, (x, z) => {
      this.gen.sample(x, z, this.sample);
      return this.sample.h;
    }, (h, kind, scale) => this.footY(h, 0, kind, scale), (x, z) => !this.gen.railForm.inCorridor(x, z, 2.5))) lists[e.kind].push(...e.v);
    // STEP HK-10d: the planted trees of the four HK loops (8 shade trees per garden, then rings of big + small coloured trees; the colour family is in the tint, see TreeChunkBuilder)
    for (const t of hkLoopTrees()) {
      if (t.x < ox || t.x >= ox + S || t.z < oz || t.z >= oz + S) continue;
      if (this.onRoadGround(t.x, t.z) || this.nearHkLoop(t.x, t.z) || this.waterNear(t.x, t.z, 3)) continue;
      this.gen.sample(t.x, t.z, this.sample);
      lists[t.kind].push(t.x - ox, this.footY(this.sample.h, 0, t.kind, t.scale), t.z - oz, t.scale, t.yaw, t.tint);
    }
    // 2026-11-23: final filter: whatever the source (street, plot, park, homestead ...), nothing stands inside an agriculture area
    for (let k = 0; k < TREE_KIND_COUNT; k++) {
      const l = lists[k];
      let w = 0;
      for (let i = 0; i < l.length; i += TREE_STRIDE) {
        if (farmAreaAt(ox + l[i], oz + l[i + 2], V.farmTreeClear)) continue;
        if (Config.bogura.enabled && onOsmRoad(ox + l[i], oz + l[i + 2], 1.5)) continue; // OUR BOGURA: nothing (understory, thicket, vines ...) on a road or a real area
        if (w !== i) for (let q = 0; q < TREE_STRIDE; q++) l[w + q] = l[i + q];
        w += TREE_STRIDE;
      }
      l.length = w;
    }
    // OUR BOGURA: the planted rows along the roads and the bushy verges (RoadsideTrees.ts); median trees stand between carriageways (after the road filter)
    if (Config.bogura.enabled) {
      for (const t of roadsideTrees(ox, oz, S, lod === 0)) {
        if (!this.isMedian(t) && onOsmRoad(t.x, t.z, t.shrub ? 0.3 : 1.0)) continue;
        if (landBlocked(t.x, t.z, 1.5)) continue;
        this.gen.sample(t.x, t.z, this.sample);
        const h = this.sample.h;
        if (!Number.isNaN(this.sample.water) && h < this.sample.water + V.waterMargin) continue;
        lists[t.kind].push(t.x - ox, this.footY(h, 0, t.kind, t.scale), t.z - oz, t.scale, t.yaw, t.tint);
      }
    }
    // OUR BOGURA (Roktim): real sizes: every tree smaller, the big ones capped (scale is the 4th float of a tree)
    if (Config.bogura.enabled) {
      const BT = V.bogura;
      for (let k = 0; k < TREE_KIND_COUNT; k++) {
        if (k === TreeKind.bamboo || (k >= TreeKind.fern && k !== TreeKind.gum && k !== TreeKind.gum2)) continue;
        const big = (k >= TreeKind.sal && k <= TreeKind.shimul) || k === TreeKind.gum || k === TreeKind.gum2;
        const palm = k === TreeKind.palm || k === TreeKind.coconut || k === TreeKind.datePalm || k === TreeKind.palmyra;
        const l = lists[k];
        for (let i = 0; i < l.length; i += TREE_STRIDE) l[i + 3] = Math.min(l[i + 3] * (palm ? BT.palmMul : BT.mul), big ? BT.bigCap : BT.cap);
      }
    }
    return lists.map((l) => new Float32Array(l));
  }

  /** A median tree of a divided city road (it stands between two carriageways, closer than the normal road clearance). */
  private isMedian(t: { kind: number; scale: number }): boolean {
    return (t.kind === TreeKind.slender || t.kind === TreeKind.krishnachura) && t.scale < 0.75;
  }

  /** Every tree whose trunk stands in the world rectangle [x0, x1] x [z0, z1] (the same trees `place` makes). Used for grass clumps at tree bases. */
  treesInRect(x0: number, z0: number, x1: number, z1: number): { x: number; z: number; scale: number; kind: number }[] {
    const HALF = Config.world.size / 2;
    const cell = V.cellSize;
    const out: { x: number; z: number; scale: number; kind: number }[] = [];
    const gi0 = Math.floor((x0 + HALF) / cell) - 1;
    const gi1 = Math.floor((x1 + HALF) / cell) + 1;
    const gj0 = Math.floor((z0 + HALF) / cell) - 1;
    const gj1 = Math.floor((z1 + HALF) / cell) + 1;
    for (let gj = gj0; gj <= gj1; gj++) {
      for (let gi = gi0; gi <= gi1; gi++) {
        const t = this.cellTree(gi, gj);
        if (t && t.x >= x0 && t.x <= x1 && t.z >= z0 && t.z <= z1) out.push({ x: t.x, z: t.z, scale: t.scale, kind: t.kind });
        const u = this.cellTree2(gi, gj);
        if (u && u.x >= x0 && u.x <= x1 && u.z >= z0 && u.z <= z1) out.push({ x: u.x, z: u.z, scale: u.scale, kind: u.kind });
      }
    }
    return out;
  }
}
