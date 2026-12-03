import { Config } from '../core/Config';
import { ROAD_CORRECTIONS, ROAD_FIXES, replaceCorner, straightenThrough, type RoadFix } from './RoadCorrections';
import { DISTRICT_LINKS, DISTRICT_LINK_SNAP, ISLAND_PLAN, MAIN_EDGES, MAIN_NODES, PRIMARY, SECONDARY } from './RoadPlan';
import type { TerrainSample } from '../terrain/Lakes';
import type { CitySite } from '../terrain/TerrainGenerator';
import { chunkKey, worldToChunkCoord } from '../world/WorldGrid';
import type { BridgeSpec, CulvertSpec, JunctionSpec, PadSpec, RoadInfo, RoadKind, RoadSpec, SurfaceKind } from './RoadTypes';
import { buildJunctionPads } from './Junctions';
import { J1Terrain } from './junction/GroundJ1Terrain';
import { buildAutoJunction, type PadResult } from './JunctionAuto';
import { AutoPadTerrain } from './JunctionAutoTerrain';
import { siteUnits, unitPad, type UTurnUnit } from './UTurnUnits';
import { hash2D, mulberry32 } from '../world/Seed';
import { planLocalStreets } from './LocalRoads';
import { CityPlan } from '../city/CityPlan';
import { DIVIDED_SECTIONS, sectionFor } from './RoadSection';
import { buildInterchange, type InterchangeModel, type RoadSection as IcSection } from '../interchange';
import type { LocalAreaStat } from './LocalRoads';
import { planRing, sectionFields } from './ring/RingRoad';
import { SECTION_M6, SECTION_M8 } from './standards/SectionTable';
import { RING_DESIGN_SPEED } from './alignment/RingAlignment';
import { J1_ARM_DATA, type J1ArmData } from './junction/J1ArmData';
import { ISLAND_LINK_DATA } from './island/IslandLinkData';
import { R6_LINE_DATA } from './r6/R6LineData';
import { R6_NEW_LINE_DATA } from './r6/R6NewLineData';
import { r6TenWithLink } from './r6/R6TenLink';
import { R6_SLIP_DATA } from './r6/R6SlipData';
import { RTE_SLIP_DATA } from './junction/RteGeometry';
import { RTE_STRUCT_FRAME, RTE_RAMP_STRUCTS } from './junction/RteStructData';
import { RTE_M3_DATA } from './junction/RteM3Data';
import { RTE_M4_DATA } from './junction/RteM4Data';
import { RTE_VIADUCT_WIDENING, RTE_STEM_OUTBOUND, RTE_STEM_INBOUND } from './junction/RteWidthData';
import { R4_NEW_LINE_DATA } from './r4/R4NewLineData';
import { j300Active, J300_DROP_ROADS, J300_TRIM_ROADS, trimLineAtPoint, bendTailToHeading, j300R4JoinHeading, J300_SIDE_ROADS, joinSideRoadToArm } from './junction/J300Switch'; // J9-a, J10 step 0
import { J300Carve, J300C } from './junction/J300Carve'; // J9-b
import { j300InFootprint } from './junction/J300Footprint'; // J9-d
import { CLASS_R4_OPEN, CLASS_R2_OPEN, CLASS_C_ZONE, CLASS_L_ZONE } from './standards/ClassSections';
import { R2_NEW_LINE_DATA } from './r2/R2NewLineData';
import { C_NEW_LINE_DATA } from './c/CNewLineData';
import { L_NEW_LINE_DATA } from './l/LNewLineData';
import { CITY_SHP_LINE_DATA } from './city/CityShpLineData';
import { CORRIDOR_ROAD_DATA, type CorridorPiece } from './crr/CorridorRoadData';
import { buildJunctionRegistry, type JunctionRegistry } from './JunctionRegistry';
import { STRUCT, STRUCT_CARVE } from './ring/RingStructures';
import { NODE_VIADUCT } from './ring/NodeViaductData';
import { HkTerrain } from './ring/HkTerrain';
import { hkFrame, hkWorld } from './ring/HkRamps';
import { HK_CD_ROADS } from './ring/HkCdRoadData';
/** STEP HK-9b2: width (m) over which the loop-ramp cut fades out toward another road. */
const HK_ROAD_FADE = 8;
import { SCENARIOS, cutRange, nearestPoint, uvToWorld, type ScenarioSpec } from '../interchange/scenario/J6Scenario';

/** Natural terrain WITHOUT roads (hills, rivers, lakes, sea). Roads are planned on top of this. */
export type NaturalSampler = (x: number, z: number, out: TerrainSample) => void;

const smoothstep = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};

const KIND = {
  // GRASS 4: highways outside the cities have a narrow dirt / gravel shoulder (Config.city.highway.shoulder, 1.5 m), then the grass verge
  highway: { halfWidth: 7, shoulder: Config.city.highway.shoulder, lanes: 4, speedKmh: 100, maxGrade: 0.08, step: 8 },
  local: { halfWidth: 4.5, shoulder: 1.3, lanes: 2, speedKmh: 50, maxGrade: 0.1, step: 6 },
  arterial: { halfWidth: 5.5, shoulder: 1.6, lanes: 2, speedKmh: 70, maxGrade: 0.09, step: 8 },
  collector: { halfWidth: 4.8, shoulder: 1.4, lanes: 2, speedKmh: 50, maxGrade: 0.1, step: 8 },
  roundabout: { halfWidth: 4.5, shoulder: 1.3, lanes: 1, speedKmh: 30, maxGrade: 0.1, step: 3 },
  // INTERCHANGE ramp (src/interchange): one-way, one lane. No road of this kind exists until the interchange wiring (Step 2b) adds them; the numbers are the defaults of RoadAdapter.
  ramp: { halfWidth: 4.2, shoulder: 1.2, lanes: 1, speedKmh: 50, maxGrade: 0.05, step: 8 },
} as const;
/** Radius (m) around the city centre inside which roads are not re-shaped (see nearCity). */
const NEAR_CITY = 0;
/** Earthen tracks keep this far (m) from the city centre (the railway and the city fill are fitted around it). */
const EARTH_MIN_CITY = 0;
/** Earthen (kacha) farm / village track. */
const KIND_EARTH = { halfWidth: 2.2, shoulder: 0.9, lanes: 1, speedKmh: 25, maxGrade: 0.12, step: 6 } as const;

/** Site layout (all inside the flat 600 m core of a city site). */
const CELL = 64;
const MAX_EMB = 40;
/** STEP 5.2 daylight roads (the ring): side slopes as height per metre of run, cut 1:2 and fill 1:3 (Step 3 design rules), and the longest cut / fill face (m) that is built. */
const DAY_CUT = 1 / 2;
const DAY_FILL = 1 / 3;
const DAY_MAX = 200;
/** STEP 3: softness (m) of the rounded corners of the daylight slope, and the run (m) over which it grows from 0 at the platform edge. */
const DAY_SOFT = 1.0;
const DAY_EASE_RUN = 2;
/** Where the hill is steeper than the 1:2 cut slope, the cut face gets steeper (a rock cut) up to this rise per metre of run (4 = 76 degrees); steeper hills stay a wall (needs a tunnel / retaining wall). User decision: if a hill must be cut, cut it. */
const DAY_CUT_MAX = 4;
const BRIDGE_MIN_WET = 1; // wet width (m) from which a bridge is built. Every river crossing is a bridge: an embankment would dam the river
/** Fill higher than this (m) beside a river valley is replaced by a viaduct (a long bridge) instead of a huge earth dam. */
const VIADUCT_FILL = 7.5;
/** How far (m) from the road a river still counts as 'beside the road' for the viaduct rule. */
const VIADUCT_RIVER_REACH = 110;
/** STEP 5.3b (the ring): a fill higher than this (m) is a viaduct even without a river beside it (user: the 41 m fill near station 15540 must become a viaduct, not a 120 m wide earth dam). */
const RING_VIADUCT_TALL = 25;

interface RawRoad {
  /** 1 = main, 2 = primary, 3 = secondary, 4 = tertiary (see RoadPlan.ts). */
  tier: 1 | 2 | 3 | 4;
  kind: RoadKind;
  name: string;
  closed: boolean;
  pts: number[][];
  /** Open ring road: last point == first point; its ends are pinned to the same height. */
  loop?: boolean;
  /** Fixed surface heights at the first / last point (shared junction heights of the main network). */
  endY?: [number, number];
  /** Local streets: own cross-section (the plan gives each area its own street width) and the CityPlan area. */
  halfWidth?: number;
  shoulder?: number;
  lanes?: number;
  speedKmh?: number;
  areaId?: string;
  /** Local streets: surface height knots [distance along (m), y], linear in between. */
  knots?: number[][];
  /** Places where this road crosses another one (heights are matched there). */
  cross?: number[][];
  /** Earthen track (see KIND_EARTH). */
  earth?: boolean;
  /** Interchange ramp: the finished surface height of every point (used as it is: no smoothing, no grade repair; see buildFixedProfile). */
  fixedY?: number[];
  /** PROVISIONAL grade limit of a scenario road (default: the class limit, KIND). */
  maxGrade?: number;
  /** STEP 5.2 (the ring): terrain beside the road follows straight daylight slopes (RoadSpec.daylight). */
  daylight?: boolean;
  /** AUTO MERGE: asphalt half width per point (RoadSpec.halfAt). */
  halfAt?: number[];
  /** STEP 5.1 (the ring): own cross-section that replaces the Config section of the road kind (metres from the centreline, see roads/ring/RingRoad.ts). */
  section?: { halfWidth: number; medianHalf: number; laneW: number; shyOuter: number; lanesPerDir: number };
}

/**
 * Procedural road network (deterministic: same seed -> same roads, in the main thread and in every worker).
 *
 * It is built TIER BY TIER (Config.roads.activeTier, plan data in RoadPlan.ts) so the network grows stage by stage:
 *  Tier 1  MAIN roads: outer ring freeway + central N-S and E-W freeways, routed with A* over a coarse grid
 *          (grade + water penalties, sea forbidden) through waypoints that are snapped to good ground.
 *  Every road gets a smooth height PROFILE: moving average of the ground, then a grade limit
 *  (max 8 % on highways) that balances cut and fill, with extra clearance over water.
 *  Wet stretches >= 18 m become bridges (beam < 60 m, arch above); shorter ones become culverts.
 *  `apply()` cuts and fills the terrain along the roads (called from TerrainGenerator.sample()).
 */
export class RoadNetwork {
  readonly roads: RoadSpec[] = [];
  readonly bridges: BridgeSpec[] = [];
  readonly culverts: CulvertSpec[] = [];
  readonly junctions: JunctionSpec[] = [];
  /** Interchanges that were built (Config.roads.interchange): the models of src/interchange. Empty while the flag is off. */
  readonly interchanges: InterchangeModel[] = [];
  /** SCENARIOS (Config.roads.scenario): what each scenario did to the generated roads, and anything that did not fit. Empty while the flag is off. */
  readonly scenarios: { id: string; applied: boolean; issues: string[]; cut: { roadId: number; name: string; keep: string; removed: number }[]; addedRoadIds: number[] }[] = [];
  /** Engineered intersections (flat pads with kerb returns), see Junctions.ts. */
  pads: PadSpec[] = [];
  /** Why a junction cluster did not get a pad (debug / tests). */
  padSkipped: string[] = [];
  private trim = new Map<number, Uint8Array>();
  /** STEP J1-e1: the ground-level J1 (pad + lane zones of the four arms), or null. Carves the terrain and keeps the EVLab pad off it. */
  j1: J1Terrain | null = null;
  /** AUTO CONNECT AT GRADE (A-5, Config.roads.autoJunction): terrain carve + mesh data of the listed junction pads. null while the flag is off. */
  autoPads: AutoPadTerrain | null = null;
  /** What the auto pads did (checks, headless script scripts/junction-auto-mesh-check.ts): every listed id with its result. */
  readonly autoInfo: { id: string; built: boolean; why: string }[] = [];
  /** A-5c: ribbon segments removed because an auto pad covers them (0 with the flag OFF). */
  autoTrimmed = 0;
  /** STEP 4c: the U-turn units that were built as auto pads (the traffic RoadGraph reads them for the AI U-turn). Empty with the flags OFF. */
  readonly uturnUnits: UTurnUnit[] = [];
  private autoOut = { w: 0, y: 0, inside: false, emb: 10 };
  private autoCells = new Set<number>();
  private j1Out = { w: 0, y: 0 };
  private j1Cells = new Set<number>();
  private padCells = new Map<number, number[]>();
  private chunkPads = new Map<string, number[]>();
  /** Where the main roads meet, after snapping (id -> [x, z]). */
  readonly mainNodes = new Map<string, number[]>();
  /** Heights of the main junction nodes (id -> surface height), identical for every road that ends there. */
  private nodeY = new Map<string, number>();
  /** How many A* searches found no path (the road then falls back to a straight line). Must be 0. */
  routeFallbacks = 0;
  /** Indices (RoadPlan.DISTRICT_LINKS) of links that were dropped: no real path, or the finished road overlapped another road at a different height. */
  readonly droppedLinks: { index: number; why: string }[] = [];
  /** Links that only fit after a repair (built from the other end / cut before a conflict and joined to the road in the way). */
  readonly repairedLinks: number[] = [];
  /** Stage 10B: per area, how many local streets were built (and why lattice streets were rejected). */
  readonly localStats: LocalAreaStat[] = [];
  /** Local street groups that could not be joined to a main road and were removed. */
  localDropped = 0;
  /** Island bridge / island roads: what was built, and anything that did not fit (debug / tests). */
  readonly islandInfo: { built: string[]; issues: string[] } = { built: [], issues: [] };
  /** Rotation (rad) of the street grid of each city site that has local streets. */
  readonly localAngle = new Map<number, number>();

  // --- flat segment arrays (fast lookup, identical in every thread) ---
  private segRoad: Int32Array = new Int32Array(0);
  private segPt: Int32Array = new Int32Array(0);
  private sax = new Float64Array(0);
  private saz = new Float64Array(0);
  private sbx = new Float64Array(0);
  private sbz = new Float64Array(0);
  private say = new Float64Array(0);
  private sby = new Float64Array(0);
  private sea = new Float32Array(0);
  private seb = new Float32Array(0);
  private shw = new Float32Array(0);
  private score = new Float32Array(0);
  private sbridge = new Uint8Array(0);
  private searth = new Uint8Array(0);
  /** 1 = the terrain beside this segment follows daylight slopes (ring, STEP 5.2). */
  private sday = new Uint8Array(0);
  /** LEVEL LOCK (user 2026-11-22): 1 = piece of a merge tail (RTE-TAIL-*); 2 = piece of an on-ground main road (not a ramp, not earth, no bridge) whose pavement ground must keep its own level where a tail runs beside it. */
  private stailguard = new Uint8Array(0);
  private tailCells = new Set<number>();
  /** Cut slope (rise per metre of run) of the daylight face at the two ends of the segment. */
  private sca = new Float32Array(0);
  private scb = new Float32Array(0);
  /** 1 = the segment lies inside a planned city area (sidewalk, kerb, tree pits, hedges: Config.city.roadside), 0 = open country. */
  private scity = new Uint8Array(0);
  private cityPlan: CityPlan | null = null;
  /** Number of earthen tracks (stats). */
  earthTracks = 0;
  private cells = new Map<number, Int32Array>();
  private chunkSegs = new Map<string, number[]>();

  /** Names of the diagonal arterials by angle (45 SE, 135 SW, 225 NW, 315 NE): the middle ring attaches to them. */
  private diagonals: Record<number, string> = {};

  private scratch: TerrainSample = { h: 0, water: NaN, fx: 0, fz: 0 };

  constructor(
    private sites: CitySite[],
    private natural: NaturalSampler,
  ) {
    // tier by tier: a tier is planned AFTER the previous one is built, so it can attach to the finished roads
    const tiers: ((out: RawRoad[]) => void)[] = [(o) => this.layoutMain(o), (o) => this.layoutPrimary(o), (o) => this.layoutSecondary(o), (o) => this.layoutLocal(o)];
    for (let k = 0; k < Math.min(Config.roads.activeTier, tiers.length); k++) {
      const raws: RawRoad[] = [];
      tiers[k](raws);
      // tier 2/3 roads are checked like the district links: a road that runs along another road, loops back onto it or crosses it
      // at a different height is cut back and joined with a T junction (see addRepaired)
      for (const r of raws) (k === 1 || k === 2 ? this.addRepaired(r) : this.addRoad(r));
      // the district links attach to the FINISHED roads of tiers 1-3, so they are planned after them
      if (k === 2) {
        this.layoutDistrictLinks();
        if (Config.roads.island) this.layoutIsland();
      }
    }
    this.layoutRing(); // ROADS STEP 5.1: the 8-lane ring (Config.roads.ring), before the scenarios and the pads
    this.applyScenarios(); // after all tiers, BEFORE the pads: pads, median, bridges, traffic graph then see the edited network
    this.applyRoadFixes(); // RC03 (RoadCorrections.ts ROAD_FIXES): after the scenarios, before the pads and the railway
    const pr = buildJunctionPads(this.roads, this.natural);
    this.pads = pr.pads;
    this.padSkipped = pr.skipped;
    this.trim = pr.trimmed;
    // junction records inside a pad are the pad centre (height = pad plane)
    for (const j of this.junctions) {
      for (const p of this.pads) {
        if (Math.hypot(j.x - p.x, j.z - p.z) < p.rCore) {
          j.x = p.x;
          j.z = p.z;
          j.y = p.y;
          break;
        }
      }
    }
    this.checkScenarioPads();
    this.layoutEarthen();
    this.layoutInterchanges();
    if (Config.roads.junctionJ1.enabled) this.j1 = new J1Terrain(Config.roads.junctionJ1);
    this.buildSegments();
  }

  /**
   * ROADS STEP 5.1: the 8-lane RING ROAD (M8) as one closed highway road. Alignment (Step 2), height (Step 3) and cross-section (Step 4.1) come from
   * roads/ring/RingRoad.ts; the surface heights are used exactly as designed (fixedY, like the interchange ramps). Nothing happens while Config.roads.ring.enabled is false.
   * Bridges / viaducts / culverts of the ring are Step 5.3, the mesh and terrain cut Step 5.2 (until then the old road ribbon draws it).
   */
  private layoutRing(): void {
    const C = Config.roads.ring;
    if (!C.enabled) return;
    const plan = planRing(C.step);
    this.addRoad({
      tier: 1,
      kind: 'highway',
      name: 'M8',
      closed: true,
      pts: plan.pts,
      fixedY: plan.ys,
      halfWidth: plan.section.halfWidth,
      shoulder: plan.section.shoulder,
      lanes: plan.section.lanesPerDir * 2,
      speedKmh: plan.designKmh,
      maxGrade: 0.04,
      section: plan.section,
      daylight: true,
    });
    this.bridgeRing(this.roads[this.roads.length - 1]); // STEP 5.3b
  }

