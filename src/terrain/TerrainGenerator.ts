import { Config } from '../core/Config';
import { Seed, mulberry32 } from '../world/Seed';
import { Noise2D } from './Noise';
import { RiverNetwork } from './RiverNetwork';
import { HK_INFIELD_PONDS, HK_POND_WOBBLE, hkPadHeight, hkPadNear } from '../roads/ring/HkInfieldData';
import { LakeSet, type TerrainSample } from './Lakes';
import { RoadNetwork } from '../roads/RoadNetwork';
import { RailNetwork } from '../rail/RailNetwork';
import { RailFormation } from '../rail/RailFormation';
import { islandHeight } from './Island';
import { nearSeaAllIslands, nearSeaIslands, seaAllIslandsHeight, seaIslandsHeight, southSeaFloor } from './SeaIslands';
import { seaAllActive, seaAllTarget, seaAllWeight } from './SeaAll';
import { AirportSite, SEA_AIRPORT_DEF } from '../airport/AirportSite';
import { ArmySite } from '../army/ArmySite';
import { FarmPads } from '../farm/FarmPads';
import { FARM_AREAS } from '../farm/FarmAreas';
import { PortFormation } from '../port/PortFormation';
import { MallSite, MALL_PLOT } from '../mall/MallSite';
import { StationPads } from '../parking/StationPads';
import { LibrarySite, LIBRARY_PLOT } from '../library/LibrarySite';
import { ProtoSite, PROTO_HALF, protoToWorld } from '../buildings/ProtoSite';
import { ResidentialFlat, BANK_REACH } from './ResidentialFlat';
import { areaWeight } from './ResidentialAreas';
/** RESIDENTIAL LEVEL: flat terrace (m) at road level on each side of a residential road (covers the building plots). */
const PLATEAU_M = 28;
import { BUILDING_PLACEMENTS } from '../buildings/Placements';
import { FILL_PLACEMENTS } from '../buildings/PlacementsFill';
import { BigWater } from './BigWater';
import { RiverReconnect } from './RiverReconnect';
import { CENTRE_ROADS } from '../roads/debug/RoadCentreData';
import { boguraDem, overpassPadWeight } from '../bogura/BoguraTerrain';
import { boguraWaterAt, makeWaterHit, waterGround } from '../bogura/water/BoguraWater';
import { areaPad, satmathaPad } from '../bogura/areas/BoguraAreas';
import { roadSurfaceAt } from '../bogura/RoadLift';
import { HOUSING_STREETS } from '../roads/debug/HousingStreetData';

const smoothstep = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export interface CitySite {
  x: number;
  z: number;
  /** Height (m above sea) of the flat ground. */
  height: number;
  /** Fully flat inside this radius. */
  coreRadius: number;
  /** Terrain blends back to natural beyond this radius. */
  blendRadius: number;
}

/**
 * The shape of the world. `heightAt(x, z)` is a pure function of world coordinates (metres) and the seed,
 * so every chunk, LOD level, collider and worker agrees on the same ground - no cracks, nothing stored.
 *
 * Layers: domain-warped fBm hills, ridged mountain ranges, flat plains, flat city sites,
 * mountain rim around N/E/W edges, and sea along the whole southern edge (sea level = 0).
 *
 * STAGE 3: rivers (RiverNetwork) and lakes (LakeSet) are carved into this function in `sample()`.
 */
const ROAD_SURF = { s: 0, c: 0 };

