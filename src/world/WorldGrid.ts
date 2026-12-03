import { Config } from '../core/Config';
import { BOGURA_BOX, boguraInside } from '../bogura/BoguraTerrain';

/**
 * World <-> chunk grid maths.
 * World space: x,z in [-size/2, +size/2] metres, (0,0) is the map centre, y is up.
 * North = -z, South = +z, East = +x.
 * Chunk (0,0) is the north-west corner; chunk (cx,cz) covers
 *   x in [cx*S - half, (cx+1)*S - half], z likewise.
 * 10000 / 500 = exactly 20 chunks per side. Extra `chunkMargin` rings (negative / >= 20 indices)
 * are rendered outside the playable area.
 */
const S = Config.world.chunkSize;
const HALF = Config.world.size / 2;
const M = Config.world.chunkMargin;

export const CHUNKS_PER_SIDE = Math.round(Config.world.size / S);
export const WORLD_HALF = HALF;

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function worldToChunkCoord(x: number, z: number): { cx: number; cz: number } {
  return { cx: Math.floor((x + HALF) / S), cz: Math.floor((z + HALF) / S) };
}

/** World position of the chunk's minimum corner. */
export function chunkOriginX(cx: number): number {
  return cx * S - HALF;
}
export function chunkOriginZ(cz: number): number {
  return cz * S - HALF;
}

/** Chunks inside the playable area plus the margin rings. */
export function isChunkInRange(cx: number, cz: number): boolean {
  if (Config.bogura.enabled) { // OUR BOGURA: the data box round the district (+ the margin rings)
    return cx >= Math.floor((BOGURA_BOX.x0 + HALF) / S) - M && cx < Math.ceil((BOGURA_BOX.x1 + HALF) / S) + M
      && cz >= Math.floor((BOGURA_BOX.z0 + HALF) / S) - M && cz < Math.ceil((BOGURA_BOX.z1 + HALF) / S) + M;
  }
  // SEA ALL (S5-1): one big rectangle (+ the margin rings) = the old square, the south sea and the new sea round them
  const SA = Config.world.seaAll;
  if (SA.enabled && Config.world.southSea.enabled) {
    return cx >= Math.floor((SA.x0 + HALF) / S) - M && cx < Math.ceil((SA.x1 + HALF) / S) + M
      && cz >= Math.floor((SA.z0 + HALF) / S) - M && cz < Math.ceil((SA.z1 + HALF) / S) + M;
  }
  if (cx >= -M && cz >= -M && cx < CHUNKS_PER_SIDE + M && cz < CHUNKS_PER_SIDE + M) return true;
  // SOUTH SEA: the 20 km x 10 km sea below the old square (+ the margin rings)
  const SS = Config.world.southSea;
  if (!SS.enabled) return false;
  const x0 = Math.floor((SS.x0 + HALF) / S) - M, x1 = Math.ceil((SS.x1 + HALF) / S) + M;
  const z0 = Math.floor((SS.z0 + HALF) / S), z1 = Math.ceil((SS.z1 + HALF) / S) + M;
  return cx >= x0 && cx < x1 && cz >= z0 && cz < z1;
}

/**
 * The PLAYABLE area: the old 10 km square, plus (southSea) the 20 km x 10 km sea below it. Two rectangles.
 * `margin` shrinks both (m).
 */
function playRects(margin: number): [number, number, number, number][] {
  const SA = Config.world.seaAll;
  if (SA.enabled && Config.world.southSea.enabled) return [[SA.x0 + margin, SA.x1 - margin, SA.z0 + margin, SA.z1 - margin]];
  const r: [number, number, number, number][] = [[-HALF + margin, HALF - margin, -HALF + margin, HALF - margin]];
  const SS = Config.world.southSea;
  if (SS.enabled) r.push([SS.x0 + margin, SS.x1 - margin, SS.z0 - 2 * margin, SS.z1 - margin]);
  return r;
}

/** True if (x, z) is inside the playable area (shrunk by `margin` m). */
export function insidePlayable(x: number, z: number, margin = 0): boolean {
  if (Config.bogura.enabled) return boguraInside(x, z) >= margin; // OUR BOGURA: inside the district boundary
  for (const [x0, x1, z0, z1] of playRects(margin)) if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return true;
  return false;
}

/** How far (m, per axis) a point is outside the playable area shrunk by `margin`: (0, 0) inside; otherwise the vector from the nearest inside point to the point. */
export function playableOvershoot(x: number, z: number, margin = 0, out: { x: number; z: number } = { x: 0, z: 0 }): { x: number; z: number } {
  let best = Infinity;
  out.x = 0;
  out.z = 0;
  if (Config.bogura.enabled) {
    // OUR BOGURA: outside the district boundary: the overshoot points down the slope of the signed distance (out of the district)
    const d = boguraInside(x, z) - margin;
    if (d >= 0) return out;
    const gx = boguraInside(x + 50, z) - boguraInside(x - 50, z), gz = boguraInside(x, z + 50) - boguraInside(x, z - 50);
    const g = Math.hypot(gx, gz) || 1;
    out.x = (gx / g) * d;
    out.z = (gz / g) * d;
    return out;
  }
  for (const [x0, x1, z0, z1] of playRects(margin)) {
    const ox = x < x0 ? x - x0 : x > x1 ? x - x1 : 0;
    const oz = z < z0 ? z - z0 : z > z1 ? z - z1 : 0;
    const d = ox * ox + oz * oz;
    if (d < best) { best = d; out.x = ox; out.z = oz; }
  }
  return out;
}

/** Bounding box of the playable area. */
const seaAllOn = (): boolean => Config.world.seaAll.enabled && Config.world.southSea.enabled;
export const PLAY_BOX = {
  get x0(): number { if (Config.bogura.enabled) return BOGURA_BOX.x0; return seaAllOn() ? Config.world.seaAll.x0 : Config.world.southSea.enabled ? Math.min(-HALF, Config.world.southSea.x0) : -HALF; },
  get x1(): number { if (Config.bogura.enabled) return BOGURA_BOX.x1; return seaAllOn() ? Config.world.seaAll.x1 : Config.world.southSea.enabled ? Math.max(HALF, Config.world.southSea.x1) : HALF; },
  get z0(): number { if (Config.bogura.enabled) return BOGURA_BOX.z0; return seaAllOn() ? Config.world.seaAll.z0 : -HALF; },
  get z1(): number { if (Config.bogura.enabled) return BOGURA_BOX.z1; return seaAllOn() ? Config.world.seaAll.z1 : Config.world.southSea.enabled ? Math.max(HALF, Config.world.southSea.z1) : HALF; },
};

/** Horizontal distance from a point to the nearest edge of a chunk (0 if inside). */
export function distanceToChunk(px: number, pz: number, cx: number, cz: number): number {
  const minX = chunkOriginX(cx);
  const minZ = chunkOriginZ(cz);
  const dx = Math.max(minX - px, 0, px - (minX + S));
  const dz = Math.max(minZ - pz, 0, pz - (minZ + S));
  return Math.hypot(dx, dz);
}
