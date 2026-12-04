import { TerrainGenerator } from '../terrain/TerrainGenerator';
import { buildChunkMeshData } from '../terrain/TerrainMeshData';
import { CityPlan } from '../city/CityPlan';
import { Config } from '../core/Config';
import { GrassPlacer } from '../vegetation/GrassPlacement';
import { RockPlacer } from '../vegetation/RockPlacement';
import { TreePlacer } from '../vegetation/TreePlacement';
import { ensureRoads, setOsmBase } from '../bogura/OsmRoads';
import { ensureRoadLift, setRoadLiftMeshMode } from '../bogura/RoadLift';
setRoadLiftMeshMode(true); // the terrain mesh: overpass ramps are structures, not earth (RoadLift.ts)
import { chunkOriginX, chunkOriginZ } from '../world/WorldGrid';
import type { ChunkRequest, ChunkResult, GrassRequest, GrassResult, WorldDensity } from './messages';

/**
 * Chunk generation worker. Runs off the main thread so the game never freezes.
 * STAGE 2: samples the terrain function and builds vertex buffers (positions, normals, skirts).
 * STAGE 3: rivers, lakes and the sea come from TerrainGenerator.sample(); the water mesh is built here too.
 * STAGE 6: road coverage mask + asphalt ribbon are built here too (roads are already part of TerrainGenerator.sample()).
 * STAGE 7: tree and rock placement are generated here too, for chunks up to Config.vegetation.maxLod;
 *          grass tiles are made on request ('grass' messages) because only the tiles around the player are needed.
 * STAGE 8+ HOOK: building placement data is generated here too.
 */
const ctx = self as unknown as Worker;
let generator: TerrainGenerator | null = null;
let generatorSeed = NaN;
let treePlacer: TreePlacer | null = null;
let rockPlacer: RockPlacer | null = null;
let grassPlacer: GrassPlacer | null = null;

/** J9-b: the 300 ft junction switch comes from the main thread (a worker has no ?j300=1 in its own URL). It must be set before the generator (road network) is built. */
let generatorJ300 = false;
function ensureGenerator(seed: number, j300 = false): TerrainGenerator {
  if (j300 && !Config.roads.junctionJ300.enabled) Config.roads.junctionJ300.enabled = true;
  if (!generator || generatorSeed !== seed || generatorJ300 !== j300) {
    generatorJ300 = j300;
    generator = new TerrainGenerator(seed);
    generatorSeed = seed;
    const plan = new CityPlan(generator.sites);
    treePlacer = new TreePlacer(generator, plan, seed);
    rockPlacer = new RockPlacer(generator, treePlacer, seed);
    grassPlacer = new GrassPlacer(generator, plan, seed, treePlacer);
  }
  return generator;
}

/** Preset densities from the main thread (the worker's own Config is never touched). Deterministic: the same numbers always give the same world. */
let maxLod = Config.vegetation.maxLod;
function applyDensity(d: WorldDensity | undefined): void {
  if (!d) return;
  treePlacer!.mul = d.treeMul;
  rockPlacer!.mul = d.rockMul;
  grassPlacer!.mul = d.grassMul;
  grassPlacer!.dense = d.grassDense ?? Config.vegetation.grass.dense;
  maxLod = d.treeMaxLod;
}

/** OUR BOGURA: the OSM road tiles a chunk / grass tile touches must be loaded before planting (trees, rocks and grass keep off the roads). */
async function bogRoads(x0: number, z0: number, x1: number, z1: number, url: string | undefined): Promise<void> {
  if (!Config.bogura.enabled || !url) return;
  setOsmBase(url);
  await ensureRoads(x0, z0, x1, z1);
  await ensureRoadLift(x0, z0, x1, z1); // the raised roads change the ground: their rasters before any height is sampled
}

ctx.onmessage = async (e: MessageEvent<ChunkRequest | GrassRequest>) => {
  const req = e.data;

  if (req.type === 'grass') {
    ensureGenerator(req.seed, req.j300 === true);
    applyDensity(req.dens);
    const GT = Config.vegetation.grass.tile, GH = Config.world.size / 2;
    await bogRoads(req.tx * GT - GH, req.tz * GT - GH, (req.tx + 1) * GT - GH, (req.tz + 1) * GT - GH, req.osm);
    const data = grassPlacer!.place(req.tx, req.tz, req.stride);
    const out: GrassResult = { type: 'grass', tx: req.tx, tz: req.tz, stride: req.stride, data };
    ctx.postMessage(out, [data.buffer as ArrayBuffer]);
    return;
  }
  if (req.type !== 'generate') return;

  const gen = ensureGenerator(req.seed, req.j300 === true);
  applyDensity(req.dens);
  const withPlants = req.lod <= maxLod;
  {
    // OUR BOGURA: road tiles + raised-road rasters first (the ground of every LOD depends on them; plants keep off the roads)
    const ox = chunkOriginX(req.cx), oz = chunkOriginZ(req.cz), S = Config.world.chunkSize;
    await bogRoads(ox - 8, oz - 8, ox + S + 8, oz + S + 8, req.osm);
  }
  const m = buildChunkMeshData(gen, req.cx, req.cz, req.vertsPerSide, req.skirtDepth, req.lod);

  const trees = withPlants ? treePlacer!.place(req.cx, req.cz, req.lod) : null;
  const rocks = withPlants ? rockPlacer!.place(req.cx, req.cz) : null;

  const result: ChunkResult = {
    type: 'generated',
    key: req.key,
    cx: req.cx,
    cz: req.cz,
    lod: req.lod,
    vertsPerSide: req.vertsPerSide,
    heights: m.heights,
    positions: m.positions,
    normals: m.normals,
    minHeight: m.minHeight,
    maxHeight: m.maxHeight,
    water: m.water,
    roadMask: m.roadMask,
    cityMask: m.cityMask,
    road: m.road,
    rail: m.rail,
    port: m.port,
    holeIndices: m.holeIndices,
    trees,
    rocks,
  };
  const transfer: ArrayBuffer[] = [m.heights.buffer, m.positions.buffer, m.normals.buffer] as ArrayBuffer[];
  if (m.water) {
    const w = m.water;
    transfer.push(w.positions.buffer as ArrayBuffer, w.normals.buffer as ArrayBuffer, w.depth.buffer as ArrayBuffer, w.flow.buffer as ArrayBuffer, w.indices.buffer as ArrayBuffer);
  }
  if (m.roadMask) transfer.push(m.roadMask.buffer as ArrayBuffer);
  if (m.cityMask) transfer.push(m.cityMask.buffer as ArrayBuffer);
  if (m.holeIndices) transfer.push(m.holeIndices.buffer as ArrayBuffer);
  if (m.road) transfer.push(m.road.positions.buffer as ArrayBuffer, m.road.normals.buffer as ArrayBuffer, m.road.info.buffer as ArrayBuffer, m.road.indices.buffer as ArrayBuffer);
  if (m.rail) transfer.push(m.rail.positions.buffer as ArrayBuffer, m.rail.normals.buffer as ArrayBuffer, m.rail.colors.buffer as ArrayBuffer, m.rail.glow.buffer as ArrayBuffer, m.rail.indices.buffer as ArrayBuffer);
  if (m.port) transfer.push(m.port.positions.buffer as ArrayBuffer, m.port.normals.buffer as ArrayBuffer, m.port.colors.buffer as ArrayBuffer, m.port.indices.buffer as ArrayBuffer);
  for (const list of [trees, rocks]) if (list) for (const t of list) if (t.length > 0) transfer.push(t.buffer as ArrayBuffer);
  ctx.postMessage(result, transfer);
};
