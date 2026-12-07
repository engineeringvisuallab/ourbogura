import { onOsmRoad } from '../bogura/OsmRoads';
import { landBlocked } from '../bogura/land/Land';
import { townBuiltAt } from '../bogura/town/TownBlock';
import { boguraCharSand } from '../bogura/water/BoguraWater';
import { Config } from '../core/Config';
import type { CityPlan } from '../city/CityPlan';
import type { TerrainGenerator } from '../terrain/TerrainGenerator';
import type { TerrainSample } from '../terrain/Lakes';
import { Noise2D } from '../terrain/Noise';
import { hash2D, mulberry32 } from '../world/Seed';
import type { TreePlacer } from './TreePlacement';
import { treeWidth } from './TreeTypes';
import { placementContains } from '../buildings/Placements';
import { farmCovers } from '../farm/FarmFields';
import { parkingContains } from '../parking/ParkingSite';
import { getCityGreen, type CityGreen } from '../city/CityGreen';
import { MS, medianHalfAt, planMedians } from '../roads/MedianPlan';
import { sightZoneLen } from '../roads/Planting';
import { uturnZoneHas } from '../roads/UTurns';
import { hkGardenZone, hkGardens, hkLawnAt, hkLawnStripe } from '../roads/ring/HkInfieldData';
import { PARK, Z_BED, Z_BORDER, Z_LAWN, inPark, parkZone, zoneFlower, zoneKind } from '../park/CentralPark';


const V = Config.vegetation;
const G = V.grass;
const HALF = Config.world.size / 2;

const smooth = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};

/**
 * STAGE 7 (step 2): grass tufts of ONE tile (`grass.tile` metres square, world grid). Same method as the trees: a fixed
 * global grid of small cells (`grass.cell`), one random stream per cell, so a tuft is always at the same place whichever
 * tile asks. Meadows (noise) with bare patches, thinner inside forests; none on water, beach, roads, steep ground or
 * high up. GRASS 4: inside planned city areas (CityGreen) the ground is a dense green lawn everywhere that is not road / pavement / plaza / parking / plot.
 *
 * GRASS PATCHES (rework): the land is not covered evenly. A low-frequency noise (`grass.patch`) makes patches: inside, dense tufts plus big
 * CLUMPS (`grass.clump`, 60..110 blades each, own coarser grid, overlapping); outside, bare soil; at the soft rim fewer and smaller ones.
 * Road sides and landmark plots are pulled into a patch. Every tuft / clump carries a flag (last float) so the main thread knows which model to use.
 */
export class GrassPlacer {
  private meadow: Noise2D;
  private sample: TerrainSample;
  private sx: TerrainSample;
  private sz: TerrainSample;
  private mask = new Float32Array(2);
  private zmask = new Float32Array(2);
  private vmask = new Float32Array(2);
  private patchNoise: Noise2D;
  private thr = 0;
  private thrKey = -1;
  /** importance field (road sides, landmarks) of recently used tiles: 2 m nodes, shared by the tufts, the clumps and `patchAt`. */
  private gridCache = new Map<string, Float32Array>();
  /** GRASS 4: the city greenness field (1 inside a planned city), shared with the terrain shader mask. */
  private green: CityGreen;
  /** Quality preset: chance multiplier (1 = every tuft). */
  mul = 1;
  /** Single tufts per accepted meadow cell (Quality preset; Config.vegetation.grass.dense). */
  dense = G.dense;

  constructor(private gen: TerrainGenerator, plan: CityPlan, private seed: number, private trees: TreePlacer) {
    void plan; // the city test is CityGreen now (same CityPlan radius)
    this.meadow = new Noise2D((seed ^ 0x3b9d27a1) >>> 0);
    this.patchNoise = new Noise2D((seed ^ 0x2f6b1d37) >>> 0);
    this.sample = gen.makeSample();
    this.sx = gen.makeSample();
    this.sz = gen.makeSample();
    this.green = getCityGreen(gen);
  }

  /**
   * City lawn amount 0..1: 1 inside a planned city (the old `cityFactor` / CityPlan.siteAt test, no more 0.5 thinning), falling to 0 over
   * `grass.city.edge` metres outside it, where the patchy meadow takes over again.
   */
  lawnAt(x: number, z: number): number {
    if (inPark(x, z)) return 1; // the Central station park is all lawn (paths / beds are cut out of it below)
    return this.green.at(x, z, G.city.edge);
  }

