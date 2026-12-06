import { Config } from '../core/Config';
import { Q } from '../core/Quality';
import type { ChunkRequest, ChunkResult, GrassRequest, GrassResult, WorldDensity } from '../workers/messages';
import { chunkKey, chunkOriginX, chunkOriginZ } from './WorldGrid';
import { boguraWaterNearBox } from '../bogura/water/BoguraWater';
import { boguraRoadNet } from '../bogura/roads/BoguraRoadNet';
import { j300Active } from '../roads/junction/J300Switch';

/** OUR BOGURA: absolute URL of the OSM road tiles for the workers (undefined when the Bogura map is off). */
function osmUrl(): string | undefined {
  return Config.bogura.enabled ? new URL(`${import.meta.env.BASE_URL}data/osm-roads/`, location.href).href : undefined;
}

export interface IChunkLoader {
  request(cx: number, cz: number, lod: number): Promise<ChunkResult>;
  dispose(): void;
}

/** The preset's densities, sent with every request (the workers cannot see the main thread's Q / Config). */
function density(): WorldDensity {
  return { treeMul: Q.treeMul, rockMul: Q.rockMul, grassMul: Q.grassMul, grassDense: Q.grassDense, treeMaxLod: Q.treeMaxLod };
}

/** Small pool of Web Workers that generate chunk data. */
export class ChunkLoader implements IChunkLoader {
  private workers: Worker[] = [];
  private pending = new Map<string, { resolve: (r: ChunkResult) => void; reject: (e: unknown) => void }>();
  private grassPending = new Map<string, { resolve: (r: GrassResult) => void; reject: (e: unknown) => void }>();
  private next = 0;

  constructor(private seed: number) {
    const count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('../workers/chunk.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<ChunkResult | GrassResult>) => {
        const r = e.data;
        if (r.type === 'grass') {
          const gid = `${r.tx},${r.tz},${r.stride}`;
          const gp = this.grassPending.get(gid);
          if (gp) {
            this.grassPending.delete(gid);
            gp.resolve(r);
          }
          return;
        }
        const id = `${r.key}@${r.lod}`;
        const p = this.pending.get(id);
        if (p) {
          this.pending.delete(id);
          p.resolve(r);
        }
      };
      w.onerror = (ev) => console.error('[chunk.worker] error', ev.message);
      this.workers.push(w);
    }
  }

  /** OUR BOGURA: LOD 0 / 1 chunks that hold a river or pond are built finer (smooth banks); everything else as in Config.lod. */
  private vertsFor(cx: number, cz: number, lod: number): number {
    const n = Config.lod.vertsPerSide[lod];
    if (lod > 1) return n;
    const S = Config.world.chunkSize;
    const x0 = chunkOriginX(cx), z0 = chunkOriginZ(cz);
    if (boguraWaterNearBox(x0, z0, x0 + S, z0 + S)) return lod === 0 ? 256 : 128;
    // HIGHWAY EMBANKMENT (Roktim 2026-12-06: "smoot hoy nai slope. triangle barate hobe"): a chunk with a highway or service lane gets 2 m cells (256 vertices a side)
    // instead of 4 m, so the crest, the 1:2 slope and the toe are smooth, not faceted. Cached: the answer never changes.
    const key = cx * 100003 + cz;
    let big = this.bigRoad.get(key);
    if (big === undefined) {
      big = boguraRoadNet()?.bigRoadNearBox(x0, z0, x0 + S, z0 + S) ?? false;
      this.bigRoad.set(key, big);
    }
    return big ? (lod === 0 ? 256 : 128) : n;
  }
  private readonly bigRoad = new Map<number, boolean>();

  request(cx: number, cz: number, lod: number): Promise<ChunkResult> {
    const key = chunkKey(cx, cz);
    const id = `${key}@${lod}`;
    return new Promise<ChunkResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg: ChunkRequest = {
        type: 'generate',
        key,
        cx,
        cz,
        lod,
        seed: this.seed,
        vertsPerSide: this.vertsFor(cx, cz, lod),
        skirtDepth: Config.terrain.skirtDepth[lod],
        dens: density(),
        j300: j300Active(),
        osm: osmUrl(),
      };
      this.workers[this.next++ % this.workers.length].postMessage(msg);
    });
  }

  /** STAGE 7: grass tufts of one tile, made by a worker (same terrain function as the chunks). */
  requestGrass(tx: number, tz: number, stride = 1): Promise<GrassResult> {
    const id = `${tx},${tz},${stride}`;
    return new Promise<GrassResult>((resolve, reject) => {
      this.grassPending.set(id, { resolve, reject });
      const msg: GrassRequest = { type: 'grass', tx, tz, seed: this.seed, stride, dens: density(), j300: j300Active(), osm: osmUrl() };
      this.workers[this.next++ % this.workers.length].postMessage(msg);
    });
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    for (const p of this.pending.values()) p.reject(new Error('ChunkLoader disposed'));
    this.pending.clear();
    for (const p of this.grassPending.values()) p.reject(new Error('ChunkLoader disposed'));
    this.grassPending.clear();
  }
}