  /**
   * STEP 5.3b: the structures of the ring. A stretch becomes a structure (BridgeSpec) when the centreline is WET (every river crossing is a bridge: no dam across a river)
   * or when the fill is higher than VIADUCT_FILL beside a river valley (rule D4: viaduct instead of a huge earth dam). Each structure gets an approach slab (STRUCT.approach)
   * at both ends, and neighbouring stretches are joined. This is data only (BridgeSpec + RoadSpec.bridgeOf): the terrain rule is in apply(), the designs / meshes follow in 5.3c+.
   * The closed ring is not wrapped around its start point (no structure lies there: ground check, station 0).
   */
  private bridgeRing(r: RoadSpec): void {
    const n = r.xs.length;
    const step = r.step;
    const flag = new Uint8Array(n);
    const lev = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      this.natural(r.xs[i], r.zs[i], this.scratch);
      const w = this.scratch.water;
      if (!Number.isNaN(w) && this.scratch.h < w + 0.3 && this.scratch.h > 2) {
        flag[i] = 1;
        lev[i] = w;
      } else if (r.ys[i] - r.hNat[i] > RING_VIADUCT_TALL || (r.ys[i] - r.hNat[i] > VIADUCT_FILL && this.riverBeside(r, i))) flag[i] = 2;
    }
    // STEP HK-8d-2: the node viaduct (Config.roads.hatikamrul, default OFF): every point between the two approach slabs is a structure point, so the stretch becomes one structure with the slabs added below
    if (Config.roads.hatikamrul.enabled && r.name === 'M8') for (let i = 0; i < n; i++) { const d = r.cum[i] - NODE_VIADUCT.stationM; if (d >= NODE_VIADUCT.deckD0 && d <= NODE_VIADUCT.deckD1) flag[i] = 2; }
    const appr = Math.ceil(STRUCT.approach / step);
    const zones: { a: number; b: number }[] = [];
    for (let i = 0; i < n; i++) {
      if (!flag[i]) continue;
      const a = Math.max(0, i - appr);
      const b = Math.min(n - 1, i + appr);
      const last = zones[zones.length - 1];
      if (last && a - last.b <= 3) last.b = Math.max(last.b, b);
      else zones.push({ a, b });
    }
    this.registerStructures(r, zones, lev);
  }

  /**
   * STEP J1-e2: adds the four M8 arms of J1 AFTER the railway is planned (TerrainGenerator calls this once the railway exists). Why: the railway router reads the roads and moves its line away from them,
   * but THE RAILWAY CANNOT CHANGE (user, 2026-11-14): the arms were designed against the railway plan without them (6.1d). So the railway is planned on the network without the arms, and the arms
   * join the network afterwards (terrain carve, ribbon, structures). Deterministic like everything else: main thread and workers run the same constructor.
   */
  private j1ArmsAdded = false;

  addJ1Arms(): void {
    const armsOn = Config.roads.junctionJ1Arms.enabled && Config.roads.junctionJ1.enabled;
    const linkOn = Config.roads.islandLink.enabled && Config.roads.ring.enabled; // STEP 17.1g-a: the island link M6-1 joins at the same moment (the railway plan must not see it either)
    const r6On = Config.roads.r6Roads.enabled; // STEP G6: the R6 roads join at the same moment (the railway plan must not see them either)
    const r4On = Config.roads.r4New.enabled; // STEP B7-3: the new R4 lines join at the same moment too
    const r2On = Config.roads.r2New.enabled; // STEP B7-4: the new R2 lines join at the same moment too
    const cOn = Config.roads.cNew.enabled; // STEP B7-5: the new C lines join at the same moment too
    const lOn = Config.roads.lNew.enabled; // STEP B7-6: the new L lines join at the same moment too
    const shpOn = Config.roads.shpCity.enabled; // STEP CITY-SHP-2: the drawn city streets join at the same moment too
    if ((!armsOn && !linkOn && !r6On && !r4On && !r2On && !cOn && !lOn && !shpOn) || this.j1ArmsAdded) return;
    this.j1ArmsAdded = true; // STEP RAIL-A: the railway calls this before its long section, TerrainGenerator calls it again later (no-op then)
    const before = this.roads.length;
    this.layoutJ1Arms();
    this.layoutIslandLink();
    this.layoutR6Roads();
    this.layoutR4Roads();
    this.layoutR2Roads();
    this.layoutCRoads();
    this.layoutLRoads();
    if (this.roads.length === before) return;
    this.chunkSegs.clear();
    this.padCells.clear();
    this.chunkPads.clear();
    this.cells.clear();
    this.j1Cells.clear();
    this.autoCells.clear();
    this.buildSegments();
    this.hkReady = true; // STEP HK-9b2: ring, J1-S arm and island link now exist, the loop-ramp cut can be built
  }

  // =====================================================================================
  // STEP CRR-5b: the 5 RAIL-CORRIDOR ROADS (4 lanes along the rail viaduct, pier row = median)
  // =====================================================================================
  /** What addCorridorRoads built, per piece (headless checks, scripts/crr-check.ts). Empty while the flag is off. */
  readonly corridorReport: { name: string; roadId: number; length: number; maxGrade: number; maxCut: number; maxFill: number; minClearMargin: number | null; anchors: { road: string; dy: number; dist: number }[]; issues: string[] }[] = [];
  private corridorAdded = false;

  /**
   * STEP CRR-5b: adds the rail-corridor roads from CORRIDOR_ROAD_DATA. TerrainGenerator calls this AFTER `rail`, `railForm` and the J1 arms exist, NOT inside addJ1Arms (that one runs before the rail long section):
   * so the railway never sees the new asphalt (no pier moves, no new steel span, THE RAILWAY CANNOT CHANGE). Existing roads are not changed. Same finishing as addJ1Arms (clear the lookup tables, buildSegments).
   * NO junction pad, traffic link or median mesh for the new nodes here (CRR-5c / CRR-3): the ends are free, a crossing with an existing road is only a height match.
   */
  addCorridorRoads(): void {
    if (!Config.roads.corridorRoads.enabled || this.corridorAdded) return;
    this.corridorAdded = true;
    const before = this.roads.length;
    for (const piece of CORRIDOR_ROAD_DATA) {
      try {
        this.layoutCorridorPiece(piece);
      } catch (err) {
        console.warn(`[corridor road ${piece.name}] skipped: ${err instanceof Error ? err.message : String(err)}`); // a wrong piece must never break the world build
      }
    }
    if (this.roads.length === before) return;
    this.chunkSegs.clear();
    this.padCells.clear();
    this.chunkPads.clear();
    this.cells.clear();
    this.j1Cells.clear();
    this.autoCells.clear();
    this.buildSegments();
  }

  /** STEP RE-9 (ground lanes): what addRteLanes built (headless check scripts/rte-lane-check.ts). */
  readonly rteLaneReport: { name: string; roadId: number; length: number; points: number }[] = [];
  private rteLanesAdded = false;

  /**
   * STEP RE-9: the GROUND-LEVEL slip lanes of RT-E (RTE-A2S, RTE-S2A from RteGeometry.ts, made by tools/rte-slips.py) as one-way ramp roads, finished heights used exactly (fixedY), terrain follows daylight slopes.
   * Same method as the R6 slips. The part of a slip that lies inside an arm viaduct window (stem d 160..271) is NOT a ground road: the widened viaduct (RteMesh wedge) carries it. Called by TerrainGenerator AFTER the rail
   * (the railway never sees the new asphalt, THE RAILWAY CANNOT CHANGE). Existing roads are not changed. Switch: Config.roads.junctionRteLanes (a wrong piece must never break the world build).
   */
  addRteLanes(): void {
    if (!Config.roads.junctionRteLanes.enabled || this.rteLanesAdded) return;
    this.rteLanesAdded = true;
    const before = this.roads.length;
    try {
      this.layoutRteLanes();
    } catch (err) {
      console.warn(`[RTE lanes] skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (this.roads.length === before) return;
    this.chunkSegs.clear();
    this.padCells.clear();
    this.chunkPads.clear();
    this.cells.clear();
    this.j1Cells.clear();
    this.autoCells.clear();
    this.buildSegments();
  }

  /**
   * LEVEL CLEARANCE (user 2026-11-22, saw-tooth / cliff between a ramp tail and the main road). A ramp that runs beside another road at a different LEVEL needs room for its embankment (fill 1:3)
   * or cut (1:2): measured on the M4L tail the ramp was 2 m beside the ring and up to 6.6 m above it, so its fill face fell onto the ring pavement (219 of 759 pavement samples off the road level)
   * and the terrain lattice drew it as a saw-tooth. Rule: the RIBBON inner edge must stay >= slope * (|level difference| - free) from the paved edge of the other road; points that are too close are moved
   * outward (away from the other road), the displacement is smoothed (Lipschitz `lat` m per m, so the plan stays a gentle curve) and is 0 at the two ends of the ramp (the bridge end is fixed).
   * Where the levels agree (the merge zone) nothing moves.
   */
  private levelClearance(pts: number[][], ys: number[], hw: number, shoulder: number): number[][] {
    const C = Config.roads.autoMerge;
    if (!C.enabled || pts.length < 4) return pts;
    const n = pts.length, rib = hw + shoulder, need = new Array<number>(n).fill(0), dir: number[][] = pts.map(() => [0, 0]);
    for (let i = 0; i < n; i++) {
      let best = Infinity, req = 0, nx = 0, nz = 0;
      for (const r of this.roads) {
        if (r.kind === 'ramp' || r.earth) continue;
        const f = this.footOn(r, pts[i][0], pts[i][1]), gr = f.d - r.halfWidth - rib;
        if (gr > 30 || gr >= best) continue;
        const dy = ys[i] - f.y, ex = Math.max(0, Math.abs(dy) - C.levelFree);
        best = gr; req = Math.max(0, ex * (dy > 0 ? C.fillSlope : C.cutSlope) - gr);
        const l = Math.hypot(pts[i][0] - f.cx, pts[i][1] - f.cz) || 1; nx = (pts[i][0] - f.cx) / l; nz = (pts[i][1] - f.cz) / l;
      }
      need[i] = req; dir[i] = [nx, nz];
    }
    if (need.every((v) => v < 0.01)) return pts;
    const STEP = 4, L = C.lateralGrade * STEP, out = new Array<number>(n);
    for (let i = 0; i < n; i++) { let m = 0; for (let j = 0; j < n; j++) m = Math.max(m, need[j] - L * Math.abs(i - j)); out[i] = Math.min(m, L * Math.min(i, n - 1 - i) * 1.0 + 1e-9); }   // upper envelope with slope L, zero at both ends
    for (let pass = 0; pass < 3; pass++) for (let i = 1; i < n - 1; i++) out[i] = Math.max(out[i], (out[i - 1] + out[i] + out[i + 1]) / 3 - 1e-9);   // light smoothing that never lowers a value below its own
    return pts.map((p, i) => (out[i] > 0.005 ? [p[0] + dir[i][0] * out[i], p[1] + dir[i][1] * out[i]] : p));
  }

  /** Nearest point of a road's centre line (closed roads include the wrap segment): foot, level, distance, tangent. */
  private footOn(r: RoadSpec, x: number, z: number): { cx: number; cz: number; y: number; d: number; tx: number; tz: number } {
    let best = Infinity, cx = 0, cz = 0, y = 0, tx = 1, tz = 0;
    const n = r.xs.length, m = r.closed ? n : n - 1;
    for (let k = 0; k < m; k++) {
      const k2 = (k + 1) % n, vx = r.xs[k2] - r.xs[k], vz = r.zs[k2] - r.zs[k], l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - r.xs[k]) * vx + (z - r.zs[k]) * vz) / l2));
      const px = r.xs[k] + t * vx, pz = r.zs[k] + t * vz, d = Math.hypot(x - px, z - pz);
      if (d < best) { best = d; cx = px; cz = pz; y = r.ys[k] + (r.ys[k2] - r.ys[k]) * t; const l = Math.sqrt(l2); tx = vx / l; tz = vz / l; }
    }
    return { cx, cz, y, d: best, tx, tz };
  }

  /**
   * AUTO MERGE (user 2026-11-22: 'road to road connection must joint automatically, smooth, and merge'). General rule for an open road (used for the ramp tails):
   * when an END of the road arrives beside another road (paved edge gap <= maxGap) and runs roughly parallel to it (<= maxAngle), the last `length` metres are replaced by a MERGE: the ribbon narrows
   * smoothly (smoothstep, slope 0 at both ends) to a point and its inner edge slides onto the paved edge of the other road, the level follows the other road. No overlap of the two ribbons
   * (they are built on the same ground heightfield, overlap = z-fight), no abrupt end. Returns the new centre line / levels and the asphalt half width per point (RoadSpec.halfAt).
   * Not handled here: a road that ends at a right angle (T joint) is a junction pad, see Junctions.ts.
   */
  private autoMergeEnds(pts0: number[][], ys0: number[], hw: number, shoulder: number): { pts: number[][]; ys: number[]; halfAt: number[] } | null {
    const C = Config.roads.autoMerge;
    if (!C.enabled || pts0.length < 3) return null;
    let P = pts0.map((p) => [p[0], p[1]]), Y = ys0.slice(), H = P.map(() => hw), done = false;
    const sm = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
    const rib = hw + shoulder, STEP = 4;
    for (const atStart of [false, true]) {
      if (atStart) { P.reverse(); Y.reverse(); H.reverse(); }                               // always work on the END of the arrays
      const n = P.length, e = P[n - 1], a = P[Math.max(0, n - 4)];
      let tx = e[0] - a[0], tz = e[1] - a[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      let best: { r: RoadSpec; g: number } | null = null;
      for (const r of this.roads) {
        if (r.kind === 'ramp' || r.earth) continue;
        const f = this.footOn(r, e[0], e[1]), g = f.d - r.halfWidth - hw;
        if (g < -0.5 || g > C.maxGap) continue;
        if (Math.abs(tx * f.tx + tz * f.tz) < Math.cos((C.maxAngleDeg * Math.PI) / 180)) continue;
        if (!best || g < best.g) best = { r, g };
      }
      if (best) {
        const { r, g } = best, g0 = g - shoulder;                                           // g0 = gap between the RIBBON inner edge and the paved edge of the other road (negative = the old end overlaps by the shoulder)
        for (let s = STEP; s <= C.length + 1e-6; s += STEP) {
          const w = sm(s / C.length), k = Math.max(0.02, 1 - w), q = [e[0] + tx * s, e[1] + tz * s];
          const f = this.footOn(r, q[0], q[1]); let nx = q[0] - f.cx, nz = q[1] - f.cz; const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
          const dist = r.halfWidth + g0 * (1 - w) + rib * k;                                // centre distance from the other road: inner ribbon edge slides to its paved edge, ribbon half = rib * k
          P.push([f.cx + nx * dist, f.cz + nz * dist]); Y.push(f.y); H.push(hw * k);
        }
        done = true;
      }
      if (atStart) { P.reverse(); Y.reverse(); H.reverse(); }
    }
    return done ? { pts: P, ys: Y, halfAt: H } : null;
  }

  private layoutRteLanes(): void {
    const F = RTE_STRUCT_FRAME;
    const LANE = 5.5, HW = 22.1;                                                    // lane width (was 3.65 in RE-3; user 2026-11-22: wider, 5.5 m = one-lane ramp with shoulders, ASSUMED), arm paved half width
    const uOf = (x: number, z: number): number => (x - F.J[0]) * F.t[0] + (z - F.J[1]) * F.t[1];
    const vOf = (x: number, z: number): number => -((x - F.J[0]) * F.ln[0] + (z - F.J[1]) * F.ln[1]); // d along the stem
    const wins: number[][] = Object.values(RTE_VIADUCT_WIDENING).map((w) => w.window);    // arm viaduct windows: carried by the widened viaduct (RteMesh), not by a ground road
    const inWin = (v: number): boolean => wins.some((w) => v >= w[0] - 1e-9 && v <= w[1] + 1e-9);
    const emit = (name: string, pts: number[][], ys: number[], hw: number = LANE / 2, merge = false): void => {
      // STEP 2b: the merge tails (RTE-TAIL-*) are NOT daylight roads. A daylight road decides the ground by the NEAREST centre line; a tail 0.3 m beside the 44 m wide arm / ring was nearer than the arm centre line to the outer
      // 6 m of the arm pavement and its fill slope cut the ground there 2 .. 4 m below the pavement. As a normal road it only pulls the ground inside its own platform + blend (the arm / ring keeps its own ground).
      const dayl = false;   // STEP 2c: slips AND tails are normal ramp roads (see the comment above)
      const kp: number[][] = [], ky: number[] = [];                                // drop repeated points (a run that starts exactly on a window edge)
      for (let i = 0; i < pts.length; i++) if (i === 0 || Math.hypot(pts[i][0] - kp[kp.length - 1][0], pts[i][1] - kp[kp.length - 1][1]) > 0.05) { kp.push(pts[i]); ky.push(ys[i]); }
      pts = kp; ys = ky;
      let L = 0;
      for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (pts.length < 3 || L < 20) return;
      // AUTO MERGE (user 2026-11-22: 'road to road connection: auto joint, smooth, and it merges'): a ramp end that arrives beside another road, roughly parallel, narrows to a point on that road's paved edge
      if (merge) pts = this.levelClearance(pts, ys, hw, KIND.ramp.shoulder);
      const am = merge ? this.autoMergeEnds(pts, ys, hw, KIND.ramp.shoulder) : null;
      if (am) { pts = am.pts; ys = am.ys; L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); }
      this.addRoad({ tier: 3, kind: 'ramp', name, closed: false, pts, halfWidth: hw, lanes: hw > 4 ? 2 : 1, speedKmh: hw > 4 ? 50 : 40, maxGrade: 0.05, fixedY: ys, daylight: dayl, halfAt: am?.halfAt });
      this.rteLaneReport.push({ name, roadId: this.roads[this.roads.length - 1].id, length: L, points: pts.length });
    };
    // 1) the slips RTE-A2S / RTE-S2A: ground parts only. Not a ground road: inside a viaduct window; beside the stem where the lane would lie on the arm pavement (taper start, the viaduct wedge / RE-6 lane table owns it); A2S beyond d 66 (RE-6 combined lane replaces the RE-3 stem part)
    // SIMPLE (2026-11-22, user: 'make it simple'): only the short slip near the junction. The long straight lanes beside the ring (A2S u 315..94, S2A u -96..-459, 220 .. 360 m)
    // and the long added lanes beside the stem (section 2) are NOT built; the slip starts / ends right beside the main road (12 m of straight lead-in, same level as the data).
    const SIMPLE: boolean = true;
    const trimToArc = (q0: (typeof RTE_SLIP_DATA)[number]): (typeof RTE_SLIP_DATA)[number] => {
      const n = q0.pts.length, dd = (i: number): number => vOf(q0.pts[i][0], q0.pts[i][1]);
      const seg = (i: number, j: number): number => Math.hypot(q0.pts[i][0] - q0.pts[j][0], q0.pts[i][1] - q0.pts[j][1]);
      let a = 0, b = n - 1;
      if (dd(0) < 40) { while (a + 1 < n && dd(a + 1) < 24.3) a++; let s = 0; while (a > 0 && s < 12) { s += seg(a, a - 1); a--; } }                // starts on the ring side: cut the straight lane, keep 12 m lead-in
      if (dd(n - 1) < 40) { while (b - 1 >= 0 && dd(b - 1) < 24.3) b--; let s = 0; while (b < n - 1 && s < 12) { s += seg(b, b + 1); b++; } }      // ends on the ring side: same
      // wider lane (5.5 m): the centre line is OFFSET by K toward the inside of the corner (away from the ring and the arm; same direction on the straights and on the arc, so the arc radius only changes by K), so the lane edge keeps its distance from the paved edges; levels unchanged
      const K = 1.8, base = q0.pts.slice(a, b + 1), m = base.length;
      const pts = base.map((p, i) => {
        const p0 = base[Math.max(0, i - 1)], p1 = base[Math.min(m - 1, i + 1)];
        const tx = p1[0] - p0[0], tz = p1[1] - p0[1], tl = Math.hypot(tx, tz) || 1;
        let nx = -tz / tl, nz = tx / tl;
        const su = uOf(p[0], p[1]) >= 0 ? 1 : -1, ex = -F.ln[0] + su * F.t[0], ez = -F.ln[1] + su * F.t[1];   // 'inside of the corner' = d grows and |u| grows
        if (nx * ex + nz * ez < 0) { nx = -nx; nz = -nz; }
        return [p[0] + nx * K, p[1] + nz * K];
      });
      return { ...q0, pts, ys: q0.ys.slice(a, b + 1) };
    };
    for (const q0 of RTE_SLIP_DATA) {
      const q = SIMPLE ? trimToArc(q0) : q0;
      const bad = (x: number, z: number): boolean => {
        const v = vOf(x, z);
        return inWin(v) || (v > 40 && Math.abs(uOf(x, z)) - LANE / 2 < HW + 0.3) || (q.name === 'RTE-A2S' && v > 66);
      };
      const runs: { pts: number[][]; ys: number[] }[] = [];
      let cur: { pts: number[][]; ys: number[] } | null = null;
      for (let i = 0; i < q.pts.length; i++) {
        const ok = !bad(q.pts[i][0], q.pts[i][1]);
        if (i > 0) {
          const a = q.pts[i - 1], b = q.pts[i], ok0 = !bad(a[0], a[1]);
          if (ok !== ok0) {
            let lo = 0, hi = 1;                                                      // bisection for the point where the lane leaves / enters the allowed part
            for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; (!bad(a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m) === ok0 ? (lo = m) : (hi = m)); }
            const t = ok0 ? lo : hi;
            const bp = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], by = q.ys[i - 1] + (q.ys[i] - q.ys[i - 1]) * t;
            if (ok0 && cur) { cur.pts.push(bp); cur.ys.push(by); runs.push(cur); cur = null; } else if (!ok0) cur = { pts: [bp], ys: [by] };
          }
        }
        if (ok) { if (!cur) cur = { pts: [], ys: [] }; cur.pts.push([q.pts[i][0], q.pts[i][1]]); cur.ys.push(q.ys[i]); }
      }
      if (cur) runs.push(cur);
      runs.forEach((r, k) => emit(k === 0 ? q.name : `${q.name}-${String.fromCharCode(97 + k)}`, r.pts, r.ys));
    }
    // 1b) MERGE TAILS (STEP A, user 2026-11-22, marks 1 and 2: 'the ramp must come to the road and merge'). The four free ends of the ramp bridges M3 / M4 continue as GROUND ramp roads (same method as the
    // slips: finished levels used exactly via fixedY, terrain follows with daylight slopes) and run side by side with the main road: the lane edge ends GAP = 0.3 m off the REAL paved edge of the ring (M8) or the
    // arm (J1-E) (distance measured from the built centre line and its halfWidth, NOT from the straight frame line: the ring is slightly curved). The road system has a constant width, so the 'taper' is a
    // lateral convergence over LT = 100 m (smoothstep), the width stays that of the deck at that end (M3 start 9.7, M3 nose 6.18, M4 gore 9.7, M4 landing 6.1). Level: the main road level at the tip,
    // blended to the data level of the ramp end (M3 start, M3 nose, M4 gore); M4 landing: the data level (it already falls to the ring level, 3 cm rest blended in over the last 110 m).
    if (SIMPLE) {
      const ring = this.roadByName('M8'), armR = this.roadByName('J1-E');
      const M3 = RTE_RAMP_STRUCTS.find((r) => r.name === 'M3'), M4 = RTE_RAMP_STRUCTS.find((r) => r.name === 'M4');
      if (ring && armR && M3 && M4) {
        const W = (u: number, d: number): number[] => [F.J[0] + u * F.t[0] - d * F.ln[0], F.J[1] + u * F.t[1] - d * F.ln[1]];
        const sm = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
        // nearest point on the built centre line of a main road: foot point, its level and the distance
        const near = (r: RoadSpec, x: number, z: number): { cx: number; cz: number; y: number; d: number } => {
          let best = Infinity, cx = 0, cz = 0, y = 0;
          for (let k = 0; k + 1 < r.xs.length; k++) {
            const vx = r.xs[k + 1] - r.xs[k], vz = r.zs[k + 1] - r.zs[k], l2 = vx * vx + vz * vz || 1;
            const t = Math.max(0, Math.min(1, ((x - r.xs[k]) * vx + (z - r.zs[k]) * vz) / l2));
            const px = r.xs[k] + t * vx, pz = r.zs[k] + t * vz, d = Math.hypot(x - px, z - pz);
            if (d < best) { best = d; cx = px; cz = pz; y = r.ys[k] + (r.ys[k + 1] - r.ys[k]) * t; }
          }
          return { cx, cz, y, d: best };
        };
        // move a point along the normal of the main road (foot point -> point) so that its distance from the centre line becomes 'want'
        const moveTo = (r: RoadSpec, x: number, z: number, want: number): { p: number[]; y: number; d: number } => {
          const n = near(r, x, z), dl = n.d || 1;
          return { p: [n.cx + ((x - n.cx) / dl) * want, n.cz + ((z - n.cz) / dl) * want], y: n.y, d: n.d };
        };
        const GAP = 0.3, STEP = 4;
        // STEP 5 (user 2026-11-22): the end of every tail merges into the main road by the general AUTO MERGE logic in emit() (autoMergeEnds): no hand made merge zone here.
        // STEP 2 (user 2026-11-22: 'flyover start / end too far, bring closer'): convergence length per tail (was 100 m for all, M4L 110 m). Grade <= 5 % is checked by rte-lane-check L6.
        const LT_M3S = 50, LT_M3N = 50, LT_M4G = 70, LT_M4L = 125, LC_M4L = 30;   // 2026-11-23 compact flyover (section 30): LT_M4L 150 -> 125 together with M4_SC 125 / M4_UEND 395 in tools/rte-m3.py
        const nM3 = M3.x.length - 1, nM4 = M4.x.length - 1;
        // (a) M3 start on ring B: from the tip beside the ring (100 m before the data start, u about -273) to the first bridge section (s 8)
        {
          const hw = 4.85, pD = RTE_M3_DATA.pts[0], yD = RTE_M3_DATA.ys[0], p8 = [M3.x[0], M3.z[0]], y8 = M3.deckY[0];
          const LT = LT_M3S, uD = uOf(pD[0], pD[1]), uTip = uD - LT, dataD = -vOf(pD[0], pD[1]), tipD = ring.halfWidth + hw + GAP, off = yD - near(ring, pD[0], pD[1]).y;
          const pts: number[][] = [], ys: number[] = [];
          for (let u = uTip; u < uD - 1e-6; u += STEP) {
            const k = (u - uTip) / LT, q = W(u, -dataD), dq = near(ring, q[0], q[1]).d, m = moveTo(ring, q[0], q[1], tipD + (dq - tipD) * sm(k));
            pts.push(m.p); ys.push(m.y + off * sm(k));
          }
          pts.push([pD[0], pD[1]], [(pD[0] + p8[0]) / 2, (pD[1] + p8[1]) / 2], p8); ys.push(yD, (yD + y8) / 2, y8);
          emit('RTE-TAIL-M3S', pts, ys, hw, true);
        }
        // (b) M3 nose at the arm: from the last bridge section (s 348.5, d 149) to the tip beside the arm (d 251)
        {
          const hw = 3.09, pE = [M3.x[nM3], M3.z[nM3]], yE = M3.deckY[nM3], pN = RTE_M3_DATA.pts[RTE_M3_DATA.pts.length - 1], yN = RTE_M3_DATA.ys[RTE_M3_DATA.ys.length - 1];
          const LT = LT_M3N, dN = vOf(pN[0], pN[1]), uN = uOf(pN[0], pN[1]), tipD = armR.halfWidth + hw + GAP, off = yN - near(armR, pN[0], pN[1]).y;
          const pts: number[][] = [pE, [pN[0], pN[1]]], ys: number[] = [yE, yN];
          for (let d = dN + STEP; d <= dN + LT + 1e-6; d += STEP) {
            const k = (d - dN) / LT, q = W(uN, d), dq = near(armR, q[0], q[1]).d, m = moveTo(armR, q[0], q[1], dq + (tipD - dq) * sm(k));
            pts.push(m.p); ys.push(m.y + off * (1 - sm(k)));
          }
          emit('RTE-TAIL-M3N', pts, ys, hw, true);
        }
        // (c) M4 gore at the arm: from the tip beside the arm (d 375) to the first bridge section (s 0, d 275)
        {
          const LT = LT_M4G, hw = 4.85, p0 = [M4.x[0], M4.z[0]], y0 = M4.deckY[0], d0 = vOf(p0[0], p0[1]), u0 = uOf(p0[0], p0[1]), tipD = armR.halfWidth + hw + GAP, off = y0 - near(armR, p0[0], p0[1]).y;
          const pts: number[][] = [], ys: number[] = [];
          for (let d = d0 + LT; d > d0 + 1e-6; d -= STEP) {
            const k = (d0 + LT - d) / LT, q = W(u0, d), dq = near(armR, q[0], q[1]).d, m = moveTo(armR, q[0], q[1], tipD + (dq - tipD) * sm(k));
            pts.push(m.p); ys.push(m.y + off * sm(k));
          }
          pts.push(p0); ys.push(y0);
          emit('RTE-TAIL-M4G', pts, ys, hw, true);
        }
        // (d) M4 landing on ring B: from the last bridge section (s 532.7, u 231.5) along the data line (ring parallel, falling to the ring level); the last 110 m converge to the ring edge and to the ring level
        {
          const hw = 3.05, pE = [M4.x[nM4], M4.z[nM4]], yE = M4.deckY[nM4], uE = uOf(pE[0], pE[1]), dd = RTE_M4_DATA.pts;
          // STEP 2: the tail ends LT_M4L (150 m) after the bridge end instead of at the data end (u 420, 188 m). Level: straight line from the bridge end level to the ring level at the tip (about 4.6 %, <= 5 %, checked by L6; 140 m gave 5.12 %);
          // plan: along the data line, the last LC_M4L (30 m; the data line itself swings back by an S-curve u 231 .. 381) converge to the ring edge.
          const idx: number[] = []; for (let i = 0; i < dd.length; i++) { const u = uOf(dd[i][0], dd[i][1]); if (u > uE + 0.5 && u <= uE + LT_M4L + 1e-6) idx.push(i); }
          const iT = idx[idx.length - 1], uT = uOf(dd[iT][0], dd[iT][1]), u1 = uT - LC_M4L, tipD = ring.halfWidth + hw + GAP, yT = near(ring, dd[iT][0], dd[iT][1]).y;
          const pts: number[][] = [pE], ys: number[] = [yE];
          for (const i of idx) {
            const u = uOf(dd[i][0], dd[i][1]), w = sm((u - u1) / LC_M4L), dq = near(ring, dd[i][0], dd[i][1]).d, m = moveTo(ring, dd[i][0], dd[i][1], dq + (tipD - dq) * w);
            pts.push(m.p); ys.push(yE + (yT - yE) * Math.min(1, (u - uE) / (uT - uE)));
          }
          emit('RTE-TAIL-M4L', pts, ys, hw, true);
        }
      }
    }
    // 2) the ADDED LANES beside the stem (RteWidthData rows, RE-6): full-width (3.65 m) parts outside the viaduct windows as ground roads, centre u = +-c, level = the J1-E arm level on the stem axis.
    // The tapers (width < 3.65 m) are NOT built here (the lane ends where its taper starts; constant road width): honest, listed in the handoff.
    if (SIMPLE) return;                                                              // simple version: no long lanes beside the stem
    const arm = this.roadByName('J1-E');
    if (!arm) return;
    const yS = (d: number): number => this.roadYAt(arm, F.J[0] - d * F.ln[0], F.J[1] - d * F.ln[1]).y;
    const sides: [string, number, { d: number; lanes: [string, number, number][] }[]][] = [['OUT', 1, RTE_STEM_OUTBOUND], ['IN', -1, RTE_STEM_INBOUND]];
    for (const [tag, sign, rows] of sides) {
      const laneNames = [...new Set(rows.flatMap((r) => r.lanes.map((l) => l[0])))];
      for (const nm of laneNames) {
        if (nm === 'S2A exit lane') continue;                                          // = the RTE-S2A slip road above (same RE-3 centre line)
        const at = (d: number): { c: number; w: number } | null => {                  // lane centre / width at d, linear between the rows that carry the lane
          for (let i = 0; i + 1 < rows.length; i++) {
            if (d < rows[i].d - 1e-9 || d > rows[i + 1].d + 1e-9) continue;
            const a = rows[i].lanes.find((l) => l[0] === nm), b = rows[i + 1].lanes.find((l) => l[0] === nm);
            if (!a || !b) return null;
            const t = (d - rows[i].d) / (rows[i + 1].d - rows[i].d);
            return { c: a[1] + (b[1] - a[1]) * t, w: a[2] + (b[2] - a[2]) * t };
          }
          return null;
        };
        const ds: number[] = [];
        for (let d = rows[0].d; d <= rows[rows.length - 1].d + 1e-9; d += 4) ds.push(d);
        for (const w of wins) for (const e of w) if (e >= rows[0].d && e <= rows[rows.length - 1].d) ds.push(e);
        ds.sort((a, b) => a - b);
        let run: { pts: number[][]; ys: number[] } = { pts: [], ys: [] };
        let k = 0;
        const flush = (): void => {
          if (run.pts.length) emit(`RTE-STEM-${tag}-${nm.split('/')[0].replace(/\s+/g, '')}${k > 0 ? '-' + String.fromCharCode(97 + k) : ''}`, run.pts, run.ys);
          if (run.pts.length) k++;
          run = { pts: [], ys: [] };
        };
        for (const d of ds) {
          const l = at(d);
          if (!l || l.w < LANE - 0.05 || (inWin(d) && !wins.some((w) => Math.abs(d - w[0]) < 1e-9 || Math.abs(d - w[1]) < 1e-9))) { flush(); continue; }
          if (inWin(d) && run.pts.length === 0 && wins.some((w) => Math.abs(d - w[0]) < 1e-9)) continue;   // window start: nothing to start here
          const x = F.J[0] + sign * l.c * F.t[0] - d * F.ln[0], z = F.J[1] + sign * l.c * F.t[1] - d * F.ln[1];
          run.pts.push([x, z]); run.ys.push(yS(d));
          if (wins.some((w) => Math.abs(d - w[0]) < 1e-9)) flush();                // the run ends exactly at the window start
        }
        flush();
      }
    }
  }

  /** Ground that daylightReach() measures against (flat residential ground included). Set by reprofileResidential(); null = the natural sampler. */
  private reachGround: NaturalSampler | null = null;
  /** Per segment: extra flat terrace width (m) of the earthwork platform (residential roads). */
  private splat = new Float32Array(0);

  /**
   * RESIDENTIAL LEVEL (2026-11-19): the C / L / R2 / R4 roads inside the flattened residential zones are laid ON the flat ground, so road level = ground level
   * (before this they kept their natural-ground heights and ran in a trench or on a bank, up to +-8 m, beside the flat zone ground).
   *   ys' = ys + w * (ground - ys),  w = zone weight (1 inside the zone, 0 outside) x fade near other roads / the railway x fade near a structure.
   * `ground(x, z)` = natural ground + the flat zone shift (no road earthwork). `protect(x, z)` = 0..1 (1 = free to move, 0 = keep the old height), used for the railway corridor.
   * Roads that are not C / L / R2 / R4 are never moved (their ends and crossings stay as they are: w fades to 0 within FADE_OTHER m of them).
   * Runs ONCE at the end of the TerrainGenerator constructor (after the railway is planned: the railway cannot change). Returns numbers for the check script.
   */
  reprofileResidential(ground: NaturalSampler, zoneWeight: (x: number, z: number) => number, protect: (x: number, z: number) => number, flatWeight: (x: number, z: number) => number = () => 1, plateauMax = 0): { roads: number; pts: number; moved: number; maxShift: number } {
    const isRes = (r: RoadSpec): boolean => !r.earth && /^(C|L|R2|R4)-/.test(r.name);
    this.stubReport = this.trimResidentialStubs(isRes, zoneWeight); // RL3 step 2: a stub that ends under a high embankment is cut back to the toe BEFORE anything else is computed
    const OTHER_PIN = 18; // m: within this distance of a road that is NOT moved, the height is pinned
    const SLOPE = 0.04; // the shift may grow by at most 4 % per metre away from a pinned point (the road keeps its own grade on top of it)
    const SMOOTH = 20;
    const SM_OFS: [number, number][] = [[0, 0], [SMOOTH, 0], [-SMOOTH, 0], [0, SMOOTH], [0, -SMOOTH]];
    const STRUCT_IDX = 6; // points before / after a bridge or structure are pinned
    const CELLN = 100;
    const grid = new Map<string, number[]>();
    const others: number[] = [];
    for (const r of this.roads) {
      if (isRes(r)) continue;
      for (let i = 0; i < r.xs.length; i++) {
        const k = `${Math.floor(r.xs[i] / CELLN)},${Math.floor(r.zs[i] / CELLN)}`;
        let l = grid.get(k);
        if (!l) grid.set(k, (l = []));
        l.push(others.length / 2);
        others.push(r.xs[i], r.zs[i]);
      }
    }
    const nearOther = (x: number, z: number): number => {
      let best = Infinity;
      const cx = Math.floor(x / CELLN), cz = Math.floor(z / CELLN);
      for (let a = cx - 1; a <= cx + 1; a++) for (let b = cz - 1; b <= cz + 1; b++) {
        const l = grid.get(`${a},${b}`);
        if (!l) continue;
        for (const q of l) { const d = Math.hypot(others[q * 2] - x, others[q * 2 + 1] - z); if (d < best) best = d; }
      }
      return best;
    };
    let nr = 0, np = 0, moved = 0, maxShift = 0;
    const sc = { h: 0, water: NaN, fx: 0, fz: 0 };
    for (const r of this.roads) {
      if (!isRes(r)) continue;
      const n = r.xs.length;
      const w = new Float64Array(n);
      const pin = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const zw = zoneWeight(r.xs[i], r.zs[i]);
        const pr = protect(r.xs[i], r.zs[i]);
        w[i] = zw * pr;
        if (zw <= 0 || pr <= 0 || nearOther(r.xs[i], r.zs[i]) < OTHER_PIN) pin[i] = 1;
      }
      for (let i = 0; i < n; i++) {
        if (r.bridgeOf[i] < 0) continue;
        for (let k = -STRUCT_IDX; k <= STRUCT_IDX; k++) if (i + k >= 0 && i + k < n) pin[i + k] = 1;
      }
      // J10 (switch ON only): a side road that starts on a J300 arm ribbon (R4-4 on the R6 arm) keeps its designed levels over the blend length + 10 m: the arm is not a game road, so nothing else pins that start and the ground-following pass pulled it to the flat 19.20 m (1.86 m step at the T)
      const j300Side = j300Active() ? J300_SIDE_ROADS.find((q) => q.name === r.name) : undefined;
      if (j300Side) for (let i = 0; i < n; i++) if (r.cum[i] <= j300Side.blend + 10) pin[i] = 1;
      // arc distance to the nearest pinned point (two passes)
      const dist = new Float64Array(n).fill(Infinity);
      for (let i = 0; i < n; i++) if (pin[i]) dist[i] = 0;
      for (let i = 1; i < n; i++) dist[i] = Math.min(dist[i], dist[i - 1] + (r.cum[i] - r.cum[i - 1]));
      for (let i = n - 2; i >= 0; i--) dist[i] = Math.min(dist[i], dist[i + 1] + (r.cum[i + 1] - r.cum[i]));
      let any = false;
      for (let i = 0; i < n; i++) if (!pin[i] && w[i] > 0.001) { any = true; break; }
      if (!any) continue;
      nr++;
      const old = Float64Array.from(r.ys);
      const gh = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        if (pin[i] || w[i] <= 0.001) continue;
        // target = the ground smoothed over +-SMOOTH m (a road on a ridge / in a hollow goes toward the mean ground: less cut and fill beside it)
        let sum = 0;
        for (const [ox, oz] of SM_OFS) { ground(r.xs[i] + ox, r.zs[i] + oz, sc); sum += sc.h; }
        const tgt = sum / SM_OFS.length;
        gh[i] = tgt;
        const want = w[i] * (tgt - old[i]);
        const cap = Math.min(SLOPE * dist[i], 3.5 + 4.5 * flatWeight(r.xs[i], r.zs[i])); // outside the flat zones the road moves at most 3.5 m
        r.ys[i] = old[i] + Math.max(-cap, Math.min(cap, want));
      }
      // grade repair (free points only): the road keeps its old grade or the limit of its kind, whichever is bigger
      const lim = (i: number): number => Math.max(r.maxGrade, Math.abs(old[i + 1] - old[i]) / Math.max(1e-6, r.cum[i + 1] - r.cum[i]));
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 1; i < n; i++) {
          if (pin[i]) continue;
          const g = lim(i - 1) * (r.cum[i] - r.cum[i - 1]);
          r.ys[i] = Math.max(r.ys[i - 1] - g, Math.min(r.ys[i - 1] + g, r.ys[i]));
        }
        for (let i = n - 2; i >= 0; i--) {
          if (pin[i]) continue;
          const g = lim(i) * (r.cum[i + 1] - r.cum[i]);
          r.ys[i] = Math.max(r.ys[i + 1] - g, Math.min(r.ys[i + 1] + g, r.ys[i]));
        }
      }
      if (plateauMax > 0) {
        r.plateau = new Float32Array(n);
        for (let i = 0; i < n; i++) { const t = Math.min(1, Math.max(0, (zoneWeight(r.xs[i], r.zs[i]) - 0.85) / 0.15)); r.plateau[i] = plateauMax * t * t * (3 - 2 * t); } // terrace only inside the area (ends within ~20 m of its edge)
      }
      for (let i = 0; i < n; i++) {
        if (pin[i]) continue;
        r.hNat[i] = r.hNat[i] + w[i] * (gh[i] - r.hNat[i]);
        np++;
        const d = Math.abs(r.ys[i] - old[i]);
        if (d > 0.05) moved++;
        if (d > maxShift) maxShift = d;
      }
    }
    if (nr === 0) return { roads: 0, pts: 0, moved: 0, maxShift: 0 };
    // RL3 step 1: junctions between a moved road and another road get ONE height (the branch ramps to the through road, inside its grade limit)
    this.junctionReport = this.harmonizeResidentialJunctions(isRes, zoneWeight);
    // from now on the cut / fill reach is measured against the ground that really is there (flat zone ground included)
    this.reachGround = (x, z, out) => {
      this.natural(x, z, out);
      if (zoneWeight(x, z) > 0) ground(x, z, out);
    };
    this.chunkSegs.clear();
    this.padCells.clear();
    this.chunkPads.clear();
    this.cells.clear();
    this.j1Cells.clear();
    this.autoCells.clear();
    this.buildSegments();
    return { roads: nr, pts: np, moved, maxShift };
  }

  /** Roads cut back by the last stub pass (RL3 step 2), for scripts/res-stub-check.ts. */
  stubReport: { road: string; end: 'start' | 'end'; other: string; dy: number; cut: number; metres: number }[] = [];

  /**
   * RL3 STEP 2 (2026-11-19): STUBS UNDER AN EMBANKMENT. R4-29 (west-homes) starts 3 m from R6-15, but R6-15 runs 13 m ABOVE the ground there (a 4 % arterial across a valley), so
   * the road ended inside R6's fill: R6's bank and the R4-29 terrace met in a 14 m wall (user: "14 m mismatch"; it is NOT the railway: no rail within 150 m). A moved road that ends
   * within 8 m of a road that is NOT moved and more than 1.5 m off in height cannot join it (the junction pass skips it too): the stub is cut back until its end is clear of the bank
   * (half width + shoulder of the other road + 2.2 x height difference, from the other road's centre line). Bridges, a road under 12 points or a cut of more than 25 % are left alone.
   * Index based data follows (bridges of this road, the junction record at the old end). Roads that are not C / L / R2 / R4 are never trimmed.
   */
  private trimResidentialStubs(isRes: (r: RoadSpec) => boolean, zoneWeight: (x: number, z: number) => number): { road: string; end: 'start' | 'end'; other: string; dy: number; cut: number; metres: number }[] {
    const JD = 8, DY = 1.5, SLOPE_RUN = 2.2, MAX_FRAC = 0.25;
    const out: { road: string; end: 'start' | 'end'; other: string; dy: number; cut: number; metres: number }[] = [];
    const distTo = (b: RoadSpec, x: number, z: number): { d: number; y: number } => {
      let best = Infinity, y = 0;
      for (let k = 0; k + 1 < b.xs.length; k++) {
        const vx = b.xs[k + 1] - b.xs[k], vz = b.zs[k + 1] - b.zs[k];
        const l2 = vx * vx + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((x - b.xs[k]) * vx + (z - b.zs[k]) * vz) / l2));
        const d = Math.hypot(x - b.xs[k] - t * vx, z - b.zs[k] - t * vz);
        if (d < best) { best = d; y = b.ys[k] + (b.ys[k + 1] - b.ys[k]) * t; }
      }
      return { d: best, y };
    };
    for (const a of this.roads) {
      if (!isRes(a) || a.closed || a.xs.length < 12) continue;
      for (const end of ['start', 'end'] as const) {
        const n = a.xs.length, e = end === 'start' ? 0 : n - 1;
        if (zoneWeight(a.xs[e], a.zs[e]) <= 0.01) continue;
        let hit: { b: RoadSpec; dy: number } | null = null;
        for (const b of this.roads) {
          if (b === a || isRes(b)) continue;
          const t = distTo(b, a.xs[e], a.zs[e]);
          if (t.d < JD && Math.abs(a.ys[e] - t.y) > DY && (!hit || Math.abs(a.ys[e] - t.y) > Math.abs(hit.dy))) hit = { b, dy: t.y - a.ys[e] };
        }
        if (!hit) continue;
        const b = hit.b, need = b.halfWidth + b.shoulder + SLOPE_RUN * Math.abs(hit.dy);
        let k = 0;
        const idx = (m: number): number => (end === 'start' ? m : n - 1 - m);
        while (k < n - 8 && distTo(b, a.xs[idx(k)], a.zs[idx(k)]).d < need) k++;
        if (k === 0 || k > MAX_FRAC * n) continue;
        let onBridge = false;
        for (let m = 0; m <= k; m++) if (a.bridgeOf[idx(m)] >= 0) onBridge = true;
        if (onBridge) continue;
        const ox = a.xs[e], oz = a.zs[e];
        const metres = Math.abs(a.cum[idx(k)] - a.cum[e]);
        const from = end === 'start' ? k : 0, to = end === 'start' ? n : n - k;
        const cum0 = a.cum[from];
        a.xs = a.xs.slice(from, to); a.zs = a.zs.slice(from, to); a.ys = a.ys.slice(from, to); a.hNat = a.hNat.slice(from, to);
        a.nx = a.nx.slice(from, to); a.nz = a.nz.slice(from, to); a.bridgeOf = a.bridgeOf.slice(from, to);
        if (a.plateau) a.plateau = a.plateau.slice(from, to);
        a.cum = a.cum.slice(from, to).map((v) => v - cum0);
        a.length = a.cum[a.cum.length - 1];
        if (end === 'start') for (const br of this.bridges) if (br.roadId === a.id) { br.i0 -= k; br.i1 -= k; }
        // the junction record at the old end (a T with no branch any more)
        for (let q = this.junctions.length - 1; q >= 0; q--) if (Math.hypot(this.junctions[q].x - ox, this.junctions[q].z - oz) < JD + 2) this.junctions.splice(q, 1);
        out.push({ road: a.name, end, other: b.name, dy: hit.dy, cut: k, metres });
      }
    }
    return out;
  }

  /** Numbers of the last junction pass (RL3 step 1), for scripts/res-junction-check.ts. */
  junctionReport: { found: number; fixed: number; worstBefore: number; worstAfter: number; list: { a: string; e: number; b: string; before: number; after: number; ramp: number }[] } = { found: 0, fixed: 0, worstBefore: 0, worstAfter: 0, list: [] };

  /**
   * RL3 STEP 1 (2026-11-19): JUNCTION HARMONY. reprofileResidential moves every C / L / R2 / R4 road on its own, so where two of them meet (a branch END on the side of a
   * through road) the heights no longer matched (RA-N: C-4 / R2-16 against R4-11 4.2 m, C-4 / R2-74 4.1 m, RA-SW C-2 / L-6 2.1 m). A junction here = an end of a moved road
   * within JD m of another road. The BRANCH (the road that ends there; if two roads end at each other, the shorter one) is lifted / lowered to the height of the THROUGH road at that
   * point, the shift fades out along the branch with a smoothstep (length Ld: it adds at most ~4 % grade), then a grade repair walks away from the junction so the road
   * keeps max(limit of its kind, its own grade). The through road is never changed here; roads that are not moved (R6, M8, F ...) are through roads by definition.
   * Only junctions inside / at the edge of an area (zoneWeight > 0.01) are touched. Bridges stop the blend.
   */
  private harmonizeResidentialJunctions(isRes: (r: RoadSpec) => boolean, zoneWeight: (x: number, z: number) => number): { found: number; fixed: number; worstBefore: number; worstAfter: number; list: { a: string; e: number; b: string; before: number; after: number; ramp: number }[] } {
    const JD = 8; // m: an end this close to another road is a junction
    const END_IDX = 2; // touching the other road within this many points of ITS end = end-to-end
    const TOL = 0.03; // m
    const EXTRA = 0.04; // the blend adds at most about this much grade
    const roads = this.roads;
    type Job = { a: RoadSpec; e: number; b: RoadSpec; q: number; endToEnd: boolean };
    const touch = (b: RoadSpec, x: number, z: number): { d: number; y: number; k: number } => {
      let best = Infinity, y = 0, k0 = 0;
      for (let k = 0; k + 1 < b.xs.length; k++) {
        const vx = b.xs[k + 1] - b.xs[k], vz = b.zs[k + 1] - b.zs[k];
        const l2 = vx * vx + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((x - b.xs[k]) * vx + (z - b.zs[k]) * vz) / l2));
        const d = Math.hypot(x - b.xs[k] - t * vx, z - b.zs[k] - t * vz);
        if (d < best) { best = d; y = b.ys[k] + (b.ys[k + 1] - b.ys[k]) * t; k0 = t > 0.5 ? k + 1 : k; }
      }
      return { d: best, y, k: k0 };
    };
    const jobs: Job[] = [];
    for (const a of roads) {
      if (!isRes(a) || a.closed || a.xs.length < 4) continue;
      for (const e of [0, a.xs.length - 1]) {
        if (zoneWeight(a.xs[e], a.zs[e]) <= 0.01) continue;
        // every road within JD of this end (a cluster of 2-3 ends / a T on a through road)
        const cands: { b: RoadSpec; d: number; k: number; bEnd: boolean }[] = [];
        for (const b of roads) {
          if (b === a || b.xs.length < 2) continue;
          const t = touch(b, a.xs[e], a.zs[e]);
          if (t.d < JD) cands.push({ b, d: t.d, k: t.k, bEnd: t.k <= END_IDX || t.k >= b.xs.length - 1 - END_IDX });
        }
        if (cands.length === 0) continue;
        cands.sort((p, q) => p.d - q.d);
        // the through road: a road that is not moved (R6, M8, F ...) first, then a moved road that passes through (touched away from its end), then the LONGEST road of the cluster
        let thr = cands.find((c) => !isRes(c.b)) ?? cands.find((c) => !c.bEnd) ?? null;
        if (!thr) {
          const longest = cands.reduce((m, c) => (c.b.length > m.b.length || (c.b.length === m.b.length && c.b.name < m.b.name) ? c : m));
          if (a.length > longest.b.length || (a.length === longest.b.length && a.name < longest.b.name)) continue; // a IS the through road of this cluster
          thr = longest;
        }
        // a road that is not moved and sits far off in height is a CROSSING (viaduct / cut-and-cover), not a junction: RL3 step 2, not here
        if (!isRes(thr.b) && Math.abs(a.ys[e] - touch(thr.b, a.xs[e], a.zs[e]).y) > 1.5) continue;
        if (thr.b.bridgeOf[thr.k] >= 0) continue;
        jobs.push({ a, e, b: thr.b, q: thr.k, endToEnd: thr.bEnd });
      }
    }
    const step = (j: Job): number => { const t = touch(j.b, j.a.xs[j.e], j.a.zs[j.e]); return j.a.ys[j.e] - t.y; };
    const before = jobs.map(step);
    const ramp = jobs.map(() => 0);
    for (let round = 0; round < 3; round++) {
      let changed = false;
      for (let ji = 0; ji < jobs.length; ji++) {
        const j = jobs[ji], a = j.a, n = a.xs.length, e = j.e;
        const delta = -step(j);
        if (Math.abs(delta) <= TOL) continue;
        changed = true;
        const dir = e === 0 ? 1 : -1;
        const base = Float64Array.from(a.ys);
        const Ld = Math.min(Math.max(30, (1.5 * Math.abs(delta)) / EXTRA), 0.5 * a.length, 220);
        ramp[ji] = Math.max(ramp[ji], Ld);
        for (let k = 0; k < n; k++) {
          const i = e + dir * k;
          if (i < 0 || i >= n) break;
          const d = Math.abs(a.cum[i] - a.cum[e]);
          if (d >= Ld || (k > 0 && a.bridgeOf[i] >= 0)) break;
          const t = d / Ld;
          a.ys[i] = base[i] + delta * (1 - t * t * (3 - 2 * t));
        }
        // grade repair, walking AWAY from the junction (the junction point itself stays on the through road)
        for (let k = 1; k < n; k++) {
          const i = e + dir * k, p = i - dir;
          if (i < 0 || i >= n) break;
          if (a.bridgeOf[i] >= 0) break;
          const ds = Math.max(1e-6, Math.abs(a.cum[i] - a.cum[p]));
          const g = Math.max(a.maxGrade, Math.abs(base[i] - base[p]) / ds) * ds;
          const y = Math.max(a.ys[p] - g, Math.min(a.ys[p] + g, a.ys[i]));
          const moved = Math.abs(y - a.ys[i]) > 1e-9;
          a.ys[i] = y;
          if (!moved && Math.abs(a.cum[i] - a.cum[e]) > Ld) break;
        }
      }
      if (!changed) break;
    }
    const list = jobs.map((j, ji) => ({ a: j.a.name, e: j.e, b: j.b.name, before: before[ji], after: step(jobs[ji]), ramp: ramp[ji] }));
    const abs = (v: number[]): number => v.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    // the junction records (type T / 4way, used by signs and the traffic graph) follow the roads
    for (const jn of this.junctions) {
      if (zoneWeight(jn.x, jn.z) <= 0.01) continue;
      for (const r of roads) {
        if (!isRes(r)) continue;
        const t = touch(r, jn.x, jn.z);
        if (t.d < 2) { jn.y = t.y; break; }
      }
    }
    return { found: jobs.length, fixed: list.filter((x) => Math.abs(x.before) > TOL).length, worstBefore: abs(before), worstAfter: abs(list.map((x) => x.after)), list };
  }

  /** Height of an existing road at the point (x, z): nearest point on its polyline, linear between the two vertices. */
  private roadYAt(r: RoadSpec, x: number, z: number): { y: number; d: number } {
    let best = Infinity;
    let y = 0;
    const nSeg = r.closed ? r.xs.length : r.xs.length - 1; // CRR-6: a closed road (the hub ring) also has the segment from its last point back to its first
    for (let k = 0; k < nSeg; k++) {
      const k2 = (k + 1) % r.xs.length;
      const vx = r.xs[k2] - r.xs[k];
      const vz = r.zs[k2] - r.zs[k];
      const l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - r.xs[k]) * vx + (z - r.zs[k]) * vz) / l2));
      const d = Math.hypot(x - r.xs[k] - t * vx, z - r.zs[k] - t * vz);
      if (d < best) {
        best = d;
        y = r.ys[k] + (r.ys[k2] - r.ys[k]) * t;
      }
    }
    return { y, d: best };
  }

  /**
   * STEP CRR-6 (hub ring RR-HUB, circle 8 of the user's sketch 2): the closed 4-lane two-way ring round the Central station where the 5 rail-corridor roads meet (each of them starts at the ring edge, T, pinned to the ring height).
   * Section: 2 + 2 lanes of 3.5 m undivided + 1.0 m paved shoulder (half width 8.0) + the ditch, V40. Height = natural ground smoothed round the closed ring (+-smoothHalf m), grade limit as the other pieces, no node
   * (the corridor roads take THEIR height from this ring). Same switch as the other pieces (Config.roads.corridorRoads.enabled). Nothing existing is changed.
   */
  private layoutCorridorRing(piece: CorridorPiece): void {
    const C = Config.roads.corridorRoads;
    const m = piece.pts.length;
    const cum = [0];
    for (let i = 1; i <= m; i++) cum.push(cum[i - 1] + Math.hypot(piece.pts[i % m][0] - piece.pts[i - 1][0], piece.pts[i % m][1] - piece.pts[i - 1][1]));
    const L = cum[m];
    const n = Math.max(8, Math.ceil(L / KIND.highway.step)); // closed: the first point is not repeated at the end
    const pts: number[][] = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const d = (L * k) / n;
      while (j < m - 1 && cum[j + 1] < d) j++;
      const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (d - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
      const a = piece.pts[j];
      const b = piece.pts[(j + 1) % m];
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    const ds = L / n;
    const g = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.natural(pts[i][0], pts[i][1], this.scratch);
      g[i] = this.scratch.h;
    }
    const W = Math.max(1, Math.min(Math.floor((n - 1) / 2), Math.round(C.smoothHalf / ds)));
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = -W; k <= W; k++) s += g[(i + k + n) % n];
      y[i] = s / (2 * W + 1);
    }
    const rc = CLASS_R4_OPEN;
    const ditch = rc.elements.find((e) => e.kind === 'ditch')?.width ?? 0;
    const sec = { halfWidth: 8.0, medianHalf: 0, shyMedian: 0, laneW: 3.5, lanesPerDir: 2, shyOuter: 1.0, shoulder: ditch };
    this.addRoad({ tier: 1, kind: 'highway', name: piece.name, closed: true, pts, fixedY: Array.from(y), halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: 40, maxGrade: C.maxGrade, section: sec, daylight: true });
    const road = this.roads[this.roads.length - 1];
    let maxG = 0;
    let cut = 0;
    let fill = 0;
    for (let i = 0; i < n; i++) {
      maxG = Math.max(maxG, Math.abs(y[(i + 1) % n] - y[i]) / ds);
      cut = Math.max(cut, g[i] - y[i]);
      fill = Math.max(fill, y[i] - g[i]);
    }
    const issues: string[] = [];
    if (maxG > C.maxGrade + 1e-3) issues.push(`grade ${(maxG * 100).toFixed(2)} % > ${(C.maxGrade * 100).toFixed(0)} %`);
    this.corridorReport.push({ name: piece.name, roadId: road.id, length: L, maxGrade: maxG, maxCut: cut, maxFill: fill, minClearMargin: null, anchors: [], issues });
  }

  private layoutCorridorPiece(piece: CorridorPiece): void {
    if (piece.kind === 'ring') {
      this.layoutCorridorRing(piece);
      return;
    }
    const C = Config.roads.corridorRoads;
    const ds0 = KIND.highway.step;
    // resample the fixed polyline to the highway step (even spacing, both ends kept)
    const m = piece.pts.length;
    const cum = [0];
    for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(piece.pts[i][0] - piece.pts[i - 1][0], piece.pts[i][1] - piece.pts[i - 1][1]));
    const L = cum[m - 1];
    const n = Math.max(2, Math.ceil(L / ds0)) + 1;
    const pts: number[][] = [];
    const cap: number[] = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const d = (L * k) / (n - 1);
      while (j < m - 2 && cum[j + 1] < d) j++;
      const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (d - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
      pts.push([piece.pts[j][0] + (piece.pts[j + 1][0] - piece.pts[j][0]) * t, piece.pts[j][1] + (piece.pts[j + 1][1] - piece.pts[j][1]) * t]);
      cap.push(piece.cap ? piece.cap[j] + (piece.cap[j + 1] - piece.cap[j]) * t : Infinity);
    }
    const ds = L / (n - 1);
    // natural ground, smoothed (moving average, +-smoothHalf m) = the wanted surface; the road stays on the natural ground except where the rail clearance asks for a shallow cut
    const g = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.natural(pts[i][0], pts[i][1], this.scratch);
      g[i] = this.scratch.h;
    }
    const W = Math.max(1, Math.round(C.smoothHalf / ds));
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      let c = 0;
      for (let k = -W; k <= W; k++) {
        const q = i + k;
        if (q < 0 || q >= n) continue;
        s += g[q];
        c++;
      }
      y[i] = s / c;
    }
    // bounds: cap = rail clearance (hi); anchors = the surface of the EXISTING road at a node (lo = hi)
    const lo = new Float64Array(n).fill(-Infinity);
    const hi = Float64Array.from(cap);
    const anchors: { i: number; road: string; y: number; dist: number }[] = [];
    for (const nd of piece.nodes) {
      let ay: number;
      if (nd.road === '@ground') {
        this.natural(nd.x, nd.z, this.scratch); // joint rail part / loop: the natural ground height, the same in both pieces
        ay = this.scratch.h;
      } else {
        const ex = this.roadByName(nd.road);
        if (!ex) throw new Error(`node road ${nd.road} not found`);
        ay = this.roadYAt(ex, nd.x, nd.z).y;
      }
      let bi = 0;
      let bd = Infinity;
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(pts[i][0] - nd.x, pts[i][1] - nd.z);
        if (d < bd) {
          bd = d;
          bi = i;
        }
      }
      lo[bi] = ay;
      hi[bi] = ay;
      anchors.push({ i: bi, road: nd.road, y: ay, dist: bd });
    }
    const gd = C.maxGrade * ds;
    for (let i = 0; i < n; i++) y[i] = Math.min(hi[i], Math.max(lo[i], y[i]));
    for (let it = 0; it < 400; it++) {
      let moved = 0;
      for (let i = 1; i < n; i++) {
        const v = Math.min(y[i - 1] + gd, Math.max(y[i - 1] - gd, y[i]));
        const w = Math.min(hi[i], Math.max(lo[i], v));
        moved = Math.max(moved, Math.abs(w - y[i]));
        y[i] = w;
      }
      for (let i = n - 2; i >= 0; i--) {
        const v = Math.min(y[i + 1] + gd, Math.max(y[i + 1] - gd, y[i]));
        const w = Math.min(hi[i], Math.max(lo[i], v));
        moved = Math.max(moved, Math.abs(w - y[i]));
        y[i] = w;
      }
      if (moved < 1e-4) break;
    }
    // section: along the rail 6.4 m median (pier row inside), 2 + 2 lanes x 3.5 m + 1.0 m shoulder, 22.4 m wide; the loop part has the normal R4 median
    // user 2026-11-20: the median under the rail = the pier column width (RAIL_DESIGN.pierSize 3.2 m, half 1.6): 4 lane 2 + 2 = 19.2 m wide, 2 lane 1 + 1 = 12.2 m wide
    const rc = CLASS_R4_OPEN;
    const rel = (kind: string): number => rc.elements.find((e) => e.kind === kind)?.width ?? 0;
    const sec =
      piece.kind === 'rail'
        ? { halfWidth: 1.6 + (piece.lanesPerDir ?? 2) * 3.5 + 1.0, medianHalf: 1.6, shyMedian: 0, laneW: 3.5, lanesPerDir: piece.lanesPerDir ?? 2, shyOuter: 1.0, shoulder: rel('ditch') }
        : { halfWidth: rc.pavementEdge, medianHalf: rel('median'), shyMedian: rel('shoulder-in'), laneW: rc.laneW, lanesPerDir: rc.lanesPerDir, shyOuter: rel('shoulder-out'), shoulder: rel('ditch') };
    this.addRoad({ tier: 1, kind: 'highway', name: piece.name, closed: false, pts, fixedY: Array.from(y), halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: rc.speed, maxGrade: C.maxGrade, section: sec, daylight: true });
    const road = this.roads[this.roads.length - 1];
    // report (checked headless, scripts/crr-check.ts)
    let maxG = 0;
    let cut = 0;
    let fill = 0;
    let margin: number | null = null;
    const issues: string[] = [];
    for (let i = 0; i < n; i++) {
      if (i > 0) maxG = Math.max(maxG, Math.abs(y[i] - y[i - 1]) / ds);
      cut = Math.max(cut, g[i] - y[i]);
      fill = Math.max(fill, y[i] - g[i]);
      if (Number.isFinite(cap[i])) margin = margin === null ? cap[i] - y[i] : Math.min(margin, cap[i] - y[i]);
    }
    if (maxG > C.maxGrade + 1e-3) issues.push(`grade ${(maxG * 100).toFixed(2)} % > ${(C.maxGrade * 100).toFixed(0)} %`);
    if (margin !== null && margin < -0.01) issues.push(`rail clearance short by ${(-margin).toFixed(2)} m`);
    for (const a of anchors) if (Math.abs(y[a.i] - a.y) > 0.01) issues.push(`node ${a.road}: surface ${(y[a.i] - a.y).toFixed(2)} m off the existing road`);
    this.corridorReport.push({ name: piece.name, roadId: road.id, length: L, maxGrade: maxG, maxCut: cut, maxFill: fill, minClearMargin: margin, anchors: anchors.map((a) => ({ road: a.road, dy: y[a.i] - a.y, dist: a.dist })), issues });
  }

  /**
   * STEP J1-e2: the four M8 arms of J1 as game roads (J1-N, J1-E, J1-S, J1-W). Centreline and finished heights come from the design files of J1-c (J1ArmData.ts), they start where the lane zone of J1 ends
   * (s = 315 m, J1_S_END) and end in the T on the ring. Resampled to the highway step, heights used exactly (fixedY), terrain follows daylight slopes like the ring. Structures: the stretches of 6.1d.
   */
  private layoutJ1Arms(): void {
    if (!Config.roads.junctionJ1Arms.enabled || !Config.roads.junctionJ1.enabled) return;
    const sec = sectionFields(SECTION_M8);
    for (const a of J1_ARM_DATA) {
      const m = a.pts.length;
      const cum = [0];
      for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(a.pts[i][0] - a.pts[i - 1][0], a.pts[i][1] - a.pts[i - 1][1]));
      const L = cum[m - 1];
      const n = Math.max(2, Math.ceil(L / KIND.highway.step)) + 1;
      const pts: number[][] = [];
      const ys: number[] = [];
      let j = 0;
      for (let k = 0; k < n; k++) {
        const d = (L * k) / (n - 1);
        while (j < m - 2 && cum[j + 1] < d) j++;
        const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (d - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
        pts.push([a.pts[j][0] + (a.pts[j + 1][0] - a.pts[j][0]) * t, a.pts[j][1] + (a.pts[j + 1][1] - a.pts[j][1]) * t]);
        ys.push(a.ys[j] + (a.ys[j + 1] - a.ys[j]) * t);
      }
      this.addRoad({ tier: 1, kind: 'highway', name: a.name, closed: false, pts, fixedY: ys, halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: RING_DESIGN_SPEED, maxGrade: 0.04, section: sec, daylight: true });
      // RE-9 (user: 'bridge remove, ground e road'): J1-E viaduct station range 2768.5 .. 2880.4 (= stem d 156 .. 268 from the T) is NOT registered as a structure: the finished heights stay, the terrain follows (embankment, daylight slopes).
      const armData = Config.roads.junctionRteArmGround.enabled && a.name === 'J1-E' ? { ...a, structs: a.structs.filter(([s0, s1]) => !(s0 >= 2750 && s1 <= 2900)) } : a;
      this.bridgeArm(this.roads[this.roads.length - 1], armData);
    }
  }

  /**
   * STEP 17.1g-a: the ISLAND LINK M6-1 as a game road: 6 lanes (3 + 3, SECTION_M6, half width 18.45 m), from just outside the ring pavement at the S node (s 24.9) to the island centre (s 1786).
   * Centreline = 17.1c (one PI, R 1000), finished heights = 17.1d option A (deck 10.0 m, max grade 3.5 %), both from IslandLinkData.ts (tools/island-link-data.py). Heights are used exactly (fixedY),
   * the terrain follows daylight slopes like the ring and the J1 arms. The structure range s 489-873 (mainland viaduct 40 m + strait bridge 299 m + island viaduct 55 m) is registered as ONE structure
   * (data + terrain rule); its deck mesh is the next step (Config.roads.islandLink.bridgeDeck). Design speed 80 (the strait and the island part are V80, 17.1b).
   */
  private layoutIslandLink(): void {
    if (!Config.roads.islandLink.enabled || !Config.roads.ring.enabled) return;
    const d = ISLAND_LINK_DATA;
    const sec = sectionFields(SECTION_M6);
    const m = d.pts.length;
    const cum = [0];
    for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(d.pts[i][0] - d.pts[i - 1][0], d.pts[i][1] - d.pts[i - 1][1]));
    const L = cum[m - 1];
    const n = Math.max(2, Math.ceil(L / KIND.highway.step)) + 1;
    const pts: number[][] = [];
    const ys: number[] = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const dd = (L * k) / (n - 1);
      while (j < m - 2 && cum[j + 1] < dd) j++;
      const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (dd - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
      pts.push([d.pts[j][0] + (d.pts[j + 1][0] - d.pts[j][0]) * t, d.pts[j][1] + (d.pts[j + 1][1] - d.pts[j][1]) * t]);
      ys.push(d.ys[j] + (d.ys[j + 1] - d.ys[j]) * t);
    }
    this.addRoad({ tier: 1, kind: 'highway', name: d.name, closed: false, pts, fixedY: ys, halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: 80, maxGrade: 0.04, section: sec, daylight: true });
    this.islandLinkId = this.roads[this.roads.length - 1].id;
    this.bridgeArm(this.roads[this.roads.length - 1], { name: d.name, s: d.s, pts: d.pts, ys: d.ys, structs: d.structs }, true);
  }

  /**
   * STEP G6: the R6 roads (6 lanes, SECTION_M6) from R6LineData.ts: centreline and finished heights of the G3 / G4 / G5 design (grade <= 4 %, cut <= 12 m, no structure). Heights are used exactly (fixedY), the terrain
   * follows daylight slopes like the ring, the J1 arms and the island link. Both ends are FREE (dead ends) until the junction step; design speed 80. No bridge, no pad, no structure.
   */
  private layoutR6Roads(): void {
    if (!Config.roads.r6Roads.enabled) return;
    const sec = sectionFields(SECTION_M6);
    const r7Data = R6_LINE_DATA.find((q) => q.name === 'R6-7');
    for (const d0 of Config.roads.r6New.enabled ? [...R6_LINE_DATA, ...R6_NEW_LINE_DATA] : R6_LINE_DATA) { // STEP B7a-2: the new lines only when the switch is on (default off)
      const d = d0.name === 'R6-10' && r7Data ? r6TenWithLink(r7Data, d0) : d0; // STEP R6-10-JOIN: R6-10 now starts on R6-7 (link curve + new levels, r6/R6TenLink.ts)
      if (j300Active() && J300_DROP_ROADS.includes(d.name)) continue; // J9-a: the 300 ft junction arm replaces the old R6-9
      const m = d.pts.length;
      const cum = [0];
      for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(d.pts[i][0] - d.pts[i - 1][0], d.pts[i][1] - d.pts[i - 1][1]));
      const L = cum[m - 1];
      const n = Math.max(2, Math.ceil(L / KIND.highway.step)) + 1;
      const pts: number[][] = [];
      const ys: number[] = [];
      let j = 0;
      for (let k = 0; k < n; k++) {
        const dd = (L * k) / (n - 1);
        while (j < m - 2 && cum[j + 1] < dd) j++;
        const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (dd - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
        pts.push([d.pts[j][0] + (d.pts[j + 1][0] - d.pts[j][0]) * t, d.pts[j][1] + (d.pts[j + 1][1] - d.pts[j][1]) * t]);
        ys.push(d.ys[j] + (d.ys[j + 1] - d.ys[j]) * t);
      }
      this.addRoad({ tier: 1, kind: 'highway', name: d.name, closed: false, pts, fixedY: ys, halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: d.name === 'R6-7' || d.name === 'R6-10' ? 60 : 80, maxGrade: 0.04, section: sec, daylight: true }); // R6-7 (L48): min radius 142 m < 229 m (V80), kept as a V60 curve with a lower posted speed (G7f)
      if (d.structs) this.bridgeArm(this.roads[this.roads.length - 1], { name: d.name, s: d.s, pts: d.pts, ys: d.ys, structs: d.structs }); // STEP G7f: short river bridge (R6-7)
      this.bridgeWetGaps(this.roads[this.roads.length - 1]); // STEP BRIDGE-ALL
    }
    // STEP G7g: the two slip roads of the JX-2 half interchange (north side of J1-E, stem R6-8): one-way ramps, 1 lane, finished heights used exactly (R6SlipData.ts, made by scripts/r6-export-slips.ts).
    for (const q of R6_SLIP_DATA) this.addRoad({ tier: 3, kind: 'ramp', name: q.name, closed: false, pts: q.pts.map((p) => [p[0], p[1]]), halfWidth: 4.2, lanes: 1, speedKmh: 50, fixedY: q.ys.slice() });
  }

  /**
   * STEP B7-3 (batch R4-a): the new R4 lines (4 lanes, divided, V60, CLASS_R4_OPEN of 21.5) from R4NewLineData.ts (made by scripts/centre-r4-export.ts): fitted centreline and finished heights of the vertical chain (grade <= 6 %, R11).
   * Same method as layoutR6Roads: heights are used exactly (fixedY), the terrain follows daylight slopes. Ends are FREE (they just meet / end at the node point, levels equal within 0.1 m); NO junction mouth, ramp, pad or structure yet (user order of 2026-11-18, 21.61).
   * Kind 'highway' (like R6): the existing AI / graph code treats it as a through road and no junction pad is made at the ends. Section = the OPEN variant (no kerb, paved + earth shoulder, ditch).
   */
  private layoutR4Roads(): void {
    if (!Config.roads.r4New.enabled) return;
    const c = CLASS_R4_OPEN;
    const el = (kind: string): number => c.elements.find((e) => e.kind === kind)?.width ?? 0;
    const sec = { halfWidth: c.pavementEdge, medianHalf: el('median'), shyMedian: el('shoulder-in'), laneW: c.laneW, lanesPerDir: c.lanesPerDir, shyOuter: el('shoulder-out'), shoulder: el('ditch') };
    for (const d0 of R4_NEW_LINE_DATA) {
      let d = d0;
      const trim = j300Active() ? J300_TRIM_ROADS.find((q) => q.name === d0.name) : undefined; // J9-a: drop the old stub between the J4-R4 join and the ring (the R4 arm replaces it)
      if (trim) { const tl = trimLineAtPoint(d0.pts, d0.ys, trim.x, trim.z); if (tl) { bendTailToHeading(tl.pts, j300R4JoinHeading()); /* J10 step 0: last 90 m turn into the arm heading (switch ON only) */ const structs = d0.structs?.filter((q) => q[1] <= tl.keptLength + 0.5); d = { ...d0, pts: tl.pts, ys: tl.ys, s: d0.s.slice(0, tl.pts.length), structs: structs && structs.length ? structs : undefined }; } }
      const side = j300Active() ? J300_SIDE_ROADS.find((q) => q.name === d.name) : undefined; // J10: R4-4 starts on the R6 arm ribbon edge (old R6-9 is gone)
      if (side) { const sj = joinSideRoadToArm(d.pts, d.ys, side.arm, side.halfWidth, side.blend); if (sj) d = { ...d, pts: sj.pts, ys: sj.ys, structs: undefined }; }
      const m = d.pts.length;
      const cum = [0];
      for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(d.pts[i][0] - d.pts[i - 1][0], d.pts[i][1] - d.pts[i - 1][1]));
      const L = cum[m - 1];
      const n = Math.max(2, Math.ceil(L / KIND.highway.step)) + 1;
      const pts: number[][] = [];
      const ys: number[] = [];
      let j = 0;
      for (let k = 0; k < n; k++) {
        const dd = (L * k) / (n - 1);
        while (j < m - 2 && cum[j + 1] < dd) j++;
        const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (dd - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
        pts.push([d.pts[j][0] + (d.pts[j + 1][0] - d.pts[j][0]) * t, d.pts[j][1] + (d.pts[j + 1][1] - d.pts[j][1]) * t]);
        ys.push(d.ys[j] + (d.ys[j + 1] - d.ys[j]) * t);
      }
      this.addRoad({ tier: 1, kind: 'highway', name: d.name, closed: false, pts, fixedY: ys, halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: c.speed, maxGrade: 0.06, section: sec, daylight: true });
      if (d.structs) this.bridgeArm(this.roads[this.roads.length - 1], { name: d.name, s: d.s, pts: d.pts, ys: d.ys, structs: d.structs });
      this.bridgeWetGaps(this.roads[this.roads.length - 1]); // STEP BRIDGE-ALL
    }
  }

  /**
   * STEP B7-4 (batch R2-a): the new R2 lines (2 lanes, undivided, V40, CLASS_R2_OPEN of 21.5) from R2NewLineData.ts (made by scripts/centre-r2-export.ts): fitted centreline and finished heights of the vertical chain (grade <= 8 %, R11).
   * Same method as layoutR4Roads: heights are used exactly (fixedY), the terrain follows daylight slopes. Ends are FREE (they just meet / end at the node point, levels equal within 0.1 m); NO junction mouth, ramp, pad or structure yet (21.61).
   * Kind 'collector', tier 3 (the game kind of a 2-lane through road); no median (medianHalf 0), pavement edge 4.5 m (3.5 lane + 1.0 paved shoulder). Section = the OPEN variant (paved + earth shoulder, ditch).
   */
  private layoutR2Roads(): void {
    if (!Config.roads.r2New.enabled) return;
    const c = CLASS_R2_OPEN;
    const el = (kind: string): number => c.elements.find((e) => e.kind === kind)?.width ?? 0;
    const sec = { halfWidth: c.pavementEdge, medianHalf: 0, shyMedian: 0, laneW: c.laneW, lanesPerDir: c.lanesPerDir, shyOuter: el('shoulder-out'), shoulder: el('ditch') };
    // user 2026-11-20: R2-77 is a 4-lane road: same section / kind as the R4 lines (CLASS_R4_OPEN), the data (centreline, heights) stays the R2 one
    const c4 = CLASS_R4_OPEN;
    const el4 = (kind: string): number => c4.elements.find((e) => e.kind === kind)?.width ?? 0;
    const sec4 = { halfWidth: c4.pavementEdge, medianHalf: el4('median'), shyMedian: el4('shoulder-in'), laneW: c4.laneW, lanesPerDir: c4.lanesPerDir, shyOuter: el4('shoulder-out'), shoulder: el4('ditch') };
    for (const d of R2_NEW_LINE_DATA) {
      const four = d.name === 'R2-77';
      const m = d.pts.length;
      const cum = [0];
      for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(d.pts[i][0] - d.pts[i - 1][0], d.pts[i][1] - d.pts[i - 1][1]));
      const L = cum[m - 1];
      const n = Math.max(2, Math.ceil(L / (four ? KIND.highway.step : KIND.collector.step))) + 1;
      const pts: number[][] = [];
      const ys: number[] = [];
      let j = 0;
      for (let k = 0; k < n; k++) {
        const dd = (L * k) / (n - 1);
        while (j < m - 2 && cum[j + 1] < dd) j++;
        const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (dd - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
        pts.push([d.pts[j][0] + (d.pts[j + 1][0] - d.pts[j][0]) * t, d.pts[j][1] + (d.pts[j + 1][1] - d.pts[j][1]) * t]);
        ys.push(d.ys[j] + (d.ys[j + 1] - d.ys[j]) * t);
      }
      if (four) this.addRoad({ tier: 1, kind: 'highway', name: d.name, closed: false, pts, fixedY: ys, halfWidth: sec4.halfWidth, shoulder: sec4.shoulder, lanes: sec4.lanesPerDir * 2, speedKmh: c4.speed, maxGrade: 0.08, section: sec4, daylight: true });
      else this.addRoad({ tier: 3, kind: 'collector', name: d.name, closed: false, pts, fixedY: ys, halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: c.speed, maxGrade: 0.08, section: sec, daylight: true });
      if (d.structs) this.bridgeArm(this.roads[this.roads.length - 1], { name: d.name, s: d.s, pts: d.pts, ys: d.ys, structs: d.structs });
      this.bridgeWetGaps(this.roads[this.roads.length - 1]); // STEP BRIDGE-ALL
    }
  }

  /**
   * STEP B7-5 (batch C-a): the new C lines (collector street, 2 lanes, undivided, V40, CLASS_C_ZONE of 21.5) from CNewLineData.ts (made by scripts/centre-c-export.ts): fitted centreline and finished heights of the vertical chain.
   * Same game kind as the R2 lines ('collector', tier 3). Only the roadway is laid (kerb 0.3 m, verge 1.0 m); the footpath of the ZONE section comes with the zone work (21.6), not here. Ends are free, no junction mouth (21.61).
   */
  private layoutCRoads(): void {
    if (!Config.roads.cNew.enabled && !Config.roads.shpCity.enabled) return;
    const c = CLASS_C_ZONE;
    const el = (kind: string): number => c.elements.find((e) => e.kind === kind)?.width ?? 0;
    const sec = { halfWidth: c.pavementEdge, medianHalf: 0, shyMedian: 0, laneW: c.laneW, lanesPerDir: c.lanesPerDir, shyOuter: el('kerb'), shoulder: el('verge-drain') };
    // STEP CITY-SHP-2: the drawn C streets use exactly the same section / speed / grade as the C lines
    for (const d of [...(Config.roads.cNew.enabled ? C_NEW_LINE_DATA : []), ...(Config.roads.shpCity.enabled ? CITY_SHP_LINE_DATA.filter((q) => q.cls === 'C') : [])]) {
      const m = d.pts.length;
      const cum = [0];
      for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(d.pts[i][0] - d.pts[i - 1][0], d.pts[i][1] - d.pts[i - 1][1]));
      const L = cum[m - 1];
      const n = Math.max(2, Math.ceil(L / KIND.collector.step)) + 1;
      const pts: number[][] = [];
      const ys: number[] = [];
      let j = 0;
      for (let k = 0; k < n; k++) {
        const dd = (L * k) / (n - 1);
        while (j < m - 2 && cum[j + 1] < dd) j++;
        const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (dd - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
        pts.push([d.pts[j][0] + (d.pts[j + 1][0] - d.pts[j][0]) * t, d.pts[j][1] + (d.pts[j + 1][1] - d.pts[j][1]) * t]);
        ys.push(d.ys[j] + (d.ys[j + 1] - d.ys[j]) * t);
      }
      this.addRoad({ tier: 3, kind: 'collector', name: d.name, closed: false, pts, fixedY: ys, halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: c.speed, maxGrade: 0.08, section: sec, daylight: true });
      if (d.structs) this.bridgeArm(this.roads[this.roads.length - 1], { name: d.name, s: d.s, pts: d.pts, ys: d.ys, structs: d.structs });
      this.bridgeWetGaps(this.roads[this.roads.length - 1]); // STEP BRIDGE-ALL
    }
  }

  /**
   * STEP B7-6 (batch L-a): the new L lines (local street, 2 lanes, undivided, V30, CLASS_L_ZONE of 21.5) from LNewLineData.ts (made by scripts/centre-l-export.ts): fitted centreline and finished heights of the vertical chain.
   * Game kind 'local' but tier 3 (like the earth tracks E-n): tier 4 would start the city local-street, footpath and junction-pad logic, which must stay off until the junction phase (21.61). Only the roadway is laid (kerb 0.2 m, verge 0.6 m); the footpath of the ZONE section comes with the zone work (21.6). Ends are free, no junction mouth.
   */
  private layoutLRoads(): void {
    if (!Config.roads.lNew.enabled && !Config.roads.shpCity.enabled) return;
    const c = CLASS_L_ZONE;
    const el = (kind: string): number => c.elements.find((e) => e.kind === kind)?.width ?? 0;
    const sec = { halfWidth: c.pavementEdge, medianHalf: 0, shyMedian: 0, laneW: c.laneW, lanesPerDir: c.lanesPerDir, shyOuter: el('kerb'), shoulder: el('verge-drain') };
    // STEP CITY-SHP-2: the drawn L streets use exactly the same section / speed / grade as the L lines
    for (const d of [...(Config.roads.lNew.enabled ? L_NEW_LINE_DATA : []), ...(Config.roads.shpCity.enabled ? CITY_SHP_LINE_DATA.filter((q) => q.cls === 'L') : [])]) {
      const m = d.pts.length;
      const cum = [0];
      for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(d.pts[i][0] - d.pts[i - 1][0], d.pts[i][1] - d.pts[i - 1][1]));
      const L = cum[m - 1];
      const n = Math.max(2, Math.ceil(L / KIND.local.step)) + 1;
      const pts: number[][] = [];
      const ys: number[] = [];
      let j = 0;
      for (let k = 0; k < n; k++) {
        const dd = (L * k) / (n - 1);
        while (j < m - 2 && cum[j + 1] < dd) j++;
        const t = cum[j + 1] > cum[j] ? Math.min(1, Math.max(0, (dd - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
        pts.push([d.pts[j][0] + (d.pts[j + 1][0] - d.pts[j][0]) * t, d.pts[j][1] + (d.pts[j + 1][1] - d.pts[j][1]) * t]);
        ys.push(d.ys[j] + (d.ys[j + 1] - d.ys[j]) * t);
      }
      this.addRoad({ tier: 3, kind: 'local', name: d.name, closed: false, pts, fixedY: ys, halfWidth: sec.halfWidth, shoulder: sec.shoulder, lanes: sec.lanesPerDir * 2, speedKmh: c.speed, maxGrade: 0.1, section: sec, daylight: true });
      if (d.structs) this.bridgeArm(this.roads[this.roads.length - 1], { name: d.name, s: d.s, pts: d.pts, ys: d.ys, structs: d.structs });
      this.bridgeWetGaps(this.roads[this.roads.length - 1]); // STEP BRIDGE-ALL
    }
  }

  /** STEP 17.1g-a: true for a piece of ribbon that is the inner deck of the island strait structure while its mesh does not exist yet (Config.roads.islandLink.bridgeDeck = false). */
  deckPending(s: number): boolean {
    if (Config.roads.islandLink.bridgeDeck || this.sbridge[s] !== 2) return false;
    return this.roads[this.segRoad[s]]?.name === ISLAND_LINK_DATA.name;
  }

  /** The structures of one J1 arm: the station ranges of 6.1d (docs/STEP61D_*_OUTPUT.txt) mapped to point indices of the resampled road. */
  private bridgeArm(r: RoadSpec, a: J1ArmData, seaToo = false): void {
    const n = r.xs.length;
    const sA = a.s[0];
    const sB = a.s[a.s.length - 1];
    const idx = (s: number): number => Math.max(0, Math.min(n - 1, Math.round(((s - sA) / (sB - sA)) * (n - 1))));
    const lev = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      this.natural(r.xs[i], r.zs[i], this.scratch);
      const w = this.scratch.water;
      if (!Number.isNaN(w) && this.scratch.h < w + 0.3 && (seaToo || this.scratch.h > 2)) lev[i] = w; // the ring and the arms only count river water (ground above 2 m); the island link crosses the SEA (water 0 m, floor below 0): seaToo
    }
    this.registerStructures(r, a.structs.map(([s0, s1]) => ({ a: idx(s0), b: idx(s1) })), lev);
  }

  /**
   * STEP BRIDGE-ALL: a road of the data lines (R6 / R4 / R2 / C / L) that crosses a river ON THE GROUND has no bridge when the design data had no structure there (R6-10 and R6-11 were 11 m earth dams across a river).
   * Every wet run (river water, ground above 2 m) outside a registered structure becomes a structure. A run inside a fill higher than VIADUCT_FILL grows to the whole high-fill stretch (rule D4: viaduct, no earth dam in the valley),
   * and gets an approach slab (STRUCT.approach) at each end. Same registration (BridgeSpec + bridgeOf) and same terrain rule as bridgeArm. A road that already has its bridge is not touched.
   */
  private bridgeWetGaps(r: RoadSpec): void {
    const n = r.xs.length;
    const lev = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      this.natural(r.xs[i], r.zs[i], this.scratch);
      const w = this.scratch.water;
      if (!Number.isNaN(w) && this.scratch.h < w + 0.3 && this.scratch.h > 2) lev[i] = w;
    }
    const ap = Math.ceil(STRUCT.approach / r.step);
    const zones: { a: number; b: number }[] = [];
    let i = 0;
    while (i < n) {
      if (Number.isNaN(lev[i]) || r.bridgeOf[i] >= 0) { i++; continue; }
      let a = i;
      let b = i;
      while (b + 1 < n && !Number.isNaN(lev[b + 1]) && r.bridgeOf[b + 1] < 0) b++;
      const wetA = a;
      const wetB = b;
      while (a > 0 && r.bridgeOf[a - 1] < 0 && r.ys[a - 1] - r.hNat[a - 1] > VIADUCT_FILL) a--;
      while (b + 1 < n && r.bridgeOf[b + 1] < 0 && r.ys[b + 1] - r.hNat[b + 1] > VIADUCT_FILL) b++;
      a = Math.max(0, a - ap);
      b = Math.min(n - 1, b + ap);
      for (let k = a; k <= b; k++) { // never run into a structure that exists already
        if (r.bridgeOf[k] < 0) continue;
        if (k < wetA) a = k + 1; else { b = k - 1; break; }
      }
      if (zones.length && a <= zones[zones.length - 1].b + 1) zones[zones.length - 1].b = Math.max(zones[zones.length - 1].b, b);
      else zones.push({ a, b });
      i = Math.max(b, wetB) + 1;
    }
    if (zones.length) this.registerStructures(r, zones, lev);
  }

  /** Data of the structures (BridgeSpec + RoadSpec.bridgeOf) for index zones a..b of road r; lev = water level of every point (NaN = dry). Used by the ring (5.3b) and the J1 arms (J1-e2). */
  private registerStructures(r: RoadSpec, zones: { a: number; b: number }[], lev: Float64Array): void {
    const step = r.step;
    for (const z of zones) {
      if (z.b - z.a < 4) continue;
      let peak = -Infinity;
      let wetN = 0;
      let clear = Infinity;
      let clearWet = Infinity;
      for (let k = z.a; k <= z.b; k++) {
        if (!Number.isNaN(lev[k])) {
          peak = Math.max(peak, lev[k]);
          wetN++;
        }
        // clear height of the underside: over the water on a wet point, over the ground on a dry one (deck depth taken off)
        const c = r.ys[k] - (Number.isNaN(lev[k]) ? r.hNat[k] : lev[k]) - STRUCT.deckDepth;
        if (!Number.isNaN(lev[k])) clearWet = Math.min(clearWet, c);
        else clear = Math.min(clear, c);
      }
      if (Number.isFinite(clearWet)) clear = clearWet; // a river crossing: the clearance is the one over the water (the approach slabs lie on the embankment)
      const lengthM = (z.b - z.a) * step;
      if (!Number.isFinite(peak)) peak = Math.max(...Array.from({ length: z.b - z.a + 1 }, (_, q) => r.hNat[z.a + q]));
      const spanM = Math.max(wetN * step, lengthM - 2 * STRUCT.approach);
      const type = wetN * step < 60 ? 'beam' : 'arch';
      const id = this.bridges.length;
      for (let k = z.a; k <= z.b; k++) r.bridgeOf[k] = id;
      this.bridges.push({
        id,
        roadId: r.id,
        i0: z.a,
        i1: z.b,
        type,
        spanM,
        lengthM,
        deckHalfWidth: r.halfWidth + r.shoulder + 0.3,
        waterY: peak,
        clearanceM: Math.max(0, clear),
        material: type === 'beam' ? 'prestressed-concrete' : 'steel',
        maxLoadT: type === 'beam' ? 40 : 60,
        maxSpanM: spanM,
        centerX: r.xs[(z.a + z.b) >> 1],
        centerZ: r.zs[(z.a + z.b) >> 1],
      });
    }
  }

  get segmentCount(): number {
    return this.segRoad.length;
  }

  private regCache: { n: number; reg: JunctionRegistry } | null = null;

  /**
   * AUTO CONNECT AT GRADE (A-5): runs the engine (JunctionAuto.buildAutoJunction) for the ids of Config.roads.autoJunction and keeps the pads whose checks ALL pass.
   * Reads the roads, moves nothing. A listed id that is not a T / roundabout, not in the registry, or FAILs is skipped and noted in autoInfo (the game then keeps its old junction there).
   */
  private makeAutoPads(): AutoPadTerrain | null {
    this.uturnUnits.length = 0; // makeAutoPads can run more than once on one network: the list is rebuilt, never added to
    this.autoInfo.length = 0;
    // a FRESH registry, not the cached one: the cache is keyed by the road COUNT, but reprofileResidential changes road heights without changing the count
    const reg = buildJunctionRegistry(this.roads);
    const others = reg.nodes.map((n) => ({ id: n.id, x: n.x, z: n.z }));
    const tmp: TerrainSample = { h: 0, water: NaN, fx: 0, fz: 0 };
    const ground = (x: number, z: number): { h: number; water: boolean } => {
      this.natural(x, z, tmp);
      return { h: tmp.h, water: !Number.isNaN(tmp.water) };
    };
    const pads: PadResult[] = [];
    // STEP 1: `all` = every T / roundabout of the fresh registry (a node that FAILs its checks is simply skipped, see autoInfo); otherwise the hand-picked ids
    const wanted = Config.roads.autoJunction.all ? reg.nodes.filter((q) => q.type === 'T' || q.type === 'roundabout').map((q) => q.id) : Config.roads.autoJunction.ids;
    const rById = new Map<number, { name: string }>(); for (const r of this.roads) rById.set(r.id, r);
    const denyKey = (q: { legs: Array<{ roadId: number; name?: string }> }): string => q.legs.map((l) => l.name ?? rById.get(l.roadId)?.name ?? '?').sort().join('|');
    for (const id of wanted) {
      const n = reg.nodes.find((q) => q.id === id);
      if (n && Config.roads.autoJunction.deny.includes(denyKey(n as never))) { this.autoInfo.push({ id, built: false, why: 'denied: mesh check FAIL (banked / wide road), see Config autoJunction.deny' }); continue; }
      if (!n) { this.autoInfo.push({ id, built: false, why: 'not in the junction registry' }); continue; }
      if (n.type !== 'T' && n.type !== 'roundabout') { this.autoInfo.push({ id, built: false, why: `type ${n.type} is not handled` }); continue; }
      const res = buildAutoJunction({ node: n, roads: this.roads, others, ground });
      if (!res.pass) { this.autoInfo.push({ id, built: false, why: 'checks FAIL: ' + res.checks.filter((c) => c.ok === false).map((c) => c.name).join('; ') }); continue; }
      pads.push(res);
      this.autoInfo.push({ id, built: true, why: 'PASS' });
    }
    // STEP 4b-2: U-turn units on the R4 divided arterial (user's sketch, UTurnUnits.ts): pads of type 'uturn' in the same terrain / mesh system, no traffic station
    if (Config.roads.uturnUnit.enabled) {
      const sited = siteUnits({ roads: this.roads, seed: Config.world.seed, nodes: reg.nodes.map((n) => ({ x: n.x, z: n.z })), ground: (x, z) => ground(x, z).h, hash2D: (s, a) => hash2D(s, a, 0), rng: mulberry32 });
      for (const u of sited.units) { const r = this.roads[u.roadId]; if (!r) continue; pads.push(unitPad(r, u, (x, z) => ground(x, z).h)); this.uturnUnits.push(u); this.autoInfo.push({ id: u.id, built: true, why: `U-turn unit on ${u.road}` }); }
    }
    return pads.length ? new AutoPadTerrain(pads) : null;
  }

  /**
   * JUNCTION REGISTRY (user 2026-11-22: some junctions still came from the OLD road data): the junctions that REALLY exist in the finished roads
   * (every road added so far: ring, J1 arms, R6 / R4 / R2 / C / L, city streets, corridor roads), found from the road lines themselves. Reads only, moves nothing.
   * Cached per road count: the roads join the network in several steps (addJ1Arms, addRteLanes, addCorridorRoads), so ask again after the last one.
   */
  junctionRegistry(): JunctionRegistry {
    if (!this.regCache || this.regCache.n !== this.roads.length) this.regCache = { n: this.roads.length, reg: buildJunctionRegistry(this.roads) };
    return this.regCache.reg;
  }

  get stats(): { roads: number; highwayKm: number; localKm: number; bridges: number; culverts: number; junctions: number } {
    let hw = 0;
    let lo = 0;
    for (const r of this.roads) {
      if (r.kind === 'highway') hw += r.length;
      else lo += r.length;
    }
    return {
      roads: this.roads.length,
      highwayKm: hw / 1000,
      localKm: lo / 1000,
      bridges: this.bridges.length,
      culverts: this.culverts.length,
      junctions: Math.max(this.junctions.length, this.junctionRegistry().nodes.length),
    };
  }

  // =====================================================================================
  // Layout: which roads exist (centrelines in the plan view)
  // =====================================================================================
  // =====================================================================================
  // TIER 4: LOCAL streets of the city areas (Stage 10B). Planner: LocalRoads.ts
  // =====================================================================================
  private layoutLocal(out: RawRoad[]): void {
    const jp = this.junctions.map((j) => [j.x, j.z]);
    for (const si of Config.city.localRoads.sites) {
      if (si >= this.sites.length) continue;
      const res = planLocalStreets(this.sites, this.natural, this.roads, jp, si);
      this.localStats.push(...res.stats);
      this.localDropped += res.droppedGroups;
      this.localAngle.set(si, res.angle);
      for (const s of res.streets) {
        out.push({
          tier: 4,
          kind: 'local',
          name: s.name,
          closed: false,
          pts: s.pts,
          endY: s.endY,
          halfWidth: s.halfWidth,
          shoulder: Config.city.roadside.sidewalk, // paved sidewalk (the street PLAN still keeps its clearance for localRoads.sidewalk)
          lanes: s.lanes,
          speedKmh: s.speedKmh,
          areaId: s.areaId,
          knots: s.knots,
        });
      }
    }
  }

  // =====================================================================================
  // TIER 1: MAIN roads (freeways). Plan data: RoadPlan.ts
  // =====================================================================================
  private layoutMain(out: RawRoad[]): void {
    // 1. junction nodes, moved to the nearest flat dry ground (city-site nodes sit on the site hub)
    for (const n of MAIN_NODES) {
      const p = n.site !== undefined ? this.findHub(this.sites[n.site]) : this.snapPoint(n.x, n.z, n.snap);
      this.mainNodes.set(n.id, p);
      // the junction height is the natural ground height there (nodes are on flat ground), shared by every road that ends at it
      let hs = 0;
      let hn = 0;
      for (const rad of [0, 40, 80]) {
        const k = rad === 0 ? 1 : 8;
        for (let q = 0; q < k; q++) {
          const a = (q / k) * Math.PI * 2;
          this.natural(p[0] + rad * Math.cos(a), p[1] + rad * Math.sin(a), this.scratch);
          hs += this.scratch.h;
          hn++;
        }
      }
      hs /= hn;
      this.nodeY.set(n.id, hs);
      this.junctions.push({ x: p[0], z: p[1], y: hs, type: n.type });
    }
    const nodePts = [...this.mainNodes.values()];
    // 2. edges: A* between the snapped via points, then smoothed
    const done: number[][] = [];
    for (const e of MAIN_EDGES) {
      const a = this.mainNodes.get(e.from)!;
      const b = this.mainNodes.get(e.to)!;
      const wp: number[][] = [a, ...e.via.map(([x, z]) => this.snapPoint(x, z, 420)), b];
      const poly: number[][] = [a];
      for (let k = 0; k < wp.length - 1; k++) poly.push(...this.route(wp[k][0], wp[k][1], wp[k + 1][0], wp[k + 1][1], done, nodePts).slice(1));
      const pts = this.smoothRoute(poly, false); // the main highways keep their original shape (the railway and the city plan are fitted to them)
      done.push(...pts);
      out.push({ tier: 1, kind: 'highway', name: e.name, closed: false, pts, endY: [this.nodeY.get(e.from)!, this.nodeY.get(e.to)!] });
    }
    this.applyMainCorrections(out);
  }

  /** Hand corrections of the main roads (RoadCorrections.ts, ROAD_CORRECTION_SYSTEM.md). Applied right after the routing, before profile, pads, median, bridges. */
  private applyMainCorrections(out: RawRoad[]): void {
    for (const c of ROAD_CORRECTIONS) {
      const ra = out.find((r) => r.name === c.roads[0]);
      const rb = out.find((r) => r.name === c.roads[1]);
      const old = this.mainNodes.get(c.node);
      if (!ra || !rb || !old) continue;
      const res = replaceCorner(ra.pts, rb.pts, old, c.pts, KIND.highway.step, c.lead, c.minR);
      const y = this.groundAround(res.node);
      const touch = (r: RawRoad, pts: number[][]): void => {
        const atStart = Math.hypot(pts[0][0] - res.node[0], pts[0][1] - res.node[1]) < 1;
        r.pts = pts;
        if (r.endY) r.endY = atStart ? [y, r.endY[1]] : [r.endY[0], y];
      };
      touch(ra, res.a);
      touch(rb, res.b);
      this.mainNodes.set(c.node, res.node);
      this.nodeY.set(c.node, y);
      for (const j of this.junctions) {
        if (Math.hypot(j.x - old[0], j.z - old[1]) < 1) {
          j.x = res.node[0];
          j.z = res.node[1];
          j.y = y;
        }
      }
    }
  }

  // =====================================================================================
  // TIER 2: PRIMARY roads (arterials). Plan data: RoadPlan.ts (PRIMARY)
  // =====================================================================================
  /** Vertex of the named main road(s) nearest to (x, z), with its surface height. */
  private nearestOnRoads(names: string[], x: number, z: number): { p: number[]; y: number } {
    let best = Infinity;
    let res = { p: [x, z], y: 0 };
    for (const r of this.roads) {
      if (!names.includes(r.name)) continue;
      for (let i = 0; i < r.xs.length; i++) {
        const d = (r.xs[i] - x) ** 2 + (r.zs[i] - z) ** 2;
        if (d < best) {
          best = d;
          res = { p: [r.xs[i], r.zs[i]], y: r.ys[i] };
        }
      }
    }
    return res;
  }

  /** Natural ground height around a point (80 m average), used as the shared height of a free junction. */
  private groundAround(p: number[]): number {
    let hs = 0;
    let hn = 0;
    for (const rad of [0, 40, 80]) {
      const k = rad === 0 ? 1 : 8;
      for (let q = 0; q < k; q++) {
        const a = (q / k) * Math.PI * 2;
        this.natural(p[0] + rad * Math.cos(a), p[1] + rad * Math.sin(a), this.scratch);
        hs += this.scratch.h;
        hn++;
      }
    }
    return hs / hn;
  }

  private layoutPrimary(out: RawRoad[]): void {
    const C = this.mainNodes.get('C')!;
    const mainPts: number[][] = [];
    for (const r of this.roads) for (let i = 0; i < r.xs.length; i += 4) mainPts.push([r.xs[i], r.zs[i]]);
    const done: number[][] = [...mainPts];
    const free: number[][] = [];
    let pi = 1;
    const add = (a: { p: number[]; y: number }, b: { p: number[]; y: number }, via: number[][]): void => {
      const wp = [a.p, ...via, b.p];
      const poly: number[][] = [a.p];
      for (let k = 0; k < wp.length - 1; k++) poly.push(...this.route(wp[k][0], wp[k][1], wp[k + 1][0], wp[k + 1][1], done, free).slice(1));
      const pts = this.smoothRoute(poly);
      done.push(...pts);
      out.push({ tier: 2, kind: 'arterial', name: `P${pi++}`, closed: false, pts, endY: [a.y, b.y] });
    };

    // 1. inner ring: 8 nodes (even = on a main road, odd = free diagonal nodes)
    const R = PRIMARY.ringRadius;
    const ring: { p: number[]; y: number }[] = [];
    for (let k = 0; k < 8; k++) {
      const ang = k * 45;
      const rad = (ang * Math.PI) / 180;
      const tx = C[0] + R * Math.cos(rad);
      const tz = C[1] + R * Math.sin(rad);
      let node: { p: number[]; y: number };
      if (k % 2 === 0) {
        node = this.nearestOnRoads([PRIMARY.spokes[ang]], tx, tz);
        this.junctions.push({ x: node.p[0], z: node.p[1], y: node.y, type: '4way' });
      } else {
        const p = this.snapPoint(tx, tz, 250);
        node = { p, y: this.groundAround(p) };
        this.junctions.push({ x: p[0], z: p[1], y: node.y, type: 'T' });
      }
      free.push(node.p);
      ring.push(node);
    }
    // arcs follow the ideal circle: hints every 15 degrees, each moved to good ground, so the ring stays round
    for (let k = 0; k < 8; k++) {
      const via: number[][] = [];
      for (const da of [15, 30]) {
        const rad = ((k * 45 + da) * Math.PI) / 180;
        via.push(this.snapPoint(C[0] + R * Math.cos(rad), C[1] + R * Math.sin(rad), 150));
      }
      add(ring[k], ring[(k + 1) % 8], via);
    }

    // 2. radial arterials from the diagonal nodes to the outer ring freeway
    for (const rd of PRIMARY.radials) {
      const from = ring[rd.angle / 45];
      const to = this.nearestOnRoads([rd.road], rd.x, rd.z);
      this.junctions.push({ x: to.p[0], z: to.p[1], y: to.y, type: 'T' });
      free.push(to.p);
      this.diagonals[rd.angle] = `P${pi}`;
      add(from, to, []);
    }

    // 3. NW diagonal -> city site 1, then site 1 -> N-S freeway beside city site 2
    const hub = this.findHub(this.sites[PRIMARY.nwSite]);
    const hubNode = { p: hub, y: this.groundAround(hub) };
    this.junctions.push({ x: hub[0], z: hub[1], y: hubNode.y, type: 'T' });
    free.push(hub);
    this.diagonals[225] = `P${pi}`;
    add(ring[225 / 45], hubNode, []);
    const link = this.nearestOnRoads([PRIMARY.siteLink.road], PRIMARY.siteLink.x, PRIMARY.siteLink.z);
    this.junctions.push({ x: link.p[0], z: link.p[1], y: link.y, type: 'T' });
    free.push(link.p);
    add(hubNode, link, []);
  }

  // =====================================================================================
  // TIER 3: SECONDARY roads (collectors). Plan data: RoadPlan.ts (SECONDARY)
  // =====================================================================================
  private layoutSecondary(out: RawRoad[]): void {
    const C = this.mainNodes.get('C')!;
    const done: number[][] = [];
    for (const r of this.roads) for (let i = 0; i < r.xs.length; i += 4) done.push([r.xs[i], r.zs[i]]);
    const free: number[][] = [];
    let ci = 1;
    const add = (a: { p: number[]; y: number }, b: { p: number[]; y: number }, via: number[][]): void => {
      const wp = [a.p, ...via, b.p];
      const poly: number[][] = [a.p];
      for (let k = 0; k < wp.length - 1; k++) poly.push(...this.route(wp[k][0], wp[k][1], wp[k + 1][0], wp[k + 1][1], done, free).slice(1));
      const pts = this.smoothRoute(poly);
      done.push(...pts);
      out.push({ tier: 3, kind: 'collector', name: `S${ci++}`, closed: false, pts, endY: [a.y, b.y] });
    };
    // middle ring: 8 nodes, each on an existing road (4 main spokes + 4 diagonal arterials)
    const R = SECONDARY.ringRadius;
    const ring: { p: number[]; y: number }[] = [];
    for (let k = 0; k < 8; k++) {
      const ang = k * 45;
      const rad = (ang * Math.PI) / 180;
      const roads = k % 2 === 0 ? [PRIMARY.spokes[ang]] : [this.diagonals[ang]];
      const node = this.nearestOnRoads(roads, C[0] + R * Math.cos(rad), C[1] + R * Math.sin(rad));
      this.junctions.push({ x: node.p[0], z: node.p[1], y: node.y, type: '4way' });
      free.push(node.p);
      ring.push(node);
    }
    for (let k = 0; k < 8; k++) {
      const via: number[][] = [];
      for (const da of [15, 30]) {
        const rad = ((k * 45 + da) * Math.PI) / 180;
        via.push(this.snapPoint(C[0] + R * Math.cos(rad), C[1] + R * Math.sin(rad), 200));
      }
      add(ring[k], ring[(k + 1) % 8], via);
    }
    // site 2 -> outer ring freeway
    const hub = this.findHub(this.sites[SECONDARY.siteLink.site]);
    const a = this.nearestOnRoads(['F4'], hub[0], hub[1]);
    const b = this.nearestOnRoads([SECONDARY.siteLink.road], SECONDARY.siteLink.x, SECONDARY.siteLink.z);
    this.junctions.push({ x: a.p[0], z: a.p[1], y: a.y, type: 'T' }, { x: b.p[0], z: b.p[1], y: b.y, type: 'T' });
    free.push(a.p, b.p);
    add(a, b, []);
  }

  /** Remaining collectors of the reference map (RoadPlan.ts DISTRICT_LINKS), routed with the same A* + smoothing as every other tier. */
  private layoutDistrictLinks(): void {
    const done: number[][] = [];
    for (const r of this.roads) for (let i = 0; i < r.xs.length; i += 4) done.push([r.xs[i], r.zs[i]]);
    const free: number[][] = [];
    /** Free ends already used by an earlier link (shared village hubs / meeting points). */
    const ends: { p: number[]; y: number }[] = [];
    const nodeFor = (x: number, z: number): { p: number[]; y: number } => {
      let best = Infinity;
      let node: { p: number[]; y: number } | null = null;
      for (const r of this.roads) {
        if (r.kind === 'roundabout') continue;
        for (let i = 0; i < r.xs.length; i++) {
          // never join a road on a bridge, over water, or within ~60 m of a bridge end
          if (r.bridgeOf[i] >= 0 || r.hNat[i] < 2 || r.bridgeOf[Math.max(0, i - 8)] >= 0 || r.bridgeOf[Math.min(r.xs.length - 1, i + 8)] >= 0) continue;
          const d = Math.hypot(r.xs[i] - x, r.zs[i] - z);
          if (d < best) {
            best = d;
            node = { p: [r.xs[i], r.zs[i]], y: r.ys[i] };
          }
        }
      }
      if (node && best <= DISTRICT_LINK_SNAP) {
        this.junctions.push({ x: node.p[0], z: node.p[1], y: node.y, type: 'T' });
        free.push(node.p);
        return node;
      }
      for (const e of ends) if (Math.hypot(e.p[0] - x, e.p[1] - z) < 260) return e;
      let p = this.snapPoint(x, z, 250);
      if (!this.dry(p[0], p[1], 2)) p = this.nearestDry(x, z);
      const e = { p, y: this.groundAround(p) };
      this.junctions.push({ x: p[0], z: p[1], y: e.y, type: 'T' });
      free.push(p);
      ends.push(e);
      return e;
    };
    let ci = 10;
    for (let li = 0; li < DISTRICT_LINKS.length; li++) {
      const link = DISTRICT_LINKS[li];
      const j0 = this.junctions.length;
      const f0 = free.length;
      const e0 = ends.length;
      const undo = (): void => {
        this.junctions.length = j0;
        free.length = f0;
        ends.length = e0;
      };
      const a = nodeFor(link[0][0], link[0][1]);
      const b = nodeFor(link[link.length - 1][0], link[link.length - 1][1]);
      if (Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) < 200) {
        undo();
        this.droppedLinks.push({ index: li, why: 'ends meet' });
        continue;
      }
      const via = link.slice(1, -1).map(([x, z]) => this.snapPoint(x, z, 200));
      const wp = [a.p, ...via, b.p];
      const poly: number[][] = [a.p];
      const fb = this.routeFallbacks;
      for (let k = 0; k < wp.length - 1; k++) poly.push(...this.route(wp[k][0], wp[k][1], wp[k + 1][0], wp[k + 1][1], done, free).slice(1));
      if (this.routeFallbacks > fb) {
        // no real path (mountain / sea in the way): drop this link instead of drawing a straight line over the terrain
        this.routeFallbacks = fb;
        undo();
        this.droppedLinks.push({ index: li, why: 'no path (mountain / sea)' });
        continue;
      }
      let pts = this.smoothRoute(poly);
      // a route that visits a snapped via point and comes back (a spike / loop) is cut short: the road never doubles back on itself
      const noLoops = this.removeLoops(pts);
      if (noLoops.length !== pts.length) pts = this.smoothRoute(noLoops);
      // build it, then check the finished profile: a road that overlaps itself or another road at a different height
      // (a hairpin stacked on itself, an at-grade crossing over a cutting) cannot be physically consistent.
      // Instead of dropping the link we REPAIR it: start from the other end, or stop just before the conflict and
      // join the road that is in the way with a T junction (or end in a village hub).
      // A link that crosses another road is split there: both halves end on that road (a 4-way junction at the crossing).
      const queue: { pts: number[][]; endA: number; endB: number }[] = [{ pts, endA: a.y, endB: b.y }];
      let builtAny = false;
      let repaired = false;
      while (queue.length > 0) {
        const piece = queue.shift()!;
        let cur = piece.pts;
        let endA = piece.endA;
        let endB = piece.endB;
        let reversed = false;
        let built = false;
        for (let attempt = 0; attempt < 5 && !built; attempt++) {
          const nr = this.roads.length;
          const nb = this.bridges.length;
          const nc = this.culverts.length;
          // where it crosses / touches an existing road, the surface heights are matched there (no step, no cliff in the junction)
          const cross: number[][] = [];
          for (const o of this.roads) {
            for (let j = 0; j < o.xs.length; j += 2) {
              let hit = false;
              for (let i = 0; i < cur.length; i += 2) {
                if (Math.abs(cur[i][0] - o.xs[j]) < 9 && Math.abs(cur[i][1] - o.zs[j]) < 9) {
                  hit = true;
                  break;
                }
              }
              if (hit && !cross.some((c) => Math.hypot(c[0] - o.xs[j], c[1] - o.zs[j]) < 45)) cross.push([o.xs[j], o.zs[j]]);
            }
          }
          this.addRoad({ tier: 3, kind: 'collector', name: `S${ci}`, closed: false, pts: cur, endY: [endA, endB], cross });
          const bad = this.firstConflict(this.roads[nr]);
          if (!bad && this.endsMismatch(this.roads[nr], endA, endB)) {
            // the grade limit could not reach the height of the road it joins (a cliff in the junction): skip this piece
            this.roads.length = nr;
            this.bridges.length = nb;
            this.culverts.length = nc;
            repaired = true;
            break;
          }
          if (!bad) {
            built = true;
            break;
          }
          this.roads.length = nr;
          this.bridges.length = nb;
          this.culverts.length = nc;
          repaired = true;
          if (bad.i < 30 && !reversed) {
            // the trouble is at the START (the link runs along the road it leaves): build it from the other end instead
            cur = cur.slice().reverse();
            [endA, endB] = [endB, endA];
            reversed = true;
            continue;
          }
          const keep = bad.i - 8; // stop ~65 m before the conflict
          if (bad.other) {
            let bj = 0;
            let bd = Infinity;
            const last = cur[Math.max(0, keep)];
            for (let j = 0; j < bad.other.xs.length; j++) {
              const d = Math.hypot(bad.other.xs[j] - last[0], bad.other.zs[j] - last[1]);
              if (d < bd) {
                bd = d;
                bj = j;
              }
            }
            const jp = [bad.other.xs[bj], bad.other.zs[bj]];
            // the second half: from the junction on, after the road has left the other road again
            let k = bad.i + 2;
            while (k < cur.length && Math.hypot(cur[k][0] - jp[0], cur[k][1] - jp[1]) < 40) k++;
            if (cur.length - k >= 25) queue.push({ pts: [jp, ...cur.slice(k)], endA: bad.other.ys[bj], endB });
            if (keep < 12) break; // first half shorter than ~100 m: skip it
            cur = [...cur.slice(0, keep + 1), jp];
            endB = bad.other.ys[bj];
            this.junctions.push({ x: jp[0], z: jp[1], y: endB, type: 'T' });
          } else {
            // a hairpin on itself: the road simply ends in a village hub
            if (keep < 25) break; // less than ~200 m would be left: not a road
            cur = cur.slice(0, keep + 1);
            const last = cur[cur.length - 1];
            endB = this.groundAround(last);
            this.junctions.push({ x: last[0], z: last[1], y: endB, type: 'T' });
          }
        }
        if (built) {
          builtAny = true;
          ci++;
          done.push(...cur);
        }
      }
      if (!builtAny) {
        undo();
        this.droppedLinks.push({ index: li, why: 'overlaps a road at another height' });
        continue;
      }
      if (repaired) this.repairedLinks.push(li);
    }
  }

  // =====================================================================================
  // THE ISLAND: long bridge from the mainland + the island's own road network (RoadPlan.ISLAND_PLAN)
  // =====================================================================================
  private layoutIsland(): void {
    const I = Config.terrain.island;
    const P = ISLAND_PLAN;
    const info = this.islandInfo;
    const TAU = Math.PI * 2;
    const groundOk = (x: number, z: number, minH: number): boolean => {
      this.natural(x, z, this.scratch);
      const w = this.scratch.water;
      return this.scratch.h >= minH && (Number.isNaN(w) || this.scratch.h > w + 2);
    };

    // 1. shore radius of the island in 72 directions (first point that is not dry high ground), smoothed along the circle
    const NA = 72;
    const raw = new Float64Array(NA);
    for (let k = 0; k < NA; k++) {
      const a = (k / NA) * TAU;
      let r = 40;
      while (r < 1600 && groundOk(I.x + r * Math.cos(a), I.z + r * Math.sin(a), P.minGround)) r += 10;
      raw[k] = r;
    }
    const shore = new Float64Array(NA);
    for (let k = 0; k < NA; k++) {
      let sum = 0;
      for (let d = -3; d <= 3; d++) sum += Math.min(raw[(k + d + NA * 2) % NA], raw[k] * 1.25);
      shore[k] = Math.min(raw[k], sum / 7);
    }
    const shoreAt = (a: number): number => {
      const f = (((a % TAU) + TAU) % TAU) / TAU * NA;
      const i0 = Math.floor(f) % NA;
      const t = f - Math.floor(f);
      return shore[i0] * (1 - t) + shore[(i0 + 1) % NA] * t;
    };

    // 2. the mainland end: join an existing road, then the straight line from the island to it gives the coast point
    let join: { p: number[]; y: number } | null = null;
    let bestD = Infinity;
    for (const r of this.roads) {
      if (r.kind === 'roundabout' || r.tier > 3) continue;
      for (let i = 0; i < r.xs.length; i++) {
        if (r.bridgeOf[i] >= 0 || r.hNat[i] < 3 || r.bridgeOf[Math.max(0, i - 8)] >= 0 || r.bridgeOf[Math.min(r.xs.length - 1, i + 8)] >= 0) continue;
        const d = Math.hypot(r.xs[i] - P.join[0], r.zs[i] - P.join[1]);
        if (d < bestD) {
          bestD = d;
          join = { p: [r.xs[i], r.zs[i]], y: r.ys[i] };
        }
      }
    }
    if (!join || bestD > P.joinReach) {
      info.issues.push(`no mainland road within ${P.joinReach} m of the bridge start (nearest ${bestD.toFixed(0)} m)`);
      return;
    }
    // island node 0 faces the coast hint
    const a0 = Math.atan2(P.coast[1] - I.z, P.coast[0] - I.x);
    const nodeAngle = (k: number): number => a0 + (k * Math.PI) / 2;
    const ringR = (a: number): number => shoreAt(a) * P.ringShare;
    const ringPt = (a: number, rr = ringR(a)): number[] => [I.x + rr * Math.cos(a), I.z + rr * Math.sin(a)];
    const nodes = [0, 1, 2, 3].map((k) => ringPt(nodeAngle(k)));
    const centre = [I.x, I.z];
    // all nodes must stand on dry high ground
    for (const [i, p] of [...nodes, centre].entries()) {
      if (!groundOk(p[0], p[1], P.minGround + 1)) {
        info.issues.push(`island node ${i} is not on dry ground (${p[0].toFixed(0)}, ${p[1].toFixed(0)})`);
        return;
      }
    }
    // coast point = last dry point on the line from island node 0 back to the mainland join, backed off 40 m
    const dirToJoin = Math.atan2(join.p[1] - nodes[0][1], join.p[0] - nodes[0][0]);
    let coastD = 0;
    let seenSea = false;
    for (let d = 20; d < Math.hypot(join.p[0] - nodes[0][0], join.p[1] - nodes[0][1]); d += 10) {
      const x = nodes[0][0] + d * Math.cos(dirToJoin);
      const z = nodes[0][1] + d * Math.sin(dirToJoin);
      if (!groundOk(x, z, 2.2)) seenSea = true;
      else if (seenSea) {
        coastD = d;
        break;
      }
    }
    if (coastD === 0) {
      info.issues.push('the line from the island to the mainland never reaches dry mainland ground');
      return;
    }
    const landing = [nodes[0][0] + (coastD + 40) * Math.cos(dirToJoin), nodes[0][1] + (coastD + 40) * Math.sin(dirToJoin)];

    // node heights = mean natural ground around the node (like the main junction nodes)
    const nodeHeight = (p: number[]): number => {
      let hs = 0;
      let hn = 0;
      for (const rad of [0, 30, 60]) {
        const k = rad === 0 ? 1 : 8;
        for (let q = 0; q < k; q++) {
          const a = (q / k) * TAU;
          this.natural(p[0] + rad * Math.cos(a), p[1] + rad * Math.sin(a), this.scratch);
          hs += this.scratch.h;
          hn++;
        }
      }
      return hs / hn;
    };
    const yN = nodes.map(nodeHeight);
    const yC = nodeHeight(centre);

    // 3. the island roads first (the bridge pins its island end to node 0), then the bridge
    const done: number[][] = [];
    for (const r of this.roads) for (let i = 0; i < r.xs.length; i += 4) done.push([r.xs[i], r.zs[i]]);
    const tryAdd = (raw: RawRoad, label: string): boolean => {
      const nr = this.roads.length;
      const nb = this.bridges.length;
      const nc = this.culverts.length;
      this.addRoad(raw);
      const bad = this.firstConflict(this.roads[nr]);
      if (bad) {
        info.issues.push(`${label}: overlaps ${bad.other ? bad.other.name : 'itself'} near point ${bad.i}`);
        this.roads.length = nr;
        this.bridges.length = nb;
        this.culverts.length = nc;
        return false;
      }
      info.built.push(label);
      return true;
    };

    // ring arcs (arterial): points every 7.5 degrees at the ring radius, then smoothed
    for (let k = 0; k < 4; k++) {
      const pts: number[][] = [];
      for (let q = 0; q <= 12; q++) {
        const a = nodeAngle(k) + (q / 12) * (Math.PI / 2);
        pts.push(q === 0 ? nodes[k] : q === 12 ? nodes[(k + 1) % 4] : ringPt(a));
      }
      tryAdd({ tier: 2, kind: 'arterial', name: `IR${k + 1}`, closed: false, pts: this.smoothRoute(pts), endY: [yN[k], yN[(k + 1) % 4]] }, `IR${k + 1}`);
    }
    // spokes (collector): ring node -> island centre, straight
    for (let k = 0; k < 4; k++) {
      const pts: number[][] = [];
      for (let q = 0; q <= 4; q++) pts.push([nodes[k][0] + ((centre[0] - nodes[k][0]) * q) / 4, nodes[k][1] + ((centre[1] - nodes[k][1]) * q) / 4]);
      tryAdd({ tier: 3, kind: 'collector', name: `IS${k + 1}`, closed: false, pts: this.smoothRoute(pts), endY: [yN[k], yC] }, `IS${k + 1}`);
    }
    for (let k = 0; k < 4; k++) this.junctions.push({ x: nodes[k][0], z: nodes[k][1], y: yN[k], type: k === 0 ? '4way' : 'T' });
    this.junctions.push({ x: centre[0], z: centre[1], y: yC, type: '4way' });

    // the bridge: A* over land from the mainland road to the coast, then a straight line over the strait to node 0
    this.junctions.push({ x: join.p[0], z: join.p[1], y: join.y, type: 'T' });
    const free: number[][] = [join.p];
    const poly: number[][] = [join.p];
    const fb = this.routeFallbacks;
    poly.push(...this.route(join.p[0], join.p[1], landing[0], landing[1], done, free).slice(1));
    if (this.routeFallbacks > fb) {
      this.routeFallbacks = fb;
      info.issues.push('no land route from the mainland road to the coast: straight line used for the approach');
      poly.length = 1;
      poly.push(landing);
    }
    const lastLand = poly[poly.length - 1];
    const strait = Math.hypot(nodes[0][0] - lastLand[0], nodes[0][1] - lastLand[1]);
    const nStr = Math.max(1, Math.round(strait / 120));
    for (let q = 1; q <= nStr; q++) poly.push([lastLand[0] + ((nodes[0][0] - lastLand[0]) * q) / nStr, lastLand[1] + ((nodes[0][1] - lastLand[1]) * q) / nStr]);
    let pts = this.smoothRoute(poly);
    const noLoops = this.removeLoops(pts);
    if (noLoops.length !== pts.length) pts = this.smoothRoute(noLoops);
    const cross: number[][] = [];
    tryAdd({ tier: 2, kind: 'highway', name: 'IB', closed: false, pts, endY: [join.y, yN[0]], cross }, 'IB');
  }

  /** Cuts out loops: if the road comes back within 14 m of a point it passed > 80 m earlier, everything between is removed. */
  private removeLoops(pts: number[][]): number[][] {
    const out = pts.map((p) => [p[0], p[1]]);
    for (let i = 0; i < out.length; i++) {
      let acc = 0;
      for (let j = i + 1; j < out.length; j++) {
        acc += Math.hypot(out[j][0] - out[j - 1][0], out[j][1] - out[j - 1][1]);
        if (acc > 80 && Math.hypot(out[j][0] - out[i][0], out[j][1] - out[i][1]) < 14) {
          out.splice(i + 1, j - i);
          break;
        }
      }
    }
    return out;
  }

  /** Surface heights of an earthen track: follows the (smoothed) ground, starts at the height of the road it leaves. */
  private buildEarthProfile(r: RoadSpec, startY?: number): void {
    const n = r.xs.length;
    const h = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.natural(r.xs[i], r.zs[i], this.scratch);
      r.hNat[i] = this.scratch.h;
      h[i] = this.scratch.h;
    }
    const sm = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let a = 0;
      let c = 0;
      for (let k = -4; k <= 4; k++) {
        const q = Math.min(n - 1, Math.max(0, i + k));
        a += h[q];
        c++;
      }
      sm[i] = a / c;
    }
    const y0 = startY ?? sm[0];
    const maxStep = 0.09 * r.step;
    r.ys[0] = y0;
    for (let i = 1; i < n; i++) {
      const t = Math.min(1, r.cum[i] / 40);
      const target = y0 + (sm[i] - y0) * t;
      r.ys[i] = Math.min(r.ys[i - 1] + maxStep, Math.max(r.ys[i - 1] - maxStep, target));
    }
  }

  /**
   * Earthen (kacha) tracks: narrow dirt roads that leave the secondary / primary roads sideways into the countryside, to farms and
   * villages. They run on dry, gentle ground, keep clear of every other road, junction and city site and are added after the
   * junction pads (they get no pad: the track simply ends at the edge of the road it leaves).
   */
  private layoutEarthen(): void {
    const CELL_E = 40;
    const grid = new Map<number, { x: number; z: number; id: number }[]>();
    const put = (x: number, z: number, id: number): void => {
      const k = (Math.floor(x / CELL_E) + 1024) * 4096 + (Math.floor(z / CELL_E) + 1024);
      let a = grid.get(k);
      if (!a) grid.set(k, (a = []));
      a.push({ x, z, id });
    };
    for (const r of this.roads) for (let i = 0; i < r.xs.length; i++) put(r.xs[i], r.zs[i], r.id);
    const near = (x: number, z: number, rad: number, ignore: number, ignoreRad: number): boolean => {
      const c = Math.ceil(rad / CELL_E);
      const cx = Math.floor(x / CELL_E);
      const cz = Math.floor(z / CELL_E);
      for (let dz = -c; dz <= c; dz++) {
        for (let dx = -c; dx <= c; dx++) {
          const a = grid.get((cx + dx + 1024) * 4096 + (cz + dz + 1024));
          if (!a) continue;
          for (const p of a) {
            const lim = p.id === ignore ? ignoreRad : rad;
            if (Math.hypot(p.x - x, p.z - z) < lim) return true;
          }
        }
      }
      return false;
    };
    const rnd = (a: number, b: number): number => {
      const v = Math.sin(a * 127.1 + b * 311.7 + 17.3) * 43758.5453;
      return v - Math.floor(v);
    };
    const MAX_TRACKS = 400;
    let made = 0;
    const parents = this.roads.filter((r) => (r.tier === 2 || r.tier === 3) && !r.earth && r.kind !== 'roundabout');
    for (const par of parents) {
      const n = par.xs.length;
      for (let i = 12; i < n - 12 && made < MAX_TRACKS; i += Math.max(10, Math.round(110 / par.step))) {
        if (rnd(par.id + 1, i) > 0.9) continue;
        if (par.cum[i] < 100 || par.length - par.cum[i] < 100) continue;
        if (this.sites[0] && Math.hypot(par.xs[i] - this.sites[0].x, par.zs[i] - this.sites[0].z) < EARTH_MIN_CITY) continue;
        let onBridge = false;
        for (let k = i - 8; k <= i + 8; k++) if (par.bridgeOf[Math.min(n - 1, Math.max(0, k))] >= 0) onBridge = true;
        if (onBridge) continue;
        const firstSide = rnd(par.id + 7, i) < 0.5 ? -1 : 1;
        for (const side of [firstSide, -firstSide]) {
          const off = par.planHalfWidth + par.shoulder + 1.4; // plan width: the earth tracks do not move when a road gets wider (ROADS STEP 1)
          const sx = par.xs[i] + par.nx[i] * side * off;
          const sz = par.zs[i] + par.nz[i] * side * off;
          if (this.pads.some((p) => Math.hypot(p.x - sx, p.z - sz) < p.rCore + 90)) continue;
          if (this.sites.some((q) => Math.hypot(q.x - sx, q.z - sz) < q.blendRadius + 120)) continue;
          if (!this.dry(sx, sz, 1.5)) continue;
          // walk out sideways with a gentle wander
          let heading = Math.atan2(par.nz[i] * side, par.nx[i] * side) + (rnd(par.id + 3, i) - 0.5) * 0.5;
          const target = 140 + rnd(par.id + 5, i) * 420;
          const pts: number[][] = [[sx, sz]];
          let x = sx;
          let z = sz;
          this.natural(x, z, this.scratch);
          let hPrev = this.scratch.h;
          const hist: number[] = [hPrev];
          let drift = (rnd(par.id + 9, i) - 0.5) * 0.02;
          for (let d = 6; d <= target; d += 6) {
            drift += (rnd(par.id + d, i) - 0.5) * 0.012;
            drift = Math.max(-0.03, Math.min(0.03, drift));
            heading += drift;
            const nx2 = x + Math.cos(heading) * 6;
            const nz2 = z + Math.sin(heading) * 6;
            if (!this.dry(nx2, nz2, 1.5) || !this.dry(nx2 + Math.sin(heading) * 3.5, nz2 - Math.cos(heading) * 3.5, 1) || !this.dry(nx2 - Math.sin(heading) * 3.5, nz2 + Math.cos(heading) * 3.5, 1)) break;
            if (this.sites.some((q) => Math.hypot(q.x - nx2, q.z - nz2) < q.blendRadius + 80)) break;
            if (this.pads.some((p) => Math.hypot(p.x - nx2, p.z - nz2) < p.rCore + 40)) break;
            if (near(nx2, nz2, 20, par.id, d < 45 ? 0 : 32)) break;
            this.natural(nx2, nz2, this.scratch);
            // slope over ~24 m (single steps may be rougher: the profile is smoothed)
            hist.push(this.scratch.h);
            const back = hist[Math.max(0, hist.length - 5)];
            if (Math.abs(this.scratch.h - hPrev) / 6 > 0.2 || Math.abs(this.scratch.h - back) / (6 * Math.min(4, hist.length - 1)) > 0.09) break;
            hPrev = this.scratch.h;
            x = nx2;
            z = nz2;
            pts.push([x, z]);
          }
          if (pts.length < 16) continue; // shorter than ~90 m: not worth a road
          const id = this.roads.length;
          this.addRoad({ tier: 3, kind: 'local', name: `E${made + 1}`, closed: false, pts, earth: true, endY: [par.ys[i], par.ys[i]], lanes: 1 });
          made++;
          for (let q = 0; q < pts.length; q++) put(pts[q][0], pts[q][1], id);
          break; // one track per spot
        }
      }
    }
    this.earthTracks = made;
  }

  /** True when the grade-limited profile could not reach the pinned end heights (a step / cliff where the road joins another). */
  private endsMismatch(r: RoadSpec, endA: number, endB: number): boolean {
    const n = r.ys.length;
    return Math.abs(r.ys[0] - endA) > 0.8 || Math.abs(r.ys[n - 1] - endB) > 0.8;
  }

  /** Heights are matched where a new road touches / crosses an existing one: the crossing points of `cur` with the finished roads. */
  private crossPoints(cur: number[][]): number[][] {
    const cross: number[][] = [];
    for (const o of this.roads) {
      for (let j = 0; j < o.xs.length; j += 2) {
        let hit = false;
        for (let i = 0; i < cur.length; i += 2) {
          if (Math.abs(cur[i][0] - o.xs[j]) < 9 && Math.abs(cur[i][1] - o.zs[j]) < 9) {
            hit = true;
            break;
          }
        }
        if (hit && !cross.some((c) => Math.hypot(c[0] - o.xs[j], c[1] - o.zs[j]) < 45)) cross.push([o.xs[j], o.zs[j]]);
      }
    }
    return cross;
  }

  /**
   * addRoad + conflict repair (same idea as the district links): when the finished road runs along another road, loops back onto it
   * or overlaps it at another height, it is built from the other end or cut ~65 m before the conflict and joined to the
   * road in the way with a T junction. If nothing sensible is left, the road is added unchanged (other roads refer to it by name).
   */
  private addRepaired(raw: RawRoad): void {
    if (!raw.endY || raw.closed || raw.loop || (raw.pts.some((q) => this.nearCity(q[0], q[1])) && !['P5', 'P6'].includes(raw.name))) {
      this.addRoad(raw);
      return;
    }
    const nr0 = this.roads.length;
    const queue: { pts: number[][]; endA: number; endB: number; name: string }[] = [{ pts: raw.pts, endA: raw.endY[0], endB: raw.endY[1], name: raw.name }];
    let parts = 0;
    while (queue.length > 0) {
      const piece = queue.shift()!;
      let cur = piece.pts;
      let endA = piece.endA;
      let endB = piece.endB;
      let reversed = false;
      let built = false;
      for (let attempt = 0; attempt < 5 && !built; attempt++) {
        const nr = this.roads.length;
        const nb = this.bridges.length;
        const nc = this.culverts.length;
        this.addRoad({ ...raw, name: piece.name, pts: cur, endY: [endA, endB], cross: this.crossPoints(cur) });
        const bad = this.firstConflict(this.roads[nr]);
        if (!bad && this.endsMismatch(this.roads[nr], endA, endB)) {
          this.roads.length = nr;
          this.bridges.length = nb;
          this.culverts.length = nc;
          break;
        }
        if (!bad) {
          built = true;
          break;
        }
        this.roads.length = nr;
        this.bridges.length = nb;
        this.culverts.length = nc;
        if (bad.i < 30 && !reversed) {
          cur = cur.slice().reverse();
          [endA, endB] = [endB, endA];
          reversed = true;
          continue;
        }
        const keep = bad.i - 8;
        if (!bad.other) break; // a hairpin on itself: handled by cutSelfCrossings, leave the rest to the fallback below
        let bj = 0;
        let bd = Infinity;
        const last = cur[Math.max(0, keep)];
        for (let j = 0; j < bad.other.xs.length; j++) {
          const d = Math.hypot(bad.other.xs[j] - last[0], bad.other.zs[j] - last[1]);
          if (d < bd) {
            bd = d;
            bj = j;
          }
        }
        const jp = [bad.other.xs[bj], bad.other.zs[bj]];
        let k = bad.i + 2;
        while (k < cur.length && Math.hypot(cur[k][0] - jp[0], cur[k][1] - jp[1]) < 40) k++;
        if (cur.length - k >= 25) queue.push({ pts: [jp, ...cur.slice(k)], endA: bad.other.ys[bj], endB, name: `${raw.name}${String.fromCharCode(97 + parts + queue.length)}` });
        if (keep < 12) break;
        cur = [...cur.slice(0, keep + 1), jp];
        endB = bad.other.ys[bj];
        this.junctions.push({ x: jp[0], z: jp[1], y: endB, type: 'T' });
      }
      if (built) parts++;
    }
    if (parts === 0) {
      this.roads.length = nr0;
      this.addRoad(raw);
    }
  }

  /** First place (point index) where road `r` overlaps itself (other = null) or another road at a different height. */
  private firstConflict(r: RoadSpec): { i: number; other: RoadSpec | null; j: number } | null {
    const n = r.xs.length;
    const END = 48; // metres near both ends are junction zones: heights are pinned to the road it joins there
    for (let i = 0; i < n; i++) {
      if (r.cum[i] < END || r.length - r.cum[i] < END) continue;
      for (let j = i + 1; j < n; j++) {
        if (r.cum[j] - r.cum[i] < 70) continue;
        if (Math.hypot(r.xs[i] - r.xs[j], r.zs[i] - r.zs[j]) < 12) return { i, other: null, j };
      }
      for (const o of this.roads) {
        if (o === r) continue;
        for (let j = 0; j < o.xs.length; j++) {
          if (Math.abs(o.xs[j] - r.xs[i]) > 14 || Math.abs(o.zs[j] - r.zs[i]) > 14) continue;
          const dd = Math.hypot(o.xs[j] - r.xs[i], o.zs[j] - r.zs[i]);
          if (dd > 14) continue;
          if (r.bridgeOf[i] >= 0 || o.bridgeOf[j] >= 0) continue; // a bridge deck over a road is a real overpass
          // two roads running ALONG each other (shallow angle) are not a junction: they would be ribbons stacked on each other
          {
            const i0 = Math.max(0, i - 1);
            const i1 = Math.min(n - 1, i + 1);
            const j0 = Math.max(0, j - 1);
            const j1 = Math.min(o.xs.length - 1, j + 1);
            const ax = r.xs[i1] - r.xs[i0];
            const az = r.zs[i1] - r.zs[i0];
            const bx = o.xs[j1] - o.xs[j0];
            const bz = o.zs[j1] - o.zs[j0];
            const al = Math.hypot(ax, az);
            const bl = Math.hypot(bx, bz);
            if ((!this.nearCity(r.xs[i], r.zs[i]) || r.name === 'P6') && o.tier >= r.tier && o.tier <= 3 && al > 0 && bl > 0 && Math.abs(ax * bx + az * bz) / (al * bl) > 0.82) {
              // only a LONG common stretch (>= ~70 m: the next 8 points all stay within 14 m of the same road) is a duplicate road
              let long = true;
              for (let k = i + 1; k <= i + 8 && long; k++) {
                if (k >= n) {
                  long = false;
                  break;
                }
                let dmin = Infinity;
                for (let q = Math.max(0, j - 14); q < Math.min(o.xs.length, j + 14); q++) dmin = Math.min(dmin, Math.hypot(o.xs[q] - r.xs[k], o.zs[q] - r.zs[k]));
                if (dmin > 14) long = false;
              }
              if (long) return { i, other: o, j };
            } // (a road may approach a more important one at a shallow angle: that is its designed junction)
          }
          if (dd > 9) continue;
          // ignore the places where this road legitimately joins the other one (its own ends)
          // allowed height difference grows with the distance (10 % slope between the two centre lines, plus 0.8 m of tolerance)
          if (Math.abs(o.ys[j] - r.ys[i]) > 0.8 + 0.1 * dd) return { i, other: o, j };
        }
      }
    }
    return null;
  }

  /** Nearest dry point (>= 2 m above the water) around (x, z), searched in growing rings up to 700 m. Used for road ends near the coast. */
  private nearestDry(x: number, z: number): number[] {
    for (let r = 30; r <= 700; r += 30) {
      const n = Math.max(8, Math.round(r / 12));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const px = x + r * Math.cos(a);
        const pz = z + r * Math.sin(a);
        if (Math.abs(px) < 4500 && Math.abs(pz) < 4500 && this.dry(px, pz, 2) && this.dry(px + 20, pz, 1.5) && this.dry(px - 20, pz, 1.5) && this.dry(px, pz + 20, 1.5) && this.dry(px, pz - 20, 1.5)) return [px, pz];
      }
    }
    return [x, z];
  }

  /** Nearest good road ground around (x, z): dry, flat and low (within `radius` m). Returns the input if nothing is better. */
  private snapPoint(x: number, z: number, radius: number): number[] {
    const hAt = (px: number, pz: number): number => {
      this.natural(px, pz, this.scratch);
      return this.scratch.h;
    };
    let best = [x, z];
    let bestCost = Infinity;
    const STEP = 40;
    for (let dz = -radius; dz <= radius; dz += STEP) {
      for (let dx = -radius; dx <= radius; dx += STEP) {
        const d = Math.hypot(dx, dz);
        if (d > radius) continue;
        const px = x + dx;
        const pz = z + dz;
        if (Math.abs(px) > 4500 || Math.abs(pz) > 4500) continue;
        if (!this.dry(px, pz, 4) || !this.dry(px + 24, pz, 3) || !this.dry(px - 24, pz, 3) || !this.dry(px, pz + 24, 3) || !this.dry(px, pz - 24, 3)) continue;
        const h = hAt(px, pz);
        const slope = Math.hypot(hAt(px + 30, pz) - hAt(px - 30, pz), hAt(px, pz + 30) - hAt(px, pz - 30)) / 60;
        const cost = slope * 800 + h * 0.3 + d * 0.2;
        if (cost < bestCost) {
          bestCost = cost;
          best = [px, pz];
        }
      }
    }
    return best;
  }


  /** True if (x, z) is clear of water (margin = metres the ground must stay above the water surface). */
  private dry(x: number, z: number, margin: number): boolean {
    this.natural(x, z, this.scratch);
    const w = this.scratch.water;
    return Number.isNaN(w) ? this.scratch.h > 2 : this.scratch.h > w + margin && this.scratch.h > 2;
  }

  /** Centre of the roundabout: the site centre if its surroundings are dry, else the nearest dry spot (spiral search). */
  private findHub(s: CitySite): number[] {
    const ok = (x: number, z: number): boolean => {
      for (const r of [0, 22, 44, 66]) {
        const n = r === 0 ? 1 : 12;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          if (!this.dry(x + r * Math.cos(a), z + r * Math.sin(a), 2.5)) return false;
        }
      }
      return true;
    };
    if (ok(s.x, s.z)) return [s.x, s.z];
    for (let r = 40; r <= 320; r += 40) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = s.x + r * Math.cos(a);
        const z = s.z + r * Math.sin(a);
        if (ok(x, z)) return [x, z];
      }
    }
    return [s.x, s.z];
  }

  /** A* over a coarse grid. Cost = distance x (1 + grade penalty + water penalty). Sea is forbidden. */
  private route(sx: number, sz: number, gx: number, gz: number, avoid: number[][], free: number[][] = [], relaxed = false): number[][] {
    const fbBefore = this.routeFallbacks;
    const STEP = 48;
    const LIM = 4800;
    const N = Math.floor((2 * LIM) / STEP) + 1;
    const hgt = new Float32Array(N * N).fill(NaN);
    const wet = new Uint8Array(N * N); // 1 = river/lake, 2 = sea
    // cells close to an earlier highway are expensive (two highways must not run on top of each other),
    // except near the city sites where all highways have to converge.
    const taken = new Uint8Array(N * N);
    for (const [ax, az] of avoid) {
      if (this.sites.some((q) => Math.hypot(q.x - ax, q.z - az) < 800) || free.some((q) => Math.hypot(q[0] - ax, q[1] - az) < 500)) continue;
      const ci = Math.round((ax + 4800) / 48);
      const cj = Math.round((az + 4800) / 48);
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i >= 0 && j >= 0 && i < N && j < N) taken[j * N + i] = 1;
      }
    }
    const cx = (i: number) => -LIM + i * STEP;
    const info = (i: number, j: number): number => {
      const k = j * N + i;
      if (Number.isNaN(hgt[k])) {
        this.natural(cx(i), cx(j), this.scratch);
        hgt[k] = this.scratch.h;
        const w = this.scratch.water;
        wet[k] = this.scratch.h < 2 ? 2 : !Number.isNaN(w) && this.scratch.h < w + 0.3 ? 1 : 0;
      }
      return k;
    };
    const near = (v: number) => Math.max(0, Math.min(N - 1, Math.round((v + LIM) / STEP)));
    const si = near(sx);
    const sj = near(sz);
    const gi = near(gx);
    const gj = near(gz);
    const g = new Float32Array(N * N).fill(Infinity);
    const parent = new Int32Array(N * N).fill(-1);
    const closed = new Uint8Array(N * N);
    // binary heap (lazy deletion)
    const hk: number[] = [];
    const hv: number[] = [];
    const push = (key: number, v: number) => {
      let i = hk.length;
      hk.push(key);
      hv.push(v);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hk[p] <= hk[i]) break;
        [hk[p], hk[i]] = [hk[i], hk[p]];
        [hv[p], hv[i]] = [hv[i], hv[p]];
        i = p;
      }
    };
    const pop = (): number => {
      const top = hv[0];
      const lk = hk.pop()!;
      const lv = hv.pop()!;
      if (hk.length > 0) {
        hk[0] = lk;
        hv[0] = lv;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < hk.length && hk[l] < hk[m]) m = l;
          if (r < hk.length && hk[r] < hk[m]) m = r;
          if (m === i) break;
          [hk[m], hk[i]] = [hk[i], hk[m]];
          [hv[m], hv[i]] = [hv[i], hv[m]];
          i = m;
        }
      }
      return top;
    };
    const heur = (i: number, j: number) => {
      const dx = Math.abs(i - gi);
      const dz = Math.abs(j - gj);
      return STEP * (dx + dz - 0.5858 * Math.min(dx, dz));
    };

    const s0 = info(si, sj);
    g[s0] = 0;
    push(heur(si, sj), s0);
    const goal = gj * N + gi;
    const DIRS = [
      [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];
    let found = false;
    while (hk.length > 0) {
      const k = pop();
      if (closed[k]) continue;
      closed[k] = 1;
      if (k === goal) {
        found = true;
        break;
      }
      const i = k % N;
      const j = (k - i) / N;
      for (const [di, dj] of DIRS) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const nk = info(ni, nj);
        if (closed[nk] || (wet[nk] === 2 && nk !== goal)) continue;
        const dist = STEP * (di !== 0 && dj !== 0 ? Math.SQRT2 : 1);
        const gr = Math.abs(hgt[nk] - hgt[k]) / dist;
        if (gr > (relaxed ? 0.45 : 0.2)) continue;
        let f = 1;
        if (gr > 0.04) f += ((gr - 0.04) / 0.04) ** 2 * 1.2;
        if (gr > 0.1) f += relaxed ? 3 + (gr - 0.1) * 40 : 8;
        if (wet[nk] === 1) f += 18;
        if (taken[nk]) f += 30;
        const ng = g[k] + dist * f;
        if (ng < g[nk]) {
          g[nk] = ng;
          parent[nk] = k;
          push(ng + heur(ni, nj), nk);
        }
      }
    }
    if (!found && !relaxed) {
      const again = this.route(sx, sz, gx, gz, avoid, free, true);
      if (this.routeFallbacks === fbBefore) return again;
      return again;
    }
    if (!found) {
      this.routeFallbacks++;
      return [[sx, sz], [gx, gz]];
    } // no path: straight line (still gets bridges / cut & fill)
    const cells: number[][] = [];
    for (let k = goal; k !== -1; k = parent[k]) {
      const i = k % N;
      cells.push([cx(i), cx((k - i) / N)]);
    }
    cells.reverse();
    cells[0] = [sx, sz];
    cells[cells.length - 1] = [gx, gz];
    return cells;
  }

  /** Relax the grid-aligned A* zigzag into a smooth curve (Laplacian smoothing + Catmull-Rom), keep both ends fixed. */
  /**
   * Cuts out every self-crossing loop / hook of a polyline: where segment i crosses a later segment j, the vertices in between are
   * replaced by the crossing point. A road that crosses itself would make a ribbon overlap (brown terrain patches, "why is there
   * a loop?"), so no road may keep such a loop.
   */
  /** The planned city (site 0: buildings, local streets, railway) was fitted to the road network around it: roads near it keep their original shape. */
  private nearCity(x: number, z: number): boolean {
    const hub = this.sites[0];
    return !!hub && Math.hypot(x - hub.x, z - hub.z) < NEAR_CITY;
  }

  private cutSelfCrossings(poly: number[][]): number[][] {
    if (poly.some((q) => this.nearCity(q[0], q[1]))) return poly.map((v) => [v[0], v[1]]);
    let out = poly.map((v) => [v[0], v[1]]);
    // A bulb that exists only to CLIMB a hill gradually (a real switchback) is kept: cutting it would make the grade impossible.
    const hAt = (x: number, z: number): number => {
      this.natural(x, z, this.scratch);
      return this.scratch.h;
    };
    const climbOk = (a: number[], b: number[]): boolean => Math.abs(hAt(a[0], a[1]) - hAt(b[0], b[1])) <= 0.04 * Math.max(30, Math.hypot(a[0] - b[0], a[1] - b[1]));
    for (let guard = 0; guard < 40; guard++) {
      let hit: { i: number; j: number; x: number; z: number } | null = null;
      for (let i = 0; i < out.length - 1 && !hit; i++) {
        const ax = out[i][0], az = out[i][1], bx = out[i + 1][0], bz = out[i + 1][1];
        for (let j = i + 2; j < out.length - 1; j++) {
          const cx = out[j][0], cz = out[j][1], dx = out[j + 1][0], dz = out[j + 1][1];
          const d = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
          if (Math.abs(d) < 1e-9) continue;
          const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / d;
          const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          if (!climbOk(out[i], out[j])) continue;
          hit = { i, j, x: ax + (bx - ax) * t, z: az + (bz - az) * t };
          break;
        }
      }
      if (!hit) break;
      out = [...out.slice(0, hit.i + 1), [hit.x, hit.z], ...out.slice(hit.j + 1)];
    }
    // hairpins / U-turn bulbs: the road leaves a point, wanders 150-700 m and comes back close to it (the plain of Bangladesh has no
    // switchbacks). The bulb is replaced by the direct line.
    for (let guard = 0; guard < 40; guard++) {
      const cum: number[] = [0];
      for (let i = 1; i < out.length; i++) cum.push(cum[i - 1] + Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]));
      let cut: [number, number] | null = null;
      for (let i = 0; i < out.length - 1 && !cut; i++) {
        for (let j = out.length - 1; j > i + 1; j--) {
          const along = cum[j] - cum[i];
          if (along < 150) break;
          if (along > 1500) continue;
          const d = Math.hypot(out[j][0] - out[i][0], out[j][1] - out[i][1]);
          if (d < Math.max(60, along * 0.22) && climbOk(out[i], out[j])) {
            cut = [i, j];
            break;
          }
          // a U-turn: the road turns back on itself (headings at i and j point against each other) and the straight line is much shorter
          if (d < along * 0.38) {
            const a0 = out[Math.max(0, i - 1)];
            const a1 = out[Math.min(out.length - 1, i + 1)];
            const b0 = out[Math.max(0, j - 1)];
            const b1 = out[Math.min(out.length - 1, j + 1)];
            const ax = a1[0] - a0[0], az = a1[1] - a0[1], bx = b1[0] - b0[0], bz = b1[1] - b0[1];
            const al = Math.hypot(ax, az), bl = Math.hypot(bx, bz);
            if (al > 0 && bl > 0 && (ax * bx + az * bz) / (al * bl) < 0 && climbOk(out[i], out[j])) {
              cut = [i, j];
              break;
            }
          }
        }
      }
      if (!cut) break;
      out = [...out.slice(0, cut[0] + 1), ...out.slice(cut[1])];
    }
    return out;
  }

  private smoothRoute(poly0: number[][], cut = true): number[][] {
    const poly = cut ? this.cutSelfCrossings(poly0) : poly0;
    const p = poly.map((v) => [v[0], v[1]]);
    for (let it = 0; it < 10; it++) {
      for (let i = 2; i < p.length - 2; i++) {
        p[i][0] = 0.25 * p[i - 1][0] + 0.5 * p[i][0] + 0.25 * p[i + 1][0];
        p[i][1] = 0.25 * p[i - 1][1] + 0.5 * p[i][1] + 0.25 * p[i + 1][1];
      }
    }
    const dense: number[][] = [];
    for (let i = 0; i < p.length - 1; i++) {
      const p0 = p[Math.max(0, i - 1)];
      const p1 = p[i];
      const p2 = p[i + 1];
      const p3 = p[Math.min(p.length - 1, i + 2)];
      for (let k = 0; k < 12; k++) {
        const t = k / 12;
        const t2 = t * t;
        const t3 = t2 * t;
        const f = (a: number, b: number, c: number, d: number) =>
          0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    dense.push(p[p.length - 1]);
    return this.resample(cut ? this.cutSelfCrossings(dense) : dense, KIND.highway.step);
  }

  /** Points every `step` metres along a polyline. */
  private resample(poly: number[][], step: number): number[][] {
    const out: number[][] = [poly[0]];
    let carry = 0;
    for (let i = 0; i < poly.length - 1; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      let d = step - carry;
      while (d <= len) {
        const t = d / len;
        out.push([ax + (bx - ax) * t, az + (bz - az) * t]);
        d += step;
      }
      carry = len - (d - step);
    }
    const last = poly[poly.length - 1];
    const prev = out[out.length - 1];
    if (Math.hypot(last[0] - prev[0], last[1] - prev[1]) > step * 0.3) out.push(last);
    else out[out.length - 1] = last;
    return out;
  }

  // =====================================================================================
  // One road: arrays, height profile, bridges and culverts
  // =====================================================================================
  private addRoad(raw: RawRoad): void {
    const K = raw.earth ? KIND_EARTH : KIND[raw.kind];
    const n = raw.pts.length;
    const id = this.roads.length;
    const xs = new Float64Array(n);
    const zs = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = raw.pts[i][0];
      zs[i] = raw.pts[i][1];
    }
    const cum = new Float64Array(n);
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
    const length = cum[n - 1] + (raw.closed ? Math.hypot(xs[0] - xs[n - 1], zs[0] - zs[n - 1]) : 0);
    const nx = new Float32Array(n);
    const nz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const ip = raw.closed ? (i + n - 1) % n : Math.max(0, i - 1);
      const inx = raw.closed ? (i + 1) % n : Math.min(n - 1, i + 1);
      let tx = xs[inx] - xs[ip];
      let tz = zs[inx] - zs[ip];
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      nx[i] = tz; // left normal (x right, z south -> left of travel direction)
      nz[i] = -tx;
    }
    // ROADS STEP 1: the cross-section (median, lane width, half width) comes from Config.city.roadSections through roads/RoadSection.ts.
    const oldLanes = raw.lanes ?? K.lanes;
    const sec = raw.section ?? sectionFor(raw.kind, raw.tier, oldLanes, raw.earth);
    const road: RoadSpec = {
      id,
      tier: raw.tier,
      kind: raw.kind,
      name: raw.name,
      earth: raw.earth,
      closed: raw.closed,
      step: K.step,
      halfWidth: sec ? sec.halfWidth : raw.halfWidth ?? K.halfWidth,
      medianHalf: sec ? sec.medianHalf : 0,
      laneW: sec ? sec.laneW : (raw.halfWidth ?? K.halfWidth) / Math.max(1, Math.round(Math.max(2, oldLanes) / 2)),
      shyOuter: sec ? sec.shyOuter : 0,
      planHalfWidth: raw.halfWidth ?? K.halfWidth,
      shoulder: raw.shoulder ?? K.shoulder,
      lanes: sec ? sec.lanesPerDir * 2 : oldLanes,
      speedKmh: raw.speedKmh ?? K.speedKmh,
      maxGrade: raw.maxGrade ?? (raw.tier === 4 ? Config.city.localRoads.rampGrade : K.maxGrade),
      xs,
      zs,
      ys: new Float64Array(n),
      hNat: new Float32Array(n),
      nx,
      nz,
      cum,
      length,
      bridgeOf: new Int16Array(n).fill(-1),
      areaId: raw.areaId,
      daylight: raw.daylight,
      halfAt: raw.halfAt ? Float32Array.from(raw.halfAt) : undefined,
    };
    this.roads.push(road);
    if (raw.earth) {
      this.buildEarthProfile(road, raw.endY?.[0]);
      return;
    }
    if (raw.fixedY) {
      this.buildFixedProfile(road, raw.fixedY);
      return;
    }
    if (raw.tier === 4 && raw.endY) {
      this.buildLocalProfile(road, raw.endY, raw.knots);
      return;
    }
    this.buildProfile(road, raw);
  }

  // =====================================================================================
  // SCENARIOS (T01): deterministic edits of the generated network (src/interchange/scenario/J6Scenario.ts)
  // =====================================================================================
  private applyScenarios(): void {
    const C = Config.roads.scenario;
    if (!C.enabled) return;
    for (const id of C.list) {
      const spec = SCENARIOS[id];
      const rep = { id, applied: false, issues: [] as string[], cut: [] as { roadId: number; name: string; keep: string; removed: number }[], addedRoadIds: [] as number[] };
      this.scenarios.push(rep);
      if (!spec) {
        rep.issues.push('unknown scenario id');
        console.warn(`[scenario ${id}] unknown id`);
        continue;
      }
      try {
        this.applyScenario(spec, rep);
        rep.applied = true;
      } catch (err) {
        rep.issues.push(`skipped: ${err instanceof Error ? err.message : String(err)}`); // a wrong scenario must never break the world build
        console.warn(`[scenario ${id}] skipped: ${rep.issues[rep.issues.length - 1]}`);
      }
    }
  }

  /**
   * FIXES ON FINISHED ROADS (RoadCorrections.ts ROAD_FIXES: RC03 straighten-through). Runs after the scenarios and BEFORE the junction pads,
   * median, bridges, traffic graph and the railway, so all of them see the corrected road. A fix that does not fit (road not found, bridge in the redrawn part) is skipped with a warning.
   */
  readonly roadFixReport: { id: string; applied: boolean; info: string }[] = [];

  private applyRoadFixes(): void {
    for (const f of ROAD_FIXES) {
      try {
        const info = this.fixStraighten(f);
        this.roadFixReport.push({ id: f.id, applied: true, info });
      } catch (err) {
        const info = err instanceof Error ? err.message : String(err);
        this.roadFixReport.push({ id: f.id, applied: false, info });
        console.warn(`[road fix ${f.id}] skipped: ${info}`);
      }
    }
  }

  private fixStraighten(f: RoadFix): string {
    const ra = this.roadByName(f.roads![0]);
    const rb = this.roadByName(f.roads![1]);
    if (!ra || !rb) throw new Error('road not found');
    // before the pads exist the end of the first road lies a few metres from the start of the second (the pad joins them later): the node is the START of the second road,
    // and the first road is drawn on to it (J6-west also ends there, so all three meet in one point)
    const pa: number[][] = Array.from(ra.xs, (x, i) => [x, ra.zs[i]]);
    const pb: number[][] = Array.from(rb.xs, (x, i) => [x, rb.zs[i]]);
    const dEnd = Math.hypot(pa[pa.length - 1][0] - pb[0][0], pa[pa.length - 1][1] - pb[0][1]);
    if (dEnd > 40) throw new Error(`${ra.name} ends ${dEnd.toFixed(0)} m from the start of ${rb.name}`);
    if (dEnd > 0.5) pa.push([pb[0][0], pb[0][1]]);
    const res = straightenThrough(pa, pb, f.lenA ?? 240, f.lenB ?? 250, KIND.collector.step);
    for (const b of this.bridges) {
      if (b.roadId === ra.id && b.i1 >= res.iA) throw new Error(`bridge ${b.id} lies in the redrawn part of ${ra.name}`);
      if (b.roadId === rb.id && b.i0 <= res.iB) throw new Error(`bridge ${b.id} lies in the redrawn part of ${rb.name}`);
    }
    // heights: straight (arc length) profile between the old end heights of the redrawn part, so the grade stays what it was
    const profile = (curve: number[][], yFrom: number, yTo: number): number[] => {
      const cum = [0];
      for (let i = 1; i < curve.length; i++) cum.push(cum[i - 1] + Math.hypot(curve[i][0] - curve[i - 1][0], curve[i][1] - curve[i - 1][1]));
      return cum.map((c) => yFrom + ((yTo - yFrom) * c) / (cum[cum.length - 1] || 1));
    };
    const rebuild = (r: RoadSpec, pts: number[][], keep: { from: number; to: number }, curveLen: number, curveFirst: boolean, yy: number[]): void => {
      // keep = range of old vertices that stay; the new curve goes before (curveFirst) or after them
      const nKeep = keep.to - keep.from;
      const m = nKeep + curveLen;
      const xs = new Float64Array(m);
      const zs = new Float64Array(m);
      const ys = new Float64Array(m);
      const hn = new Float32Array(m);
      const bo = new Int16Array(m).fill(-1);
      const off = curveFirst ? curveLen : 0;
      for (let k = 0; k < nKeep; k++) {
        xs[off + k] = r.xs[keep.from + k];
        zs[off + k] = r.zs[keep.from + k];
        ys[off + k] = r.ys[keep.from + k];
        hn[off + k] = r.hNat[keep.from + k];
        bo[off + k] = r.bridgeOf[keep.from + k];
      }
      const co = curveFirst ? 0 : nKeep;
      for (let k = 0; k < curveLen; k++) {
        const p = pts[k];
        xs[co + k] = p[0];
        zs[co + k] = p[1];
        ys[co + k] = yy[k];
        this.natural(p[0], p[1], this.scratch);
        hn[co + k] = this.scratch.h;
      }
      this.setRoadPoints(r, xs, zs, ys, hn, bo);
    };
    const yNode = rb.ys[0];
    // road a: old vertices 0..iA-1 stay, the curve (pA ... node) follows; its first point is the old vertex iA (same height)
    rebuild(ra, res.curveA, { from: 0, to: res.iA }, res.curveA.length, false, profile(res.curveA, ra.ys[res.iA], yNode));
    // road b: the curve (node ... pB) comes first, the old vertices iB+1.. follow
    const shift = res.curveB.length - (res.iB + 1);
    rebuild(rb, res.curveB, { from: res.iB + 1, to: rb.xs.length }, res.curveB.length, true, profile(res.curveB, rb.ys[0], rb.ys[res.iB]));
    for (const b of this.bridges) if (b.roadId === rb.id) {
      b.i0 += shift;
      b.i1 += shift;
    }
    return `${ra.name}/${rb.name}: through heading ${res.headingDeg.toFixed(0)} deg, ${res.curveA.length + res.curveB.length - 1} vertices redrawn`;
  }

  private roadByName(name: string): RoadSpec | undefined {
    for (let i = this.roads.length - 1; i >= 0; i--) if (this.roads[i].name === name) return this.roads[i];
    return undefined;
  }

  private applyScenario(spec: ScenarioSpec, rep: { issues: string[]; cut: { roadId: number; name: string; keep: string; removed: number }[]; addedRoadIds: number[] }): void {
    // 1. validate EVERYTHING before the first change (all or nothing)
    const plan: { r: RoadSpec; keep: 'head' | 'tail'; idx: number; why: string }[] = [];
    for (const c of spec.cuts) {
      const r = this.roads[c.roadId];
      if (!r || r.name !== c.name) throw new Error(`cut: road ${c.roadId} is not ${c.name} (the road plan changed)`);
      const [x, z] = uvToWorld(spec.centre, c.at);
      const np = nearestPoint(r.xs, r.zs, x, z);
      if (np.d > (c.maxSnap ?? 25)) throw new Error(`cut ${c.name}: nearest point is ${np.d.toFixed(0)} m from the spec point`);
      const { lo, hi } = cutRange(r.xs.length, c.keep, np.i);
      if (hi - lo < 4) throw new Error(`cut ${c.name}: nothing would be left`);
      for (const b of this.bridges) {
        if (b.roadId !== r.id) continue;
        const removedStart = c.keep === 'head' ? hi + 1 : 0;
        const removedEnd = c.keep === 'head' ? r.xs.length - 1 : lo - 1;
        if (b.i1 >= removedStart && b.i0 <= removedEnd) throw new Error(`cut ${c.name}: bridge ${b.id} lies in the removed part`);
      }
      plan.push({ r, keep: c.keep, idx: np.i, why: c.why });
    }
    const known = new Set(this.roads.map((r) => r.name));
    for (const a of spec.addRoads) {
      for (const sn of [a.startSnap, a.endSnap]) if (sn && !known.has(sn.roadName)) throw new Error(`road ${a.name}: snap target ${sn.roadName} does not exist`);
      known.add(a.name);
    }
    // 2. cut the road ends
    for (const p of plan) {
      const removed = this.cutRoadEnd(p.r, p.keep, p.idx);
      rep.cut.push({ roadId: p.r.id, name: p.r.name, keep: p.keep, removed });
    }
    // 3. add the new roads (in order: a later road may snap to / join an earlier one)
    for (const a of spec.addRoads) {
      const wp = a.waypoints.map((w) => uvToWorld(spec.centre, w));
      const last = wp.length - 1;
      const target = a.join ? this.roadByName(a.join.roadName)! : null;
      let yA: number | null = null; // surface height at the first point
      let yB: number | null = null; // ... at the last point
      const snapEnd = (idx: number, roadName: string): number => {
        const t = this.roadByName(roadName)!;
        const np = nearestPoint(t.xs, t.zs, wp[idx][0], wp[idx][1]);
        wp[idx] = [t.xs[np.i], t.zs[np.i]];
        return t.ys[np.i];
      };
      if (a.startSnap) yA = snapEnd(0, a.startSnap.roadName);
      if (a.endSnap) yB = snapEnd(last, a.endSnap.roadName);
      if (target && a.join!.at === 'end') {
        const k = target.xs.length - 1;
        wp[0] = [target.xs[k], target.zs[k]];
        yA = target.ys[k];
      } else if (target) {
        wp[last] = [target.xs[0], target.zs[0]];
        yB = target.ys[0];
      }
      // an end that is not snapped lies on a road that is already built (the main road at the centre): take its height
      if (yA === null) yA = this.nearestRoadHeight(wp[0][0], wp[0][1], target ? target.id : -1);
      if (yB === null) yB = this.nearestRoadHeight(wp[last][0], wp[last][1], target ? target.id : -1);
      const pts = this.smoothRoute(wp, false);
      pts[0] = wp[0];
      pts[pts.length - 1] = wp[last];
      const cum: number[] = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const len = cum[cum.length - 1];
      const limit = a.maxGrade ?? (target ? target.maxGrade : KIND[a.kind].maxGrade);
      if (yA !== null && yB !== null) {
        const need = Math.abs(yB - yA) / len;
        if (need > limit * 0.97) rep.issues.push(`${a.name}: needs grade ${(need * 100).toFixed(1)} % over ${len.toFixed(0)} m (limit ${(limit * 100).toFixed(0)} %): a longer / other alignment is needed (T04)`);
        else if (a.maxGrade !== undefined && need > KIND[a.kind].maxGrade) rep.issues.push(`${a.name}: provisional grade ${(need * 100).toFixed(1)} % (class limit ${(KIND[a.kind].maxGrade * 100).toFixed(0)} %): T04 must replace the alignment`);
      } else {
        rep.issues.push(`${a.name}: no road height found at one end, the profile follows the terrain`);
      }
      if (target) {
        // FUSE: straight surface profile between the two end heights (a short link), then the road keeps one id
        const ys = pts.map((_, i) => (yA ?? 0) + ((yB ?? yA ?? 0) - (yA ?? 0)) * (cum[i] / (len || 1)));
        this.extendRoad(target, pts, ys, a.join!.at);
        rep.addedRoadIds.push(target.id);
      } else {
        const raw: RawRoad = { tier: 3, kind: a.kind, name: a.name, closed: false, pts, maxGrade: a.maxGrade };
        if (yA !== null && yB !== null) {
          // both ends cannot always be met within the limit: the START (the road already built) wins, the far end stops where the limit allows
          const gmax = limit * 0.97 * len;
          raw.endY = [yA, Math.abs(yB - yA) > gmax ? yA + Math.sign(yB - yA) * gmax : yB];
          if (raw.endY[1] !== yB) rep.issues.push(`${a.name}: far end stays ${Math.abs(yB - raw.endY[1]).toFixed(1)} m ${yB > raw.endY[1] ? 'below' : 'above'} the road it joins`);
        }
        this.addRoad(raw);
        rep.addedRoadIds.push(this.roads.length - 1);
      }
    }
  }

  /** Replace the point arrays of road `r` (keeps its id): distances, length and the left normals are recomputed. */
  private setRoadPoints(r: RoadSpec, xs: Float64Array, zs: Float64Array, ys: Float64Array, hNat: Float32Array, bridgeOf: Int16Array): void {
    const m = xs.length;
    r.xs = xs;
    r.zs = zs;
    r.ys = ys;
    r.hNat = hNat;
    r.bridgeOf = bridgeOf;
    const cum = new Float64Array(m);
    for (let i = 1; i < m; i++) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
    r.cum = cum;
    r.length = cum[m - 1];
    const nx = new Float32Array(m);
    const nz = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      const ip = Math.max(0, i - 1);
      const inx = Math.min(m - 1, i + 1);
      let tx = xs[inx] - xs[ip];
      let tz = zs[inx] - zs[ip];
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      nx[i] = tz; // left normal, same convention as addRoad
      nz[i] = -tx;
    }
    r.nx = nx;
    r.nz = nz;
  }

  /** Remove the points before / after point `idx` of road `r` in place (the road keeps its id; bridge indices are fixed up). Returns the number of removed points. */
  private cutRoadEnd(r: RoadSpec, keep: 'head' | 'tail', idx: number): number {
    const n = r.xs.length;
    const { lo, hi } = cutRange(n, keep, idx);
    this.setRoadPoints(r, r.xs.slice(lo, hi + 1), r.zs.slice(lo, hi + 1), r.ys.slice(lo, hi + 1), r.hNat.slice(lo, hi + 1), r.bridgeOf.slice(lo, hi + 1));
    if (lo > 0) {
      for (const b of this.bridges) {
        if (b.roadId !== r.id) continue;
        b.i0 -= lo;
        b.i1 -= lo;
      }
    }
    return n - (hi - lo + 1);
  }

  /** Fuse a polyline into road `r`: `at: 'end'` = pts[0] is the last point of r (appended after it), `at: 'start'` = the last of pts is the first point of r (prepended before it). ys are the surface heights of pts. */
  private extendRoad(r: RoadSpec, pts: number[][], ys: number[], at: 'start' | 'end'): void {
    const n = r.xs.length;
    const add = pts.length - 1;
    const m = n + add;
    const xs = new Float64Array(m);
    const zs = new Float64Array(m);
    const yy = new Float64Array(m);
    const hn = new Float32Array(m);
    const bo = new Int16Array(m).fill(-1);
    const off = at === 'end' ? 0 : add; // where the old points start in the new arrays
    for (let i = 0; i < n; i++) {
      xs[off + i] = r.xs[i];
      zs[off + i] = r.zs[i];
      yy[off + i] = r.ys[i];
      hn[off + i] = r.hNat[i];
      bo[off + i] = r.bridgeOf[i];
    }
    for (let k = 0; k < add; k++) {
      const src = at === 'end' ? k + 1 : k; // pts index of the new point
      const dst = at === 'end' ? n + k : k;
      xs[dst] = pts[src][0];
      zs[dst] = pts[src][1];
      yy[dst] = ys[src];
      this.natural(pts[src][0], pts[src][1], this.scratch);
      hn[dst] = this.scratch.h;
    }
    this.setRoadPoints(r, xs, zs, yy, hn, bo);
    if (at === 'start') {
      for (const b of this.bridges) {
        if (b.roadId !== r.id) continue;
        b.i0 += add;
        b.i1 += add;
      }
    }
  }

  /** After the pads exist: no pad may remain where the scenario removed a junction (reported, not repaired). */
  private checkScenarioPads(): void {
    for (const rep of this.scenarios) {
      const spec = SCENARIOS[rep.id];
      if (!spec || !rep.applied) continue;
      for (const c of spec.clearPads) {
        const [x, z] = uvToWorld(spec.centre, c.at);
        for (const p of this.pads) if (Math.hypot(p.x - x, p.z - z) < c.radius) rep.issues.push(`pad ${p.id} still stands ${Math.hypot(p.x - x, p.z - z).toFixed(0)} m from the removed junction (${c.why})`);
      }
    }
  }

  /** Interchange ramps: the surface heights come from the interchange level plan and are used exactly as given. */
  private buildFixedProfile(r: RoadSpec, ys: number[]): void {
    for (let i = 0; i < r.xs.length; i++) {
      this.natural(r.xs[i], r.zs[i], this.scratch);
      r.hNat[i] = this.scratch.h;
      r.ys[i] = ys[i];
    }
  }

  /**
   * INTERCHANGES (Config.roads.interchange, src/interchange). Runs after the junction pads and the earthen tracks, so none of that logic sees the ramps.
   * A model with a validation ERROR is skipped (a warning in the console); the others add one RoadSpec per ramp. Nothing happens while the flag is off.
   */
  private layoutInterchanges(): void {
    const C = Config.roads.interchange;
    if (!C.enabled) return;
    const section = (k: 'highway' | 'arterial' | 'avenue'): IcSection => {
      const s = DIVIDED_SECTIONS.find((d) => d.id === k) ?? DIVIDED_SECTIONS[0];
      return { roadId: -1, halfWidth: s.halfWidth, kerbLane: s.halfWidth - s.shyOuter - s.laneW / 2, laneW: s.laneW, lanesPerDir: s.lanesPerDir, designKmh: s.designKmh };
    };
    for (const e of C.list) {
      this.natural(e.x, e.z, this.scratch);
      const y = e.y ?? this.nearestRoadHeight(e.x, e.z, -1) ?? this.scratch.h;
      let model: InterchangeModel;
      try {
        model = buildInterchange({ id: e.id, pattern: e.pattern, x: e.x, z: e.z, y, yaw: e.yaw, main: section(e.main), cross: section(e.cross), upper: e.upper }, (x, z) => {
          this.natural(x, z, this.scratch);
          return this.scratch.h;
        });
      } catch (err) {
        console.warn(`[interchange ${e.id}] skipped: ${err instanceof Error ? err.message : String(err)}`); // a wrong entry must never break the world build
        continue;
      }
      const errors = model.issues.filter((i) => i.level === 'error');
      if (errors.length > 0) {
        console.warn(`[interchange ${e.id}] skipped: ${errors.map((i) => i.message).join('; ')}`);
        continue;
      }
      for (const ramp of model.ramps) {
        this.addRoad({ tier: 3, kind: 'ramp', name: `${e.id}:${ramp.id}`, closed: false, pts: ramp.xs.map((x, i) => [x, ramp.zs[i]]), halfWidth: ramp.halfWidth, lanes: 1, speedKmh: ramp.designKmh, fixedY: ramp.ys });
        this.bridgeRamp(this.roads[this.roads.length - 1], ramp.elevated);
      }
      this.interchanges.push(model);
    }
  }

  /**
   * STEP HK-9c-2 sub-step 2: the DRY stretches of the 8 pieces of the Hatikamrul-type interchange (4 C-D roads + 4 slips, data src/roads/ring/HkCdRoadData.ts, made by scripts/hk-cd-road-data.ts)
   * as real one-way ramp roads named 'HK-<id>'. Same method as the R6 slips: finished levels used exactly (fixedY). A stretch higher than 3 m over the ground becomes a viaduct (bridgeRamp, like the 3D-A ramps).
   * Water and the old arm / link / ring structures are NOT covered here (twin bridges = sub-step 3). Nothing happens while Config.roads.hatikamrul.enabled is false.
   * Called by TerrainGenerator AFTER addCorridorRoads (NOT inside addJ1Arms): the roads that are planned later (R2, RTE lanes, corridor roads) must not see the new asphalt (checked: scripts/hk-cd-roads-build-check.ts, old-network signature).
   */
  private hkCdAdded = false;

  /** BIG WATER step B2: the inside of every lifted bridge deck (polyline of the deck without its two end slabs). Under it the river may be widened (BigWater). */
  readonly liftedDecks: { x0: number; x1: number; z0: number; z1: number; half: number; pts: number[][] }[] = [];

  /** True if (x, z) is within `r` m of the inside of a lifted bridge deck. */
  nearLiftedDeck(x: number, z: number, r: number): boolean {
    for (const d of this.liftedDecks) {
      if (x < d.x0 - r || x > d.x1 + r || z < d.z0 - r || z > d.z1 + r) continue;
      for (const q of d.pts) if (Math.hypot(x - q[0], z - q[1]) < r + d.half) return true;
    }
    return false;
  }

  /** True if (x, z) lies under the inside of a lifted (longer + higher) bridge deck. */
  liftedDeckAt(x: number, z: number): boolean {
    for (const d of this.liftedDecks) {
      if (x < d.x0 || x > d.x1 || z < d.z0 || z > d.z1) continue;
      for (let i = 1; i < d.pts.length; i++) {
        const ax = d.pts[i - 1][0], az = d.pts[i - 1][1], dx = d.pts[i][0] - ax, dz = d.pts[i][1] - az;
        const l2 = dx * dx + dz * dz;
        let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        if (Math.hypot(x - (ax + dx * t), z - (az + dz * t)) < d.half) return true;
      }
    }
    return false;
  }

  /**
   * BIG WATER step B2 (user 2026-11-30: "bridge lomba koro, uchu koro, river choura koro"): makes chosen bridges LONGER (`extend` m on each side) and HIGHER (`raise` m; the road
   * climbs back to its old level over `fall` m, never steeper than 0.8 x maxGrade). A target is skipped (and noted in the returned log) if the changed stretch would touch
   * a junction pad, a junction, or another structure. Call once, after all roads exist (end of the road building in TerrainGenerator).
   */
  liftBridges(targets: readonly { road: string; x: number; z: number; extend: number; raise: number; fall?: number }[]): string[] {
    const log: string[] = [];
    const sm = (a: number, b: number, v: number): number => { const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a); return t * t * (3 - 2 * t); };
    let changed = 0;
    for (const t of targets) {
      let best = -1, bd = 1e9;
      for (const b of this.bridges) {
        if (this.roads[b.roadId].name !== t.road) continue;
        const d = Math.hypot(b.centerX - t.x, b.centerZ - t.z);
        if (d < bd) { bd = d; best = b.id; }
      }
      if (best < 0 || bd > 80) { log.push(`${t.road} (${t.x}, ${t.z}): bridge not found`); continue; }
      const b = this.bridges[best];
      const r = this.roads[b.roadId];
      const n = r.xs.length, step = r.step;
      const ext = Math.ceil(t.extend / step);
      const grade = (r.maxGrade > 0 ? r.maxGrade : 0.06) * 0.8;
      let a = b.i0, e = b.i1;
      for (let q = 1; q <= ext; q++) { const k = b.i0 - q; if (k < 0 || r.bridgeOf[k] >= 0 || r.hNat[k] > r.ys[k] + t.raise - 3.5) break; a = k; } // never over a road cut / hill
      for (let q = 1; q <= ext; q++) { const k = b.i1 + q; if (k >= n || r.bridgeOf[k] >= 0 || r.hNat[k] > r.ys[k] + t.raise - 3.5) break; e = k; }
      // the climb back to the old level: start from the grade rule (0.8 x maxGrade), then lengthen it until NO step of the new profile is steeper than max(maxGrade, the old step)
      const raised = (k: number, fall: number): number => { const out = k < a ? a - k : k > e ? k - e : 0; return r.ys[k] + t.raise * (out === 0 ? 1 : 1 - sm(0, fall, out)); };
      let fall = Math.ceil(Math.max(t.fall ?? 0, (t.raise * 1.5) / grade) / step);
      const maxFall = Math.ceil(700 / step);
      for (; fall <= maxFall; fall += 2) {
        let okFall = true;
        for (let k = Math.max(1, a - fall - 1); k <= Math.min(n - 1, e + fall + 1) && okFall; k++) {
          const ng = Math.abs(raised(k, fall) - raised(k - 1, fall)) / step, og = Math.abs(r.ys[k] - r.ys[k - 1]) / step;
          if (ng > Math.max(r.maxGrade, og) + 1e-9) okFall = false;
        }
        if (okFall) break;
      }
      if (fall > maxFall) { log.push(`${t.road} (${t.x}, ${t.z}): skipped, the road is too steep beside the bridge to climb ${t.raise} m within 700 m`); continue; }
      const lo = Math.max(0, a - fall), hi = Math.min(n - 1, e + fall);
      let why = '';
      for (let k = lo; k <= hi && !why; k++) {
        if (k < b.i0 || k > b.i1) { if (r.bridgeOf[k] >= 0 && r.bridgeOf[k] !== b.id) why = `another structure at point ${k}`; }
        if (!why && this.pads.length > 0 && this.padAt(r.xs[k], r.zs[k])) why = `junction pad at point ${k}`;
        if (!why) for (const j of this.junctions) if (Math.hypot(j.x - r.xs[k], j.z - r.zs[k]) < 45) { why = `junction at point ${k}`; break; }
      }
      if (why) { log.push(`${t.road} (${t.x}, ${t.z}): skipped, ${why}`); continue; }
      for (let k = lo; k <= hi; k++) {
        const out = k < a ? a - k : k > e ? k - e : 0;
        r.ys[k] += t.raise * (out === 0 ? 1 : 1 - sm(0, fall, out));
      }
      for (let k = a; k <= e; k++) r.bridgeOf[k] = b.id;
      b.i0 = a; b.i1 = e;
      b.lengthM = (e - a) * step;
      b.spanM = Math.max(b.spanM, b.lengthM - 2 * 20);
      b.maxSpanM = b.spanM;
      b.clearanceM += t.raise;
      const m = Math.ceil(24 / step), pts: number[][] = [];
      for (let k = a + m; k <= e - m; k++) pts.push([r.xs[k], r.zs[k]]);
      if (pts.length >= 2) {
        const half = r.halfWidth + r.shoulder + 25;
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
        for (const q of pts) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
        this.liftedDecks.push({ x0: x0 - half, x1: x1 + half, z0: z0 - half, z1: z1 + half, half, pts });
      }
      changed++;
      log.push(`${t.road} (${t.x}, ${t.z}): bridge ${best} now ${b.lengthM} m long, deck +${t.raise} m, clearance ${b.clearanceM.toFixed(1)} m, points ${a}..${e}, climb back over ${fall * step} m`);
    }
    if (changed > 0) {
      this.chunkSegs.clear();
      this.padCells.clear();
      this.chunkPads.clear();
      this.cells.clear();
      this.j1Cells.clear();
      this.autoCells.clear();
      this.regCache = null;
      this.buildSegments();
    }
    return log;
  }

  addHkCdRoads(): void {
    if (!Config.roads.hatikamrul.enabled || this.hkCdAdded) return;
    this.hkCdAdded = true;
    const f = hkFrame(this);
    if (!f) return;
    const before = this.roads.length;
    for (const d of HK_CD_ROADS) {
      const pts = d.pts.map((p) => hkWorld(f, p[0], p[1]));
      this.addRoad({ tier: 3, kind: 'ramp', name: `HK-${d.id}`, closed: false, pts, halfWidth: 4.2, lanes: 1, speedKmh: 50, fixedY: d.ys.slice() });
      const r = this.roads[this.roads.length - 1];
      const high: { i0: number; i1: number }[] = d.zones.map((z) => ({ i0: z[0], i1: z[1] })); // STEP HK-9c-2 sub-step 3: twin bridge zones (over water / beside an old arm or link structure) are bridges whatever the height
      const nz = high.length;
      for (let i = 0; i < r.xs.length; i++) {
        if (r.ys[i] - r.hNat[i] <= 3) continue;
        const last = high[high.length - 1];
        if (last && high.length > nz && last.i1 === i - 1) last.i1 = i;
        else high.push({ i0: i, i1: i });
      }
      high.sort((p, q) => p.i0 - q.i0 || p.i1 - q.i1);
      this.bridgeRamp(r, high);
    }
    if (this.roads.length === before) return;
    this.chunkSegs.clear();
    this.padCells.clear();
    this.chunkPads.clear();
    this.cells.clear();
    this.j1Cells.clear();
    this.autoCells.clear();
    this.buildSegments();
  }

  /**
   * INTERCHANGE STEP 3D-A: the stretches of a ramp that stand higher than pierFromH over the ground become BRIDGES (a dry viaduct), so the existing pipeline does everything:
   * the ground under the deck is left alone (no earth dam), BridgeBuilder draws the slab, parapets and piers, BridgePhysics adds the colliders, StreetLights stand on the deck edge.
   * `ranges` are point index ranges of the ramp (= of the road, same points). Short stretches stay an embankment.
   */
  private bridgeRamp(r: RoadSpec, ranges: readonly { i0: number; i1: number }[]): void {
    const n = r.xs.length;
    const zones: { a: number; b: number }[] = [];
    for (const g of ranges) {
      const a = Math.max(0, g.i0 - 2); // a short approach slab before / after the stretch that is really high
      const b = Math.min(n - 1, g.i1 + 2);
      const last = zones[zones.length - 1];
      if (last && a - last.b <= 3) last.b = Math.max(last.b, b);
      else zones.push({ a, b });
    }
    for (const z of zones) {
      if (z.b - z.a < 4) continue;
      let peak = -Infinity;
      let clear = Infinity;
      for (let k = z.a; k <= z.b; k++) {
        peak = Math.max(peak, r.hNat[k]);
        clear = Math.min(clear, r.ys[k] - r.hNat[k]);
      }
      const lengthM = (z.b - z.a) * r.step;
      const approach = Math.min(12, lengthM * 0.25);
      const id = this.bridges.length;
      for (let k = z.a; k <= z.b; k++) r.bridgeOf[k] = id;
      this.bridges.push({
        id,
        roadId: r.id,
        i0: z.a,
        i1: z.b,
        type: 'beam',
        spanM: Math.max(8, lengthM - 2 * approach), // piers (every <= 25 m) only between the two approach slabs, like a dry viaduct
        lengthM,
        deckHalfWidth: r.halfWidth + r.shoulder + 0.3,
        waterY: peak,
        clearanceM: Math.max(0, clear),
        material: 'prestressed-concrete',
        maxLoadT: 40,
        maxSpanM: 25,
        centerX: r.xs[(z.a + z.b) >> 1],
        centerZ: r.zs[(z.a + z.b) >> 1],
      });
    }
  }

  /**
   * Local streets (Stage 10B) lie on dry, gentle ground (checked by the planner): the surface is the straight line between the
   * two junction heights. That keeps every intersection pad consistent with the streets that meet in it (no ramps that fight
   * the neighbouring pad) and the terrain only needs a small cut / fill.
   */
  private buildLocalProfile(r: RoadSpec, endY: [number, number], knots?: number[][]): void {
    const n = r.xs.length;
    const total = Math.max(1e-6, r.cum[n - 1]);
    const kn = knots && knots.length >= 2 ? knots : [[0, endY[0]], [total, endY[1]]];
    const kScale = total / Math.max(1e-6, kn[kn.length - 1][0]);
    let k = 0;
    for (let i = 0; i < n; i++) {
      this.natural(r.xs[i], r.zs[i], this.scratch);
      r.hNat[i] = this.scratch.h;
      const s = r.cum[i];
      while (k < kn.length - 2 && kn[k + 1][0] * kScale < s) k++;
      const s0 = kn[k][0] * kScale;
      const s1 = kn[k + 1][0] * kScale;
      const t = s1 > s0 ? Math.min(1, Math.max(0, (s - s0) / (s1 - s0))) : 0;
      r.ys[i] = kn[k][1] + (kn[k + 1][1] - kn[k][1]) * t;
    }
  }

  private buildProfile(r: RoadSpec, raw: RawRoad, viaducts?: { a: number; b: number }[]): void {
    const nb0 = this.bridges.length;
    const nc0 = this.culverts.length;
    const n = r.xs.length;
    const ds = r.step;
    const h0 = new Float64Array(n);
    const lev = new Float64Array(n).fill(NaN);
    const wet = new Uint8Array(n);
    // Wet test: the centre line AND both road edges, at the point and half way to its neighbours. A river that only
    // touches the shoulder, or slips between two points of the centre line, still needs a bridge (otherwise the road
    // embankment buries the channel = a dam).
    const reachU = r.halfWidth + r.shoulder + 1.5;
    for (let i = 0; i < n; i++) {
      this.natural(r.xs[i], r.zs[i], this.scratch);
      h0[i] = this.scratch.h;
      r.hNat[i] = this.scratch.h;
      const w = this.scratch.water;
      if (!Number.isNaN(w)) {
        lev[i] = w;
        if (this.scratch.h < w + 0.3) wet[i] = 1;
      }
      for (const tt of [-0.5, 0, 0.5]) {
        const j = Math.min(n - 1, Math.max(0, i + (tt < 0 ? -1 : tt > 0 ? 1 : 0)));
        const px = tt === 0 ? r.xs[i] : (r.xs[i] + r.xs[j]) / 2;
        const pz = tt === 0 ? r.zs[i] : (r.zs[i] + r.zs[j]) / 2;
        for (const u of [-reachU, 0, reachU]) {
          if (tt === 0 && u === 0) continue;
          this.natural(px + r.nx[i] * u, pz + r.nz[i] * u, this.scratch);
          const w2 = this.scratch.water;
          if (Number.isNaN(w2)) continue;
          if (Number.isNaN(lev[i]) || w2 > lev[i]) lev[i] = w2;
          if (this.scratch.h < w2 + 0.3) wet[i] = 1;
        }
      }
    }

    const lo = new Float64Array(n).fill(-Infinity);
    const base = Float64Array.from(h0);
    const zones: { a: number; b: number }[] = [];
    if (!r.closed) {
      // wet runs -> candidate zones
      const E = Math.ceil(16 / ds);
      for (let i = 0; i < n; ) {
        if (!wet[i]) {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 < n && wet[j + 1]) j++;
        const wetLen = (j - i + 1) * ds;
        if (wetLen >= BRIDGE_MIN_WET) {
          const a = Math.max(0, i - E);
          const b = Math.min(n - 1, j + E);
          const prev = zones[zones.length - 1];
          if (prev && a <= prev.b + 1) prev.b = b;
          else zones.push({ a, b });
        } else {
          // culvert: fill the gap, road stays on an embankment
          const a = Math.max(0, i - 1);
          const b = Math.min(n - 1, j + 1);
          for (let k = a; k <= b; k++) base[k] = base[a] + ((base[b] - base[a]) * (k - a)) / Math.max(1, b - a);
          let wl = -Infinity;
          for (let k = i; k <= j; k++) wl = Math.max(wl, lev[k]);
          const m = (i + j) >> 1;
          this.culverts.push({ id: this.culverts.length, roadId: r.id, x: r.xs[m], z: r.zs[m], widthM: wetLen, roadY: 0, waterY: wl });
        }
        i = j + 1;
      }
      // viaducts (high fill beside a river valley): extra zones, merged with the wet zones
      if (viaducts) {
        for (const v of viaducts) zones.push({ a: v.a, b: v.b });
        zones.sort((p, q) => p.a - q.a);
        for (let k = 1; k < zones.length; ) {
          if (zones[k].a <= zones[k - 1].b + 1) {
            zones[k - 1].b = Math.max(zones[k - 1].b, zones[k].b);
            zones.splice(k, 1);
          } else k++;
        }
      }
      for (const z of zones) {
        for (let k = z.a; k <= z.b; k++) base[k] = base[z.a] + ((base[z.b] - base[z.a]) * (k - z.a)) / Math.max(1, z.b - z.a);
      }
    }

    // moving average (wraps on closed roads)
    const W = r.kind === 'roundabout' ? 14 : Math.max(2, Math.round(90 / ds));
    const sm = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      let c = 0;
      for (let k = -W; k <= W; k++) {
        let j = i + k;
        if (r.closed) j = (j + n * 4) % n;
        else if (j < 0 || j >= n) continue;
        s += base[j];
        c++;
      }
      sm[i] = s / c;
    }
    for (const z of zones) {
      for (let k = z.a; k <= z.b; k++) sm[k] = sm[z.a] + ((sm[z.b] - sm[z.a]) * (k - z.a)) / Math.max(1, z.b - z.a);
    }

    // minimum heights: clearance over water (bridges) / above water level (culverts, low banks)
    const bridgeIds: number[] = [];
    for (const z of zones) {
      let peak = -Infinity;
      for (let k = z.a; k <= z.b; k++) if (!Number.isNaN(lev[k])) peak = Math.max(peak, lev[k]);
      if (!Number.isFinite(peak)) peak = Math.min(sm[z.a], sm[z.b]);
      let wetN = 0;
      for (let k = z.a; k <= z.b; k++) if (wet[k]) wetN++;
      const wetSpan = wetN * ds;
      // a dry viaduct has no wet span, but still needs piers: its "span" is the deck length minus the two approaches
      const spanM = Math.max(wetSpan, (z.b - z.a) * ds - 32);
      const type = wetSpan < 60 ? 'beam' : 'arch';
      const clearance = type === 'beam' ? 3.5 : 6;
      for (let k = z.a; k <= z.b; k++) lo[k] = peak + clearance;
      const id = this.bridges.length;
      bridgeIds.push(id);
      for (let k = z.a; k <= z.b; k++) r.bridgeOf[k] = id;
      const maxSpan = type === 'beam' ? 25 : 100;
      const piers = Math.max(0, Math.ceil(spanM / maxSpan) - 1);
      this.bridges.push({
        id,
        roadId: r.id,
        i0: z.a,
        i1: z.b,
        type,
        spanM,
        lengthM: (z.b - z.a) * ds,
        deckHalfWidth: r.halfWidth + r.shoulder + 0.3,
        waterY: peak,
        clearanceM: clearance,
        material: type === 'beam' ? 'prestressed-concrete' : 'steel',
        maxLoadT: type === 'beam' ? 40 : 60,
        maxSpanM: piers === 0 ? spanM : spanM / (piers + 1),
        centerX: r.xs[(z.a + z.b) >> 1],
        centerZ: r.zs[(z.a + z.b) >> 1],
      });
    }
    for (let i = 0; i < n; i++) {
      if (r.bridgeOf[i] < 0 && !Number.isNaN(lev[i]) && sm[i] < lev[i] + 1.5) lo[i] = Math.max(lo[i], lev[i] + 1.5);
    }

    // grade limit: balance of "raise low points" (fill) and "lower high points" (cut), then re-impose the minimums
    // 4 % slack: resampled points on tight bends are slightly closer than `ds` (chord < arc), which would otherwise break the limit
    const g = r.maxGrade * ds * 0.96;
    const clampRaise = (y: Float64Array): Float64Array => {
      const o = Float64Array.from(y);
      if (r.closed) return o;
      for (let i = n - 1; i > 0; i--) if (o[i] - o[i - 1] > g) o[i - 1] = o[i] - g;
      for (let i = 1; i < n; i++) if (o[i - 1] - o[i] > g) o[i] = o[i - 1] - g;
      return o;
    };
    const clampLower = (y: Float64Array): Float64Array => {
      const o = Float64Array.from(y);
      if (r.closed) return o;
      for (let i = 1; i < n; i++) if (o[i] - o[i - 1] > g) o[i] = o[i - 1] + g;
      for (let i = n - 1; i > 0; i--) if (o[i - 1] - o[i] > g) o[i - 1] = o[i] + g;
      return o;
    };
    const withMin = (y: Float64Array) => y.map((v, i) => Math.max(v, lo[i]));
    const up = clampRaise(withMin(sm));
    const dn = clampLower(withMin(sm));
    const mid = withMin(up.map((v, i) => (v + dn[i]) / 2));
    const fin = clampRaise(mid);
    // crossings with finished roads: pull the profile to the other road's surface height around the crossing (smooth over 70 m),
    // BEFORE the grade envelope below, so the grade limit still holds afterwards
    if (!r.closed && raw.endY) {
      for (const c of raw.cross ?? []) {
        const t = this.nearestRoadHeight(c[0], c[1], r.id);
        if (t === null) continue;
        let bi = 0;
        let bd = Infinity;
        for (let i = 0; i < n; i++) {
          const d = (r.xs[i] - c[0]) ** 2 + (r.zs[i] - c[1]) ** 2;
          if (d < bd) {
            bd = d;
            bi = i;
          }
        }
        if (bd > 400) continue;
        const delta = t - fin[bi];
        for (let i = Math.max(0, bi - 12); i <= Math.min(n - 1, bi + 12); i++) fin[i] += delta * (1 - smoothstep(0, 70, Math.abs(i - bi) * ds));
      }
    }
    if (raw.endY) {
      // fixed junction heights: clamp the profile into the envelope of all grade-limited lines through both end points
      // (min/max of g-Lipschitz functions stay g-Lipschitz, so the grade limit survives and both ends hit the node height exactly)
      const [yA, yB] = raw.endY;
      for (let i = 0; i < n; i++) {
        const da = r.maxGrade * r.cum[i];
        const db = r.maxGrade * (r.cum[n - 1] - r.cum[i]);
        const lowB = Math.max(yA - da, yB - db);
        const upB = Math.min(yA + da, yB + db);
        fin[i] = Math.min(Math.max(fin[i], lowB), Math.max(lowB, upB));
      }
    }
    if (!r.closed) {
      // final safety pass with the TRUE distances between points (chords on tight bends are shorter than the nominal step)
      const fixA = !!raw.endY;
      for (let it = 0; it < 6; it++) {
        for (let i = 1; i < n; i++) {
          if (i === n - 1 && fixA) break;
          const gi = r.maxGrade * (r.cum[i] - r.cum[i - 1]) * 0.995;
          fin[i] = Math.min(Math.max(fin[i], fin[i - 1] - gi), fin[i - 1] + gi);
        }
        for (let i = n - 2; i >= 0; i--) {
          if (i === 0 && fixA) break;
          const gi = r.maxGrade * (r.cum[i + 1] - r.cum[i]) * 0.995;
          fin[i] = Math.min(Math.max(fin[i], fin[i + 1] - gi), fin[i + 1] + gi);
        }
      }
    }
    for (let i = 0; i < n; i++) r.ys[i] = fin[i];

    // pin both ends to the roads they join (so junctions have no height step)
    if (!r.closed && !raw.endY) {
      for (const end of [0, n - 1] as const) {
        const t = raw.loop ? (end === n - 1 ? r.ys[0] : null) : this.nearestRoadHeight(r.xs[end], r.zs[end], r.id);
        if (t !== null) this.pinAt(r, end, t, 100);
      }
      for (const c of raw.cross ?? []) {
        const t = this.nearestRoadHeight(c[0], c[1], r.id);
        if (t === null) continue;
        let bi = 0;
        let bd = Infinity;
        for (let i = 0; i < n; i++) {
          const d = (r.xs[i] - c[0]) ** 2 + (r.zs[i] - c[1]) ** 2;
          if (d < bd) {
            bd = d;
            bi = i;
          }
        }
        if (bd < 400) this.pinAt(r, bi, t, 70);
      }
    }
    for (const c of this.culverts) if (c.roadId === r.id) c.roadY = this.heightAlong(r, c.x, c.z);
    for (const j of this.junctions) if (j.y === 0) j.y = this.nearestRoadHeight(j.x, j.z, -1) ?? 0;

    // High fill next to a river valley would be a huge earth dam across the valley: build a viaduct there instead
    // (a second pass of the same function with those stretches added as bridge zones).
    if (!viaducts && !r.closed) {
      const flagged: number[] = [];
      for (let i = 0; i < n; i++) {
        if (r.bridgeOf[i] >= 0 || r.ys[i] - r.hNat[i] <= VIADUCT_FILL) continue;
        if (this.riverBeside(r, i)) flagged.push(i);
      }
      if (flagged.length > 0) {
        const extra: { a: number; b: number }[] = [];
        for (const i of flagged) {
          const last = extra[extra.length - 1];
          if (last && i - last.b <= 8 + 3) last.b = Math.min(n - 1, i + 3);
          else extra.push({ a: Math.max(0, i - 3), b: Math.min(n - 1, i + 3) });
        }
        this.bridges.length = nb0;
        this.culverts.length = nc0;
        r.bridgeOf.fill(-1);
        this.buildProfile(r, raw, extra);
      }
    }
  }

  /** True if a river / lake / sea channel lies within VIADUCT_RIVER_REACH of road point `i` (either side). */
  private riverBeside(r: RoadSpec, i: number): boolean {
    for (const u of [-110, -75, -45, -20, 20, 45, 75, 110]) {
      if (Math.abs(u) > VIADUCT_RIVER_REACH) continue;
      this.natural(r.xs[i] + r.nx[i] * u, r.zs[i] + r.nz[i] * u, this.scratch);
      const w = this.scratch.water;
      if (!Number.isNaN(w) && this.scratch.h < w + 0.5 && this.scratch.h > 2) return true;
    }
    return false;
  }

  /** Shift the profile so that point `idx` has height `target`; the shift fades out over `L` metres . */
  private pinAt(r: RoadSpec, idx: number, target: number, L: number): void {
    const delta = target - r.ys[idx];
    const n = r.ys.length;
    const reach = Math.ceil(L / r.step);
    const lo = Math.max(0, idx - reach);
    const hi = Math.min(n - 1, idx + reach);
    for (let i = lo; i <= hi; i++) {
      r.ys[i] += delta * (1 - smoothstep(0, L, Math.abs(i - idx) * r.step));
    }
  }

  /** Height of an ALREADY BUILT road within 6 m of (x, z), or null. */
  private nearestRoadHeight(x: number, z: number, exceptId: number): number | null {
    let best = 36;
    let y: number | null = null;
    for (const r of this.roads) {
      if (r.id === exceptId) continue;
      for (let i = 0; i < r.xs.length; i++) {
        const d = (r.xs[i] - x) ** 2 + (r.zs[i] - z) ** 2;
        if (d < best) {
          best = d;
          y = r.ys[i];
        }
      }
    }
    return y;
  }

  private heightAlong(r: RoadSpec, x: number, z: number): number {
    let best = Infinity;
    let y = 0;
    for (let i = 0; i < r.xs.length; i++) {
      const d = (r.xs[i] - x) ** 2 + (r.zs[i] - z) ** 2;
      if (d < best) {
        best = d;
        y = r.ys[i];
      }
    }
    return y;
  }

  // =====================================================================================
  // Spatial index
  // =====================================================================================
  /**
   * STEP 5.2: how far (m) beyond the flat platform the cut / fill face of a daylight road reaches at every point: the last distance on either side where the natural
   * ground still lies outside the daylight envelope (fill 1:3 below, cut 1:2 above), plus a margin, so the face always ends on natural ground (no wall).
   * Wet ground is ignored (every wet crossing is a bridge). The values are smoothed with the neighbouring points, the nearest segment decides at a sample.
   */
  private daylightReach(r: RoadSpec): { reach: Float32Array; cut: Float32Array } {
    const n = r.xs.length;
    const core0 = r.halfWidth + r.shoulder;
    const raw = new Float32Array(n);
    const rawCut = new Float32Array(n);
    const hs: number[] = [];
    for (let i = 0; i < n; i++) {
      const core = core0 + (r.plateau && r.bridgeOf[i] < 0 ? r.plateau[i] : 0);
      // ground heights on both sides every 4 m of run (wet ground skipped)
      hs.length = 0;
      let need = 0;
      for (const sd of [-1, 1]) {
        for (let run = 4; run <= DAY_MAX; run += 4) {
          (this.reachGround ?? this.natural)(r.xs[i] + r.nx[i] * (core + run) * sd, r.zs[i] + r.nz[i] * (core + run) * sd, this.scratch);
          if (!Number.isNaN(this.scratch.water) && this.scratch.h < this.scratch.water + 0.3) continue;
          hs.push(run, this.scratch.h);
          need = Math.max(need, (this.scratch.h - r.ys[i]) / run);
        }
      }
      // cut slope: the standard 1:2, steeper (a rock cut) only as far as the hill needs it, never beyond DAY_CUT_MAX
      const cut = Math.min(DAY_CUT_MAX, Math.max(DAY_CUT, need + 0.02));
      let last = 0;
      for (let k = 0; k < hs.length; k += 2) {
        const run = hs[k], h = hs[k + 1];
        if (h < r.ys[i] - run * DAY_FILL - 0.05 || h > r.ys[i] + run * cut + 0.05) last = Math.max(last, run);
      }
      raw[i] = Math.min(DAY_MAX, Math.max(12, last + 12));
      rawCut[i] = cut;
    }
    const reach = new Float32Array(n);
    const cutOut = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let m = 0, c = 0;
      for (let k = -4; k <= 4; k++) {
        const q = r.closed ? (i + k + n) % n : Math.min(n - 1, Math.max(0, i + k));
        m = Math.max(m, raw[q]);
        c = Math.max(c, rawCut[q]);
      }
      reach[i] = m;
      cutOut[i] = c;
    }
    return { reach, cut: cutOut };
  }

  private buildSegments(): void {
    let total = 0;
    for (const r of this.roads) total += r.closed ? r.xs.length : r.xs.length - 1;
    this.segRoad = new Int32Array(total);
    this.segPt = new Int32Array(total);
    this.sax = new Float64Array(total);
    this.saz = new Float64Array(total);
    this.sbx = new Float64Array(total);
    this.sbz = new Float64Array(total);
    this.say = new Float64Array(total);
    this.sby = new Float64Array(total);
    this.sea = new Float32Array(total);
    this.seb = new Float32Array(total);
    this.shw = new Float32Array(total);
    this.score = new Float32Array(total);
    this.sbridge = new Uint8Array(total);
    this.searth = new Uint8Array(total);
    this.sday = new Uint8Array(total);
    this.stailguard = new Uint8Array(total);
    this.sca = new Float32Array(total);
    this.scb = new Float32Array(total);
    this.scity = new Uint8Array(total);
    this.splat = new Float32Array(total);
    const cityPlan = (this.cityPlan = new CityPlan(this.sites));
    const walk = Config.city.roadside.sidewalk;

    const temp = new Map<number, number[]>();
    const S = Config.world.chunkSize;
    let s = 0;
    const dayReach = new Map<number, { reach: Float32Array; cut: Float32Array }>();
    const day = (r: RoadSpec) => {
      let a = dayReach.get(r.id);
      if (!a) dayReach.set(r.id, (a = this.daylightReach(r)));
      return a;
    };
    const emb = (r: RoadSpec, i: number) => {
      if (r.daylight && r.bridgeOf[i] < 0) return day(r).reach[i];
      return r.bridgeOf[i] >= 0 ? (r.daylight ? STRUCT.protectReach : 6) : Math.min(MAX_EMB, Math.max(6, Math.abs(r.ys[i] - r.hNat[i]) * 2.4 + 5));
    };
    for (const r of this.roads) {
      const m = r.closed ? r.xs.length : r.xs.length - 1;
      for (let i = 0; i < m; i++, s++) {
        const j = (i + 1) % r.xs.length;
        this.segRoad[s] = r.id;
        this.segPt[s] = i;
        this.sax[s] = r.xs[i];
        this.saz[s] = r.zs[i];
        this.sbx[s] = r.xs[j];
        this.sbz[s] = r.zs[j];
        this.say[s] = r.ys[i];
        this.sby[s] = r.ys[j];
        this.sea[s] = emb(r, i);
        this.seb[s] = emb(r, j);
        this.shw[s] = r.halfWidth;
        // CITY ROAD: every road piece whose midpoint lies inside a planned city (local streets always do) gets a paved sidewalk of at least `roadside.sidewalk` m;
        // bridges and earthen tracks keep their own look. Road type flags used: tier 4 / areaId, otherwise CityPlan.siteAt of the midpoint.
        const mx = (r.xs[i] + r.xs[j]) / 2;
        const mz = (r.zs[i] + r.zs[j]) / 2;
        const city = !r.earth && r.bridgeOf[i] < 0 && r.bridgeOf[j] < 0 && (r.tier === 4 || cityPlan.siteAt(mx, mz) >= 0);
        this.scity[s] = city ? 1 : 0;
        this.score[s] = r.halfWidth + (city ? Math.max(r.shoulder, walk) : r.shoulder);
        this.splat[s] = r.plateau && r.bridgeOf[i] < 0 && r.bridgeOf[j] < 0 ? (r.plateau[i] + r.plateau[j]) / 2 : 0;
        this.searth[s] = r.earth ? 1 : 0;
        // STEP 5.3b: the piece that joins the embankment to a structure (one end on the deck, one on the ground) is still a daylight piece (with the ordinary embankment it would pull the ground up under the slab)
        this.sday[s] = r.daylight && !(r.bridgeOf[i] >= 0 && r.bridgeOf[i] === r.bridgeOf[j]) ? 1 : 0;
        this.stailguard[s] = r.name.startsWith('RTE-TAIL') ? 1 : r.kind !== 'ramp' && !r.earth && r.bridgeOf[i] < 0 && r.bridgeOf[j] < 0 ? 2 : 0;
        if (this.sday[s]) {
          this.sca[s] = day(r).cut[i];
          this.scb[s] = day(r).cut[j];
        }
        this.sbridge[s] = r.bridgeOf[i] >= 0 && r.bridgeOf[i] === r.bridgeOf[j] ? 1 : 0;
        if (this.sbridge[s] && r.daylight) {
          // STEP 5.3b: 2 = the inner part of a ring structure (not the two approach slabs): no neighbouring embankment may raise the ground there
          const bsp = this.bridges[r.bridgeOf[i]];
          const endPts = Math.ceil(STRUCT.approach / r.step);
          if (Math.min(i, j) >= bsp.i0 + endPts && Math.max(i, j) <= bsp.i1 - endPts) this.sbridge[s] = 2;
        }

        const reach = this.score[s] + this.splat[s] + Math.max(this.sea[s], this.seb[s]) + 2;
        const x0 = Math.min(r.xs[i], r.xs[j]) - reach;
        const x1 = Math.max(r.xs[i], r.xs[j]) + reach;
        const z0 = Math.min(r.zs[i], r.zs[j]) - reach;
        const z1 = Math.max(r.zs[i], r.zs[j]) + reach;
        for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
          for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
            const k = (cx + 512) * 1024 + (cz + 512);
            let a = temp.get(k);
            if (!a) temp.set(k, (a = []));
            a.push(s);
          }
        }
        // each segment belongs to the chunk that holds its midpoint (the ribbon mesh is built there, once);
        // segments inside a junction stub are replaced by the junction pad and get no ribbon
        const tr = this.trim.get(r.id);
        if (!(tr && tr[i] && tr[j])) {
          const { cx, cz } = worldToChunkCoord((r.xs[i] + r.xs[j]) / 2, (r.zs[i] + r.zs[j]) / 2);
          const ck = chunkKey(cx, cz);
          let l = this.chunkSegs.get(ck);
          if (!l) this.chunkSegs.set(ck, (l = []));
          l.push(s);
        }
      }
    }
    void S;
    // junction pads: spatial cells (terrain levelling) and owning chunk (mesh)
    for (const p of this.pads) {
      const reach = p.rCore + p.emb + 2;
      for (let cz = Math.floor((p.z - reach) / CELL); cz <= Math.floor((p.z + reach) / CELL); cz++) {
        for (let cx = Math.floor((p.x - reach) / CELL); cx <= Math.floor((p.x + reach) / CELL); cx++) {
          const k = (cx + 512) * 1024 + (cz + 512);
          let a = this.padCells.get(k);
          if (!a) this.padCells.set(k, (a = []));
          a.push(p.id);
          // the pad area must be known to touchesArea / the mask even if no road segment cell covers it
          if (!temp.has(k)) temp.set(k, []);
        }
      }
      const { cx, cz } = worldToChunkCoord(p.x, p.z);
      const ck = chunkKey(cx, cz);
      let l = this.chunkPads.get(ck);
      if (!l) this.chunkPads.set(ck, (l = []));
      l.push(p.id);
    }
    // AUTO pads (flag, A-5): built from the roads as they are NOW (every call of buildSegments follows a road change; the last one sees the final roads)
    this.autoCells.clear();
    this.autoPads = Config.roads.autoJunction.enabled ? this.makeAutoPads() : null;
    // A-5c ribbon trim: a segment with both points inside an auto pad gets no ribbon (the pad is drawn there); the road DATA is untouched
    this.autoTrimmed = 0;
    if (this.autoPads && Config.roads.autoJunction.trimRibbon) {
      const tp = this.autoPads.trimmedPoints(this.roads);
      for (const [ck, list] of this.chunkSegs) {
        const keep = list.filter((sg) => {
          const set = tp.get(this.segRoad[sg]);
          if (!set) return true;
          const r = this.roads[this.segRoad[sg]];
          const i = this.segPt[sg], j = (i + 1) % r.xs.length;
          if (set.has(i) && set.has(j)) { this.autoTrimmed++; return false; }
          return true;
        });
        if (keep.length !== list.length) this.chunkSegs.set(ck, keep);
      }
    }
    if (this.autoPads) {
      for (const [cx0, cz0, r] of this.autoPads.cover()) {
        for (let cz = Math.floor((cz0 - r) / CELL); cz <= Math.floor((cz0 + r) / CELL); cz++) for (let cx = Math.floor((cx0 - r) / CELL); cx <= Math.floor((cx0 + r) / CELL); cx++) {
          const k = (cx + 512) * 1024 + (cz + 512);
          this.autoCells.add(k);
          if (!temp.has(k)) temp.set(k, []);
        }
      }
    }
    if (this.j1) {
      for (const [cx0, cz0, r] of this.j1.cover()) {
        for (let cz = Math.floor((cz0 - r) / CELL); cz <= Math.floor((cz0 + r) / CELL); cz++) for (let cx = Math.floor((cx0 - r) / CELL); cx <= Math.floor((cx0 + r) / CELL); cx++) {
          const k = (cx + 512) * 1024 + (cz + 512);
          this.j1Cells.add(k);
          if (!temp.has(k)) temp.set(k, []);
        }
      }
    }
    for (const [k, a] of temp) this.cells.set(k, Int32Array.from(a));
    this.tailCells.clear();
    for (const [k, a] of temp) for (const q of a) if (this.stailguard[q] === 1) { this.tailCells.add(k); break; }
    for (const c of this.culverts) c.roadY = Math.round(c.roadY * 100) / 100;
  }

  private cellOf(x: number, z: number): Int32Array | undefined {
    return this.cells.get((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512));
  }

  // =====================================================================================
  // Queries
  // =====================================================================================

  /**
   * Cut & fill: pulls the terrain height towards the road surface near a road.
   * Inside the road + shoulder the ground IS the road surface; beyond that an embankment blends it back
   * (embankment width grows with the cut/fill depth, 1 : 2.4 slopes). Bridges leave the ground alone (only banks that would poke through the deck are trimmed).
   */
  /** Road id of the island link M6-1 (-1 = none), set by layoutIslandLink(). */
  private islandLinkId = -1;
  /** STEP HK-9b2: ground cut along the Hatikamrul loop ramps, built on the first apply() with the switch ON. */
  private hkTerrain: HkTerrain | null = null;
  /** J9-b: ground cut along the R6 / R4 arms of the 300 ft junction. undefined = not decided yet, null = switch OFF (nothing happens, no cost). */
  private j300Carve: J300Carve | null | undefined = undefined;
  private hkReady = false;
  /** STEP 17.1g-b: true when (x, z) lies behind the first point of the island link (projection on its first segment < 0). */
  private behindLinkStart(x: number, z: number): boolean {
    const r = this.roads[this.islandLinkId];
    return (x - r.xs[0]) * (r.xs[1] - r.xs[0]) + (z - r.zs[0]) * (r.zs[1] - r.zs[0]) < 0;
  }

  apply(x: number, z: number, out: TerrainSample): void {
    this.applyRoads(x, z, out);
    // STEP HK-9b2: cut the hillside along the Hatikamrul loop ramps (only with Config.roads.hatikamrul.enabled; built lazily, pure math, same in the chunk workers). Runs after the road earthworks and also where no road cell exists (the ramps lie beside the roads); never on wet ground.
    if (this.hkReady && Config.roads.hatikamrul.enabled && (Number.isNaN(out.water) || out.h >= out.water + 0.3)) {
      if (!this.hkTerrain) this.hkTerrain = new HkTerrain(this);
      const hc = this.hkTerrain.apply(x, z, out.h);
      if (hc < out.h) {
        // never undercut another road: full cut only HK_ROAD_FADE m beyond the edge of the nearest road (its asphalt + shoulder), nothing on it (the link / arm run beside the SE and NE loops)
        const nr = this.nearest(x, z, HK_ROAD_FADE);
        const g = nr ? nr.d - this.score[nr.s] : HK_ROAD_FADE;
        const w = g <= 0 ? 0 : g >= HK_ROAD_FADE ? 1 : smoothstep(0, HK_ROAD_FADE, g);
        out.h -= (out.h - hc) * w;
      }
    }
    // J9-b: the new 300 ft junction arms replace the old R6-9 / R4-9 stub (J9-a), so their road cuttings are gone: cut the hillside along the arms (cut only, never fills). Same fade rule as HK.
    if (this.j300Carve === undefined) this.j300Carve = j300Active() ? new J300Carve() : null;
    if (this.j300Carve !== null && (Number.isNaN(out.water) || out.h >= out.water + 0.3)) {
      const jr = this.j300Run;
      const jc = this.j300Carve.cap(x, z, jr);
      if (jc < out.h) {
        const nr = this.nearest(x, z, HK_ROAD_FADE);
        const g = nr ? nr.d - this.score[nr.s] : HK_ROAD_FADE;
        const wf = g <= 0 ? 0 : g >= HK_ROAD_FADE ? 1 : smoothstep(0, HK_ROAD_FADE, g);
        // on the arm's own strip the arm wins (the old road stub end cap lies under its last metres); a deep cut (ground > 2.5 m over the cutting line) is never faded, only the last 0.3 .. 2 m next to an old pavement are protected
        const dw = smoothstep(0.6, 2.5, out.h - jc);
        const w = Math.max(wf, jr[1], dw);
        out.h -= (out.h - jc) * w;
      } else if (jc < Infinity && jr[0] > 0) {
        // rounded cut rim (like DAY_SOFT): ground just under the cutting line is lowered a little, the slope never gets steeper
        const k = J300C.soft * smoothstep(0, J300C.softRun, jr[0]);
        const gh = jc - out.h;
        if (k > 1e-3 && gh < k) { const f = 1 - gh / k; out.h -= 0.25 * k * f * f; }
      }
    }
  }
  private j300Run: number[] = [0, 0];

  private applyRoads(x: number, z: number, out: TerrainSample): void {
    const segs = this.cellOf(x, z);
    if (!segs) return;
    // RIVER PROTECTION: wet ground (river, lake, sea) is never filled or cut by a road. Every wet crossing is a bridge,
    // so the water keeps flowing and the road can never dam it.
    if (!Number.isNaN(out.water) && out.h < out.water + 0.3) return;
    let bw = 0;
    let by = 0;
    let bd = Infinity;
    let carve = Infinity;
    let carveW = 0;
    let carveD = Infinity;
    let nbD = Infinity; // STEP 5.3b: distance to the nearest slab piece, and whether the point lies beyond an end of its structure
    let nbBeyond = false;
    // DAYLIGHT (ring, STEP 5.2): nearest daylight segment decides; its road surface height and where its flat platform ends
    let dd = Infinity;
    let inner = Infinity; // STEP 5.3b: distance to the nearest INNER segment of a ring structure
    let dby = 0;
    let dcore = 0;
    let dcut = DAY_CUT;
    let envLo = -Infinity; // STEP 5: every daylight road cuts / fills on its own slope: the highest fill line and the lowest cut line of ALL daylight pieces in range
    let envHi = Infinity;
    // JUNCTION PLATEAU: inside a pad the terrain IS the pad plane (wins over every road strip); outside it blends back like an embankment
    const pl = this.padCells.get((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512));
    if (pl) {
      for (let q = 0; q < pl.length; q++) {
        const p = this.pads[pl[q]];
        const d = Math.hypot(x - p.x, z - p.z);
        if (d >= p.rCore + p.emb) continue;
        const w = 1 - smoothstep(p.rCore, p.rCore + p.emb, d);
        if (w > bw + 1e-6) {
          bw = w;
          bd = w >= 1 - 1e-6 ? -1 : d;
          by = p.y + p.a * (x - p.x) + p.b * (z - p.z);
        }
      }
    }
    // J1 (ground level): pad plane + lane zones of the four arms, same weight rule as a pad
    if (this.j1 && this.j1Cells.has((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512)) && this.j1.sample(x, z, this.j1Out) && this.j1Out.w > bw + 1e-6) {
      bw = this.j1Out.w;
      bd = bw >= 1 - 1e-6 ? -1 : (1 - bw) * 20;
      by = this.j1Out.y;
    }
    // AUTO pad (flag): inside its outline the terrain IS the pad level (wins over every road strip), around it a skirt of autoPads.emb metres blends back
    if (this.autoPads && this.autoCells.has((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512)) && this.autoPads.sample(x, z, this.autoOut) && (this.autoOut.inside || this.autoOut.w > bw + 1e-6)) {
      bw = this.autoOut.w;
      bd = bw >= 1 - 1e-6 ? -1 : (1 - bw) * (this.autoOut.emb ?? this.autoPads.emb);
      by = this.autoOut.y;
    }
    for (let q = 0; q < segs.length; q++) {
      const s: number = segs[q];
      const abx = this.sbx[s] - this.sax[s];
      const abz = this.sbz[s] - this.saz[s];
      const l2 = abx * abx + abz * abz;
      let t = l2 > 0 ? ((x - this.sax[s]) * abx + (z - this.saz[s]) * abz) / l2 : 0;
      const traw = t;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (this.sax[s] + abx * t), z - (this.saz[s] + abz * t));
      const core = this.score[s] + this.splat[s];
      if (this.sbridge[s]) {
        // Under a bridge deck the ground is left alone (the valley / river stays) - but the ground may never touch the slab:
        // anything higher than 0.7 m below the deck surface is carved away (smoothly, over a few metres).
        const rr = this.roads[this.segRoad[s]];
        const ring = rr.daylight === true;
        // STEP 5.3b: beyond the two ends of a structure the slab does not exist: no carving there (the platform of the embankment is the road surface).
        // The NEAREST slab piece tells whether the point lies beyond an end (more than 4 m past the end point; a bend moves the foot of the perpendicular a little).
        if (ring && d < nbD) {
          const pi = this.segPt[s];
          const len = Math.sqrt((this.sbx[s] - this.sax[s]) ** 2 + (this.sbz[s] - this.saz[s]) ** 2);
          nbD = d;
          nbBeyond = (traw * len < -4 && pi > 0 && rr.bridgeOf[pi - 1] !== rr.bridgeOf[pi]) || ((traw - 1) * len > 4 && rr.bridgeOf[pi + 2] !== rr.bridgeOf[pi]);
        }
        const deck = this.say[s] + (this.sby[s] - this.say[s]) * t - (ring ? STRUCT_CARVE : 0.7);
        if (this.sbridge[s] === 2 && d < inner) inner = d;
        // STEP 5.3b (ring): registered whatever the ground height is NOW; the lowering at the end of apply() uses the final height, so ground that a neighbouring
        // daylight embankment raised under the approach slab is brought down to the slab as well
        if ((ring || out.h > deck) && d < core + 5) {
          const cw = 1 - smoothstep(core + 0.5, core + 5, d);
          // STEP 5.3b: several slab pieces within the platform give the same weight 1: the NEAREST piece decides (its height, not that of a piece 16 m back along the road)
          if (cw > carveW + 1e-6 || (cw > carveW - 1e-6 && d < carveD)) {
            carveW = cw;
            carve = deck;
            carveD = d;
          }
        }
        continue;
      }
      const e = this.sea[s] + (this.seb[s] - this.sea[s]) * t;
      if (d >= core + e) continue;
      // STEP 17.1g-b: the island link starts 25 m from the ring axis, 0.34 m lower than the ring there. The round start cap of its first pieces (radius = half platform) reached back into the
      // ring's outer lanes and, being the nearest daylight piece, set the ground to the link's level (ring-cut-check ISLAND=1: 5 ring points off by up to 0.59 m). Behind the first point of the
      // link there is no link ground: the ring platform owns that strip (the 4-leg interchange of 17.4c will rebuild this node). Integer compare only (hot loop).
      if (this.segRoad[s] === this.islandLinkId && this.behindLinkStart(x, z)) continue;
      if (this.sday[s]) {
        const sy = this.say[s] + (this.sby[s] - this.say[s]) * t;
        const sc = this.sca[s] + (this.scb[s] - this.sca[s]) * t;
        const srun = d > core ? d - core : 0;
        const slo = sy - srun * DAY_FILL, shi = sy + srun * sc;
        if (slo > envLo) envLo = slo;
        if (shi < envHi) envHi = shi;
        if (d < dd) {
          dd = d;
          dby = sy;
          dcore = core;
          dcut = sc;
        }
        continue;
      }
      const w = 1 - smoothstep(core, core + e, d);
      // strongest pull wins; inside the road surface (w = 1 for several segments) the nearest segment decides
      if (w > bw + 1e-6 || (w > bw - 1e-6 && d < bd)) {
        bw = w;
        bd = d;
        by = this.say[s] + (this.sby[s] - this.say[s]) * t;
      }
    }
    if (dd < Infinity) {
      // flat platform up to `core`, then ground lower than the fill slope is raised to it and ground higher than the cut slope is cut down to it
      const run = dd > dcore ? dd - dcore : 0;
      let lo = dby - run * DAY_FILL;
      let hi = dby + run * dcut;
      // STEP 5: outside the nearest road's platform the combined lines of all daylight roads in range decide; where they disagree (envLo > envHi) or on a platform, the nearest road decides as before
      if (run > 0 && envLo <= envHi) { lo = Math.max(lo, envLo); hi = Math.min(hi, envHi); }
      // STEP 5.3b: under the inner part of a structure the ground is never raised (a valley is not dammed); the nearest road piece decides
      // STEP 3: the corners where natural ground meets the slope are rounded (soft clamp). The softness grows from 0 at the platform edge (road and platform stay exactly 0.00 m)
      // to DAY_SOFT after DAY_EASE_RUN m of run. A soft clamp only goes toward the slope side (cut a little more, fill a little more), so the face never gets steeper.
      const k = DAY_SOFT * smoothstep(0, DAY_EASE_RUN, run);
      if (out.h < lo) {
        if (!(inner < dd)) out.h = lo;
      } else if (out.h > hi) out.h = hi;
      else if (k > 1e-3 && run > 0) {
        const gh = hi - out.h; // ground below the cut line by gh: near the corner cut it slightly
        if (gh < k) { const f = 1 - gh / k; out.h -= 0.25 * k * f * f; }
        const gl = out.h - lo; // ground above the fill line by gl: near the corner raise it slightly (never under a structure)
        if (gl < k && !(inner < dd)) { const f = 1 - gl / k; out.h += 0.25 * k * f * f; }
      }
    }
    if (bw > 0) out.h += (by - out.h) * bw;
    // where a normal (on-ground) road also claims the cell, that road wins: the abutment must meet the road surface exactly
    carveW *= 1 - bw;
    if (nbBeyond) carveW = 0;
    if (carveW > 0 && out.h > carve) out.h -= (out.h - carve) * carveW;
    // LEVEL LOCK (user 2026-11-22: 'the ring pavement beside the M4L tail is bent / dented, white edge line dips'): where a merge tail runs beside an on-ground main road, the tail's fill / blend must not
    // change the ground under that road's pavement. The nearest main road piece within its asphalt (+ a 2 m soft edge) sets the ground to its own surface level (measured: 219 of 759 ring pavement samples were off by > 0.1 m).
    if (this.tailCells.size > 0 && this.tailCells.has((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512))) {
      let gd = Infinity, gy = 0, gw = 0;
      for (let q = 0; q < segs.length; q++) {
        const s = segs[q];
        if (this.stailguard[s] !== 2) continue;
        const abx = this.sbx[s] - this.sax[s], abz = this.sbz[s] - this.saz[s], l2 = abx * abx + abz * abz;
        let t = l2 > 0 ? ((x - this.sax[s]) * abx + (z - this.saz[s]) * abz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(x - (this.sax[s] + abx * t), z - (this.saz[s] + abz * t));
        if (d < gd) { gd = d; gy = this.say[s] + (this.sby[s] - this.say[s]) * t; gw = this.shw[s]; }
      }
      if (gd <= gw + 2) { const f = gd <= gw ? 1 : 1 - smoothstep(0, 2, gd - gw); out.h += (gy - out.h) * f; }
    }
  }

  /** Nearest road segment to (x, z) within its width: returns [segment, distance] or null. */
  private nearest(x: number, z: number, reach: number): { s: number; d: number } | null {
    const segs = this.cellOf(x, z);
    if (!segs) return null;
    let bs = -1;
    let bd = Infinity;
    for (let q = 0; q < segs.length; q++) {
      const s = segs[q];
      const abx = this.sbx[s] - this.sax[s];
      const abz = this.sbz[s] - this.saz[s];
      const l2 = abx * abx + abz * abz;
      let t = l2 > 0 ? ((x - this.sax[s]) * abx + (z - this.saz[s]) * abz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (this.sax[s] + abx * t), z - (this.saz[s] + abz * t));
      if (d < bd) {
        bd = d;
        bs = s;
      }
    }
    return bs >= 0 && bd <= this.score[bs] + reach ? { s: bs, d: bd } : null;
  }

  /** Tyre surface under (x, z): asphalt on the road, gravel on the shoulder, 0 = natural ground. */
  surfaceAt(x: number, z: number): SurfaceKind {
    if (this.padAt(x, z)) return 1;
    if (this.autoPads && this.autoCells.has((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512)) && this.autoPads.sample(x, z, this.autoOut) && this.autoOut.inside) return 1;
    const n = this.nearest(x, z, 0);
    if (!n) return 0;
    return n.d <= this.shw[n.s] && !this.searth[n.s] ? 1 : 2;
  }

  /** Engineering info card data for the road under (x, z), or null (Stage 11 will show this in the UI). */
  infoAt(x: number, z: number): RoadInfo | null {
    const n = this.nearest(x, z, 0);
    if (!n) return null;
    const r = this.roads[this.segRoad[n.s]];
    const bi = r.bridgeOf[this.segPt[n.s]];
    return {
      roadId: r.id,
      name: r.name,
      kind: r.kind,
      surface: n.d <= this.shw[n.s] && !r.earth ? 1 : 2,
      widthM: r.halfWidth * 2,
      lanes: r.lanes,
      speedKmh: r.speedKmh,
      material: 'asphalt',
      bridge: bi >= 0 ? this.bridges[bi] : null,
    };
  }

  /** Surface height of the road under (x, z) if it is within the asphalt (any road, bridges included), else null. */
  roadHeightAt(x: number, z: number): number | null {
    const pad = this.padAt(x, z);
    if (pad) return pad.y + pad.a * (x - pad.x) + pad.b * (z - pad.z);
    const n = this.nearest(x, z, 0);
    if (!n || n.d > this.shw[n.s]) return null;
    const s = n.s;
    const abx = this.sbx[s] - this.sax[s];
    const abz = this.sbz[s] - this.saz[s];
    const l2 = abx * abx + abz * abz;
    let t = l2 > 0 ? ((x - this.sax[s]) * abx + (z - this.saz[s]) * abz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return this.say[s] + (this.sby[s] - this.say[s]) * t;
  }

  /**
   * Road coverage for terrain colouring: out[0] = asphalt, out[1] = asphalt + gravel shoulder (0..1).
   * `step` = vertex spacing of the terrain LOD; coarse LODs get a wider, softer road so it stays visible.
   */
  maskAt(x: number, z: number, step: number, out: Float32Array): void {
    out[0] = 0;
    out[1] = 0;
    const segs = this.cellOf(x, z);
    if (!segs) return;
    const soft = Math.max(1.2, step * 0.6);
    if (this.pads.length > 0) {
      const pad = this.padAt(x, z);
      if (pad) {
        out[0] = 1;
        out[1] = 1;
      }
    }
    // J1 (ground level): the pad / lane-zone ground counts as road ground (the EVLab pad and the grass keep off it)
    if (this.j1 && this.j1Cells.has((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512)) && this.j1.sample(x, z, this.j1Out) && this.j1Out.w > out[1]) out[1] = this.j1Out.w;
    if (this.autoPads && this.autoCells.has((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512)) && this.autoPads.sample(x, z, this.autoOut) && this.autoOut.w > out[1]) out[1] = this.autoOut.w;
    for (let q = 0; q < segs.length; q++) {
      const s = segs[q];
      const abx = this.sbx[s] - this.sax[s];
      const abz = this.sbz[s] - this.saz[s];
      const l2 = abx * abx + abz * abz;
      let t = l2 > 0 ? ((x - this.sax[s]) * abx + (z - this.saz[s]) * abz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (this.sax[s] + abx * t), z - (this.saz[s] + abz * t));
      const a = 1 - smoothstep(this.shw[s] * 0.9, this.shw[s] + soft, d);
      const b = 1 - smoothstep(this.score[s] * 0.95, this.score[s] + soft, d);
      if (a > out[0] && !this.searth[s]) out[0] = a; // an earthen track is not painted as asphalt in the far terrain
      if (b > out[1]) out[1] = b;
    }
  }

  private j300Veg: boolean | undefined = undefined;

  /**
   * J9-d: maskAt for GRASS, TREES and ROCKS: the same road ground, plus the ground of the 300 ft junction (platform, arm ribbons, ramps, walls, slopes) while the switch is ON,
   * so nothing grows through the junction mesh. The terrain colouring keeps using maskAt (the junction mesh covers its own ground). Switch OFF: identical to maskAt.
   */
  vegMaskAt(x: number, z: number, step: number, out: Float32Array): void {
    this.maskAt(x, z, step, out);
    if (this.j300Veg === undefined) this.j300Veg = j300Active();
    if (this.j300Veg && out[1] < 1 && j300InFootprint(x, z)) out[1] = 1;
  }

  /** True if any road (or its embankment) can touch the chunk area. Cheap pre-check for the worker. */
  touchesArea(x0: number, z0: number, x1: number, z1: number): boolean {
    for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        if (this.cells.has((cx + 512) * 1024 + (cz + 512))) return true;
      }
    }
    return false;
  }

  /** The junction pad whose asphalt covers (x, z), or null. */
  padAt(x: number, z: number): PadSpec | null {
    if (this.pads.length === 0) return null;
    const pl = this.padCells.get((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512));
    if (!pl) return null;
    for (const id of pl) {
      const p = this.pads[id];
      if (Math.hypot(x - p.x, z - p.z) > p.rCore) continue;
      const o = p.outline;
      let inside = false;
      for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) {
        const xi = o[i];
        const zi = o[i + 1];
        const xj = o[j];
        const zj = o[j + 1];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) return p;
    }
    return null;
  }

  /** Pads whose mesh is built by chunk (cx, cz). */
  ownedPads(cx: number, cz: number): PadSpec[] {
    const ids = this.chunkPads.get(chunkKey(cx, cz));
    return ids ? ids.map((i) => this.pads[i]) : [];
  }

  /** Segment ids whose ribbon is built by chunk (cx, cz). */
  ownedSegments(cx: number, cz: number): number[] {
    return this.chunkSegs.get(chunkKey(cx, cz)) ?? [];
  }

  // --- segment accessors for the ribbon builder ---
  segmentRoad(s: number): RoadSpec {
    return this.roads[this.segRoad[s]];
  }
  segmentPoint(s: number): number {
    return this.segPt[s];
  }
  /** True when the point lies inside a planned city area (CityPlan.siteAt). */
  isCityPoint(x: number, z: number): boolean {
    return this.cityPlan !== null && this.cityPlan.siteAt(x, z) >= 0;
  }
  /** True when the segment lies inside a planned city area (city style: sidewalk, kerb, tree pits, hedges). */
  segmentCity(s: number): boolean {
    return this.scity[s] === 1;
  }
  /** Half width (m) of the ribbon of segment s: asphalt + shoulder / sidewalk. */
  segmentHalf(s: number): number {
    return this.score[s];
  }
  /** True when (x, z) is on the paved sidewalk of a city road (outside the asphalt, inside the ribbon). Used to keep grass off the pavement. */
  cityWalkAt(x: number, z: number): boolean {
    const segs = this.cellOf(x, z);
    if (!segs) return false;
    for (let q = 0; q < segs.length; q++) {
      const s = segs[q];
      if (!this.scity[s]) continue;
      const abx = this.sbx[s] - this.sax[s];
      const abz = this.sbz[s] - this.saz[s];
      const l2 = abx * abx + abz * abz;
      let t = l2 > 0 ? ((x - this.sax[s]) * abx + (z - this.saz[s]) * abz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (this.sax[s] + abx * t), z - (this.saz[s] + abz * t));
      if (d > this.shw[s] && d <= this.score[s]) return true;
    }
    return false;
  }
}