export class TerrainGenerator {
  private noise: Noise2D;
  readonly sites: CitySite[];
  readonly rivers: RiverNetwork;
  readonly lakes: LakeSet;
  /** STAGE 6: roads + bridges. Cut & fill is applied inside sample(), so every chunk/worker/collider sees the same road. */
  readonly roads: RoadNetwork;
  /** STAGE 12: the railway (plan, long section, structures) and its earthworks, applied after the roads in sample(). */
  readonly rail: RailNetwork;
  readonly railForm: RailFormation;
  /** STAGE 14: the sea port (quay decks, dredged basin, breakwater), applied after the railway in sample(). */
  readonly portForm: PortFormation;
  /** City Mall: a level building pad next to the spawn crossing (applied last in sample(), so it is the same in every chunk, worker and collider). */
  readonly mall = new MallSite();
  private mallMask = new Float32Array(2);
  /** City Library: a level building pad south of the F7 road, west of the railway viaduct (applied last in sample(), same in every chunk, worker and collider). */
  readonly library = new LibrarySite();
  private libraryMask = new Float32Array(2);
  /** Prototype building (police station) on the field south of F6, west of F5: a level pad (applied last in sample(), same in every chunk, worker and collider). */
  readonly protoBuilding = new ProtoSite();
  private protoMask = new Float32Array(2);
  /** Airport (north-east): only its own pad + skirt is levelled (applied late in sample(), same in every chunk, worker and collider). */
  readonly airport = new AirportSite();
  /** The SEA AIRPORT (reclaimed land in the sea south of the coast): its own pad + skirt + causeway, filled up to SEA_AIRPORT_FLOOR. */
  readonly airportSea = new AirportSite(SEA_AIRPORT_DEF);
  private airportSeaMask = new Float32Array(2);
  private airportMask = new Float32Array(2);
  /** Army camp (north-west, on the low flat land at the foot of the big hill): only its own pad + skirt is levelled, same rules as the airport. */
  readonly army = new ArmySite();
  private armyMask = new Float32Array(2);
  /** The agriculture areas (FarmAreas.ts): each one is a fully flat circle (applied late in sample(), same in every chunk, worker and collider). */
  readonly farmPads = new FarmPads();
  /** STEP 4: level pads of the road-side fuel stations / charge points (src/parking/RoadStationSites.ts). */
  readonly stationPads = new StationPads();
  private stationMask = new Float32Array(2);
  private hkPadMask = new Float32Array(2);
  /** FLAT RESIDENTIAL STEP 2: the 6 flat residential zones are levelled (ResidentialFlat.ts). Applied in sample() after the natural ground and before the road earthworks; roads / rail are planned on natural ground and are not changed. */
  readonly residentialFlat = new ResidentialFlat((x, z, o) => { this.rivers.edgeDistance(x, z, o); this.lakes.edgeDistance(x, z, BANK_REACH, o); });
  private scratch: TerrainSample = { h: 0, water: NaN, fx: 0, fz: 0 };
  /** OUR BOGURA water lookup scratch (one generator per thread, sampleNatural never re-enters) */
  private wHit = makeWaterHit();
  private wRes = { water: NaN, fx: 0, fz: 0 };
  /** BIG WATER (2026-11-30): wider rivers + the middle hill lake, a LATE layer applied at the very end of sample() (src/terrain/BigWater.ts, Config.terrain.bigWater). */
  readonly bigWater: BigWater;
  /** RIVER STEP R2b: re-cuts the main river through the level pads that buried it (src/terrain/RiverReconnect.ts, Config.terrain.river.reconnect). */
  readonly riverReconnect: RiverReconnect;
  private bwMask = new Float32Array(2);
  private bwObst = new Map<number, number[]>();
  /** BIG WATER: true where something exists (road, rail, pad, building, farm, eng area, power line, residential zone). Set by planBigWater(). */
  /** BIG WATER step B2: what liftBridges did (one line per target). */
  bridgeLog: string[] = [];
  bwBlocked: ((x: number, z: number) => boolean) | null = null;
  /** The building pads (mall, library) only exist once their floor heights are known: roads + railway are planned on natural ground. */
  private padsReady = false;

