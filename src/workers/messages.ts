import type { RoadMeshData } from '../roads/RoadMesh';
import type { RailMeshData } from '../rail/RailMesh';
import type { PortMeshData } from '../port/PortMesh';
import type { WaterMeshData } from '../terrain/TerrainMeshData';
import type { TreeChunkData } from '../vegetation/TreeTypes';

/** Messages between the main thread and chunk.worker.ts. */

/** Quality-preset values the worker needs (the worker has its OWN copy of Config: a change of Config in the main thread never reaches it). Missing = the original game values. */
export interface WorldDensity {
  /** Chance multipliers (0..1) of trees / rocks / grass tufts: a thinner subset of the same deterministic set. */
  treeMul: number;
  rockMul: number;
  grassMul: number;
  /** Single grass tufts per accepted meadow cell (missing = Config.vegetation.grass.dense). */
  grassDense?: number;
  /** Chunks up to this LOD get trees and rocks. */
  treeMaxLod: number;
}

export interface ChunkRequest {
  type: 'generate';
  key: string;
  cx: number;
  cz: number;
  lod: number;
  seed: number;
  vertsPerSide: number;
  skirtDepth: number;
  dens?: WorldDensity;
  /** J9-b: the 300 ft junction switch of the main thread (Config flag or ?j300=1). The worker cannot see the page URL, so it gets the flag here. */
  j300?: boolean;
  /** OUR BOGURA: absolute URL of the OSM road tiles (the worker cannot resolve the page's base URL). */
  osm?: string;
}

export interface ChunkResult {
  type: 'generated';
  key: string;
  cx: number;
  cz: number;
  lod: number;
  vertsPerSide: number;
  /** (n+1)^2 heights, row-major [z][x]. Kept for physics heightfields. */
  heights: Float32Array;
  /** Chunk-local vertex positions incl. skirts. */
  positions: Float32Array;
  normals: Float32Array;
  minHeight: number;
  maxHeight: number;
  /** Rivers / lakes / sea surface of this chunk, or null. */
  water: WaterMeshData | null;
  /** STAGE 6: per-vertex road coverage for the terrain shader (null = no road here). */
  roadMask: Float32Array | null;
  /** GRASS 4: per-vertex city greenness 0..1 (null = outside every city). */
  cityMask: Float32Array | null;
  /** STAGE 6: asphalt ribbon for LOD0/1 (null = none). */
  road: RoadMeshData | null;
  /** STAGE 12: railway mesh for LOD0-2 (null = none in this chunk). */
  rail: RailMeshData | null;
  /** STAGE 14: sea port mesh for LOD0-2 (null = none in this chunk). */
  port: PortMeshData | null;
  /** Terrain index buffer with the tunnel / box holes cut out (LOD0 chunks a tunnel passes), or null = the shared one. */
  holeIndices: Uint16Array | Uint32Array | null;
  /** STAGE 7: tree placement per tree kind (chunk-local), or null for chunks too far away to have trees. */
  trees: TreeChunkData | null;
  /** STAGE 7: rock placement per rock kind (same layout as trees), or null for far chunks. */
  rocks: TreeChunkData | null;
}

/** STAGE 7: ask for the grass of one tile (tx, tz = tile index on the world grid of Config.vegetation.grass.tile). */
export interface GrassRequest {
  type: 'grass';
  tx: number;
  tz: number;
  seed: number;
  /** only every `stride`-th cell of the tile's cell grid gets a tuft (1 = all; far LOD rings use 2 and 5); the clump grid is thinned by that ring's `clumpStride`. */
  stride: number;
  dens?: WorldDensity;
  j300?: boolean;
  /** OUR BOGURA: absolute URL of the OSM road tiles (the worker cannot resolve the page's base URL). */
  osm?: string;
}

export interface GrassResult {
  type: 'grass';
  tx: number;
  tz: number;
  stride: number;
  /** GRASS_STRIDE floats per tuft or clump, tile-local (the last float says which). */
  data: Float32Array;
}