  /** True on roads, rail, ports, airports and every plot / pad / field where no grass may grow (the same list for tufts and clumps). */
  private blocked(x: number, z: number): boolean {
    if (Config.bogura.enabled) { // OUR BOGURA: the OSM roads + the real areas + the town buildings + the EVCity places
      if (onOsmRoad(x, z, 0.6) || landBlocked(x, z, 0.3) || townBuiltAt(x, z, 0.5)) return true;
      if (boguraCharSand(x, z) > 0.5) return true; // bare sand char of the Jamuna: no grass (2026-12-07)
      const g = this.gen;
      return g.airport.contains(x, z, 1) || g.airportSea.contains(x, z, 1) || g.army.contains(x, z, 1) || g.mall.contains(x, z, 1) || g.library.contains(x, z, 1) || g.protoBuilding.contains(x, z, 1);
    }
    this.gen.roads.vegMaskAt(x, z, 1, this.mask); // J9-d: + the 300 ft junction ground (switch ON)
    if (this.mask[1] > 0.01) return true;
    if (this.gen.railForm.inCorridor(x, z, 0)) return true;
    if (this.gen.portForm.inFootprint(x, z, 0)) return true; // STAGE 14: sea port
    if (this.gen.airport.contains(x, z, 1)) return true; // airport pad
    if (this.gen.airportSea.contains(x, z, 1)) return true; // sea airport pad + causeway
    if (this.gen.army.contains(x, z, 1)) return true; // army camp
    if (parkingContains(x, z, 1)) return true; // mall / EVLab parking lots
    if (this.gen.mall.contains(x, z, 1)) return true; // City Mall plot (incl. its paved plaza)
    if (this.gen.library.contains(x, z, 1)) return true; // City Library plot
    if (this.gen.protoBuilding.contains(x, z, 1)) return true; // prototype building plot
    if (placementContains(x, z, 1)) return true; // placed buildings
    if (farmCovers(x, z, 0.5)) return true; // crop fields
    return false;
  }

  /** Is (x, z) within `margin` metres of a landmark plot or a placed building? */
  private nearLandmark(x: number, z: number, margin: number): boolean {
    const g = this.gen;
    return (
      parkingContains(x, z, margin) ||
      g.mall.contains(x, z, margin) ||
      g.library.contains(x, z, margin) ||
      g.protoBuilding.contains(x, z, margin) ||
      g.airport.contains(x, z, margin) ||
      g.airportSea.contains(x, z, margin) ||
      g.army.contains(x, z, margin) ||
      placementContains(x, z, margin)
    );
  }

  /** 0..1: how "important" the ground is (road side, around landmarks and buildings). Clumps grow there. */
  private importance(x: number, z: number): number {
    const P = G.patch;
    this.gen.roads.maskAt(x, z, P.roadStep, this.zmask);
    const road = this.zmask[1];
    if (road >= 1) return 1;
    const r = P.landmarkReach;
    return this.nearLandmark(x, z, r) ? 1 : road;
  }