  constructor(seed: number) {
    this.noise = new Noise2D(seed);
    this.sites = TerrainGenerator.makeSites(seed);
    const base = (x: number, z: number) => this.baseHeightAt(x, z);
    this.rivers = new RiverNetwork(base);
    this.bigWater = new BigWater(this.rivers);
    this.riverReconnect = new RiverReconnect(this.rivers);
    this.lakes = new LakeSet(seed, base, this.sites, this.rivers);
    this.rivers.moveStpReach(); // STP reach: after the lakes (their RNG sees the old river), before roads / rail / pads
    // STEP HK-10a: the ponds inside the Hatikamrul loops (only with the switch ON; they are added AFTER every older lake)
    if (Config.roads.hatikamrul.enabled) for (const p of HK_INFIELD_PONDS) this.lakes.addFixedPond(p.x, p.z, p.R, p.level, p.depth, HK_POND_WOBBLE);
    // roads are planned on the natural ground INCLUDING the island (the island roads and the long bridge to the island need it)
    this.roads = new RoadNetwork(this.sites, (x, z, o) => this.sampleGround(x, z, o));
    // the port needs the finished roads (it keeps clear of them); it is ready before the railway is planned
    this.portForm = new PortFormation(this.roads);
    // the railway is planned on natural ground + the finished roads (it never touches road earthworks)
    this.rail = new RailNetwork(this);
    this.railForm = new RailFormation(this.rail);
    this.roads.addJ1Arms(); // STEP J1-e2: the J1 arms join the road network after the railway is planned (the railway cannot change)
    this.roads.addRteLanes(); // STEP RE-9: ground-level RT-E slip lanes (Config.roads.junctionRteLanes), after the rail, before the corridor roads
    this.roads.addCorridorRoads(); // STEP CRR-5b: the 5 rail-corridor roads, AFTER the rail, railForm and the J1 arms (Config.roads.corridorRoads, default OFF)
    // RESIDENTIAL LEVEL (2026-11-19): the C / L / R2 / R4 roads inside the flat residential zones are laid on the flat ground (road level = ground level). After the railway (it cannot change): the weight fades out near the rail corridor and near every other road.
    this.roads.reprofileResidential(
      (x, z, o) => { this.sampleGround(x, z, o); this.residentialFlat.apply(x, z, o); },
      (x, z) => Math.max(this.residentialFlat.weightAt(x, z), areaWeight(x, z)),
      (x, z) => (this.railForm.inCorridor(x, z, 90) ? (this.railForm.inCorridor(x, z, 60) ? (this.railForm.inCorridor(x, z, 35) ? (this.railForm.inCorridor(x, z, 15) ? 0 : 0.25) : 0.5) : 0.75) : 1),
      (x, z) => this.residentialFlat.weightAt(x, z),
      PLATEAU_M,
    );
    this.roads.addHkCdRoads(); // STEP HK-9c-2 sub-step 2: the dry stretches of the Hatikamrul C-D roads + slips (Config.roads.hatikamrul.enabled), after reprofileResidential, last of all so no old road sees them
    if (Config.terrain.bigWater.enabled) this.bridgeLog = this.roads.liftBridges(Config.terrain.bigWater.bridges); // BIG WATER step B2: longer + higher bridges at chosen river crossings
    // the mall floor = the natural ground height at the plot centre (the plot is nearly level there, +-0.4 m)
    // the mall floor = the MEDIAN natural ground over its (bent) plot
    {
      const mh: number[] = [];
      for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) { // M1: the whole (large) plot box, 41 x 41 samples
        const x = MALL_PLOT.x0 + ((MALL_PLOT.x1 - MALL_PLOT.x0) * i) / 40, z = MALL_PLOT.z0 + ((MALL_PLOT.z1 - MALL_PLOT.z0) * j) / 40;
        if (!this.mall.onPlot(x, z)) continue;
        this.sampleGround(x, z, this.scratch);
        mh.push(this.scratch.h);
      }
      mh.sort((a, b) => a - b);
      this.mall.floorY = mh[mh.length >> 1];
    }
    // the library floor = the MEDIAN natural ground over its plot (the field is level to a few cm)
    const lh: number[] = [];
    for (let i = 0; i <= 8; i++) {
      for (let j = 0; j <= 8; j++) {
        this.sampleGround(LIBRARY_PLOT.x0 + ((LIBRARY_PLOT.x1 - LIBRARY_PLOT.x0) * i) / 8, LIBRARY_PLOT.z0 + ((LIBRARY_PLOT.z1 - LIBRARY_PLOT.z0) * j) / 8, this.scratch);
        lh.push(this.scratch.h);
      }
    }
    lh.sort((a, b) => a - b);
    this.library.floorY = lh[lh.length >> 1];
    // the prototype building floor = the MEDIAN natural ground over its plot
    {
      const ph: number[] = [];
      for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
        const pw = protoToWorld(((i - 4) / 4) * PROTO_HALF.x, ((j - 4) / 4) * PROTO_HALF.z); // the turned plot (8 x 8 grid over it)
        this.sampleGround(pw.x, pw.z, this.scratch);
        ph.push(this.scratch.h);
      }
      ph.sort((a, b) => a - b);
      this.protoBuilding.floorY = ph[ph.length >> 1];
    }
    // the airport floor = the MEDIAN natural ground over its pad (rolling land: the pad is cut and filled to this level)
    {
      const R = this.airport.rect, ah: number[] = [];
      for (let i = 0; i <= 30; i++) for (let j = 0; j <= 12; j++) {
        this.sampleGround(R.x0 + ((R.x1 - R.x0) * i) / 30, R.z0 + ((R.z1 - R.z0) * j) / 12, this.scratch);
        ah.push(this.scratch.h);
      }
      ah.sort((a, b) => a - b);
      this.airport.floorY = ah[ah.length >> 1];
    }
    // the sea airport floor = the MEDIAN natural ground over its pad, but never below its fill height (the pad stands in the sea)
    {
      const R = this.airportSea.rect, ah: number[] = [];
      for (let i = 0; i <= 30; i++) for (let j = 0; j <= 12; j++) {
        this.sampleGround(R.x0 + ((R.x1 - R.x0) * i) / 30, R.z0 + ((R.z1 - R.z0) * j) / 12, this.scratch);
        ah.push(this.scratch.h);
      }
      ah.sort((a, b) => a - b);
      this.airportSea.floorY = Math.max(ah[ah.length >> 1], this.airportSea.def.minFloor ?? -1e9);
    }
    // the army camp floor = the MEDIAN natural ground over its pad
    {
      const R = this.army.rect, ah: number[] = [];
      for (let i = 0; i <= 30; i++) for (let j = 0; j <= 12; j++) {
        this.sampleGround(R.x0 + ((R.x1 - R.x0) * i) / 30, R.z0 + ((R.z1 - R.z0) * j) / 12, this.scratch);
        ah.push(this.scratch.h);
      }
      ah.sort((a, b) => a - b);
      this.army.floorY = ah[ah.length >> 1];
    }
    // the floor of every agriculture area = the MEDIAN natural ground over its circle (rings of probes, 12 points each)
    FARM_AREAS.forEach((a, n) => {
      const gh: number[] = [];
      for (let ring = 0; ring <= 8; ring++) {
        const rr = (a.r * ring) / 8, pts = ring === 0 ? 1 : 12;
        for (let q = 0; q < pts; q++) {
          const ang = (q / pts) * Math.PI * 2;
          this.sampleGround(a.cx + Math.cos(ang) * rr, a.cz + Math.sin(ang) * rr, this.scratch);
          gh.push(this.scratch.h);
        }
      }
      gh.sort((p, q) => p - q);
      this.farmPads.floors[n] = gh[gh.length >> 1];
    });
    // FLAT RESIDENTIAL STEP 3: flat pads under the building plots of the 6 flat zones (level = median of the zone ground over the plot)
    this.residentialFlat.buildPlots([...BUILDING_PLACEMENTS, ...FILL_PLACEMENTS], (x, z) => {
      this.sampleGround(x, z, this.scratch);
      this.residentialFlat.apply(x, z, this.scratch);
      return this.scratch.h;
    });
    this.padsReady = true;
    this.planBigWater(base);
    this.riverReconnect.plan((x, z, o) => this.sampleGround(x, z, o), (x, z, o) => this.sample(x, z, o), () => this.makeSample()); // RIVER R2b: after BigWater is planned
  }

  /** BIG WATER: plans the wider rivers once everything else exists. `blocked` = something exists here (road, rail, pad, building, farm, engineering area, power line, residential zone). */
  private planBigWater(base: (x: number, z: number) => number): void {
    if (!this.bigWater.enabled) return;
    const H = 100, key = (x: number, z: number): number => (Math.floor(x / H) + 100) * 1000 + (Math.floor(z / H) + 100);
    const put = (x: number, z: number, r: number): void => {
      const k = key(x, z);
      let l = this.bwObst.get(k);
      if (!l) this.bwObst.set(k, (l = []));
      l.push(x, z, r);
    };
    const line = (pts: ReadonlyArray<ReadonlyArray<number | string>>, r: number): void => {
      for (let i = 0; i < pts.length; i++) {
        const px = pts[i][0] as number, pz = pts[i][1] as number;
        put(px, pz, r);
        if (i === 0) continue;
        const ax = pts[i - 1][0] as number, az = pts[i - 1][1] as number, L = Math.hypot(px - ax, pz - az), n = Math.ceil(L / 15);
        for (let q = 1; q < n; q++) put(ax + ((px - ax) * q) / n, az + ((pz - az) * q) / n, r);
      }
    };
    for (const b of [...BUILDING_PLACEMENTS, ...FILL_PLACEMENTS]) put(b.x, b.z, Math.hypot(b.W, b.D) / 2 + 25);
    const cls: Record<string, number> = { 6: 50, 4: 42, 2: 34, A: 34, C: 28, L: 25 };
    for (const r of CENTRE_ROADS) line(r.pts, cls[String(r.cls)] ?? 40); // planned centrelines (not built yet): keep clear
    for (const r of HOUSING_STREETS) line(r.pts, cls[r.cls] ?? 30);
    const m = this.bwMask;
    const blocked = (x: number, z: number): boolean => {
      if (this.roads.liftedDeckAt(x, z)) return false; // under the inside of a lifted bridge deck the river may be widened
      this.roads.vegMaskAt(x, z, 1, m);
      if (m[0] > 0 || m[1] > 0.01) return true;
      if (this.railForm.inCorridor(x, z, 50)) return true;
      if (this.airport.near(x, z) || this.airportSea.near(x, z) || this.army.near(x, z) || this.mall.near(x, z)
        || this.library.near(x, z) || this.protoBuilding.near(x, z) || this.stationPads.near(x, z) || this.farmPads.near(x, z) || hkPadNear(x, z)) return true;
      if (this.residentialFlat.weightAt(x, z) > 0.02) return true;
      const cx = Math.floor(x / H), cz = Math.floor(z / H);
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const l = this.bwObst.get((cx + i + 100) * 1000 + (cz + j + 100));
          if (!l) continue;
          for (let q = 0; q < l.length; q += 3) if (Math.hypot(x - l[q], z - l[q + 1]) < l[q + 2]) return true;
        }
      }
      return false;
    };
    this.bwBlocked = blocked; // kept for the bridge step (B1/B2): 'does something exist here'
    this.bigWater.plan(base, blocked, (x, z) => this.roads.nearLiftedDeck(x, z, 160));
  }

  makeSample(): TerrainSample {
    return { h: 0, water: NaN, fx: 0, fz: 0 };
  }

  /**
   * Full ground + water information at (x, z):
   *   out.h     ground height (rivers, valleys and lakes already carved in)
   *   out.water water surface height, or NaN if there is no water nearby (water is visible where h < water)
   *   out.fx/fz flow velocity of the water (m/s), 0 for lakes and sea
   */
  sample(x: number, z: number, out: TerrainSample): void {
    this.sampleGround(x, z, out);
    if (Config.bogura.enabled) {
      out.h = areaPad(x, z, out.h);
      // EVCITY PLACES AT REAL BOGURA SPOTS (Config.bogura.evcPlace): their level pads. Before the road surface below, so every real road keeps its own level across them.
      if (this.padsReady) {
        if (this.airport.near(x, z)) out.h = this.airport.height(x, z, out.h);
        if (this.airportSea.near(x, z)) out.h = this.airportSea.height(x, z, out.h);
        if (this.army.near(x, z)) out.h = this.army.height(x, z, out.h);
        if (this.mall.near(x, z)) out.h = this.mall.height(x, z, out.h);
        if (this.library.near(x, z)) out.h = this.library.height(x, z, out.h);
        if (this.protoBuilding.near(x, z)) out.h = this.protoBuilding.height(x, z, out.h);
      }
      // ROADS ON THE GROUND (RoadLift.ts): on a road the ground IS the smooth road surface (cut or fill, so no bumps under the wheels),
      // blended to the natural ground just outside it; the embankment side slopes stand above the fields
      if (roadSurfaceAt(x, z, ROAD_SURF)) {
        const roadH = ROAD_SURF.s; // the exact road plane: no micro relief under the pavement (Roktim: smooth, the pavement's ground is a plane)
        const fill = Math.max(out.h, roadH);
        out.h = fill + (roadH - fill) * ROAD_SURF.c;
      }
      out.h = satmathaPad(x, z, out.h); // Satmatha + 100 m: dead flat, roads too (Roktim)
      this.roads.apply(x, z, out);
      return;
    } // OUR BOGURA: real ground + rivers + the real-area pads (no EVCity pads)
    this.residentialFlat.apply(x, z, out); // FLAT RESIDENTIAL STEP 2: before the road earthworks, so the embankments grade to the flat ground
    if (this.padsReady && this.farmPads.near(x, z)) out.h = this.farmPads.height(x, z, out.h); // agriculture areas: fully flat, also before the road earthworks
    this.roads.apply(x, z, out);
    this.railForm.apply(x, z, out);
    this.portForm.apply(x, z, out); // STAGE 14: sea port earthworks
    // City Mall pad: it gives way wherever a road / junction pad covers the ground, so roads stay exactly as planned
    if (this.padsReady && this.mall.near(x, z)) {
      this.roads.maskAt(x, z, 1, this.mallMask);
      const k = 1 - this.mallMask[1];
      if (k > 0) out.h = this.mall.height(x, z, out.h, k);
    }
    // City Library pad: also gives way to roads / junction pads
    if (this.padsReady && this.library.near(x, z)) {
      this.roads.maskAt(x, z, 1, this.libraryMask);
      const k = 1 - this.libraryMask[1];
      if (k > 0) out.h = this.library.height(x, z, out.h, k);
    }
    // Prototype building pad: also gives way to roads / junction pads
    if (this.padsReady && this.protoBuilding.near(x, z)) {
      this.roads.maskAt(x, z, 1, this.protoMask);
      const k = 1 - this.protoMask[1];
      if (k > 0) out.h = this.protoBuilding.height(x, z, out.h, k);
    }
    // Airport pad: gives way to roads and to the railway corridor (the airport branch runs just south of it)
    if (this.padsReady && this.airport.near(x, z) && !this.railForm.inCorridor(x, z, 6)) {
      this.roads.maskAt(x, z, 1, this.airportMask);
      const k = 1 - this.airportMask[1];
      if (k > 0) out.h = this.airport.height(x, z, out.h, k);
    }
    // Sea airport pad + causeway: filled up out of the sea; gives way to roads (the causeway meets the coast road) and to the railway corridor
    if (this.padsReady && this.airportSea.near(x, z) && !this.railForm.inCorridor(x, z, 6)) {
      this.roads.maskAt(x, z, 1, this.airportSeaMask);
      const k = 1 - this.airportSeaMask[1];
      if (k > 0) out.h = this.airportSea.height(x, z, out.h, k);
    }
    // Army camp pad: gives way to roads and to the railway corridor, like the airport
    if (this.padsReady && this.army.near(x, z) && !this.railForm.inCorridor(x, z, 6)) {
      this.roads.maskAt(x, z, 1, this.armyMask);
      const k = 1 - this.armyMask[1];
      if (k > 0) out.h = this.army.height(x, z, out.h, k);
    }
    // STEP 4: level pads of the road-side fuel stations / charge points (they give way to roads, like the other pads)
    if (this.padsReady && this.stationPads.near(x, z)) {
      this.roads.maskAt(x, z, 1, this.stationMask);
      const k = 1 - this.stationMask[1];
      if (k > 0) out.h = this.stationPads.height(x, z, out.h, k);
    }
    // HK-10d: the four Hatikamrul loop infields are LEVEL (flat pads, they give way to roads like the other pads; nothing with the switch OFF)
    if (hkPadNear(x, z) && Number.isNaN(out.water)) {
      this.roads.maskAt(x, z, 1, this.hkPadMask);
      const k = 1 - this.hkPadMask[1];
      if (k > 0) out.h = hkPadHeight(x, z, out.h, k);
    }
    // RIVER R2b: the main river is re-cut through the pads that buried it (gives way to roads / junction pads, like BigWater)
    if (this.riverReconnect.active && this.riverReconnect.near(x, z)) {
      this.roads.maskAt(x, z, 1, this.bwMask);
      const kr = this.roads.liftedDeckAt(x, z) ? 1 : 1 - this.bwMask[1]; // under a lifted bridge deck the river may be cut (same rule as BigWater)
      if (kr > 0) this.riverReconnect.apply(x, z, out, kr);
    }
    // BIG WATER (LAST of all, gives way to roads / junction pads like the pads above): wider rivers + the middle hill lake
    if (this.bigWater.active && this.bigWater.near(x, z)) {
      this.roads.maskAt(x, z, 1, this.bwMask);
      const k = this.roads.liftedDeckAt(x, z) ? 1 : 1 - this.bwMask[1];
      if (k > 0) this.bigWater.apply(x, z, out, k);
    }
  }

  /** Natural ground + the main island (no roads): the ground the roads are planned and cut into. */
  sampleGround(x: number, z: number, out: TerrainSample): void {
    this.sampleNatural(x, z, out);
    if (Config.bogura.enabled) return;
    this.applyIsland(x, z, out);
    this.applySeaIslands(x, z, out);
    this.applySeaAll(x, z, out);
    this.applySeaAllIslands(x, z, out);
  }

  /**
   * SEA ALL (Config.world.seaAll, S5-1): 5 km of new sea round the map. Only OUTSIDE the old square + the south sea (weight 0 inside, so the old ground is bit-for-bit the same).
   * The old ground (mountain rim, old sea floor) slopes down to the flat sea floor. A river that happens to run outside the square is dried where the ground is already mostly sea.
   */
  private applySeaAll(x: number, z: number, out: TerrainSample): void {
    if (!seaAllActive()) return;
    const w = seaAllWeight(x, z);
    if (w <= 0) return;
    const target = seaAllTarget(this.noise, x, z);
    out.h = w >= 1 ? target : out.h + (target - out.h) * w;
    if (w > 0.25 && out.water !== Config.terrain.seaLevel) { out.water = NaN; out.fx = 0; out.fz = 0; }
    if (Number.isNaN(out.water) && out.h < 0.6) out.water = Config.terrain.seaLevel;
  }

  /** SEA ALL ISLANDS (S5-3, SeaAllIslands.ts): islands, barrier chains, rock stacks and reefs in the new sea. They stay outside the old core and its 700 m blend, so the old ground is never touched. */
  private applySeaAllIslands(x: number, z: number, out: TerrainSample): void {
    if (!seaAllActive() || !Config.world.seaAll.islands || !nearSeaAllIslands(x, z)) return;
    out.h = seaAllIslandsHeight(this.noise, x, z, out.h);
    if (Number.isNaN(out.water) && out.h < 0.6) out.water = Config.terrain.seaLevel;
  }

  /** SOUTH SEA (Config.world.southSea): the real-shaped islands of the 20 km x 10 km sea (SeaIslands.ts). Far from every island nothing happens. */
  private applySeaIslands(x: number, z: number, out: TerrainSample): void {
    if (z < 5500 || !Config.world.southSea.enabled || !nearSeaIslands(x, z)) return;
    out.h = seaIslandsHeight(this.noise, x, z, out.h);
    if (Number.isNaN(out.water) && out.h < 0.6) out.water = Config.terrain.seaLevel;
  }

  /**
   * The main island (Island.ts) is added after rivers and lakes but BEFORE the roads (the island has its own roads and the bridge).
   * Rivers / lakes are planned on baseHeightAt(). Far from the island islandHeight() returns its input.
   */
  private applyIsland(x: number, z: number, out: TerrainSample): void {
    const I = Config.terrain.island;
    if (Math.hypot(x - I.x, z - I.z) > I.radius * (1 + I.wobble) * 1.6) return; // far away: nothing to do
    out.h = islandHeight(this.noise, x, z, out.h);
    if (Number.isNaN(out.water) && out.h < 0.6) out.water = Config.terrain.seaLevel; // sea around the island
  }

  /** Natural ground + water (hills, rivers, lakes, sea) WITHOUT roads. Roads are planned on this. */
  sampleNatural(x: number, z: number, out: TerrainSample): void {
    out.h = this.baseHeightAt(x, z);
    out.water = NaN;
    out.fx = 0;
    out.fz = 0;
    if (Config.bogura.enabled) {
      // OUR BOGURA WATER: rivers and ponds from the KMZ / KML polygons (tools/make_bogura_water.py, src/bogura/water): the bed is cut below the
      // water, the banks slope up to the natural ground (river bank 8-15 m, 5-10 m deep; pond bank 2-3 m, 2-4 m deep)
      if (boguraWaterAt(x, z, this.wHit)) {
        out.h = waterGround(out.h, this.wHit, this.wRes);
        out.water = this.wRes.water;
        out.fx = this.wRes.fx;
        out.fz = this.wRes.fz;
      }
      return;
    }
    this.rivers.apply(x, z, out);
    this.lakes.apply(x, z, out);
    if (Number.isNaN(out.water) && out.h < 0.6) out.water = Config.terrain.seaLevel; // sea
  }

  /** Terrain height in metres at world position (x, z), including rivers and lakes. */
  heightAt(x: number, z: number): number {
    this.sample(x, z, this.scratch);
    return this.scratch.h;
  }

  /** Deterministic flat zones reserved for future cities. Site 0 is always the map centre (spawn). */
  static makeSites(seed: number): CitySite[] {
    if (Config.bogura.enabled) return []; // OUR BOGURA: no EVCity city sites (flat discs, city plan, city trees)
    const rng = mulberry32(new Seed(seed).chunkSeed(7, 7));
    const mk = (x: number, z: number): CitySite => ({
      x,
      z,
      height: 14 + rng() * 12,
      coreRadius: 600,
      blendRadius: 1200,
    });
    const sites = [mk(0, 0)];
    let tries = 0;
    while (sites.length < 3 && tries++ < 100) {
      const x = (rng() * 2 - 1) * 3000;
      const z = -3200 + rng() * 4000;
      if (sites.every((s) => Math.hypot(s.x - x, s.z - z) > 2400)) sites.push(mk(x, z));
    }
    return sites;
  }

  /** Natural land only (hills, mountains, plains, cities, coast) - before rivers and lakes are carved in. */
  baseHeightAt(x: number, z: number): number {
    const n = this.noise;
    if (Config.bogura.enabled) return boguraDem(x, z) + 0.35 * n.fbm(x * 0.02, z * 0.02, 2) * (1 - overpassPadWeight(x, z)); // OUR BOGURA: real ground + a little micro relief
    const half = Config.world.size / 2;

    // Domain warping: bends all features so nothing looks grid-aligned.
    const wx = x + 140 * n.fbm(x * 0.0008 + 17.3, z * 0.0008 - 4.1, 3);
    const wz = z + 140 * n.fbm(x * 0.0008 - 9.7, z * 0.0008 + 31.9, 3);

    // Large-scale masks
    const mMask = smoothstep(-0.14, 0.26, n.fbm(wx * 0.00032 + 100, wz * 0.00032 - 40, 3));
    const plain = smoothstep(0.02, 0.38, -n.fbm(wx * 0.00022 - 70, wz * 0.00022 + 30, 2)) * (1 - mMask);
    const lowN = n.fbm(wx * 0.00018, wz * 0.00018, 2);
    const ridge = n.ridged(wx * 0.00085 + 5, wz * 0.00085 + 9, 5);
    const hills = n.fbm(wx * 0.0026, wz * 0.0026, 4);
    const detail = n.fbm(x * 0.011, z * 0.011, 3);

    // Coast line: sea occupies the southern edge (+z). The line wiggles so it is not straight.
    const coastLine = 2300 + 380 * n.fbm(x * 0.0006 + 3, z * 0.0006 + 3, 3);
    const landMul = 1 - 0.92 * smoothstep(coastLine - 1000, coastLine + 100, z);

    // Base land + rolling hills + fine detail
    let h = 30 + lowN * 8;
    h += hills * 32 * (1 - 0.88 * plain) * landMul;
    h += detail * 2.2;

    // Mountain ranges (ridged noise)
    h += mMask * (40 + 360 * Math.pow(ridge, 1.2)) * landMul;

    // Flat plains
    h = lerp(h, 14 + lowN * 3 + detail * 1.2, plain * 0.85);

    // Flat, gentle zones reserved for cities
    for (const s of this.sites) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d >= s.blendRadius) continue;
      const t = 1 - smoothstep(s.coreRadius, s.blendRadius, d);
      h = lerp(h, s.height + detail * 0.8 + hills * 1.5, t);
    }

    // Mountain rim along north, east and west edges (hides the end of the world)
    const e = Math.min(z + half, half - x, half + x);
    const rim = 1 - smoothstep(-800, 1500, e);
    h += rim * rim * (200 + 260 * ridge);

    // Soft ceiling so nothing exceeds Config.terrain.maxHeight
    const top = Config.terrain.maxHeight - 250;
    if (h > top) h = top + 250 * Math.tanh((h - top) / 250);

    // Sea along the southern edge
    const t = smoothstep(coastLine, coastLine + 1400, z);
    const seaFloor = -45 - 45 * smoothstep(coastLine + 1400, coastLine + 3200, z);
    h = h * (1 - t) + seaFloor * t;

    // SOUTH SEA: deeper towards the south, a few shallow banks (the old square, z < 5200, is unchanged)
    if (z > 5200 && Config.world.southSea.enabled) h = southSeaFloor(n, x, z, h);

    return h;
  }
}