  /** Noise value (about -1..1) above which the land is in a patch: the upper `coverage` share of the noise (found once per setting from the seed). */
  private threshold(): number {
    const P = G.patch;
    const key = P.coverage * 1000 + P.scale;
    if (key !== this.thrKey) {
      const n = 90;
      const step = Config.world.size / n;
      const vals = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) vals[j * n + i] = this.patchNoise.fbm((-HALF + (i + 0.5) * step + 13.7) / P.scale, (-HALF + (j + 0.5) * step - 9.1) / P.scale, 2);
      vals.sort();
      this.thr = vals[Math.min(n * n - 1, Math.max(0, Math.floor((1 - P.coverage) * n * n)))];
      this.thrKey = key;
    }
    return this.thr;
  }

  /** The noise part of the patch value only (0 = bare soil .. 1 = core), without road sides / landmarks. */
  patchBase(x: number, z: number): number {
    const P = G.patch;
    if (P.coverage >= 1) return 1; // no bare patches: the whole land is grass
    const t = this.threshold();
    return smooth(t, t + P.edge, this.patchNoise.fbm(x / P.scale, z / P.scale, 2));
  }

  /** Importance (road sides, landmarks) on a 2 m grid of tile (tx, tz): (n + 1)^2 nodes, cached. */
  private importanceGrid(tx: number, tz: number): Float32Array {
    const key = `${tx},${tz}`;
    let g = this.gridCache.get(key);
    if (g) return g;
    const P = G.patch;
    const n = Math.round(G.tile / P.gridStep);
    g = new Float32Array((n + 1) * (n + 1));
    if (P.boost > 0) {
      const ox = tx * G.tile - HALF;
      const oz = tz * G.tile - HALF;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) g[j * (n + 1) + i] = this.importance(ox + i * P.gridStep, oz + j * P.gridStep);
    }
    if (this.gridCache.size >= 96) this.gridCache.delete(this.gridCache.keys().next().value as string);
    this.gridCache.set(key, g);
    return g;
  }

  /** Patch value at (x, z) inside tile (tx, tz): the noise patch, pulled up to `boost` next to roads and landmarks. */
  private patchIn(x: number, z: number, tx: number, tz: number, grid: Float32Array): number {
    const P = G.patch;
    const lawn = this.lawnAt(x, z); // inside a planned city the whole ground is a patch (value 1), with a soft edge outside
    const base = Math.max(this.patchBase(x, z), lawn);
    if (P.boost <= 0) return base;
    const n = Math.round(G.tile / P.gridStep);
    const u = (x - (tx * G.tile - HALF)) / P.gridStep;
    const v = (z - (tz * G.tile - HALF)) / P.gridStep;
    const i = Math.min(n - 1, Math.max(0, Math.floor(u)));
    const j = Math.min(n - 1, Math.max(0, Math.floor(v)));
    const fx = Math.min(1, Math.max(0, u - i));
    const fz = Math.min(1, Math.max(0, v - j));
    const w = n + 1;
    const a = grid[j * w + i] + (grid[j * w + i + 1] - grid[j * w + i]) * fx;
    const b = grid[(j + 1) * w + i] + (grid[(j + 1) * w + i + 1] - grid[(j + 1) * w + i]) * fx;
    const imp = a + (b - a) * fz;
    return Math.max(base, smooth(0.3, 0.6, imp) * P.boost); // road side / landmark patches have the same soft rim as the noise patches
  }

  /** Patch value (0 = bare soil .. 1 = core of a patch) at world (x, z): the same number the tufts and clumps are placed with. */
  patchAt(x: number, z: number): number {
    const tx = Math.floor((x + HALF) / G.tile);
    const tz = Math.floor((z + HALF) / G.tile);
    const p = this.patchIn(x, z, tx, tz, this.importanceGrid(tx, tz));
    const jd = this.trees.denseAt(x, z); // jungle floor: the same forced patch value the tufts and clumps use
    return jd > 0.02 ? Math.max(p, G.jungle.floor * jd) : p;
  }

  /**
   * TREE-BASE GRASS: 0..1 per cell of tile (ox, oz) (row-major, `per` x `per` cells of `grass.cell`): 1 at a trunk, falling to 0 at `treeBase.reach` m
   * (x 0.7..1.3 with the tree size). Trees come from the same placer as the tree meshes, so grass and trees always agree. Cheap: each tree only touches the
   * cells inside its own ring, not every cell against every tree.
   */
  private treeNear(ox: number, oz: number, per: number): Float32Array {
    const TB = G.treeBase;
    const near = new Float32Array(per * per);
    const M = TB.reach * 1.9; // margin: trees just outside the tile still have a ring that reaches into it
    const T = G.tile;
    const trees = this.trees.treesInRect(ox - M, oz - M, ox + T + M, oz + T + M);
    for (const t of trees) {
      const R = TB.reach * (0.7 + 0.3 * Math.min(2, treeWidth(t.kind, t.scale)));
      const rIn = R * TB.core; // full density out to here, then a short soft rim
      const i0 = Math.max(0, Math.floor((t.x - R - ox) / G.cell));
      const i1 = Math.min(per - 1, Math.floor((t.x + R - ox) / G.cell));
      const j0 = Math.max(0, Math.floor((t.z - R - oz) / G.cell));
      const j1 = Math.min(per - 1, Math.floor((t.z + R - oz) / G.cell));
      for (let j = j0; j <= j1; j++) {
        const cz = oz + (j + 0.5) * G.cell;
        for (let i = i0; i <= i1; i++) {
          const cx = ox + (i + 0.5) * G.cell;
          const v = 1 - smooth(rIn, R, Math.hypot(cx - t.x, cz - t.z));
          if (v > near[j * per + i]) near[j * per + i] = v;
        }
      }
    }
    return near;
  }

  /** JUNGLE gate of a tile: the highest jungle density at its corners and centre (0 = no jungle anywhere in the tile, so no per-cell jungle test is needed). */
  private jungleTile(ox: number, oz: number): number {
    const T = G.tile;
    const d = (x: number, z: number): number => this.trees.denseAt(x, z);
    return Math.max(d(ox, oz), d(ox + T, oz), d(ox, oz + T), d(ox + T, oz + T), d(ox + T / 2, oz + T / 2));
  }

  /** Tufts and clumps of tile (tx, tz), tile-local coordinates, GRASS_STRIDE floats each. */
  place(tx: number, tz: number, stride = 1): Float32Array {
    const per = Math.round(G.tile / G.cell);
    const ox = tx * G.tile - HALF;
    const oz = tz * G.tile - HALF;
    const gx0 = tx * per;
    const gz0 = tz * per;
    const out: number[] = [];
    const s = this.sample;
    const P = G.patch;
    const grid = this.importanceGrid(tx, tz);
    const TB = G.treeBase;
    const near = TB.enabled ? this.treeNear(ox, oz, per) : null; // tree-base grass: the only place open-land grass grows
    const JG = G.jungle;
    const jTile = this.jungleTile(ox, oz); // > 0 only where the tile touches the dense jungle

    // stride > 1 (far LOD rings): only every stride-th cell of the global cell grid, so these tufts are exactly a subset of the full tile
    for (let j = 0; j < per; j += stride) {
      for (let i = 0; i < per; i += stride) {
        const rng = mulberry32(hash2D(this.seed ^ 0x6a55c, gx0 + i, gz0 + j));
        const roll = rng();
        const jx = rng();
        const jz = rng();
        const rScale = rng();
        const rYaw = rng();
        const rTint = rng();
        const rDry = rng();
        const x = ox + (i + jx) * G.cell;
        const z = oz + (j + jz) * G.cell;

        // 1. chance from noise only (most cells stop here): never a tuft outside a patch, fewer and smaller at its rim
        const lawn = this.lawnAt(x, z);
        const jd = jTile > 0.02 ? this.trees.denseAt(x, z) : 0; // dense jungle 0..1
        if (jd > JG.clear) continue; // NO GRASS inside the jungle: only trees and lata-pata (fern / shrub / creeper) grow there
        if (G.jungleOnly && lawn < 0.5 && jd <= G.jungleMin) continue; // 2026-11-23: grass only in the dense jungle
        const nearV = near ? near[j * per + i] : 0;
        let patch = near ? Math.max(nearV, lawn) : this.patchIn(x, z, tx, tz, grid);
        // MEADOW (2026-11-23): besides the rings round the trees, the patchy meadow grows again (the old patch noise: `grass.patch`, x `treeBase.meadow`); asked only when the cell could get a tuft at all
        if (near && TB.meadow > 0 && patch < 0.99 && roll < G.maxChance * this.mul * P.density * 1.05) patch = Math.max(patch, this.patchIn(x, z, tx, tz, grid) * TB.meadow);
        if (jd > 0.02) patch = Math.max(patch, JG.floor * jd);
        if (patch < P.minValue) continue;
        const rim = smooth(P.minValue, P.coreAt, patch); // 0 at the rim .. 1 in the core
        const lush = Math.max(smooth(-0.35, 0.25, this.meadow.fbm(x / 45, z / 45, 2)), lawn);
        let chance = (G.minChance + (G.maxChance - G.minChance) * lush) * this.mul * P.density * rim;
        if (near && lawn < 0.5 && nearV > 0.02) chance = TB.chance * this.mul * rim; // inside a tree ring the grass is thick (not the sparse open-land chance)
        chance *= 1 - G.forestThin * this.trees.forestAt(x, z) * (1 - lawn);
        if (jd > 0.02) chance = Math.max(chance, JG.chance * jd * this.mul * rim);
        chance *= 1 - lawn * (1 - G.city.density); // city lawn: `grass.city.density` x the open-meadow density (the 0.5 city thinning is gone)
        if (lawn >= 0.5) chance = Math.min(1, chance * G.city.dense); // 2026-11-21: city lawn = `city.dense` x more cells with a tuft (one tuft per cell at most, so roads / heights stay exact)
        if (roll >= chance) continue;

        // 2. terrain tests
        this.gen.sample(x, z, s);
        const h = s.h;
        if (!Number.isNaN(s.water) && h < s.water + 0.3) continue;
        chance *= smooth(3.5, 8, h) * (1 - smooth(G.heightFadeStart, G.heightFadeEnd, h));
        if (roll >= chance) continue;
        this.gen.sample(x + 1, z, this.sx);
        this.gen.sample(x, z + 1, this.sz);
        const slope = Math.hypot(this.sx.h - h, this.sz.h - h);
        if (slope >= G.maxSlope) continue;
        chance *= 1 - smooth(G.slopeFadeFrom, G.maxSlope, slope);
        if (roll >= chance) continue;
        if (this.blocked(x, z) || zoneKind(parkZone(x, z)) > Z_LAWN || zoneKind(hkGardenZone(x, z)) > Z_LAWN) continue; // park / HK pond garden: paths / beds / border have their own plants (placePark, placeHkGarden)

        const dry = Math.min(1, Math.max(0, smooth(G.dryFrom, G.dryTo, h) + (rDry - 0.5) * 0.2)) * (1 - lawn);
        // flag 2 = city lawn tuft (short, mown; may carry a small flower), 0 = normal tuft
        const stripe = lawn >= 0.5 ? hkLawnStripe(x, z) : 0; // STEP HK-10b: 6th float = 0.85..1.15 (unused) or 2.15 / 1.85 = light / dark ring of an infield lawn (GrassManager shades the tuft)
        out.push(x - ox, h - (lawn >= 0.5 ? 0.005 : 0.03), z - oz, (0.55 + 0.95 * rScale ** 1.5) * (P.edgeScale + (1 - P.edgeScale) * rim), rYaw * Math.PI * 2, stripe > 0 ? 2.15 : stripe < 0 ? 1.85 : 0.85 + rTint * 0.3, dry, lawn >= 0.5 ? (inPark(x, z) ? 8 : hkLawnAt(x, z) >= 0.5 ? 2.4 : 2) : jd > 0.3 ? 6 : 0); // flag 2.4 = Hatikamrul infield lawn (HK-FIX7: GrassManager makes it x hkLawnTall taller)

        // DENSE single grass: extra tufts in the same cell (flag 4 = never a flower). Their random numbers come after the first seven, one fixed set of
        // five per extra, so extra k is always the same tuft and a far ring (fewer extras) is a subset of the near ring. Not on the mown city lawn.
        if (lawn < 0.5) {
          const total = stride === 1 ? this.dense * (jd > G.jungleMin ? G.jungleDenseMul : 1) : 1; // far rings: no extras (they are not drawn there anyway); 2026-11-23: x jungleDenseMul inside the jungle
          const extras = total - 1; // may be fractional (7.5 -> 6.5 extras: the last one only in some cells)
          if (extras > 0) {
            const gx = this.sx.h - h; // ground slope per metre, so an extra tuft off the cell centre still sits on the ground
            const gz = this.sz.h - h;
            const edge = P.edgeScale + (1 - P.edgeScale) * rim;
            for (let k = 0; k < Math.ceil(extras); k++) {
              const ex = rng();
              const ez = rng();
              const es = rng();
              const ey = rng();
              const et = rng();
              if (k + 1 > extras && (ex * 13.7) % 1 >= extras - k) continue; // the fractional last extra
              const dx = (ex - jx) * G.cell;
              const dz = (ez - jz) * G.cell;
              out.push(x - ox + dx, h + gx * dx + gz * dz - 0.03, z - oz + dz, (0.55 + 0.95 * es ** 1.5) * edge, ey * Math.PI * 2, 0.85 + et * 0.3, dry, jd > 0.3 ? 6 : 4);
            }
          }
        }
      }
    }
    this.placeClumps(tx, tz, stride, out);
    this.placeMedian(tx, tz, stride, ox, oz, out);
    this.placePark(stride, ox, oz, out);
    this.placeHkGarden(stride, ox, oz, out); // STEP HK-10c
    return new Float32Array(out);
  }

  /**
   * CENTRAL PARK flowers (2026-11-22): dense wild-flower tufts in the oval beds (two colours) and the ring border. A fixed grid of `parkStep` m, one random stream per cell
   * (the same for every tile / ring); a far ring keeps every stride-th cell. Flag 9 + flower index (pick() turns it into that flower, mostly).
   */
  private placePark(stride: number, ox: number, oz: number, out: number[]): void {
    if (ox > PARK.x + PARK.R || ox + G.tile < PARK.x - PARK.R || oz > PARK.z + PARK.R || oz + G.tile < PARK.z - PARK.R) return;
    const step = 0.5;
    const i0 = Math.max(Math.ceil((Math.max(ox, PARK.x - PARK.R)) / step), Math.floor(ox / step));
    const i1 = Math.floor(Math.min(ox + G.tile, PARK.x + PARK.R) / step);
    const j0 = Math.max(Math.ceil((Math.max(oz, PARK.z - PARK.R)) / step), Math.floor(oz / step));
    const j1 = Math.floor(Math.min(oz + G.tile, PARK.z + PARK.R) / step);
    const s = this.sample;
    for (let j = j0; j < j1; j++) {
      if (j % stride !== 0) continue;
      for (let i = i0; i < i1; i++) {
        if (i % stride !== 0) continue;
        const rng = mulberry32(hash2D(this.seed ^ 0x9a4c1, i, j));
        const x = (i + rng()) * step;
        const z = (j + rng()) * step;
        const rScale = rng();
        const rYaw = rng();
        const rTint = rng();
        if (x < ox || x >= ox + G.tile || z < oz || z >= oz + G.tile) continue;
        const zn = parkZone(x, z);
        const kind = zoneKind(zn);
        if (kind !== Z_BED && kind !== Z_BORDER) continue;
        if (this.gen.railForm.inCorridor(x, z, 0)) continue; // under the viaduct: nothing
        this.gen.sample(x, z, s);
        out.push(x - ox, s.h - 0.02, z - oz, 0.9 + 0.7 * rScale ** 1.3, rYaw * Math.PI * 2, 0.85 + rTint * 0.3, 0, 9 + zoneFlower(zn));
      }
    }
  }

  /**
   * STEP HK-10c: the flowers of the two POND GARDENS (HK west loops): the same method as placePark (fixed 0.5 m grid, one random stream per cell, flag 9 + flower index) in the border ring and the 4 oval beds.
   */
  private placeHkGarden(stride: number, ox: number, oz: number, out: number[]): void {
    const gs = hkGardens();
    if (gs.length === 0) return;
    const step = 0.5;
    const s = this.sample;
    for (const Gd of gs) {
      if (ox > Gd.x + Gd.gr || ox + G.tile < Gd.x - Gd.gr || oz > Gd.z + Gd.gr || oz + G.tile < Gd.z - Gd.gr) continue;
      const i0 = Math.floor(Math.max(ox, Gd.x - Gd.gr) / step), i1 = Math.floor(Math.min(ox + G.tile, Gd.x + Gd.gr) / step);
      const j0 = Math.floor(Math.max(oz, Gd.z - Gd.gr) / step), j1 = Math.floor(Math.min(oz + G.tile, Gd.z + Gd.gr) / step);
      for (let j = j0; j <= j1; j++) {
        if (j % stride !== 0) continue;
        for (let i = i0; i <= i1; i++) {
          if (i % stride !== 0) continue;
          const rng = mulberry32(hash2D(this.seed ^ 0x9a4c2, i, j));
          const x = (i + rng()) * step;
          const z = (j + rng()) * step;
          const rScale = rng();
          const rYaw = rng();
          const rTint = rng();
          if (x < ox || x >= ox + G.tile || z < oz || z >= oz + G.tile) continue;
          const zn = hkGardenZone(x, z);
          const kind = zoneKind(zn);
          if (kind !== Z_BED && kind !== Z_BORDER) continue;
          if (this.blocked(x, z)) continue;
          this.gen.sample(x, z, s);
          if (!Number.isNaN(s.water) && s.h < s.water + 0.1) continue;
          out.push(x - ox, s.h - 0.02, z - oz, 0.9 + 0.7 * rScale ** 1.3, rYaw * Math.PI * 2, 0.85 + rTint * 0.3, 0, 9 + zoneFlower(zn));
        }
      }
    }
  }

  /** Median pieces by tile (built once): key tx * 4096 + tz -> [run, k, run, k ...]. */
  private medianIndex: Map<number, number[]> | null = null;

  /**
   * MEDIAN GRASS: tufts of the game's own grass (flag 5) on the soil of the raised road median, standing on the soil surface (road height + median kerb - soil drop).
   * Same deterministic hash per piece, so a tile asked twice gives the same tufts. Far rings (stride > 1) keep only every stride-th piece.
   */
  private placeMedian(tx: number, tz: number, stride: number, ox: number, oz: number, out: number[]): void {
    const MG = Config.city.median.grass;
    if (!MG.enabled) return;
    const plan = planMedians(this.gen.roads);
    if (!this.medianIndex) {
      const idx = new Map<number, number[]>();
      plan.runs.forEach((run, ri) => {
        for (let k = 0; k < run.n - 1; k++) {
          const mx = (run.p[k * MS] + run.p[(k + 1) * MS]) / 2;
          const mz = (run.p[k * MS + 2] + run.p[(k + 1) * MS + 2]) / 2;
          const key = Math.floor((mx + HALF) / G.tile) * 4096 + Math.floor((mz + HALF) / G.tile);
          let a = idx.get(key);
          if (!a) { a = []; idx.set(key, a); }
          a.push(ri, k);
        }
      });
      this.medianIndex = idx;
    }
    const list = this.medianIndex.get(tx * 4096 + tz);
    if (!list) return;
    const per = Math.max(1, Math.round(MG.perSeg * this.mul));
    const drop = Config.city.median.soilDrop;
    for (let n = 0; n < list.length; n += 2) {
      const run = plan.runs[list[n]];
      const k = list[n + 1];
      if (k % stride !== 0) continue;
      const a = k * MS;
      const b = (k + 1) * MS;
      const mh = Math.min(medianHalfAt(run, k), medianHalfAt(run, k + 1));
      // ROADS STEP 5 (D7): low grass only inside the sight zone of a U-turn opening
      const road = this.gen.roads.roads[run.roadId];
      const sightMul = road && uturnZoneHas(plan.uturns, run.roadId, run.p[a + 7], sightZoneLen(road)) ? Config.city.planting.grassScale : 1;
      const uw = mh - Math.min(run.kerbW, mh * 0.5) - 0.1; // stay on the soil
      if (uw < 0.15) continue;
      const rng = mulberry32(hash2D(this.seed ^ 0x3ed1a, list[n] * 7919 + k, 17));
      for (let t = 0; t < per; t++) {
        const f = rng();
        const u = (rng() * 2 - 1) * uw;
        const rScale = rng();
        const rYaw = rng();
        const rTint = rng();
        const x = run.p[a] + (run.p[b] - run.p[a]) * f + (run.p[a + 3] + (run.p[b + 3] - run.p[a + 3]) * f) * u;
        const z = run.p[a + 2] + (run.p[b + 2] - run.p[a + 2]) * f + (run.p[a + 4] + (run.p[b + 4] - run.p[a + 4]) * f) * u;
        const y = run.p[a + 1] + (run.p[b + 1] - run.p[a + 1]) * f + run.kerbH - drop - 0.02;
        out.push(x - ox, y, z - oz, (0.7 + 0.8 * rScale ** 1.3) * sightMul, rYaw * Math.PI * 2, 0.85 + rTint * 0.3, 0, 5);
      }
    }
  }

  /** City lawn only: is (x, z) within `baseReach` m of a tree trunk or in the `fenceReach` m band just outside a landmark plot (where a fence stands)? */
  private atTreeOrFence(x: number, z: number, spots: { x: number; z: number; scale: number }[]): boolean {
    const r = G.city.baseReach;
    for (const t of spots) {
      const rr = r * (0.7 + 0.3 * Math.min(2, t.scale));
      if ((x - t.x) * (x - t.x) + (z - t.z) * (z - t.z) < rr * rr) return true;
    }
    return !this.nearLandmark(x, z, 1) && this.nearLandmark(x, z, 1 + G.city.fenceReach);
  }

  /**
   * Big grass clumps of one tile on their own grid (`grass.clump.cell`). Positions are fixed per global cell, so a coarse LOD ring
   * (`clumpStride` > 1) is exactly a subset of the full tile. Appended to `out` with the clump flag = 1.
   */
  private placeClumps(tx: number, tz: number, stride: number, out: number[]): void {
    const C = G.clump;
    const lod = G.lods.find((l) => l.stride === stride);
    const cs = lod ? lod.clumpStride : 1;
    const per = Math.round(G.tile / C.cell);
    const ox = tx * G.tile - HALF;
    const oz = tz * G.tile - HALF;
    const gx0 = tx * per;
    const gz0 = tz * per;
    const s = this.sample;
    const P = G.patch;
    const grid = this.importanceGrid(tx, tz);
    // trees of this tile (+ a margin) for the tall clumps at tree bases; only tiles that touch a city need them
    const city = G.city;
    const T = G.tile;
    const spots = this.green.touches(ox, oz, ox + T, oz + T, city.edge) ? this.trees.treesInRect(ox - 3, oz - 3, ox + T + 3, oz + T + 3) : [];
    const JG = G.jungle;
    const jTile = this.jungleTile(ox, oz);
    for (let j = 0; j < per; j += cs) {
      for (let i = 0; i < per; i += cs) {
        const rng = mulberry32(hash2D(this.seed ^ 0x7c1a9, gx0 + i, gz0 + j));
        const roll = rng();
        const jx = rng();
        const jz = rng();
        const rScale = rng();
        const rYaw = rng();
        const rTint = rng();
        const rDry = rng();
        const x = ox + (i + jx) * C.cell;
        const z = oz + (j + jz) * C.cell;

        // 1. clumps only inside patches (close together, overlapping), fewer and smaller at the rim
        const jd = jTile > 0.02 ? this.trees.denseAt(x, z) : 0; // dense jungle 0..1
        if (jd > JG.clear) continue; // NO grass clumps inside the jungle either
        if (G.jungleOnly && this.lawnAt(x, z) < 0.5 && jd <= G.jungleMin) continue; // 2026-11-23: grass only in the dense jungle
        let patch = this.patchIn(x, z, tx, tz, grid);
        if (jd > 0.02) patch = Math.max(patch, JG.floor * jd);
        if (patch < P.minValue) continue;
        const rim = smooth(P.minValue, P.coreAt, patch);
        const lawn = this.lawnAt(x, z);
        // CITY LAWN: a few small clumps scattered over the lawn; tall ones at tree bases and along plot fences (flag 3)
        let flag = 1;
        let sizeMul = 1;
        let chance: number;
        if (lawn >= 0.5) {
          if (this.atTreeOrFence(x, z, spots)) {
            flag = 3;
            sizeMul = city.baseScale;
            chance = city.baseChance;
          } else {
            sizeMul = city.clumpScale;
            chance = city.clumpChance;
          }
          chance *= this.mul;
        } else {
          chance = P.clumpChance * smooth(0.25, 0.85, patch) * this.mul * (1 - lawn);
          chance *= 1 - G.forestThin * this.trees.forestAt(x, z);
          if (jd > 0.02) chance = Math.max(chance, JG.clumpChance * jd * this.mul);
          // HIGHWAY VERGE: next to the gravel shoulder of a country road the clumps are dense and tall (verge.reach m wide)
          const V2 = G.verge;
          this.gen.roads.maskAt(x, z, V2.reach / 0.6, this.vmask);
          const verge = this.vmask[1] * (1 - lawn);
          if (verge > 0.2) {
            chance = Math.max(chance, V2.clumpChance * smooth(0.2, 0.7, verge) * this.mul);
            sizeMul = 1 + (V2.tall - 1) * smooth(0.2, 0.7, verge);
          }
        }
        if (roll >= chance) continue;

        // 2. terrain tests (same rules as the tufts)
        this.gen.sample(x, z, s);
        const h = s.h;
        if (!Number.isNaN(s.water) && h < s.water + 0.3) continue;
        chance *= smooth(3.5, 8, h) * (1 - smooth(G.heightFadeStart, G.heightFadeEnd, h));
        if (roll >= chance) continue;
        this.gen.sample(x + 1, z, this.sx);
        this.gen.sample(x, z + 1, this.sz);
        const slope = Math.hypot(this.sx.h - h, this.sz.h - h);
        if (slope >= G.maxSlope) continue;
        chance *= 1 - smooth(G.slopeFadeFrom, G.maxSlope, slope);
        if (roll >= chance) continue;
        if (this.blocked(x, z) || zoneKind(parkZone(x, z)) > Z_LAWN || zoneKind(hkGardenZone(x, z)) > Z_LAWN) continue; // park / HK pond garden: paths / beds / border have their own plants (placePark, placeHkGarden)

        const dry = Math.min(1, Math.max(0, smooth(G.dryFrom, G.dryTo, h) + (rDry - 0.5) * 0.2)) * (1 - lawn);
        // flag 1 = a clump of the open land (may carry seed plumes), 7 = a clump inside the dense jungle (shady tussocks only), 3 = city tall clump
        out.push(x - ox, h - 0.03, z - oz, (0.75 + 0.7 * rScale ** 1.2) * (P.edgeScale + (1 - P.edgeScale) * rim) * sizeMul, rYaw * Math.PI * 2, 0.85 + rTint * 0.3, dry, flag === 1 && jd > 0.3 ? 7 : flag);
      }
    }
  }
}

